"""多用户身份层（M1）：users / sessions / 失败锁定 / 审计。

设计要点：
- 与旧单口令完全兼容：老用户＝u0001(owner)，旧 password 与 appkey 继续可用；
- 会话令牌独立于旧 HMAC cookie：cookie 值写成 ``mu.<token>``，服务端可撤销；
- 失败锁定按 username 计数（10 分钟 5 次 → 锁 15 分钟），锁定期间一律拒绝；
- 审计只记动作与结果，不记明文口令。

兼容改造（身份层加固）：
- sessions 只存 sha256(token)；旧明文行命中时自动升级为哈希，revoke 双兼容；
- ai_keys / user_notify.bark_key 认证加密落库（标准库 HMAC-SHA256 CTR +
  encrypt-then-MAC，密钥 data/key-encryption.key，与 app.py 的 data/secret
  签名密钥相互独立）；旧明文读时自动迁移加密；
- device_tokens（dt. 前缀、只存哈希）+ pair_codes（8 位一次性配对码）；
- hr_tokens（hr. 前缀、scope='hr'、只存哈希，默认 10 分钟，app 层可传长 ttl）；
- user_notify 每用户 Bark/ntfy 配置，状态接口只回掩码。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import secrets
import sqlite3
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

import store

log = logging.getLogger("authmu")

BJ = timezone(timedelta(hours=8))
OWNER_UID = "u0001"
SESSION_TTL = 30 * 86400
FAIL_WINDOW = 600
FAIL_MAX = 5
LOCK_SECONDS = 900
# 密钥加密主密钥文件（可 monkeypatch 做测试隔离）。注意不要与 app.py 的
# data/secret（签名密钥）同名/复用：用途隔离，一把泄露不波及另一把。
KEY_PATH = Path(__file__).resolve().parent / "data" / "key-encryption.key"
PAIR_CODE_TTL = 600
HR_TOKEN_TTL = 600
HR_TOKEN_MAX_TTL = 366 * 86400  # 兼容快捷指令长期使用（如 90 天），但不无限长
DEVICE_LAST_USED_THROTTLE = 3600  # last_used_at 最多每小时写一次
# 配对码易读字母表：去掉 0/O、1/I/L 等易混字符
_PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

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
CREATE TABLE IF NOT EXISTS device_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_device_tokens_uid ON device_tokens(uid);
CREATE TABLE IF NOT EXISTS pair_codes (
  code_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hr_tokens (
  token_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'hr',
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hr_tokens_uid ON hr_tokens(uid);
CREATE TABLE IF NOT EXISTS user_notify (
  uid TEXT PRIMARY KEY,
  bark_url TEXT,
  bark_key TEXT,
  ntfy_server TEXT,
  ntfy_topic TEXT,
  updated_at TEXT
);
"""


def _now() -> str:
    return datetime.now(BJ).strftime("%Y-%m-%d %H:%M:%S")


def _hash(pw: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt_hex), 200_000).hex()


# A-32: 不存在账号的等时哈希材料（值本身无意义，结果不参与判定）
_DUMMY_SALT = "00" * 16
_DUMMY_HASH = "00" * 32


def _token_hash(token: str) -> str:
    """令牌落库形态：sha256 hex。明文只出现在签发返回值里。"""
    return hashlib.sha256((token or "").encode()).hexdigest()


# ---------------- 密钥加密（ai_keys / bark_key） ----------------
# 无 cryptography 库，用标准库等效认证加密：
#   主密钥 32 字节存 KEY_PATH（chmod 600）；enc/mac 子密钥由 HMAC 派生；
#   HMAC-SHA256 CTR 流加密 + encrypt-then-MAC（先验 MAC 再解密）。
# 密文格式：enc:v1:<b64 nonce>:<b64 ct>:<b64 mac>
_ENC_PREFIX = "enc:v1:"


def _load_master_key() -> bytes:
    p = Path(KEY_PATH)
    try:
        data = p.read_bytes()
    except FileNotFoundError:
        data = b""
    if data:
        if len(data) < 32:
            raise ValueError("key-encryption.key 损坏（长度不足）")
        try:
            os.chmod(p, 0o600)
        except OSError:
            pass
        return data[:32]
    p.parent.mkdir(parents=True, exist_ok=True)
    key = secrets.token_bytes(32)
    try:
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:  # 并发首启：别人刚生成，读现成的
        return _load_master_key()
    with os.fdopen(fd, "wb") as f:
        f.write(key)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return key


def _subkeys() -> tuple[bytes, bytes]:
    master = _load_master_key()
    enc = hmac.new(master, b"authmu enc v1", hashlib.sha256).digest()
    mac = hmac.new(master, b"authmu mac v1", hashlib.sha256).digest()
    return enc, mac


def _ctr_xor(enc_key: bytes, nonce: bytes, data: bytes) -> bytes:
    out = bytearray()
    for i in range(0, len(data), 32):
        block = hmac.new(enc_key, nonce + (i // 32).to_bytes(8, "big"),
                         hashlib.sha256).digest()
        chunk = data[i:i + 32]
        out.extend(a ^ b for a, b in zip(chunk, block))
    return bytes(out)


def _encrypt_secret(plaintext: str) -> str:
    enc_key, mac_key = _subkeys()
    nonce = secrets.token_bytes(16)
    ct = _ctr_xor(enc_key, nonce, (plaintext or "").encode())
    mac = hmac.new(mac_key, b"enc:v1:" + nonce + ct, hashlib.sha256).digest()
    b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
    return f"{_ENC_PREFIX}{b64(nonce)}:{b64(ct)}:{b64(mac)}"


def _is_encrypted(stored: str | None) -> bool:
    return bool(stored) and stored.startswith(_ENC_PREFIX)


def _decrypt_secret(stored: str) -> str:
    """解密 enc:v1 密文；任何格式/MAC 错误抛 ValueError（不回显内容）。"""
    parts = (stored or "").split(":")
    if len(parts) != 5 or parts[0] != "enc" or parts[1] != "v1":
        raise ValueError("密文格式非法")
    try:
        nonce = base64.b64decode(parts[2], validate=True)
        ct = base64.b64decode(parts[3], validate=True)
        mac = base64.b64decode(parts[4], validate=True)
    except Exception:
        raise ValueError("密文格式非法") from None
    enc_key, mac_key = _subkeys()
    expect = hmac.new(mac_key, b"enc:v1:" + nonce + ct, hashlib.sha256).digest()
    if not hmac.compare_digest(mac, expect):
        raise ValueError("密文 MAC 校验失败")
    return _ctr_xor(enc_key, nonce, ct).decode()


def _decrypt_or_none(stored: str, uid: str | None, what: str) -> str | None:
    """解密失败返回 None 并记 audit/log；绝不打印密钥/密文内容。"""
    try:
        return _decrypt_secret(stored)
    except Exception:
        log.warning("%s decrypt failed uid=%s", what, uid)
        audit(uid, None, f"{what}_decrypt_fail", False)
        return None


_schema_ready_for: set[str] = set()


def _ensure_schema() -> None:
    """新表按需建（老库未跑 init 时 delete_user/新函数也不崩）；每库每进程一次。"""
    key = str(store.DB_PATH)
    if key in _schema_ready_for:
        return
    with store.conn() as c:
        c.executescript(SCHEMA)
    _schema_ready_for.add(key)


def init() -> None:
    with store.conn() as c:
        c.executescript(SCHEMA)
        have = {r["name"] for r in c.execute("PRAGMA table_info(users)").fetchall()}
        for col in ("perm_quotes", "perm_news"):
            if col not in have:
                c.execute(f"ALTER TABLE users ADD COLUMN {col} INTEGER NOT NULL DEFAULT 1")
    _schema_ready_for.add(str(store.DB_PATH))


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
    phash = _hash(password, salt)
    # uid = u+8hex（32bit），users.uid 是 PK 唯一约束；生日碰撞时换一个重试，
    # 最多 10 次。username 唯一冲突不重试（区分靠冲突后再查 username）。
    uid = None
    for _ in range(10):
        cand = "u" + secrets.token_hex(4)
        try:
            with store.conn() as c:
                if c.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                    raise ValueError("用户名已存在")
                c.execute(
                    "INSERT INTO users(uid,username,phash,salt,role,active,must_change,created_at)"
                    " VALUES(?,?,?,?,?,1,1,?)",
                    (cand, username, phash, salt, role, _now()),
                )
            uid = cand
            break
        except sqlite3.IntegrityError:
            with store.conn() as c:
                taken = c.execute("SELECT 1 FROM users WHERE username=?",
                                  (username,)).fetchone()
            if taken:
                raise ValueError("用户名已存在") from None
            continue  # uid PK 冲突，换一个再试
    if uid is None:
        raise ValueError("uid 生成冲突，请重试")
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
        c.execute("DELETE FROM auth_fail WHERE lower(username)=?", (_fail_key(row["username"]),))
    revoke_user(uid)
    audit(uid, None, "set_password", True)


def _fail_key(username: str) -> str:
    """A-08: 失败计数键统一小写。users.username 是 COLLATE NOCASE，
    若按原始大小写计数，轮换 Alice/ALICE/alice 即可绕过锁定。"""
    return (username or "").strip().lower()


def _locked(username: str, ip: str | None) -> bool:
    key = _fail_key(username)
    now = time.time()
    # A-32: 不能只数最近 FAIL_WINDOW 内的失败——失败摊在窗口两端时，
    # 最早几次一滑出 600s 计数就掉到 5 以下，900s 锁定被截断成几分钟。
    # 改按「任一 600s 窗口内凑满 5 次」找触发点，锁到触发后满 LOCK_SECONDS。
    since = int(now) - FAIL_WINDOW - LOCK_SECONDS
    with store.conn() as c:
        # lower(username) 兼容修复前已落库的大小写混杂记录
        rows = c.execute(
            "SELECT ts FROM auth_fail WHERE lower(username)=? AND ts>=? ORDER BY ts",
            (key, since),
        ).fetchall()
    ts = [r[0] for r in rows]
    for i in range(len(ts) - FAIL_MAX + 1):
        trigger = ts[i + FAIL_MAX - 1]
        if trigger - ts[i] <= FAIL_WINDOW and now - trigger < LOCK_SECONDS:
            return True
    return False


def _record_fail(username: str, ip: str | None) -> None:
    with store.conn() as c:
        c.execute("INSERT INTO auth_fail(username,ip,ts) VALUES(?,?,?)",
                  (_fail_key(username), ip, int(time.time())))
        c.execute("DELETE FROM auth_fail WHERE ts<?", (int(time.time()) - 86400,))


def _clear_fail(username: str) -> None:
    with store.conn() as c:
        c.execute("DELETE FROM auth_fail WHERE lower(username)=?", (_fail_key(username),))


# A-08: owner 旧单口令路径（不带 username）与 username=owner 共用同一计数，
# 否则两条路径轮换即可绕过锁定。app.py 的 login/token 旧路径调用这三个。
def owner_locked(ip: str | None = None) -> bool:
    return _locked("owner", ip)


def record_owner_fail(ip: str | None = None) -> None:
    _record_fail("owner", ip)


def clear_owner_fail() -> None:
    _clear_fail("owner")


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
        # A-32: 不存在/停用账号也做一次等量 pbkdf2，否则响应时延差
        # （真账号 ~200k 轮哈希 vs 不存在账号直接返回）可枚举用户名。
        # 停用账号用它自己的 salt/phash，时延与正常校验完全一致。
        salt = r["salt"] if r else _DUMMY_SALT
        phash = r["phash"] if r else _DUMMY_HASH
        hmac.compare_digest(_hash(password, salt), phash)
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
        # 只存 sha256(token)：库泄露也拿不到可用的会话明文
        c.execute(
            "INSERT INTO sessions(token,uid,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?)",
            (_token_hash(token), uid, _now(), exp, ip, (ua or "")[:200]),
        )
        c.execute("DELETE FROM sessions WHERE expires_at<?", (int(time.time()),))
    return token, exp


def resolve(token: str | None, ip: str | None = None) -> str | None:
    if not token:
        return None
    hashed = _token_hash(token)
    with store.conn() as c:
        r = c.execute(
            "SELECT token,uid,expires_at FROM sessions WHERE token=?", (hashed,)
        ).fetchone()
        if not r:
            # 兼容旧明文行：命中后立即把该行升级为哈希，之后只认哈希
            r = c.execute(
                "SELECT token,uid,expires_at FROM sessions WHERE token=?", (token,)
            ).fetchone()
            if not r:
                return None
            if r["expires_at"] >= int(time.time()):
                try:
                    c.execute("UPDATE sessions SET token=? WHERE token=?",
                              (hashed, token))
                except sqlite3.IntegrityError:
                    # 哈希行已存在（并发升级）：删掉明文行，会话仍有效
                    c.execute("DELETE FROM sessions WHERE token=?", (token,))
        if r["expires_at"] < int(time.time()):
            c.execute("DELETE FROM sessions WHERE token IN (?,?)", (hashed, token))
            return None
        active = c.execute("SELECT active FROM users WHERE uid=?", (r["uid"],)).fetchone()
        if not active or not active[0]:
            return None
    return r["uid"]


def revoke(token: str | None) -> None:
    if not token:
        return
    with store.conn() as c:
        # 哈希行与未升级的旧明文行都删
        c.execute("DELETE FROM sessions WHERE token IN (?,?)",
                  (_token_hash(token), token))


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
        stored = d["token"] or ""
        if len(stored) == 64 and all(ch in "0123456789abcdef" for ch in stored):
            d["token"] = stored[:8] + "…"  # 哈希前缀，不可还原/不可用
        else:
            d["token"] = "********"  # 未升级的旧明文行：一点都不露
        out.append(d)
    return out


def username_of(uid: str) -> str | None:
    u = get_user(uid)
    return u["username"] if u else None


def role_of(uid: str) -> str | None:
    u = get_user(uid)
    return u["role"] if u else None

def set_active(uid: str, active: bool) -> dict:
    """启用/停用账号。owner 不可停用；停用同时吊销该号全部会话。
    device/hr 令牌不逐条吊销，靠 resolve 时的 active 检查失效（重新启用后恢复）。"""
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
    """删账号：删身份、会话、ai_keys 及设备/配对码/hr/通知配置（凭据不残留），
    其余个人数据留在库里（按 uid 隔离）。"""
    u = get_user(uid)
    if not u:
        raise ValueError("用户不存在")
    if uid == OWNER_UID:
        raise ValueError("不能删除主人账号")
    _ensure_schema()
    with store.conn() as c:
        c.execute("DELETE FROM sessions WHERE uid=?", (uid,))
        c.execute("DELETE FROM users WHERE uid=?", (uid,))
        # A-32: ai_keys 是用户的 DeepSeek Key，删号必须同事务带走，
        # 不能等下次启动 store.init 的无主清理兜底（此前删号后 Key 残留）。
        c.execute("DELETE FROM ai_keys WHERE uid=?", (uid,))
        c.execute("DELETE FROM device_tokens WHERE uid=?", (uid,))
        c.execute("DELETE FROM pair_codes WHERE uid=?", (uid,))
        c.execute("DELETE FROM hr_tokens WHERE uid=?", (uid,))
        c.execute("DELETE FROM user_notify WHERE uid=?", (uid,))
        c.execute("DELETE FROM auth_fail WHERE lower(username)=?", (_fail_key(u["username"]),))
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
    """该账号的页面权限。主人始终全开，避免把自己锁在门外。

    A-32: 未知 uid（已删号/伪造/哨兵）fail-closed 全关，不再默认全开；
    主人是唯一例外（旧 cookie/appkey 映射 owner，users 表里可能还没登记）。"""
    if uid == OWNER_UID:
        return {"quotes": 1, "news": 1}
    with store.conn() as c:
        r = c.execute("SELECT perm_quotes,perm_news FROM users WHERE uid=?", (uid,)).fetchone()
    if not r:
        return {"quotes": 0, "news": 0}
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


# ---------------- AI Key（每个账号自己的 DeepSeek 额度，加密落库） ----------------
def ai_key(uid: str) -> dict | None:
    """返回 {"key","model"}；没配过或解密失败返回 None。
    旧明文行读时自动迁移为密文后返回明文。"""
    with store.conn() as c:
        r = c.execute("SELECT key,model FROM ai_keys WHERE uid=?", (uid,)).fetchone()
    if not r:
        return None
    stored = r["key"] or ""
    if _is_encrypted(stored):
        plain = _decrypt_or_none(stored, uid, "ai_key")
        if plain is None:
            return None
        return {"key": plain, "model": r["model"] or ""}
    # 旧明文：迁移加密（失败不挡读取，下次再试）
    try:
        with store.conn() as c:
            c.execute("UPDATE ai_keys SET key=?,updated_at=? WHERE uid=? AND key=?",
                      (_encrypt_secret(stored), _now(), uid, stored))
    except Exception:
        log.warning("ai_key plaintext migration failed uid=%s", uid)
    return {"key": stored, "model": r["model"] or ""}


def set_ai_key(uid: str, key: str, model: str | None = None) -> None:
    u = get_user(uid)
    if not u:
        raise ValueError("用户不存在")
    with store.conn() as c:
        c.execute("INSERT INTO ai_keys(uid,key,model,updated_at) VALUES(?,?,?,?)"
                  " ON CONFLICT(uid) DO UPDATE SET key=excluded.key, model=excluded.model, updated_at=excluded.updated_at",
                  (uid, _encrypt_secret(key or ""), model or "", _now()))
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


# ---------------- 设备令牌 + 配对码 ----------------
def _is_active(c, uid: str) -> bool:
    r = c.execute("SELECT active FROM users WHERE uid=?", (uid,)).fetchone()
    if r:
        return bool(r[0])
    return uid == OWNER_UID  # owner 旧路径：users 表可能还没登记


def _require_active_user(uid: str, *, active: bool = True) -> None:
    u = get_user(uid)
    if not u and uid != OWNER_UID:
        raise ValueError("用户不存在")
    if active and u and not u["active"]:
        raise ValueError("用户已停用")


def _norm_pair_code(code: str) -> str:
    return "".join((code or "").split()).replace("-", "").upper()


def create_pair_code(uid: str, ttl: int = PAIR_CODE_TTL) -> dict:
    """生成 8 位易读一次性配对码；只存哈希，明文只在返回值出现一次。"""
    _require_active_user(uid)
    ttl = int(ttl)
    if ttl <= 0 or ttl > 86400:
        raise ValueError("ttl 非法")
    _ensure_schema()
    exp = int(time.time()) + ttl
    for _ in range(10):
        code = "".join(secrets.choice(_PAIR_ALPHABET) for _ in range(8))
        try:
            with store.conn() as c:
                c.execute("DELETE FROM pair_codes WHERE expires_at<?",
                          (int(time.time()),))
                c.execute(
                    "INSERT INTO pair_codes(code_hash,uid,expires_at,used_at,created_at)"
                    " VALUES(?,?,?,NULL,?)",
                    (_token_hash(code), uid, exp, _now()),
                )
            audit(uid, None, "pair_code_create", True)
            return {"code": code, "expires_at": exp, "uid": uid}
        except sqlite3.IntegrityError:
            continue
    raise ValueError("配对码生成冲突，请重试")


def redeem_pair_code(code: str, device_name: str = "") -> dict | None:
    """兑换配对码发设备令牌（dt. 前缀，只存哈希）。
    一次性、过期失效；失败一律 None，不区分原因（不泄露码是否存在）。"""
    norm = _norm_pair_code(code)
    if len(norm) != 8:
        return None
    _ensure_schema()
    now = int(time.time())
    name = (device_name or "").strip()[:64] or "device"
    with store.conn() as c:
        r = c.execute(
            "SELECT uid,expires_at,used_at FROM pair_codes WHERE code_hash=?",
            (_token_hash(norm),),
        ).fetchone()
        if not r or r["used_at"] or r["expires_at"] < now:
            return None
        uid = r["uid"]
        # 原子占用：并发兑换只有一个能把 used_at 从 NULL 改掉
        cur = c.execute(
            "UPDATE pair_codes SET used_at=? WHERE code_hash=? AND used_at IS NULL"
            " AND expires_at>=?",
            (_now(), _token_hash(norm), now),
        )
        if cur.rowcount != 1:
            return None
        if not _is_active(c, uid):
            return None  # 已占用作废，停用期间的码不留到重新启用后
        for _ in range(5):
            token = "dt." + secrets.token_urlsafe(32)
            try:
                cur = c.execute(
                    "INSERT INTO device_tokens(uid,token_hash,name,created_at)"
                    " VALUES(?,?,?,?)",
                    (uid, _token_hash(token), name, _now()),
                )
                device_id = cur.lastrowid
                break
            except sqlite3.IntegrityError:
                continue
        else:
            raise ValueError("设备令牌生成冲突，请重试")
    audit(uid, None, "pair_code_redeem", True, detail=f"device_id={device_id}")
    return {"token": token, "uid": uid, "device_id": device_id, "name": name}


def resolve_device_token(token: str | None) -> str | None:
    """设备令牌 → uid；吊销/停用用户一律 None。last_used_at 节流更新。"""
    if not token or not token.startswith("dt."):
        return None
    _ensure_schema()
    with store.conn() as c:
        r = c.execute(
            "SELECT id,uid,last_used_at,revoked_at FROM device_tokens"
            " WHERE token_hash=?",
            (_token_hash(token),),
        ).fetchone()
        if not r or r["revoked_at"]:
            return None
        if not _is_active(c, r["uid"]):
            return None
        stale = True
        if r["last_used_at"]:
            try:
                last = datetime.strptime(r["last_used_at"], "%Y-%m-%d %H:%M:%S")
                stale = (datetime.now(BJ).replace(tzinfo=None) - last).total_seconds() \
                    >= DEVICE_LAST_USED_THROTTLE
            except ValueError:
                stale = True
        if stale:
            c.execute("UPDATE device_tokens SET last_used_at=? WHERE id=?",
                      (_now(), r["id"]))
    return r["uid"]


def list_devices(uid: str) -> list[dict]:
    """该用户的设备列表；不含 token/hash。"""
    _ensure_schema()
    with store.conn() as c:
        rows = c.execute(
            "SELECT id,uid,name,created_at,last_used_at,revoked_at"
            " FROM device_tokens WHERE uid=? ORDER BY id",
            (uid,),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["revoked"] = bool(d["revoked_at"])
        out.append(d)
    return out


def revoke_device(uid: str, device_id: int) -> bool:
    """吊销自己的设备；别人的/不存在的/已吊销的返回 False。"""
    _ensure_schema()
    with store.conn() as c:
        cur = c.execute(
            "UPDATE device_tokens SET revoked_at=? WHERE id=? AND uid=?"
            " AND revoked_at IS NULL",
            (_now(), device_id, uid),
        )
        ok = cur.rowcount == 1
    if ok:
        audit(uid, None, "device_revoke", True, detail=f"device_id={device_id}")
    return ok


# ---------------- 心率令牌（hr. 前缀，scope='hr'） ----------------
# 兼容策略：令牌只通心率接口（resolve 强制 scope='hr'，app 层只在心率路由
# 接受它）；默认 10 分钟有效。为兼容快捷指令长期使用，app 层可传更长 ttl
# （如 90 天，上限 HR_TOKEN_MAX_TTL）生成；机制在此，策略/报告由 app 层定。
def create_hr_token(uid: str, ttl: int = HR_TOKEN_TTL) -> dict:
    """签发 hr 令牌；只存哈希，明文只在返回值出现一次。"""
    _require_active_user(uid)
    ttl = int(ttl)
    if ttl <= 0 or ttl > HR_TOKEN_MAX_TTL:
        raise ValueError("ttl 非法")
    _ensure_schema()
    exp = int(time.time()) + ttl
    for _ in range(5):
        token = "hr." + secrets.token_urlsafe(32)
        try:
            with store.conn() as c:
                c.execute(
                    "INSERT INTO hr_tokens(token_hash,uid,scope,created_at,expires_at)"
                    " VALUES(?,?,?,?,?)",
                    (_token_hash(token), uid, "hr", _now(), exp),
                )
            audit(uid, None, "hr_token_create", True, detail=f"ttl={ttl}")
            return {"token": token, "expires_at": exp, "uid": uid, "scope": "hr"}
        except sqlite3.IntegrityError:
            continue
    raise ValueError("hr 令牌生成冲突，请重试")


def resolve_hr_token(token: str | None, consume: bool = False) -> str | None:
    """hr 令牌 → uid；过期/吊销/已消费/scope 非 hr/停用用户一律 None。
    consume=True 时原子标记 used_at 变一次性；默认可重复用至过期
    （快捷指令长期令牌靠这个），已消费的令牌之后任何 resolve 都失效。"""
    if not token or not token.startswith("hr."):
        return None
    _ensure_schema()
    now = int(time.time())
    hashed = _token_hash(token)
    with store.conn() as c:
        r = c.execute(
            "SELECT uid,scope,expires_at,used_at,revoked_at FROM hr_tokens"
            " WHERE token_hash=?",
            (hashed,),
        ).fetchone()
        if (not r or r["scope"] != "hr" or r["revoked_at"] or r["used_at"]
                or r["expires_at"] < now):
            return None
        if not _is_active(c, r["uid"]):
            return None
        if consume:
            cur = c.execute(
                "UPDATE hr_tokens SET used_at=? WHERE token_hash=?"
                " AND used_at IS NULL AND revoked_at IS NULL AND scope='hr'"
                " AND expires_at>=?",
                (_now(), hashed, now),
            )
            if cur.rowcount != 1:
                return None
    return r["uid"]


def revoke_hr_token(token: str | None) -> bool:
    """吊销一枚 hr 令牌（长期令牌的回收口）；不存在/已吊销返回 False。"""
    if not token or not token.startswith("hr."):
        return False
    _ensure_schema()
    with store.conn() as c:
        cur = c.execute(
            "UPDATE hr_tokens SET revoked_at=? WHERE token_hash=?"
            " AND revoked_at IS NULL",
            (_now(), _token_hash(token)),
        )
        return cur.rowcount == 1


# ---------------- 每用户通知配置（Bark / ntfy） ----------------
_NOTIFY_FIELDS = ("bark_url", "bark_key", "ntfy_server", "ntfy_topic")
_NOTIFY_MAXLEN = {"bark_url": 512, "bark_key": 512,
                  "ntfy_server": 512, "ntfy_topic": 128}


def _mask_secret(s: str | None) -> str:
    s = s or ""
    if not s:
        return ""
    return "****" + s[-4:] if len(s) > 8 else "****"


def _mask_url(s: str | None) -> str:
    s = s or ""
    if not s:
        return ""
    try:
        u = urlparse(s)
        if u.scheme and u.netloc:
            # Bark URL 路径里常嵌 key，只露 scheme+host
            return f"{u.scheme}://{u.netloc}" + ("/…" if u.path.strip("/") else "")
    except Exception:
        pass
    return "****"


def _notify_row(uid: str):
    _ensure_schema()
    with store.conn() as c:
        return c.execute(
            "SELECT bark_url,bark_key,ntfy_server,ntfy_topic,updated_at"
            " FROM user_notify WHERE uid=?",
            (uid,),
        ).fetchone()


def get_user_notify(uid: str) -> dict:
    """完整配置（bark_key 解密，供 notify 发送用）；无配置回空 dict。
    旧明文 bark_key 读时自动迁移加密；解密失败 bark_key 回空串并记审计。"""
    r = _notify_row(uid)
    if not r:
        return {}
    stored = r["bark_key"] or ""
    if _is_encrypted(stored):
        bark_key = _decrypt_or_none(stored, uid, "bark_key") or ""
    elif stored:
        bark_key = stored
        try:
            with store.conn() as c:
                c.execute("UPDATE user_notify SET bark_key=? WHERE uid=? AND bark_key=?",
                          (_encrypt_secret(stored), uid, stored))
        except Exception:
            log.warning("bark_key plaintext migration failed uid=%s", uid)
    else:
        bark_key = ""
    return {
        "bark_url": r["bark_url"] or "",
        "bark_key": bark_key,
        "ntfy_server": r["ntfy_server"] or "",
        "ntfy_topic": r["ntfy_topic"] or "",
        "updated_at": r["updated_at"],
    }


def set_user_notify(uid: str, cfg: dict) -> dict:
    """部分更新：cfg 里出现的字段才改，空字符串清除对应项，未出现的不动。
    url 须 http/https 开头；各字段有长度上限。返回 notify_status（掩码）。"""
    _require_active_user(uid, active=False)  # 停用账号也可预置配置，发送时另行把关
    if not isinstance(cfg, dict):
        raise ValueError("cfg 非法")
    updates: dict[str, str] = {}
    for field in _NOTIFY_FIELDS:
        if field not in cfg:
            continue
        val = cfg[field]
        if val is None:
            val = ""
        if not isinstance(val, str):
            raise ValueError(f"{field} 非法")
        val = val.strip()
        if len(val) > _NOTIFY_MAXLEN[field]:
            raise ValueError(f"{field} 过长")
        if any(ch.isspace() or ord(ch) < 32 for ch in val):
            raise ValueError(f"{field} 非法")
        if field in ("bark_url", "ntfy_server") and val:
            low = val.lower()
            if not (low.startswith("http://") or low.startswith("https://")):
                raise ValueError(f"{field} 须以 http/https 开头")
            u = urlparse(val)
            if not u.netloc:
                raise ValueError(f"{field} 非法")
        updates[field] = val
    _ensure_schema()
    with store.conn() as c:
        r = c.execute(
            "SELECT bark_url,bark_key,ntfy_server,ntfy_topic FROM user_notify"
            " WHERE uid=?",
            (uid,),
        ).fetchone()
        cur = dict(r) if r else {f: "" for f in _NOTIFY_FIELDS}
        for field, val in updates.items():
            if field == "bark_key":
                cur[field] = _encrypt_secret(val) if val else ""
            else:
                cur[field] = val
        c.execute(
            "INSERT INTO user_notify(uid,bark_url,bark_key,ntfy_server,ntfy_topic,updated_at)"
            " VALUES(?,?,?,?,?,?)"
            " ON CONFLICT(uid) DO UPDATE SET bark_url=excluded.bark_url,"
            " bark_key=excluded.bark_key, ntfy_server=excluded.ntfy_server,"
            " ntfy_topic=excluded.ntfy_topic, updated_at=excluded.updated_at",
            (uid, cur["bark_url"] or "", cur["bark_key"] or "",
             cur["ntfy_server"] or "", cur["ntfy_topic"] or "", _now()),
        )
    audit(uid, None, "user_notify_set", True,
          detail=",".join(sorted(updates)) or "noop")
    return notify_status(uid)


def notify_status(uid: str) -> dict:
    """只回是否配置+掩码，绝不回明文 key/topic 全文。"""
    r = _notify_row(uid)
    if not r:
        return {
            "bark_configured": False, "bark_url_configured": False,
            "bark_key_configured": False, "bark_url_masked": "",
            "bark_key_masked": "",
            "ntfy_configured": False, "ntfy_server_configured": False,
            "ntfy_topic_configured": False, "ntfy_server_masked": "",
            "ntfy_topic_masked": "", "updated_at": None,
        }
    stored_key = r["bark_key"] or ""
    if _is_encrypted(stored_key):
        try:  # 状态查询可能被轮询，解密失败只记 log 不刷 audit
            key_masked = _mask_secret(_decrypt_secret(stored_key)) or "****"
        except Exception:
            log.warning("bark_key decrypt failed uid=%s", uid)
            key_masked = "****"
    else:
        key_masked = _mask_secret(stored_key)
    topic = r["ntfy_topic"] or ""
    return {
        "bark_configured": bool(r["bark_url"] and stored_key),
        "bark_url_configured": bool(r["bark_url"]),
        "bark_key_configured": bool(stored_key),
        "bark_url_masked": _mask_url(r["bark_url"]),
        "bark_key_masked": key_masked,
        "ntfy_configured": bool(r["ntfy_server"] and topic),
        "ntfy_server_configured": bool(r["ntfy_server"]),
        "ntfy_topic_configured": bool(topic),
        "ntfy_server_masked": _mask_url(r["ntfy_server"]),
        "ntfy_topic_masked": (topic[:2] + "***") if len(topic) > 2
                             else ("***" if topic else ""),
        "updated_at": r["updated_at"],
    }
