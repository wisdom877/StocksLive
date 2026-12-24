"""共享 Web 基础层（批次4架构拆分：由 app.py 等价搬移，行为不变）。

常量/路径、旧签名 cookie 与 appkey 兼容策略、鉴权依赖（require_auth/
require_app/require_admin/current_uid）、payload 类型校验与 ETag 响应。
app.py 与 routers/* 都从这里取共享依赖，避免路由模块反向 import app 造成循环。
注意：SECRET/SALT/PASS_HASH/APP_KEY 的唯一真源在本模块，改密轮换也在这里；
外部需要现值时读 webcore.SALT 等，不要 from-import 拷贝（会拿到旧值）。
"""
from __future__ import annotations

import fcntl
import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time
import urllib.parse
from pathlib import Path

from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse

import authmu


BASE = Path(__file__).resolve().parent
# 版本号唯一真源：stock-site/VERSION。发布时只改那一个文件，health 与部署打印都读它。
VERSION = ((BASE / "VERSION").read_text(encoding="utf-8").strip()
           if (BASE / "VERSION").exists() else "")
DATA = BASE / "data"
# A-41: import 期就要写 secret/auth.json/appkey，全新部署 data/ 不存在会直接崩；先建目录。
DATA.mkdir(parents=True, exist_ok=True)
STATIC = BASE / "static"
# 网页端登录会话有效期：90 天。以前 24 小时，网页端每天都要重输一次口令；
# 会话在 sessions 表里可单点撤销、改密即全撤，拉长窗口不会削弱撤销能力。
SESSION_TTL = 90 * 24 * 3600
TOKEN_TTL = 30 * 24 * 3600
APP_TTL = 365 * 24 * 3600
FEED_LIVE_LIMIT = 30   # 首屏 30 条就够读一屏半，更多走 /api/v1/live 分页，别让首屏背 60 条

# 首次启动（data/auth.json 不存在）时的初始密码：环境变量优先，否则随机生成并打日志，
# 不再内置任何固定密码（原主人设置的密码已从代码中彻底移除）
DEFAULT_PASSWORD = os.environ.get("STOCK_SITE_PASSWORD", "")
log = logging.getLogger("stock-site")
if not log.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    log.addHandler(_handler)
    log.setLevel(logging.INFO)
    log.propagate = False


class FileRLock:
    """threading.RLock + fcntl.flock 的跨进程可重入锁（批次4 多 worker 改造）。

    接口与 threading.RLock 相同（with/acquire/release），同线程可嵌套；
    最外层 acquire 时对锁文件加 flock，release 到 0 时释放。单 worker 时
    行为与普通 RLock 一致（只是多一次 flock）；多 worker 时 daily/hr/
    kline-run/music 等文件读-改-写跨进程串行化，防丢更新与 tmp 互踩。
    锁文件只作锁用，不存数据；进程崩溃时 flock 由内核自动释放。
    """

    def __init__(self, path):
        self._path = Path(path)
        self._rlock = threading.RLock()
        self._fd = None
        self._depth = 0

    def acquire(self):
        self._rlock.acquire()
        try:
            if self._depth == 0:
                self._path.parent.mkdir(parents=True, exist_ok=True)
                fd = os.open(self._path, os.O_CREAT | os.O_RDWR | os.O_CLOEXEC, 0o600)
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX)
                except BaseException:
                    os.close(fd)
                    raise
                self._fd = fd
            self._depth += 1
        except BaseException:
            self._rlock.release()
            raise
        return True

    def release(self):
        if self._depth <= 0:
            raise RuntimeError("FileRLock released too many times")
        self._depth -= 1
        if self._depth == 0 and self._fd is not None:
            fd, self._fd = self._fd, None
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            finally:
                os.close(fd)
        self._rlock.release()

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, *exc):
        self.release()
        return False


def _load_secret() -> bytes:
    p = DATA / "secret"
    if not p.exists():
        p.write_bytes(secrets.token_bytes(32))
        p.chmod(0o600)
    return p.read_bytes()


def _load_hash() -> tuple[bytes, bytes]:
    p = DATA / "auth.json"
    if not p.exists():
        pw = DEFAULT_PASSWORD or secrets.token_urlsafe(12)
        salt = secrets.token_bytes(16)
        h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 200_000)
        p.write_text(json.dumps({"salt": salt.hex(), "hash": h.hex()}))
        p.chmod(0o600)
        log.warning("初始化登录密码：%s（请登录后自行保管）", pw)
    d = json.loads(p.read_text())
    return bytes.fromhex(d["salt"]), bytes.fromhex(d["hash"])


def _load_appkey() -> str:
    """APK 内嵌的长期访问密钥：?k=<key> 直接换 365 天 cookie，不需要输密码。"""
    p = DATA / "appkey"
    if not p.exists():
        p.write_text(secrets.token_urlsafe(24))
        p.chmod(0o600)
    return p.read_text().strip()


SECRET = _load_secret()
SALT, PASS_HASH = _load_hash()
APP_KEY = _load_appkey()

# ---- 多 worker：密钥/口令文件被另一进程轮换后，本进程按 mtime 热重载 ----
# 单 worker 时文件只会被自己改（save_password/_rotate_secret），重载读回同值无副作用；
# 多 worker 时改密 worker 轮换 SECRET 后，另一 worker 下一次校验即读到新值，
# 旧签名 cookie 在所有 worker 上同时失效（保持 A-11 语义）。
_reload_lock = threading.Lock()
_file_mtimes: dict[str, int] = {}


def _stat_mtime(p: Path) -> int:
    try:
        return p.stat().st_mtime_ns
    except OSError:
        return 0


for _n in ("secret", "auth.json", "appkey"):
    _file_mtimes[_n] = _stat_mtime(DATA / _n)
del _n


def _maybe_reload() -> None:
    """secret/auth.json/appkey 的 mtime 变了就重读；读到半成品（长度不对/
    解析失败）时保留旧值且不更新 mtime，下次校验再重试。"""
    global SECRET, SALT, PASS_HASH, APP_KEY
    changed = [n for n in ("secret", "auth.json", "appkey")
               if _stat_mtime(DATA / n) != _file_mtimes.get(n, 0)]
    if not changed:
        return
    with _reload_lock:
        for name in changed:
            p = DATA / name
            mtime = _stat_mtime(p)
            if mtime == _file_mtimes.get(name, 0):
                continue
            try:
                if name == "secret":
                    v = p.read_bytes()
                    if len(v) != 32:
                        continue
                    SECRET = v
                elif name == "auth.json":
                    d = json.loads(p.read_text())
                    salt, h = bytes.fromhex(d["salt"]), bytes.fromhex(d["hash"])
                    if not salt or not h:
                        continue
                    SALT, PASS_HASH = salt, h
                else:
                    v = p.read_text().strip()
                    if not v:
                        continue
                    APP_KEY = v
            except Exception:
                continue
            _file_mtimes[name] = mtime
            log.info("webcore 已热重载 %s（多 worker 密钥同步）", name)



# ---------------- 旧 appkey 兼容期策略 ----------------
# 默认开启（兼容已装 APK / 快捷指令 / 本机脚本）；关闭方法任选其一：
#   1) 环境变量 STOCK_SITE_APPKEY_COMPAT=0（或 off/false/no），重启进程生效；
#   2) 写 data/appkey-compat.json：{"enabled": false}，每次请求现读、无需重启。
# 关闭后 appkey（X-App-Key / ?k= / 首页 ?k= 换 cookie）不再映射 owner；
# 已换出的旧签名 cookie 不受此开关影响（改 owner 密码轮换 SECRET 可使其失效），
# 设备配对 token / mu. 会话 / hr 作用域令牌也不受影响。
# 兼容期内 appkey 身份只读降级：写操作默认 403，仅白名单脚本路径放行
# （逐个核查现有调用：notify.py 只 GET price-alerts/check；flag_push/flags_sync
# 直连 store 不走 HTTP，但 POST /flags 是既有脚本推送口；hr 是快捷指令旧链接）。
_APPKEY_WRITE_WHITELIST = {
    ("POST", "/api/v1/hr"),                 # 快捷指令心率推送（旧链接）
    ("POST", "/api/v1/flags"),              # 定时任务推送个股红标
    ("GET", "/api/v1/price-alerts/check"),  # notify.py 每分钟自检（GET 有副作用）
    ("POST", "/api/v1/price-alerts/check"),
    ("POST", "/api/v1/devices/redeem"),     # 公开配对兑换，不依赖 appkey 身份
}


def appkey_compat_enabled() -> bool:
    """旧 appkey 是否仍映射 owner。环境变量优先，其次 data/appkey-compat.json，默认开。"""
    env = os.environ.get("STOCK_SITE_APPKEY_COMPAT")
    if env is not None and env.strip() != "":
        return env.strip().lower() not in ("0", "off", "false", "no")
    try:
        d = json.loads((DATA / "appkey-compat.json").read_text(encoding="utf-8"))
    except Exception:
        return True
    if isinstance(d, bool):
        return d
    if isinstance(d, dict):
        for k in ("enabled", "appkey_compat", "compat"):
            if k in d:
                return bool(d[k])
    return True


def _appkey_hit(request: Request) -> bool:
    """请求是否带对了旧 appkey 且兼容期未关（X-App-Key 头或 ?k=）。"""
    if not appkey_compat_enabled():
        return False
    k = (request.headers.get("x-app-key") or request.query_params.get("k") or "").strip()
    if k:
        _maybe_reload()
    return bool(k) and hmac.compare_digest(k, APP_KEY)


def _api_path(request: Request) -> str:
    """归一化 API 路径：去掉 nginx /stocks 前缀，返回 /api/v1/...（非 API 返回原路径）。"""
    path = request.url.path
    i = path.find("/api/v1/")
    return path[i:] if i >= 0 else path


def _cross_site(request: Request) -> bool:
    """A-33: 判断请求是否跨站发起（Origin / Referer 主机与 Host 不一致，
    或 Sec-Fetch-Site: cross-site）。无这些头（脚本/快捷指令）视为非跨站。"""
    if (request.headers.get("sec-fetch-site") or "").strip().lower() == "cross-site":
        return True
    hosts = {(request.headers.get("host") or "").strip().lower(),
             (request.headers.get("x-forwarded-host") or "").split(",")[0].strip().lower()}
    hosts.discard("")
    for hdr in ("origin", "referer"):
        v = (request.headers.get(hdr) or "").strip()
        if not v:
            continue
        try:
            netloc = urllib.parse.urlparse(v).netloc.lower()
        except ValueError:
            return True
        if netloc and hosts and netloc not in hosts:
            return True
    return False


def _get_side_effect(request: Request) -> bool:
    """A-33: 有副作用的 GET（写数据/发凭据/触发检查）跨站一律拒绝，防图片类 CSRF。
    hr GET 带 bpm 是写采样；hr/link 是发令牌；price-alerts/check 会触发提醒；
    首页 ?k= 会下发 cookie。正常前端同源、脚本无 Origin/Referer，不受影响。
    hr GET 带令牌时同样走这里：令牌对了也不许跨站页面借浏览器发请求。"""
    if request.method.upper() != "GET":
        return False
    api = _api_path(request)
    if api == "/api/v1/hr" and request.query_params.get("bpm") is not None:
        return True
    if api in ("/api/v1/hr/link", "/api/v1/price-alerts/check"):
        return True
    if request.url.path in ("/", "/stocks", "/stocks/") and request.query_params.get("k"):
        return True
    return False


def check_password(pw: str) -> bool:
    _maybe_reload()
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), SALT, 200_000)
    return hmac.compare_digest(h, PASS_HASH)


def _rotate_secret() -> None:
    """A-11: 轮换旧签名密钥 data/secret，使全部旧版签名 cookie / Bearer 立即失效。

    新版 mu. 会话不依赖 SECRET，不受影响（改密流程随后会另发新会话；
    authmu.set_password 本身也会撤销旧 mu. 会话）。代价：APK 用 appkey
    换来的 365 天旧 cookie 也会失效，需重新走 appkey 换 cookie 或配对登录。"""
    global SECRET
    SECRET = secrets.token_bytes(32)
    p = DATA / "secret"
    p.write_bytes(SECRET)
    p.chmod(0o600)


def save_password(pw: str) -> None:
    """改 owner 密码：写 data/auth.json 并轮换 SECRET（A-11）。旧版签名 cookie / Bearer 随之全部失效，不再出现改了密码旧 cookie 还能用一年；新版 mu. 会话由调用方在改密后重新下发。"""
    global SALT, PASS_HASH
    salt = secrets.token_bytes(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 200_000)
    p = DATA / "auth.json"
    p.write_text(json.dumps({"salt": salt.hex(), "hash": h.hex()}))
    p.chmod(0o600)
    SALT, PASS_HASH = salt, h
    _rotate_secret()


def _sign(exp: int) -> str:
    _maybe_reload()
    msg = str(exp).encode()
    return f"{exp}.{hmac.new(SECRET, msg, hashlib.sha256).hexdigest()}"


def _verify(val: str | None) -> bool:
    if not val or "." not in val:
        return False
    exp_s, sig = val.rsplit(".", 1)
    try:
        exp = int(exp_s)
    except ValueError:
        return False
    if exp < time.time():
        return False
    _maybe_reload()
    return hmac.compare_digest(sig, hmac.new(SECRET, exp_s.encode(), hashlib.sha256).hexdigest())


def is_authed(request: Request) -> bool:
    """cookie / Bearer token / X-App-Key 三种都认。

    以前只有 require_app 认 X-App-Key，于是同一个 key 打 health 能过、打 quotes 就 401，
    脚本要记两套写法。这里统一收口。

    多用户会话 mu.<token> 由中间件解析后写进 request.state.uid，这里必须认它；
    否则新登录会话会被下面 100 多个 require_auth 路由一律拒成 401。
    """
    if getattr(request.state, "uid", None):
        return True
    if _verify(request.cookies.get(COOKIE_NAME)):
        return True
    if _appkey_hit(request):
        return True
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer ") and _verify(auth[7:].strip()):
        return True
    return False


def require_auth(request: Request) -> None:
    if not is_authed(request):
        raise HTTPException(status_code=401, detail="未登录")


def require_app(request: Request) -> None:
    """本机脚本 / 定时任务用：登录会话、设备 token、旧 cookie，或兼容期内的
    旧 appkey（X-App-Key / ?k=，只读降级见中间件）任一通过。"""
    if getattr(request.state, "uid", None):
        return
    if _appkey_hit(request):
        return
    require_auth(request)


# ---- A-27: payload 类型校验 helpers（非法类型回 400，不再冒泡成 500）----
def _req_str(payload: dict, key: str, default: str = "") -> str:
    """取字符串字段：缺失/None 用 default，非字符串（如 int/list）直接 400。"""
    v = payload.get(key, default)
    if v is None:
        return default
    if not isinstance(v, str):
        raise HTTPException(status_code=400, detail=f"{key} 需为字符串")
    return v


def _opt_int(v, key: str, default=None):
    """取整数字段：None/空串用 default，数字字符串可接受，其余非法类型 400。"""
    if v is None or v == "":
        return default
    if isinstance(v, bool):
        return int(v)
    if isinstance(v, float) and not v.is_integer():
        raise HTTPException(status_code=400, detail=f"{key} 需为整数")
    try:
        return int(v)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{key} 需为整数")


def _id_list(v, key: str = "ids") -> list[int]:
    """取 id 数组：必须是 list（字符串会被逐字迭代误标，明确拒绝），元素须为整数。"""
    if v is None:
        return []
    if not isinstance(v, list):
        raise HTTPException(status_code=400, detail=f"{key} 需为数组")
    if len(v) > 500:
        raise HTTPException(status_code=400, detail=f"{key} 一次最多 500 项")
    return [_opt_int(x, key) for x in v]


def _etag_response(request: Request, payload: dict, hash_payload: dict | None = None) -> Response:
    """带 ETag 的 JSON 响应：内容没变返回 304，省隧道流量。

    hash_payload 用于排除 server_time 这类每次都变、但客户端并不依赖的字段，
    否则 ETag 每秒都不同，永远命中不了 304。
    """
    stable = payload if hash_payload is None else hash_payload
    etag = '"' + hashlib.sha1(
        json.dumps(stable, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest() + '"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    inm = request.headers.get("if-none-match", "")
    if inm and any(v.strip().removeprefix("W/") == etag for v in inm.split(",")):
        return Response(status_code=304, headers=headers)
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return Response(content=body, media_type="application/json", headers=headers)



# ---------------- auth ----------------
COOKIE_NAME = "sk"
COOKIE_PATH = "/stocks"


def _cookie_response(payload: dict, ttl: int) -> JSONResponse:
    """旧版签名 cookie（兼容保留）：只在内部老流程用到。"""
    exp = int(time.time()) + ttl
    r = JSONResponse(dict(payload, ok=True, expires_at=exp))
    r.set_cookie(COOKIE_NAME, _sign(exp), max_age=ttl, httponly=True, samesite="lax", path=COOKIE_PATH)
    return r


def _session_response(uid: str, request: Request, ttl: int = SESSION_TTL,
                      payload: dict | None = None) -> JSONResponse:
    """新版会话：服务端 sessions 表 + cookie 值 mu.<token>，可单点撤销。"""
    ip = request.client.host if request.client else None
    ua = request.headers.get("user-agent")
    token, exp = authmu.issue_session(uid, ip, ua, ttl)
    body = dict(payload or {})
    body.update(ok=True, uid=uid, username=authmu.username_of(uid), expires_at=exp,
                must_change=authmu.must_change(uid), perms=authmu.perms(uid))
    r = JSONResponse(body)
    r.set_cookie(COOKIE_NAME, "mu." + token, max_age=ttl, httponly=True, samesite="lax", path=COOKIE_PATH)
    return r


def _raw_token(request: Request) -> str | None:
    v = request.cookies.get(COOKIE_NAME) or ""
    if v.startswith("mu."):
        return v[3:]
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        t = auth[7:].strip()
        if t.startswith("mu."):
            return t[3:]
    return None


def current_uid(request: Request) -> str:
    uid = getattr(request.state, "uid", None)
    if not uid:
        raise HTTPException(status_code=401, detail="未登录")
    return uid


def require_admin(request: Request) -> None:
    uid = current_uid(request)
    if authmu.role_of(uid) != "admin":
        raise HTTPException(status_code=403, detail="需要管理员")


# 页面级权限：行情页与新闻页按账号开放。只拦「纯展示/取数」入口，
# 自选、标签、搜索、日历、工作这些共用输入不拦，避免把工作页一起卡死。
_QUOTE_PREFIX = ("/api/v1/quotes", "/api/v1/board", "/api/v1/market", "/api/v1/quote/",
                 "/api/v1/kline", "/api/v1/rank", "/api/v1/heat", "/api/v1/trend",
                 "/api/v1/global-markets", "/api/v1/dashboard", "/api/v1/watch/",
                 "/api/v1/price-alerts", "/api/v1/chip/", "/api/v1/fundflow/",
                 "/api/v1/profile/", "/api/v1/etf/", "/api/v1/fund/", "/api/v1/funds",
                 "/api/v1/keylevels")
_NEWS_PREFIX = ("/api/v1/news", "/api/v1/feed", "/api/v1/hot")


def _need_perm(path: str) -> str | None:
    """该请求属于哪个页面权限；None 表示不受页面权限限制。"""
    if path.endswith("/live-news") or "/etf/news/" in path or path.endswith("/news"):
        return "news"
    for pre in _NEWS_PREFIX:
        if path.startswith(pre):
            return "news"
    for pre in _QUOTE_PREFIX:
        if path.startswith(pre):
            return "quotes"
    return None


def _device_token(request: Request) -> str | None:
    """设备 token：Authorization: Bearer dt.xxx 或 X-Device-Token 头。"""
    v = (request.headers.get("x-device-token") or "").strip()
    if v:
        return v
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        t = auth[7:].strip()
        if t.startswith("dt."):
            return t
    return None

