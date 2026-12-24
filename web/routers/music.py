"""音乐路由（批次4架构拆分：由 app.py 等价搬移，行为不变）。

正在播放封面 + 第三方歌词匹配 + iTunes 搜索；缓存落 data/lyric_cache.json、
cover_cache.json、cover-img/。app.py 在原位置 include 本 router，顺序不变。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
import urllib.error
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import FileResponse
import requests

from webcore import DATA, FileRLock, require_app

router = APIRouter()


# ---------- 音乐：正在播放的封面 + 第三方歌词匹配（个人自用，只做本机缓存） ----------
# 歌词源是网易云那两个老接口，非官方，随时可能变；命中就落盘，之后离线直接用。
# 封面优先用壳从系统「音乐」App 拿到的封面，拿不到时再按「歌名+歌手」问 iTunes。
_LYRIC_FILE = DATA / "lyric_cache.json"
_COVER_FILE = DATA / "cover_cache.json"
_mus_lock = FileRLock(DATA / "music-cache.lock")  # 跨进程串行化歌词/封面缓存写
_UA = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"}


def _cache_load(p: Path) -> dict:
    try:
        return json.loads(p.read_text("utf-8"))
    except Exception:
        return {}


def _cache_save(p: Path, d: dict) -> None:
    try:
        if len(d) > 800:                       # 只留最近 800 首，别无限长
            for k in list(d.keys())[: len(d) - 800]:
                d.pop(k, None)
        p.write_text(json.dumps(d, ensure_ascii=False), "utf-8")
    except Exception:
        pass


def _norm(s: str) -> str:
    return re.sub(r"[\s\W_]+", "", (s or "").lower())


def _lyric_key(title: str, artist: str) -> str:
    # 前缀带源名：换源以后旧缓存自然作废，不会被上一版残留污染
    return f"qq|{_norm(title)}|{_norm(artist)}"


_QQ_H = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
         "Referer": "https://y.qq.com/"}


def _qq_search(title: str, artist: str, limit: int = 8) -> list:
    """QQ 音乐搜索（非官方接口）。返回 [{mid,name,artists,dur_s,album_mid}]。
    「歌名 + 歌手」拼在一起查经常直接 0 条（接口按整串匹配），所以先用歌名查，
    不够再补一次「歌名 歌手」并去重 —— 封面/歌词以前时有时无就是这里只剩一种查法。"""
    def _one(w: str) -> list:
        try:
            r = requests.get("https://c.y.qq.com/soso/fcgi-bin/client_search_cp",
                             params={"w": w, "n": limit, "format": "json"},
                             headers=_QQ_H, timeout=8)
            return (r.json() or {}).get("data", {}).get("song", {}).get("list") or []
        except Exception:
            return []
    raw = _one(title) if title else []
    if len(raw) < 3 and artist:
        extra = _one(f"{title} {artist}".strip())
        seen = {x.get("songmid") for x in raw}
        raw += [x for x in extra if x.get("songmid") not in seen]
    out = []
    for x in raw:
        out.append({
            "mid": x.get("songmid") or "",
            "name": x.get("songname") or "",
            "artists": [a.get("name") or "" for a in (x.get("singer") or [])],
            "dur_s": float(x.get("interval") or 0) / 1000.0,
            "album_mid": x.get("albummid") or "",
        })
    return out


def _itunes_cover(title: str, artist: str, dur_s: float = 0) -> tuple:
    """iTunes Search（免费公开、无需登录、https），QQ 拿不到专辑图时兜底。
    返回 (600x600 图 url, 匹配到的曲名)；拿不到就 ("", "")。"""
    try:
        r = requests.get("https://itunes.apple.com/search",
                         params={"term": f"{title} {artist}".strip(), "entity": "song", "limit": 12},
                         headers={"User-Agent": "Mozilla/5.0"}, timeout=9)
        results = (r.json() or {}).get("results") or []
    except Exception:
        return "", ""
    best, best_rate, best_url = "", -1.0, ""
    for it in results:
        name, arts = it.get("trackName") or "", it.get("artistName") or ""
        rate = 0.0
        if title and title == name: rate += 3
        elif title and title in name: rate += 2
        if artist and artist == arts: rate += 4
        elif artist and artist in arts: rate += 2
        try: ms = float(it.get("trackTimeMillis") or 0) / 1000.0
        except Exception: ms = 0.0
        if dur_s and ms and abs(ms - dur_s) <= 4: rate += 3
        u = it.get("artworkUrl100") or ""
        if rate >= 5 and u and rate > best_rate:
            best, best_rate, best_url = name, rate, u.replace("100x100bb", "600x600bb")
    return best_url, best


def _qq_pick(items: list, title: str, artist: str, dur_s: float):
    """挑最像的一首：歌名相等/包含、歌手相等/包含，时长差 3 秒内加分最多。原唱优先。"""
    best, bestRate, bestRaw = None, -1.0, -1.0
    for i, it in enumerate(items):
        arts = " ".join(it["artists"])
        rate = 0.0
        nt, ns = _norm(title), _norm(it["name"])
        if nt and nt == ns:
            rate += 3
        elif nt and nt in ns:
            rate += 2
        na = _norm(artist)
        if na:
            if na == _norm(arts):
                rate += 4
            elif na in _norm(arts):
                rate += 2
            elif any(na in _norm(a) for a in it["artists"]):
                rate += 1
        if dur_s > 0 and it["dur_s"] > 0 and abs(it["dur_s"] - dur_s) <= 3:
            rate += 3
        raw = rate
        rate -= i * 0.1
        if rate > bestRate:
            best, bestRate, bestRaw = it, rate, raw
    # A-39: 与 _itunes_cover 同一阈值（rate>=5），低于阈值视为未命中，
    # 不再把完全不相关的歌当匹配结果落盘缓存。阈值看未扣名次惩罚的原始分。
    return best if bestRaw >= 5 else None


@router.get("/api/v1/lyric")
def lyric_get(title: str = "", artist: str = "", dur: float = 0,
              _: None = Depends(require_app)):
    """按歌名+歌手（时长当校验）匹配歌词，命中返回 LRC 原文，解析交给前端。"""
    title, artist = (title or "").strip(), (artist or "").strip()
    if not title:
        return {"ok": False, "error": "缺少歌名"}
    key = _lyric_key(title, artist)
    with _mus_lock:
        cache = _cache_load(_LYRIC_FILE)
    if key in cache:
        return {"ok": True, "hit": True, "cached": True, "lrc": cache[key].get("lrc") or "",
                "matched": cache[key].get("matched") or {}}
    items = _qq_search(title, artist)
    if not items:
        return {"ok": False, "error": "搜索失败（QQ 源不可达）"}
    it = _qq_pick(items, title, artist, float(dur or 0))
    if not it or not it["mid"]:
        return {"ok": True, "hit": False, "error": "没搜到"}
    try:
        r2 = requests.get("https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg",
                          params={"songmid": it["mid"], "format": "json", "nobase64": 1},
                          headers=dict(_QQ_H, Referer="https://y.qq.com/portal/player.html"),
                          timeout=8)
        lrc = ((r2.json() or {}).get("lyric")) or ""
    except Exception as e:
        return {"ok": False, "error": f"取词失败：{type(e).__name__}"}
    if not lrc.strip():
        return {"ok": True, "hit": False, "error": "这首没有歌词"}
    matched = {"mid": it["mid"], "title": it["name"], "artist": ",".join(it["artists"]),
               "dur": int(it["dur_s"] * 1000)}
    with _mus_lock:
        cache = _cache_load(_LYRIC_FILE)
        cache[key] = {"lrc": lrc, "matched": matched, "at": int(time.time())}
        _cache_save(_LYRIC_FILE, cache)
    return {"ok": True, "hit": True, "cached": False, "lrc": lrc, "matched": matched}


@router.get("/api/v1/cover")
def cover_get(title: str = "", artist: str = "", dur: float = 0, pic: str = "",
              _: None = Depends(require_app)):
    """壳拿不到封面（云端曲目常见）时的兜底：同一套 QQ 搜索的专辑图。
    歌词和封面走同一个匹配函数，不会出现图跟词不是同一首。"""
    title, artist = (title or "").strip(), (artist or "").strip()
    if pic:
        return {"ok": True, "url": pic, "cached": True}     # 壳已经拿到图，直接用
    if not title:
        return {"ok": False, "error": "缺少歌名"}
    key = _lyric_key(title, artist)
    with _mus_lock:
        cache = _cache_load(_COVER_FILE)
    if key in cache:
        return {"ok": True, "url": cache[key], "cached": True}
    items = _qq_search(title, artist)
    with_pic = [x for x in items if x["album_mid"]]
    it = _qq_pick(with_pic, title, artist, float(dur or 0)) if with_pic else None
    if it:
        url = f"https://y.gtimg.cn/music/photo_new/T002R500x500M000{it['album_mid']}.jpg"
    else:
        url, hit = _itunes_cover(title, artist, float(dur or 0))
        if not url:
            return {"ok": True, "url": "", "error": "两个源都没找到这张封面"}
        it = {"name": hit}
    with _mus_lock:
        cache = _cache_load(_COVER_FILE)
        cache[key] = url
        _cache_save(_COVER_FILE, cache)
    return {"ok": True, "url": url, "cached": False, "track": it["name"]}


_COVER_IMG_DIR = DATA / "cover-img"
_COVER_IMG_HOSTS = ("gtimg.cn", "qq.com", "mzstatic.com", "apple.com")


def _cover_url_ok(url: str) -> bool:
    """A-16: 封面代理只放行 https + 已知图床 host（初始 URL 与每一跳重定向都查）。"""
    try:
        u = urllib.parse.urlparse(url)
        port = u.port
    except ValueError:
        return False
    if u.scheme != "https" or u.username or u.password or port not in (None, 443):
        return False
    host = (u.hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in _COVER_IMG_HOSTS)


def _looks_like_svg(body: bytes) -> bool:
    head = body[:1024].lstrip().lower()
    return head.startswith(b"<svg") or (head.startswith(b"<?xml") and b"<svg" in head)


@router.get("/api/v1/cover_img")
def cover_img(url: str = "", _: None = Depends(require_app)):
    """同源封面代理：待机歌词的粒子封面要读像素（getImageData），而 QQ / 苹果图床都不发
    CORS 头，浏览器直连只能画不能采。这里只放行已知图床，按 URL 的 md5 落盘缓存。
    只输出图片本身的字节，和不加这层一样用；区别是同源，画布不会被污染。
    A-16: 重定向逐跳复检 host（防白名单 URL 302 到内网），拒绝 SVG（同源 XSS）。"""
    if not url:
        raise HTTPException(status_code=400, detail="缺少 url")
    if not _cover_url_ok(url):
        raise HTTPException(status_code=403, detail="图片来源不允许")
    os.makedirs(_COVER_IMG_DIR, exist_ok=True)
    path = _COVER_IMG_DIR / (hashlib.md5(url.encode()).hexdigest() + ".img")
    _img_headers = {"Cache-Control": "public, max-age=604800",
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "sandbox"}
    if path.exists() and path.stat().st_size > 1024:
        with open(path, "rb") as f:
            head = f.read(1024)
        if _looks_like_svg(head):
            path.unlink(missing_ok=True)   # 修复前缓存进来的 SVG 不能再同源下发
        else:
            return FileResponse(path, media_type="image/jpeg", headers=_img_headers)
    cur = url
    r = None
    for _hop in range(4):
        try:
            r = requests.get(cur, timeout=8, allow_redirects=False,
                             headers={"User-Agent": "Mozilla/5.0", "Referer": "https://y.qq.com/"})
        except Exception:
            raise HTTPException(status_code=502, detail="封面取不到")
        if r.status_code in (301, 302, 303, 307, 308):
            loc = r.headers.get("location") or ""
            cur = urllib.parse.urljoin(cur, loc)
            if not loc or not _cover_url_ok(cur):
                raise HTTPException(status_code=403, detail="图片来源不允许")
            continue
        break
    else:
        raise HTTPException(status_code=502, detail="封面取不到")
    ctype = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
    if r.status_code != 200 or not r.content or not ctype.startswith("image/") \
            or ctype == "image/svg+xml" or _looks_like_svg(r.content):
        raise HTTPException(status_code=502, detail="封面取不到")
    body = r.content[:8 * 1024 * 1024]
    try:
        tmp = str(path) + ".tmp"
        with open(tmp, "wb") as f:
            f.write(body)
        os.replace(tmp, str(path))
    except Exception:
        pass
    return Response(content=body, media_type=ctype, headers=_img_headers)


_MUSIC_SEARCH_CACHE: dict = {}   # A-35: key -> (ts, items)，TTL + 上限防无限长
_MUSIC_SEARCH_TTL = 3600
_MUSIC_SEARCH_MAX = 200


def _itunes_search(term: str, kind: str, limit: int) -> list:
    """Apple 的公开目录检索（iTunes Search）。自签包没有 MusicKit 能力，
    所以搜索只用这个不用登录的接口，播放交给系统「音乐」App。
    kind=album 返回专辑，kind=song 返回单曲。"""
    entity = "album" if kind == "album" else "song"
    out = []
    # 中文歌在 cn 店经常是 0 条（大陆曲库不在 iTunes 目录里），港台店最全；
    # 三个店都试一遍、取结果最多的那个，英文歌才会落到默认店。
    for country in ("cn", "hk", "tw", None):
        params = {"term": term, "media": "music", "entity": entity, "limit": str(limit)}
        if country:
            params["country"] = country
        try:
            r = requests.get("https://itunes.apple.com/search", params=params,
                             headers={"User-Agent": "Mozilla/5.0"}, timeout=9)
            items = (r.json() or {}).get("results") or []
        except Exception:
            items = []
        if len(items) > len(out):
            out = items
        if len(out) >= limit:
            break
    res = []
    for it in out:
        art = (it.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
        if kind == "album":
            res.append({
                "id": str(it.get("collectionId") or ""),
                "name": it.get("collectionName") or "",
                "artist": it.get("artistName") or "",
                "art": art,
                "url": it.get("collectionViewUrl") or "",
                "year": (it.get("releaseDate") or "")[:4],
                "tracks": it.get("trackCount") or 0,
            })
        else:
            res.append({
                "id": str(it.get("trackId") or ""),
                "name": it.get("trackName") or "",
                "artist": it.get("artistName") or "",
                "album": it.get("collectionName") or "",
                "art": art,
                "url": it.get("trackViewUrl") or "",
                "dur": round(float(it.get("trackTimeMillis") or 0) / 1000.0, 1),
            })
    return [x for x in res if x["name"] and x["url"]]


@router.get("/api/v1/music/search")
def music_search(term: str = "", kind: str = "album", limit: int = 24,
                 _: None = Depends(require_app)):
    """搜 Apple Music 目录里的专辑/单曲。结果里带 Apple 的页面地址，
    前端点一下就是把这个地址交给壳（UIApplication.open）打开系统「音乐」。"""
    term = (term or "").strip()[:100]
    if len(term) < 1:
        return {"ok": True, "items": []}
    kind = "song" if kind == "song" else "album"
    limit = max(1, min(40, int(limit or 24)))
    key = f"{kind}|{term.lower()}|{limit}"
    now = time.time()
    hit = _MUSIC_SEARCH_CACHE.get(key)
    if hit and now - hit[0] < _MUSIC_SEARCH_TTL:
        _MUSIC_SEARCH_CACHE[key] = _MUSIC_SEARCH_CACHE.pop(key)  # LRU 触碰
        return {"ok": True, "items": hit[1], "cached": True}
    if hit:
        _MUSIC_SEARCH_CACHE.pop(key, None)
    items = _itunes_search(term, kind, limit)
    if items:
        _MUSIC_SEARCH_CACHE[key] = (now, items)
        while len(_MUSIC_SEARCH_CACHE) > _MUSIC_SEARCH_MAX:
            _MUSIC_SEARCH_CACHE.pop(next(iter(_MUSIC_SEARCH_CACHE)), None)
    return {"ok": True, "items": items, "cached": False}


