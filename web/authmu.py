"""多用户身份层（M1）：users / sessions / 失败锁定 / 审计。

设计要点：
- 与旧单口令完全兼容：老用户＝u0001(owner)，旧 password 与 appkey 继续可用；
- 会话令牌独立于旧 HMAC cookie：cookie 值写成 ``mu.<token>``，服务端可撤销；
- 失败锁定按 username 计数（10 分钟 5 次 → 锁 15 分钟），锁定期间一律拒绝；
- 审计只记动作与结果，不记明文口令。
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from datetime import datetime, timedelta, timezone

import store

BJ = timezone(timedelta(hours=8))
OWNER_UID = "u0001"
SESSION_TTL = 30 * 86400
FAIL_WINDOW = 600
FAIL_MAX = 5
LOCK_SECONDS = 900

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0,
  perm_quotes INTEGER NOT NULL DEFAULT 1,
  perm_news INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions(uid);
CREATE TABLE IF NOT EXISTS auth_fail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_fail_user ON auth_fail(username, ts);
CREATE TABLE IF NOT EXISTS ai_keys (
  uid TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  model TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  uid TEXT,
  username TEXT,
  action TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ip TEXT,
  ua TEXT,
  detail TEXT
);
"""


def _now() -> str:
    return datetime.now(BJ).strftime("%Y-%m-%d %H:%M:%S")


def _hash(pw: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt_hex), 200_000).hex()


def init() -> None:
    with store.conn() as c:
        c.executescript(SCHEMA)
        have = {r["name"] for r in c.execute("PRAGMA table_info(users)").fetchall()}
        for col in ("perm_quotes", "perm_news"):
            if col not in have:
                c.execute(f"ALTER TABLE users ADD COLUMN {col} INTEGER NOT NULL DEFAULT 1")


def audit(uid, username, action, ok, ip=None, ua=None, detail=None) -> None:
    try:
        with store.conn() as c:
            c.execute(
                "INSERT INTO auth_audit(ts,uid,username,action,ok,ip,ua,detail)"
                " VALUES(?,?,?,?,?,?,?,?)",
                (_now(), uid, username, action, 1 if ok else 0, ip, ua, detail),
            )
    except Exception:
        pass


def ensure_owner(pw_salt_hex: str, pw_hash_hex: str) -> str:
    """把旧的单口令账号登记为 u0001(owner)，只做一次；已存在则不动。"""
    with store.conn() as c:
        row = c.execute("SELECT uid FROM users WHERE uid=?", (OWNER_UID,)).fetchone()
        if row:
            return OWNER_UID
        c.execute(
            "INSERT INTO users(uid,username,phash,salt,role,active,must_change,created_at)"
            " VALUES(?,?,?,?,?,1,0,?)",
            (OWNER_UID, "owner", pw_hash_hex, pw_salt_hex, "admin", _now()),
        )
    return OWNER_UID


def create_user(username: str, password: str, role: str = "member") -> dict:
    username = (username or "").strip()
    if not username or len(username) > 32:
        raise ValueError("用户名非法")
    if len(password) < 8:
        raise ValueError("密码至少 8 位")
    salt = secrets.token_hex(16)
    uid = "u" + secrets.token_hex(4)
    with store.conn() as c:
        if c.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise ValueError("用户名已存在")
        c.execute(
            "INSERT INTO users(uid,username,phash,salt,role,active,must_change,created_at)"
            " VALUES(?,?,?,?,?,1,1,?)",
            (uid, username, _hash(password, salt), salt, role, _now()),
        )
    audit(None, username, "create_user", True, detail=f"role={role} uid={uid}")
    return {"uid": uid, "username": username, "role": role}


def active_uids() -> list[str]:
    """后台任务扇出用：所有启用中的账号，owner 排最前。"""
    with store.conn() as c:
        rows = c.execute("SELECT uid FROM users WHERE active=1 ORDER BY (uid='u0001') DESC, uid").fetchall()
    return [r["uid"] for r in rows] or [OWNER_UID]


def list_users() -> list[dict]:
    with store.conn() as c:
        rows = c.execute(
            "SELECT u.uid,u.username,u.role,u.active,u.must_change,u.perm_quotes,u.perm_news,"
            "u.created_at,u.last_login,(k.uid IS NOT NULL) AS ai_has"
            " FROM users u LEFT JOIN ai_keys k ON k.uid=u.uid"
            " ORDER BY u.uid"
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["ai_has"] = int(d.get("ai_has") or 0)
        out.append(d)
    return out


def get_user(uid: str) -> dict | None:
    with store.conn() as c:
        r = c.execute("SELECT * FROM users WHERE uid=?", (uid,)).fetchone()
    return dict(r) if r else None


def set_password(uid: str, password: str, must_change: bool = False) -> None:
    if len(password) < 8:
        raise ValueError("密码至少 8 位")
    salt = secrets.token_hex(16)
    with store.conn() as c:
        row = c.execute("SELECT username FROM users WHERE uid=?", (uid,)).fetchone()
        if not row:
            raise ValueError("用户不存在")
        c.execute("UPDATE users SET phash=?,salt=?,must_change=? WHERE uid=?",
                  (_hash(password, salt), salt, 1 if must_change else 0, uid))
        # 改密即解锁：否则被锁账号改密后 15 分钟内仍登不进
        c.execute("DELETE FROM auth_fail WHERE username=?", (row["username"],))
    revoke_user(uid)
    audit(uid, None, "set_password", True)


def _locked(username: str, ip: str | None) -> bool:
    since = int(time.time()) - FAIL_WINDOW
    with store.conn() as c:
        row = c.execute(
            "SELECT COUNT(*) FROM auth_fail WHERE username=? AND ts>=?",
            (username, since),
        ).fetchone()
        n = row[0] if row else 0
        if n < FAIL_MAX:
            return False
        last = c.execute(
            "SELECT MAX(ts) FROM auth_fail WHERE username=?", (username,)
        ).fetchone()[0]
    return last is not None and time.time() - last < LOCK_SECONDS


def _record_fail(username: str, ip: str | None) -> None:
    with store.conn() as c:
        c.execute("INSERT INTO auth_fail(username,ip,ts) VALUES(?,?,?)",
                  (username, ip, int(time.time())))
        c.execute("DELETE FROM auth_fail WHERE ts<?", (int(time.time()) - 86400,))


def _clear_fail(username: str) -> None:
    with store.conn() as c:
        c.execute("DELETE FROM auth_fail WHERE username=?", (username,))


def verify(username: str, password: str, ip: str | None = None, ua: str | None = None) -> str | None:
    """校验用户名口令；返回 uid，失败返回 None（内部已记录审计与失败计数）。"""
    username = (username or "").strip()
    if not username:
        return None
    if _locked(username, ip):
        audit(None, username, "login", False, ip, ua, "locked")
        return None
    with store.conn() as c:
        r = c.execute(
            "SELECT uid,phash,salt,active,must_change FROM users WHERE username=?",
            (username,),
        ).fetchone()
    if not r or not r["active"]:
        _record_fail(username, ip)
        audit(None, username, "login", False, ip, ua, "no_user_or_disabled")
        return None
    if not hmac.compare_digest(_hash(password, r["salt"]), r["phash"]):
        _record_fail(username, ip)
        audit(r["uid"], username, "login", False, ip, ua, "bad_password")
        return None
    _clear_fail(username)
    with store.conn() as c:
        c.execute("UPDATE users SET last_login=? WHERE uid=?", (_now(), r["uid"]))
    audit(r["uid"], username, "login", True, ip, ua)
    return r["uid"]


def issue_session(uid: str, ip: str | None = None, ua: str | None = None,
                  ttl: int = SESSION_TTL) -> tuple[str, int]:
    token = secrets.token_urlsafe(32)
    exp = int(time.time()) + ttl
    with store.conn() as c:
        c.execute(
            "INSERT INTO sessions(token,uid,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?)",
            (token, uid, _now(), exp, ip, (ua or "")[:200]),
        )
        c.execute("DELETE FROM sessions WHERE expires_at<?", (int(time.time()),))
    return token, exp


def resolve(token: str | None, ip: str | None = None) -> str | None:
    if not token:
        return None
    with store.conn() as c:
        r = c.execute(
            "SELECT uid,expires_at FROM sessions WHERE token=?", (token,)
        ).fetchone()
        if not r:
            return None
        if r["expires_at"] < int(time.time()):
            c.execute("DELETE FROM sessions WHERE token=?", (token,))
            return None
        active = c.execute("SELECT active FROM users WHERE uid=?", (r["uid"],)).fetchone()
        if not active or not active[0]:
            return None
    return r["uid"]


def revoke(token: str | None) -> None:
    if not token:
        return
    with store.conn() as c:
        c.execute("DELETE FROM sessions WHERE token=?", (token,))


def revoke_user(uid: str) -> None:
    with store.conn() as c:
        c.execute("DELETE FROM sessions WHERE uid=?", (uid,))


def sessions_of(uid: str) -> list[dict]:
    with store.conn() as c:
        rows = c.execute(
            "SELECT token,created_at,expires_at,ip,ua FROM sessions WHERE uid=?", (uid,)
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["token"] = d["token"][:8] + "…"
        out.append(d)
    return out


def username_of(uid: str) -> str | None:
    u = get_user(uid)
    return u["username"] if u else None


def role_of(uid: str) -> str | None:
    u = get_user(uid)
    return u["role"] if u else None

def set_active(uid: str, active: bool) -> dict:
    """启用/停用账号。owner 不可停用；停用同时吊销该号全部会话。"""
    u = get_user(uid)
    if not u:
        raise ValueError("用户不存在")
    if uid == OWNER_UID and not active:
        raise ValueError("不能停用主人账号")
    with store.conn() as c:
        c.execute("UPDATE users SET active=? WHERE uid=?", (1 if active else 0, uid))
    if not active:
        revoke_user(uid)
    audit(uid, u["username"], "set_active" if active else "set_inactive", True)
    return {"uid": uid, "active": 1 if active else 0}


def delete_user(uid: str) -> dict:
    """删账号：只删身份与会话，个人数据留在库里（按 uid 隔离，不会被别人看到）。"""
    u = get_user(uid)
    if not u:
        raise ValueError("用户不存在")
    if uid == OWNER_UID:
        raise ValueError("不能删除主人账号")
    revoke_user(uid)
    with store.conn() as c:
        c.execute("DELETE FROM users WHERE uid=?", (uid,))
        c.execute("DELETE FROM auth_fail WHERE username=?", (u["username"],))
    audit(uid, u["username"], "delete_user", True)
    return {"uid": uid, "deleted": True}

def must_change(uid: str) -> int:
    """该账号是否被要求首次登录改密（1/0）。"""
    with store.conn() as c:
        r = c.execute("SELECT must_change FROM users WHERE uid=?", (uid,)).fetchone()
        return int(r["must_change"] or 0) if r else 0


# ---------------- 页面权限（按账号开放行情/新闻） ----------------
PERM_KEYS = ("quotes", "news")


def perms(uid: str) -> dict:
    """该账号的页面权限。主人始终全开，避免把自己锁在门外。"""
    if uid == OWNER_UID:
        return {"quotes": 1, "news": 1}
    with store.conn() as c:
        r = c.execute("SELECT perm_quotes,perm_news FROM users WHERE uid=?", (uid,)).fetchone()
    if not r:
        return {"quotes": 1, "news": 1}
    return {"quotes": int(r["perm_quotes"] or 0), "news": int(r["perm_news"] or 0)}


def set_perm(uid: str, key: str, value: bool) -> dict:
    if key not in PERM_KEYS:
        raise ValueError("未知权限")
    u = get_user(uid)
    if not u:
        raise ValueError("用户不存在")
    if uid == OWNER_UID:
        raise ValueError("主人账号始终全部开放")
    col = "perm_quotes" if key == "quotes" else "perm_news"
    with store.conn() as c:
        c.execute(f"UPDATE users SET {col}=? WHERE uid=?", (1 if value else 0, uid))
    audit(uid, u["username"], f"perm_{key}", True, detail="1" if value else "0")
    return {"uid": uid, **perms(uid)}


# ---------------- AI Key（每个账号自己的 DeepSeek 额度） ----------------
def ai_key(uid: str) -> dict | None:
    """返回 {"key","model"}；没配过返回 None。"""
    with store.conn() as c:
        r = c.execute("SELECT key,model FROM ai_keys WHERE uid=?", (uid,)).fetchone()
    return {"key": r["key"], "model": r["model"] or ""} if r else None


def set_ai_key(uid: str, key: str, model: str | None = None) -> None:
    u = get_user(uid)
    if not u:
        raise ValueError("用户不存在")
    with store.conn() as c:
        c.execute("INSERT INTO ai_keys(uid,key,model,updated_at) VALUES(?,?,?,?)"
                  " ON CONFLICT(uid) DO UPDATE SET key=excluded.key, model=excluded.model, updated_at=excluded.updated_at",
                  (uid, key, model or "", _now()))
    audit(uid, u["username"], "ai_key_set", True, detail=(model or ""))


def clear_ai_key(uid: str) -> None:
    u = get_user(uid)
    with store.conn() as c:
        c.execute("DELETE FROM ai_keys WHERE uid=?", (uid,))
    if u:
        audit(uid, u["username"], "ai_key_clear", True)


def ai_keys_map() -> dict:
    with store.conn() as c:
        return {r["uid"]: r["model"] or "" for r in c.execute("SELECT uid,model FROM ai_keys").fetchall()}
