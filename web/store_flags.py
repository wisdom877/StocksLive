"""个股红标存储（批次4架构拆分：由 store.py 等价搬移，行为不变）。

conn/uid/now_bj/today_bj/_lock/_tomb_where/BJ/log 从 store 取同一对象
（conn 全局仍是 store，monkeypatch store.DB_PATH 照常生效；_tomb_where
在 store 中先于本段定义）。store.py 原位置再导出，接口不变。
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from store import BJ, _lock, _tomb_where, conn, log, now_bj, today_bj, uid  # noqa: F401


# ---------- 个股红标（新闻/公告命中持仓或关注股） ----------
def purge_past_events() -> int:
    """手工日程过了当天自动删除（当天仍显示，第二天起清掉）。"""
    with _lock, conn() as c:
        rows = c.execute(
            "SELECT id FROM news WHERE category='日程' AND source!='live' AND deleted_at IS NULL AND day < ?",
            (today_bj(),),
        ).fetchall()
        for r in rows:
            c.execute("DELETE FROM news WHERE id=?", (r["id"],))
    return len(rows)


FLAG_KEEP_DAYS = 14    # 红标保留天数（已读也保留，方便个股页回看）
FLAG_MAX_UNREAD = 8    # 单只股最多同时挂 8 条未读，超出把最早的标为已读，避免刷屏
FLAG_RED_HOURS = 24    # 红标只算最近 24 小时：和「最新新闻」同一个窗口，看过就白、没消息就不红

# 名称之外的匹配词：ETF 简称、银行习惯简称等（2 字词只在这里显式开，避免「黄金」这类词刷屏）
FLAG_ALIASES = {
    "159148": ["石油ETF"],
    "601398": ["工行"],
    "601811": ["文轩"],
    "300014": ["亿纬"],
}


_FULL2HALF = str.maketrans(
    "ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
)


def flag_keywords(code: str, name: str) -> set[str]:
    """一只股的匹配词：全名、去 -W/-U 后缀的主体名、半角全角变体、代码、ETF 前缀、显式别名。"""
    kw = {name or "", str(code), (name or "").translate(_FULL2HALF)}
    # 科创板/未盈利标的常带 -W / -U / -UW 后缀，新闻里一般只写主体名
    base = re.split(r"[-－＿_]", name or "")[0].strip()
    if base and base != name:
        kw.add(base)
    kw |= set(FLAG_ALIASES.get(str(code), []))
    if re.search(r"ETF", name or "", re.I):
        head = re.split(r"ETF", name, flags=re.I)[0].strip()
        if len(head) >= 3:
            kw.add(head)
    return {k for k in kw if len(k) >= 2}


# ---- 红标匹配的“主位”规则（2026-10-29 用户反馈“没啥消息个股还是红的”后加的）----
# 汇编/综述类电报一条里塞十几条消息，个股往往在第 8 条才被顺带提一句，点开看不出为什么红。
# 这类只认标题前 30 字；普通新闻认前 40 字。纯代码命中一律不算（长文里 6 位数字容易撞）。
FLAG_AGG_RE = re.compile(
    r"^\s*[【\[]?\s*(?:财联社\s*\d+\s*月\s*\d+\s*日\s*)?"
    r"(?:新闻精选|早间新闻|晚间新闻|午间新闻|收评|午评|盘前|盘中|收盘|投资日历|"
    r"涨停分析|跌停分析|竞价看龙头|公告速递|业绩汇总|早知道|复盘|异动|快照)"
)


def _flag_lead(text: str, n: int) -> str:
    """取标题的“主位区”：去掉【】和「财联社X月X日」前缀后的前 n 个字。"""
    t = re.sub(r"[【】\[\]]", "", (text or "").strip())
    t = re.sub(r"^财联社\s*\d+\s*月\s*\d+\s*日\s*", "", t)
    return t[:n]


def flag_match(title: str, code: str, name: str) -> bool:
    """这条标题算不算这只股的消息：名字要出现在主位区，光有代码不算。"""
    t = (title or "").strip()
    if len(t) < 4:
        return False
    lead = _flag_lead(t, 30 if FLAG_AGG_RE.match(t) else 40)
    hay = [lead, lead.translate(_FULL2HALF)]
    words = {k for k in flag_keywords(code, name) if not k.isdigit()}
    return any(w and any(w in h for h in hay) for w in words)


def stock_codes_in(text: str) -> list[str]:
    """文本里命中的持仓/关注股代码（按主位规则，汇编类只认开头）。"""
    t = (text or "").strip()
    if len(t) < 4:
        return []
    with conn() as c:
        rows = c.execute("SELECT code,name FROM stocks WHERE user_id=? ORDER BY sort",
                         (uid(),)).fetchall()
    return [r["code"] for r in rows if flag_match(t, r["code"], r["name"])]


def flag_push(items: list[dict]) -> int:
    """写入红标。items 每项：code/title/kind/source/url/published_at。按 (代码,标题) 去重，只收持仓/关注里的股。"""
    ts = now_bj()
    n = 0
    items = [it for it in (items or []) if isinstance(it, dict)]
    if not items:
        return 0
    with _lock, conn() as c:
        names = {r["code"]: (r["name"] or "") for r in
                 c.execute("SELECT code,name FROM stocks WHERE user_id=?", (uid(),))}
        tomb = {(r["code"], r["title"]) for r in
                c.execute("SELECT code,title FROM stock_flag_tomb WHERE user_id=?", (uid(),))}
        for it in items:
            code = str(it.get("code") or "").strip()
            title = re.sub(r"\s+", " ", str(it.get("title") or "")).strip()
            if code not in names or len(title) < (1 if it.get("kind") == "note" else 6):
                continue
            if (code, title[:300]) in tomb:
                continue
            # read=True：直接落成已读（笔记关联个股就是这种，挂在个股消息里但不标红）
            cur = c.execute(
                "INSERT OR IGNORE INTO stock_flags(code,name,title,kind,source,url,published_at,created_at,read_at,ref,user_id)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (code, names[code], title[:300], (str(it.get("kind") or "news"))[:16],
                 (str(it.get("source") or ""))[:40], (str(it.get("url") or ""))[:400],
                 (str(it.get("published_at") or ts))[:19], ts,
                 ts if it.get("read") else None, (str(it.get("ref") or ""))[:64], uid()),
            )
            n += cur.rowcount
        for code in {str(it.get("code") or "").strip() for it in items}:
            ids = [r["id"] for r in c.execute(
                "SELECT id FROM stock_flags WHERE code=? AND read_at IS NULL AND user_id=?"
                " ORDER BY id DESC", (code, uid())
            ).fetchall()]
            for fid in ids[FLAG_MAX_UNREAD:]:
                c.execute("UPDATE stock_flags SET read_at=? WHERE id=? AND user_id=?",
                          (ts, fid, uid()))
        cutoff = (datetime.now(BJ) - timedelta(days=FLAG_KEEP_DAYS)).strftime("%Y-%m-%d %H:%M:%S")
        # 笔记关联是对个股的长期标注，不随红标一起过期
        c.execute("DELETE FROM stock_flags WHERE created_at < ? AND kind != 'note' AND user_id=?",
                  (cutoff, uid()))
    return n


def flag_scan(text: str, source: str = "", kind: str = "news", published_at: str | None = None,
              title: str | None = None, url: str = "") -> int:
    """把一段新闻/公告文本匹配到个股并写红标；title 只作展示，匹配用全文。"""
    body = text or ""
    codes = stock_codes_in(body)
    if not codes:
        return 0
    shown = (title or body).strip()
    return flag_push([
        {"code": code, "title": shown, "kind": kind, "source": source,
         "url": url, "published_at": published_at} for code in codes
    ])


def sync_live_news(hours: int = 2) -> int:
    """把近 N 小时（默认 2h）的实时新闻匹配到持仓/关注股，写进 stock_live_news。

    个股详情页的「公司 · 消息」只读这张表：不再回查笔记 / 日报 / 历史新闻，
    就是「最近两小时、跟这只股有关的实时快讯」。后台每小时按用户扇出刷一次。
    表按 user_id 隔离：清理只清本人的行，不能把其他用户的匹配结果抹掉；
    本轮没股票/没新闻时也要把本人的过期行清掉，不能早返回留着旧红标。
    """
    try:
        h = max(1, int(hours or 2))
    except (TypeError, ValueError):
        h = 2
    since = (datetime.now(BJ) - timedelta(hours=h)).strftime("%Y-%m-%d %H:%M:%S")
    with conn() as c:
        stocks = [(r["code"], r["name"] or "") for r in
                  c.execute("SELECT code,name FROM stocks WHERE user_id=?", (uid(),))]
        rows = c.execute(
            "SELECT id,title,published_at,created_at FROM news"
            f" WHERE source='live' AND COALESCE(NULLIF(published_at,''),created_at) >= ?"
            f" AND {_tomb_where()}",
            (since, uid()),
        ).fetchall()
    ts = now_bj()
    added = 0
    with _lock, conn() as c:
        for r in rows:
            title = (r["title"] or "").strip()
            if len(title) < 4:
                continue
            pub = (r["published_at"] or r["created_at"] or "")[:16]
            for code, name in stocks:
                # 主位规则：汇编类只认标题开头，纯代码命中不算（见 flag_match）
                if not flag_match(title, code, name):
                    continue
                added += c.execute(
                    "INSERT OR IGNORE INTO stock_live_news(code,name,news_id,title,published_at,created_at,user_id)"
                    " VALUES(?,?,?,?,?,?,?)",
                    (code, name, int(r["id"]), title[:300], pub, ts, uid()),
                ).rowcount
        # 页面只需要近 2h；留 1 天方便跨小时回看和排查（只清本人的）
        cutoff = (datetime.now(BJ) - timedelta(days=1)).strftime("%Y-%m-%d %H:%M")
        c.execute("DELETE FROM stock_live_news WHERE published_at < ? AND user_id=?",
                  (cutoff, uid()))
        # 匹配规则改过之后，把不合规的旧行和已不在持仓/关注里的股清掉（只清本人的）
        valid = {code for code, _ in stocks}
        for old in c.execute(
                "SELECT id,code,name,title FROM stock_live_news WHERE user_id=?",
                (uid(),)).fetchall():
            if old["code"] not in valid or not flag_match(old["title"] or "", old["code"], old["name"]):
                c.execute("DELETE FROM stock_live_news WHERE id=? AND user_id=?",
                          (old["id"], uid()))
    if not stocks or not rows:
        return added
    # 每小时这一轮同时上红标（用户要求：个股每小时检索一次，有相关消息就标红）
    # 以 stock_live_news 里近 N 小时的命中为准，保证「个股消息有几条，名字就红」
    try:
        with conn() as c:
            pairs = c.execute(
                "SELECT code,title,published_at FROM stock_live_news"
                " WHERE published_at >= ? AND user_id=?",
                (since[:16], uid()),
            ).fetchall()
        flag_push([{"code": r["code"], "title": r["title"], "kind": "news",
                    "source": "实时新闻", "published_at": r["published_at"]} for r in pairs])
    except Exception as e:  # 红标失败不影响个股消息
        log.warning("flag push from live news failed: %s", e)
    return added

def list_live_news(code: str, hours: int = 2, limit: int = 20) -> list[dict]:
    """个股详情「公司 · 消息」：只返回近 N 小时的实时新闻（不含笔记/日报/公告）。"""
    h = max(1, int(hours or 2))
    since = (datetime.now(BJ) - timedelta(hours=h)).strftime("%Y-%m-%d %H:%M")
    with conn() as c:
        rows = c.execute(
            "SELECT sln.news_id AS news_id, sln.title AS title,"
            " sln.published_at AS published_at FROM stock_live_news sln"
            " JOIN news n ON n.id=sln.news_id AND n.deleted_at IS NULL"
            " WHERE sln.code=? AND sln.published_at >= ? AND sln.user_id=?"
            " ORDER BY sln.published_at DESC, sln.news_id DESC LIMIT ?",
            (str(code), since, uid(), max(1, min(int(limit or 20), 50))),
        ).fetchall()
    return [{"id": r["news_id"], "title": r["title"], "published_at": r["published_at"],
             "kind": "news", "source": "实时新闻"} for r in rows]


def search_live_recent(terms: list[str], hours: int = 24, limit: int = 20) -> list[dict]:
    """在近 N 小时实时新闻标题里匹配一组关键词（ETF 名称 + 前十大成分股名）。

    ETF 详情「最新新闻」用：不依赖 stock_live_news（未关注的 ETF 没有后台扫描），
    直接扫新闻库，返回命中的标题和命中的词。
    """
    cleaned = []
    for t in terms or []:
        t = str(t or "").strip()
        if len(t) >= 2 and t not in cleaned:
            cleaned.append(t)
    if not cleaned:
        return []
    h = max(1, min(int(hours or 24), 72))
    since = (datetime.now(BJ) - timedelta(hours=h)).strftime("%Y-%m-%d %H:%M")
    with conn() as c:
        rows = c.execute(
            "SELECT id,title,published_at FROM news WHERE source='live' AND deleted_at IS NULL"
            " AND published_at>=?"
            " ORDER BY published_at DESC, id DESC LIMIT 3000",
            (since,),
        ).fetchall()
    out, seen = [], set()
    cap = max(1, min(int(limit or 20), 50))
    for r in rows:
        title = r["title"] or ""
        hit = next((t for t in cleaned if t in title), "")
        if not hit:
            continue
        key = (title, r["published_at"])
        if key in seen:
            continue
        seen.add(key)
        out.append({"id": r["id"], "title": title, "published_at": r["published_at"],
                    "kind": "news", "source": "实时新闻", "match": hit})
        if len(out) >= cap:
            break
    return out


def list_flags(code: str | None = None, unread_only: bool = True, limit: int = 200) -> list[dict]:
    sql = "SELECT * FROM stock_flags WHERE user_id=?"
    args: list = [uid()]
    if code:
        sql += " AND code=?"
        args.append(str(code))
    if unread_only:
        sql += " AND read_at IS NULL"
    sql += " ORDER BY COALESCE(NULLIF(published_at,''), created_at) DESC, id DESC LIMIT ?"
    args.append(int(limit))
    with conn() as c:
        return [dict(r) for r in c.execute(sql, args).fetchall()]


def get_flag(fid: int) -> dict | None:
    with conn() as c:
        r = c.execute("SELECT * FROM stock_flags WHERE id=? AND user_id=?",
                      (int(fid), uid())).fetchone()
    return dict(r) if r else None


def delete_flag(fid: int) -> bool:
    """删除一条个股消息红标，并写墓碑，防止定时任务下次又扫回来。"""
    with _lock, conn() as c:
        r = c.execute("SELECT * FROM stock_flags WHERE id=? AND user_id=?",
                      (int(fid), uid())).fetchone()
        if not r:
            return False
        c.execute("DELETE FROM stock_flags WHERE id=? AND user_id=?", (int(fid), uid()))
        c.execute(
            "INSERT OR REPLACE INTO stock_flag_tomb(code,title,del_at,user_id) VALUES(?,?,?,?)",
            (r["code"], r["title"], now_bj(), uid()),
        )
        cutoff = (datetime.now(BJ) - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S")
        c.execute("DELETE FROM stock_flag_tomb WHERE del_at < ? AND user_id=?", (cutoff, uid()))
        return True


def note_content_by_ref(ref: str) -> str:
    """笔记关联产生的红标：用 ref=note:<id> 取回完整正文。"""
    m = re.match(r"note:(\d+)$", (ref or "").strip())
    if not m:
        return ""
    with conn() as c:
        r = c.execute("SELECT content FROM notes WHERE id=? AND user_id=?",
                      (int(m.group(1)), uid())).fetchone()
    return (r["content"] or "").strip() if r else ""


def live_news_by_prefix(prefix: str) -> dict | None:
    """实时新闻红标的标题被截到 300 字，用它反查新闻库里的完整正文。"""
    p = re.sub(r"\s+", " ", (prefix or "")).strip()
    if len(p) < 10:
        return None
    like = p.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    with conn() as c:
        r = c.execute(
            "SELECT title, published_at, category FROM news"
            " WHERE source='live' AND deleted_at IS NULL AND title LIKE ? ESCAPE '\\'"
            " ORDER BY id DESC LIMIT 1",
            (like,),
        ).fetchone()
    return dict(r) if r else None


def flag_summary(hours: int = FLAG_RED_HOURS) -> dict:
    """未读红标汇总：{代码: {n, name, title(最新一条), last, kind}}，给 /board 用。

    只统计最近 hours 小时（默认 24h）的未读红标——和个股「最新新闻」同一个窗口，
    避免出现“最新新闻空的、名字还红着”。更早的红标仍留在库里，方便个股页回看。
    """
    since = (datetime.now(BJ) - timedelta(hours=max(1, int(hours or FLAG_RED_HOURS)))).strftime("%Y-%m-%d %H:%M")
    out: dict[str, dict] = {}
    with conn() as c:
        rows = c.execute(
            "SELECT code,name,title,kind,published_at,created_at FROM stock_flags"
            " WHERE read_at IS NULL AND user_id=? AND COALESCE(NULLIF(published_at,''), created_at) >= ?"
            " ORDER BY COALESCE(NULLIF(published_at,''), created_at) DESC, id DESC",
            (uid(), since),
        ).fetchall()
    for r in rows:
        d = out.setdefault(r["code"], {"n": 0, "name": r["name"] or "", "title": "", "last": "", "kind": r["kind"]})
        d["n"] += 1
        if not d["title"]:
            d["title"] = r["title"]
            d["last"] = r["published_at"] or r["created_at"]
    return out


def flag_scan_note(nid: int, content: str, stock_code: str | None = None,
                   created_at: str | None = None) -> int:
    """笔记只在「显式关联了个股」时，在那只股的消息列表里挂一条「笔记」。

    - 不再按正文关键词自动匹配个股（持仓/关注只吃新闻库 + 三次定时任务的报告）；
    - 写入即已读 read_at，所以不会标红、不计入 📰 未读数；
    - ref=note:<id>，改笔记/删笔记时先按 ref 清掉旧的重建。
    """
    code = str(stock_code or "").strip()
    if not code:
        return 0
    text = re.sub(r"\s+", " ", (content or "")).strip()
    if not text:
        return 0
    return flag_push([{
        "code": code, "title": text[:160], "kind": "note", "source": "笔记",
        "published_at": (created_at or now_bj())[:16], "ref": f"note:{nid}", "read": True,
    }])


def flag_clear_ref(ref: str) -> int:
    with _lock, conn() as c:
        return c.execute("DELETE FROM stock_flags WHERE ref=? AND user_id=?",
                         (str(ref), uid())).rowcount


def flag_mark_read(codes: list | None = None, ids: list | None = None) -> int:
    """标已读（颜色恢复）；按代码或按条目 id。"""
    ts = now_bj()
    n = 0
    with _lock, conn() as c:
        for code in codes or []:
            n += c.execute("UPDATE stock_flags SET read_at=? WHERE code=? AND read_at IS NULL"
                           " AND user_id=?", (ts, str(code), uid())).rowcount
        for fid in ids or []:
            try:
                fid = int(fid)
            except (TypeError, ValueError):
                continue
            n += c.execute("UPDATE stock_flags SET read_at=? WHERE id=? AND read_at IS NULL"
                           " AND user_id=?", (ts, fid, uid())).rowcount
    return n


