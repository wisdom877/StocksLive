"""authmu 身份层兼容改造测试：临时目录隔离 DB 与密钥文件，不碰真实数据。

运行（在 src/ 下）：python3 -m unittest tests.test_authmu_compat -v
或：python3 -m unittest discover -s tests -p 'test_authmu_compat.py' -v
"""
from __future__ import annotations

import hashlib
import os
import stat
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import authmu
import store


def _sha(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


class AuthmuCompatTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        tmp = Path(self._tmp.name)
        self._old_db, self._old_key = store.DB_PATH, authmu.KEY_PATH
        store.DB_PATH = tmp / "stock.db"
        authmu.KEY_PATH = tmp / "key-encryption.key"
        authmu.init()
        self.uid = self._insert_user("u11111111", "alice")
        self.uid2 = self._insert_user("u22222222", "bob")

    def tearDown(self):
        store.DB_PATH, authmu.KEY_PATH = self._old_db, self._old_key
        self._tmp.cleanup()

    def _insert_user(self, uid, username, active=1):
        with store.conn() as c:
            c.execute(
                "INSERT INTO users(uid,username,phash,salt,role,active,created_at)"
                " VALUES(?,?,?,?,'member',?,?)",
                (uid, username, "00" * 32, "00" * 16, active, authmu._now()),
            )
        return uid

    def _one(self, sql, args=()):
        with store.conn() as c:
            r = c.execute(sql, args).fetchone()
        return r[0] if r else None

    def _exec(self, sql, args=()):
        with store.conn() as c:
            c.execute(sql, args)

    # ---------- sessions ----------
    def test_session_stored_hashed(self):
        token, _ = authmu.issue_session(self.uid)
        stored = self._one("SELECT token FROM sessions WHERE uid=?", (self.uid,))
        self.assertEqual(stored, _sha(token))
        self.assertNotEqual(stored, token)
        self.assertEqual(authmu.resolve(token), self.uid)
        listed = authmu.sessions_of(self.uid)
        self.assertNotIn(token, repr(listed))
        self.assertNotIn(stored, repr(listed))  # 掩码不露完整哈希

    def test_legacy_session_upgraded_on_resolve(self):
        legacy = "legacy-plaintext-token-abc"
        self._exec(
            "INSERT INTO sessions(token,uid,created_at,expires_at) VALUES(?,?,?,?)",
            (legacy, self.uid, authmu._now(), int(time.time()) + 3600),
        )
        # 未升级前 sessions_of 一点明文都不露
        self.assertNotIn(legacy[:8], repr(authmu.sessions_of(self.uid)))
        self.assertEqual(authmu.resolve(legacy), self.uid)
        stored = self._one("SELECT token FROM sessions WHERE uid=?", (self.uid,))
        self.assertEqual(stored, _sha(legacy))  # 已自动升级
        self.assertEqual(authmu.resolve(legacy), self.uid)  # 之后走哈希路径

    def test_revoke_both_forms(self):
        token, _ = authmu.issue_session(self.uid)
        authmu.revoke(token)
        self.assertIsNone(authmu.resolve(token))
        legacy = "legacy-token-to-revoke"
        self._exec(
            "INSERT INTO sessions(token,uid,created_at,expires_at) VALUES(?,?,?,?)",
            (legacy, self.uid, authmu._now(), int(time.time()) + 3600),
        )
        authmu.revoke(legacy)
        self.assertIsNone(authmu.resolve(legacy))

    # ---------- ai_keys 加密 ----------
    def test_ai_key_encrypted_at_rest(self):
        authmu.set_ai_key(self.uid, "sk-secret-1234567890", "deepseek-chat")
        stored = self._one("SELECT key FROM ai_keys WHERE uid=?", (self.uid,))
        self.assertTrue(stored.startswith("enc:v1:"))
        self.assertNotIn("sk-secret", stored)
        self.assertEqual(authmu.ai_key(self.uid),
                         {"key": "sk-secret-1234567890", "model": "deepseek-chat"})
        # 密钥文件：32 字节、600 权限
        self.assertEqual(len(Path(authmu.KEY_PATH).read_bytes()), 32)
        mode = stat.S_IMODE(os.stat(authmu.KEY_PATH).st_mode)
        self.assertEqual(mode, 0o600)

    def test_ai_key_legacy_plaintext_migrated(self):
        self._exec(
            "INSERT INTO ai_keys(uid,key,model,updated_at) VALUES(?,?,?,?)",
            (self.uid, "sk-legacy-plain", "m1", authmu._now()),
        )
        self.assertEqual(authmu.ai_key(self.uid)["key"], "sk-legacy-plain")
        stored = self._one("SELECT key FROM ai_keys WHERE uid=?", (self.uid,))
        self.assertTrue(stored.startswith("enc:v1:"))
        self.assertEqual(authmu.ai_key(self.uid)["key"], "sk-legacy-plain")

    def test_ai_key_decrypt_failure_returns_none(self):
        authmu.set_ai_key(self.uid, "sk-secret-1234567890")
        # 换一把主密钥 → MAC 校验失败 → None（不抛、不回密文）
        Path(authmu.KEY_PATH).write_bytes(b"\x01" * 32)
        self.assertIsNone(authmu.ai_key(self.uid))
        n = self._one("SELECT COUNT(*) FROM auth_audit WHERE action='ai_key_decrypt_fail'")
        self.assertGreaterEqual(n, 1)

    # ---------- 配对码 / 设备 ----------
    def test_pair_code_redeem_once(self):
        out = authmu.create_pair_code(self.uid)
        self.assertEqual(len(out["code"]), 8)
        self.assertTrue(set(out["code"]) <= set(authmu._PAIR_ALPHABET))
        stored = self._one("SELECT code_hash FROM pair_codes WHERE uid=?", (self.uid,))
        self.assertEqual(stored, _sha(out["code"]))
        got = authmu.redeem_pair_code(out["code"].lower(), "iPhone")  # 大小写不敏感
        self.assertTrue(got["token"].startswith("dt."))
        self.assertEqual(got["uid"], self.uid)
        self.assertEqual(authmu.resolve_device_token(got["token"]), self.uid)
        self.assertIsNone(authmu.redeem_pair_code(out["code"], "again"))  # 一次性
        self.assertIsNone(authmu.redeem_pair_code("ZZZZZZZZ", "wrong"))  # 失败不泄露

    def test_pair_code_expired(self):
        out = authmu.create_pair_code(self.uid, ttl=600)
        self._exec("UPDATE pair_codes SET expires_at=?", (int(time.time()) - 1,))
        self.assertIsNone(authmu.redeem_pair_code(out["code"], "iPhone"))

    def test_device_list_and_revoke_own_only(self):
        got = authmu.redeem_pair_code(authmu.create_pair_code(self.uid)["code"], "iPhone")
        devices = authmu.list_devices(self.uid)
        self.assertEqual(len(devices), 1)
        self.assertNotIn("token", devices[0])
        self.assertNotIn("token_hash", devices[0])
        self.assertNotIn(got["token"], repr(devices))
        self.assertFalse(authmu.revoke_device(self.uid2, got["device_id"]))  # 别人的
        self.assertEqual(authmu.resolve_device_token(got["token"]), self.uid)
        self.assertTrue(authmu.revoke_device(self.uid, got["device_id"]))
        self.assertIsNone(authmu.resolve_device_token(got["token"]))
        self.assertFalse(authmu.revoke_device(self.uid, got["device_id"]))  # 已吊销

    def test_device_token_inactive_user(self):
        got = authmu.redeem_pair_code(authmu.create_pair_code(self.uid)["code"], "iPhone")
        token, _ = authmu.issue_session(self.uid)
        authmu.set_active(self.uid, False)
        self.assertIsNone(authmu.resolve_device_token(got["token"]))
        self.assertIsNone(authmu.resolve(token))  # sessions 已吊销

    def test_device_last_used_throttled(self):
        got = authmu.redeem_pair_code(authmu.create_pair_code(self.uid)["code"], "iPhone")
        self.assertIsNone(self._one("SELECT last_used_at FROM device_tokens"))
        authmu.resolve_device_token(got["token"])
        first = self._one("SELECT last_used_at FROM device_tokens")
        self.assertIsNotNone(first)
        authmu.resolve_device_token(got["token"])  # 1 小时内不重复写
        self.assertEqual(self._one("SELECT last_used_at FROM device_tokens"), first)

    # ---------- hr 令牌 ----------
    def test_hr_token_lifecycle(self):
        out = authmu.create_hr_token(self.uid)  # 默认 600s
        self.assertTrue(out["token"].startswith("hr."))
        self.assertAlmostEqual(out["expires_at"] - int(time.time()), 600, delta=5)
        stored = self._one("SELECT token_hash FROM hr_tokens WHERE uid=?", (self.uid,))
        self.assertEqual(stored, _sha(out["token"]))
        self.assertEqual(authmu.resolve_hr_token(out["token"]), self.uid)
        self.assertEqual(authmu.resolve_hr_token(out["token"]), self.uid)  # 可重复用
        self.assertEqual(authmu.resolve_hr_token(out["token"], consume=True), self.uid)
        self.assertIsNone(authmu.resolve_hr_token(out["token"]))  # 消费后失效

    def test_hr_token_long_ttl_and_revoke(self):
        out = authmu.create_hr_token(self.uid, ttl=90 * 86400)  # 快捷指令长期
        self.assertEqual(authmu.resolve_hr_token(out["token"]), self.uid)
        self.assertTrue(authmu.revoke_hr_token(out["token"]))
        self.assertIsNone(authmu.resolve_hr_token(out["token"]))

    def test_hr_token_expired_and_scope(self):
        out = authmu.create_hr_token(self.uid)
        self._exec("UPDATE hr_tokens SET expires_at=?", (int(time.time()) - 1,))
        self.assertIsNone(authmu.resolve_hr_token(out["token"]))
        out2 = authmu.create_hr_token(self.uid)
        self._exec("UPDATE hr_tokens SET scope='admin' WHERE token_hash=?",
                   (_sha(out2["token"]),))
        self.assertIsNone(authmu.resolve_hr_token(out2["token"]))  # scope 非 hr 不通

    # ---------- user_notify ----------
    def test_user_notify_encrypt_and_mask(self):
        self.assertEqual(authmu.get_user_notify(self.uid), {})
        st = authmu.set_user_notify(self.uid, {
            "bark_url": "https://api.day.app/embeddedkey123",
            "bark_key": "barkkey-abcdef1234",
            "ntfy_server": "https://ntfy.sh",
            "ntfy_topic": "my-secret-topic",
        })
        stored = self._one("SELECT bark_key FROM user_notify WHERE uid=?", (self.uid,))
        self.assertTrue(stored.startswith("enc:v1:"))
        self.assertNotIn("barkkey", stored)
        cfg = authmu.get_user_notify(self.uid)
        self.assertEqual(cfg["bark_key"], "barkkey-abcdef1234")
        self.assertEqual(cfg["ntfy_topic"], "my-secret-topic")
        # status 只回掩码
        self.assertTrue(st["bark_configured"] and st["ntfy_configured"])
        self.assertNotIn("barkkey-abcdef1234", repr(st))
        self.assertNotIn("embeddedkey123", repr(st))  # url 路径里的 key 也不露
        self.assertNotIn("my-secret-topic", repr(st))
        self.assertEqual(authmu.notify_status(self.uid2)["bark_configured"], False)

    def test_user_notify_validation_and_clear(self):
        with self.assertRaises(ValueError):
            authmu.set_user_notify(self.uid, {"bark_url": "ftp://x.example"})
        with self.assertRaises(ValueError):
            authmu.set_user_notify(self.uid, {"ntfy_topic": "x" * 129})
        authmu.set_user_notify(self.uid, {"bark_url": "https://api.day.app",
                                          "bark_key": "k123456789"})
        # 部分更新：只清 bark_key，url 保留
        st = authmu.set_user_notify(self.uid, {"bark_key": ""})
        self.assertFalse(st["bark_configured"])
        self.assertTrue(st["bark_url_configured"])
        self.assertEqual(authmu.get_user_notify(self.uid)["bark_key"], "")

    def test_user_notify_legacy_bark_key_migrated(self):
        self._exec(
            "INSERT INTO user_notify(uid,bark_url,bark_key,updated_at) VALUES(?,?,?,?)",
            (self.uid, "https://api.day.app", "plain-bark-key", authmu._now()),
        )
        self.assertEqual(authmu.get_user_notify(self.uid)["bark_key"], "plain-bark-key")
        stored = self._one("SELECT bark_key FROM user_notify WHERE uid=?", (self.uid,))
        self.assertTrue(stored.startswith("enc:v1:"))

    # ---------- create_user uid 冲突重试 ----------
    def test_create_user_uid_collision_retry(self):
        uid_hexes = iter(["11111111", "33333333"])  # 第一次撞已有 alice
        def fake_token_hex(n):
            return "ab" * 16 if n == 16 else next(uid_hexes)
        with mock.patch.object(authmu.secrets, "token_hex", side_effect=fake_token_hex):
            out = authmu.create_user("carol", "password123")
        self.assertEqual(out["uid"], "u33333333")

    def test_create_user_uid_collision_exhausted(self):
        calls = {"n": 0}
        def fake_token_hex(n):
            if n == 16:
                return "ab" * 16
            calls["n"] += 1
            return "11111111"  # 永远撞
        with mock.patch.object(authmu.secrets, "token_hex", side_effect=fake_token_hex):
            with self.assertRaises(ValueError):
                authmu.create_user("dave", "password123")
        self.assertEqual(calls["n"], 10)

    # ---------- delete_user 同步清理 ----------
    def test_delete_user_cleans_new_tables(self):
        authmu.redeem_pair_code(authmu.create_pair_code(self.uid)["code"], "iPhone")
        authmu.create_pair_code(self.uid)
        authmu.create_hr_token(self.uid)
        authmu.set_user_notify(self.uid, {"ntfy_server": "https://ntfy.sh",
                                          "ntfy_topic": "t1"})
        authmu.set_ai_key(self.uid, "sk-x")
        authmu.delete_user(self.uid)
        for table in ("device_tokens", "pair_codes", "hr_tokens",
                      "user_notify", "ai_keys", "sessions"):
            self.assertEqual(
                self._one(f"SELECT COUNT(*) FROM {table} WHERE uid=?", (self.uid,)),
                0, table)


if __name__ == "__main__":
    unittest.main()
