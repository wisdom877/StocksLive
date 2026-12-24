"""store/notify 兼容改造测试：新闻软删除、班次 rollout、notify 多用户。

临时 DB（monkeypatch store.DB_PATH / notify.DB_PATH），不碰生产库、不联网。
运行：python3 -m unittest tests.test_store_compat -v（在 src/ 下）
"""
from __future__ import annotations

import json
import sys
import tempfile
import types
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import notify
import store

OWNER = "u0001"
ADMIN = "u0002"
MEMBER = "u0003"
OTHER = "u0004"


class CompatBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "stock.db"
        self._old_store_db = store.DB_PATH
        self._old_notify_db = notify.DB_PATH
        store.DB_PATH = self.db
        notify.DB_PATH = self.db
        store.set_uid(OWNER)
        store.init()

    def tearDown(self):
        store.set_uid(OWNER)
        store.DB_PATH = self._old_store_db
        notify.DB_PATH = self._old_notify_db
        self.tmp.cleanup()

    # -- helpers ---------------------------------------------------------
    def as_user(self, uid):
        store.set_uid(uid)

    def add_manual(self, title="重要新闻标题", day=None, category="宏观"):
        self.as_user(OWNER)
        return store.add_news(day or store.today_bj(), category, title, "正文")

    def news_row(self, nid):
        with store.conn() as c:
            r = c.execute("SELECT * FROM news WHERE id=?", (nid,)).fetchone()
        return dict(r) if r else None

    def trash_items(self, uid):
        self.as_user(uid)
        return store.list_trash()

    def make_users(self, rows):
        """rows: [(uid, created_at, active)]，建 authmu 形状的 users 表。"""
        with store.conn() as c:
            c.execute(
                "CREATE TABLE IF NOT EXISTS users ("
                " uid TEXT PRIMARY KEY, username TEXT, phash TEXT, salt TEXT,"
                " role TEXT DEFAULT 'member', active INTEGER DEFAULT 1,"
                " must_change INTEGER DEFAULT 0, created_at TEXT, last_login TEXT)")
            for uid, created, active in rows:
                c.execute(
                    "INSERT OR REPLACE INTO users(uid,username,role,active,created_at)"
                    " VALUES(?,?,?, ?,?)",
                    (uid, uid, "owner" if uid == OWNER else "member", active, created))


class MemberHideTest(CompatBase):
    def test_member_hide_only_affects_self(self):
        item = self.add_manual()
        nid = item["id"]
        self.as_user(MEMBER)
        self.assertTrue(store.delete_news(nid, role="member"))
        # 本人看不见
        self.assertEqual([r for r in store.list_news() if r["id"] == nid], [])
        self.assertEqual(store.search_news("重要新闻"), [])
        # 他人 / owner 不受影响，公共行未软删
        for uid in (OWNER, OTHER, ADMIN):
            self.as_user(uid)
            self.assertIn(nid, [r["id"] for r in store.list_news()])
            self.assertIsNotNone(store.get_news(nid))
        row = self.news_row(nid)
        self.assertIsNone(row["deleted_at"])
        # 本人回收站有条目且不带 deleted_by（不是软删）
        items = self.trash_items(MEMBER)
        self.assertEqual(len(items), 1)
        self.assertNotIn("deleted_by", items[0])
        # 恢复即取消隐藏
        self.as_user(MEMBER)
        self.assertTrue(store.restore_trash(items[0]["id"])["ok"])
        self.assertIn(nid, [r["id"] for r in store.list_news()])

    def test_role_default_inferred_from_uid(self):
        item = self.add_manual("推断角色新闻")
        self.as_user(MEMBER)
        self.assertTrue(store.delete_news(item["id"]))          # 缺省 member=隐藏
        self.assertIsNone(self.news_row(item["id"])["deleted_at"])
        self.as_user(OWNER)
        self.assertTrue(store.delete_news(item["id"]))          # 缺省 owner=软删
        self.assertEqual(self.news_row(item["id"])["deleted_by"], OWNER)


class SoftDeleteTest(CompatBase):
    def test_admin_soft_delete_invisible_everywhere_row_kept(self):
        item = self.add_manual("管理员软删新闻")
        nid = item["id"]
        # 他人先收藏 + 已读
        self.as_user(OTHER)
        store.toggle_save(nid, 1)
        store.mark_news_read([nid])
        # admin 软删
        self.as_user(ADMIN)
        self.assertTrue(store.delete_news(nid, role="admin"))
        row = self.news_row(nid)
        self.assertIsNotNone(row)                       # 行还在
        self.assertIsNotNone(row["deleted_at"])
        self.assertEqual(row["deleted_by"], ADMIN)
        # 全站不可见：list/search/get/ids/saved/count/days
        for uid in (OWNER, ADMIN, MEMBER, OTHER):
            self.as_user(uid)
            self.assertNotIn(nid, [r["id"] for r in store.list_news()])
            self.assertEqual(store.search_news("管理员软删"), [])
            self.assertIsNone(store.get_news(nid))
            self.assertEqual(store.news_by_ids([nid]), [])
            self.assertEqual(store.list_saved(), [])
            self.assertEqual(store.count_saved(), 0)
        # 他人收藏/已读保留（恢复后回来）
        with store.conn() as c:
            self.assertEqual(c.execute(
                "SELECT COUNT(*) FROM notes WHERE news_id=? AND kind='news'"
                " AND deleted=0 AND user_id=?", (nid, OTHER)).fetchone()[0], 1)
            self.assertEqual(c.execute(
                "SELECT COUNT(*) FROM news_read WHERE news_id=? AND user_id=?",
                (nid, OTHER)).fetchone()[0], 1)
        # 操作者回收站带 deleted_by / soft 标记
        items = self.trash_items(ADMIN)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["deleted_by"], ADMIN)
        self.assertTrue(items[0]["soft"])
        # 重复删返回 False，不重复进回收站
        self.as_user(OWNER)
        self.assertFalse(store.delete_news(nid, role="owner"))
        self.assertEqual(len(self.trash_items(ADMIN)), 1)

    def test_soft_deleted_live_not_in_inbox_and_not_repulled(self):
        self.as_user(OWNER)
        added = store.add_live([{
            "title": "实时电报软删测试", "day": store.today_bj(),
            "category": "宏观", "weight": 9, "level": "A",
            "published_at": store.now_bj()}])
        self.assertEqual(added, 1)
        nid = store.list_live()[0]["id"]
        self.as_user(ADMIN)
        self.assertTrue(store.delete_news(nid, role="admin"))
        self.as_user(OTHER)
        self.assertEqual(store.news_inbox()["unread_total"], 0)
        self.assertEqual(store.list_live(), [])
        self.assertEqual(store.live_stats()["total"], 0)
        self.assertEqual(store.live_days(), [])
        self.assertEqual(store.max_alert_id(), 0)
        self.assertEqual(store.list_alerts(after=0), [])
        self.assertEqual(store.search_live_recent(["实时电报"]), [])
        # 换 uid、换天/分类重拉同标题：不复活、不新增行
        self.as_user(OWNER)
        self.assertEqual(store.add_live([{
            "title": "实时电报软删测试",
            "day": (datetime.now(store.BJ) + timedelta(days=1)).strftime("%Y-%m-%d"),
            "category": "其他", "weight": 9, "level": "A",
            "published_at": store.now_bj()}]), 0)
        with store.conn() as c:
            self.assertEqual(c.execute(
                "SELECT COUNT(*) FROM news WHERE title=?",
                ("实时电报软删测试",)).fetchone()[0], 1)
        self.assertIsNotNone(self.news_row(nid)["deleted_at"])

    def test_owner_restore_soft_deleted(self):
        item = self.add_manual("主人恢复新闻")
        nid = item["id"]
        self.as_user(OTHER)
        store.toggle_save(nid, 1)
        self.as_user(OWNER)
        self.assertTrue(store.delete_news(nid, role="owner"))
        self.assertIsNone(store.get_news(nid))
        tid = self.trash_items(OWNER)[0]["id"]
        self.as_user(OWNER)
        self.assertTrue(store.restore_trash(tid)["ok"])
        row = self.news_row(nid)
        self.assertIsNone(row["deleted_at"])
        self.assertIsNone(row["deleted_by"])
        self.as_user(OTHER)
        self.assertIn(nid, [r["id"] for r in store.list_news()])
        self.assertEqual(store.count_saved(), 1)        # 收藏原样回来
        # 墓碑已删：owner 也能看见
        self.as_user(OWNER)
        self.assertIn(nid, [r["id"] for r in store.list_news()])

    def test_admin_restore_own_soft_delete(self):
        item = self.add_manual("管理员恢复新闻")
        self.as_user(ADMIN)
        store.delete_news(item["id"], role="admin")
        tid = self.trash_items(ADMIN)[0]["id"]
        self.as_user(ADMIN)
        self.assertTrue(store.restore_trash(tid)["ok"])
        self.assertIsNone(self.news_row(item["id"])["deleted_at"])

    def test_member_restore_does_not_undo_admin_soft_delete(self):
        item = self.add_manual("成员恢复不撤销软删")
        nid = item["id"]
        self.as_user(MEMBER)
        store.delete_news(nid, role="member")           # 先隐藏
        member_tid = self.trash_items(MEMBER)[0]["id"]
        self.as_user(ADMIN)
        store.delete_news(nid, role="admin")            # 再软删
        self.as_user(MEMBER)
        self.assertTrue(store.restore_trash(member_tid)["ok"])
        self.assertIsNotNone(self.news_row(nid)["deleted_at"])   # 仍软删


class TrashHardDeleteTest(CompatBase):
    def test_owner_drop_hard_deletes(self):
        item = self.add_manual("主人彻底删除新闻")
        nid = item["id"]
        self.as_user(OTHER)
        store.toggle_save(nid, 1)
        store.mark_news_read([nid])
        with store.conn() as c:
            c.execute("INSERT INTO stock_live_news(code,name,news_id,title,"
                      "published_at,created_at,user_id) VALUES(?,?,?,?,?,?,?)",
                      ("600000", "浦发银行", nid, item["title"],
                       store.now_bj()[:16], store.now_bj(), OTHER))
        self.as_user(OWNER)
        store.delete_news(nid, role="owner")
        tid = self.trash_items(OWNER)[0]["id"]
        self.as_user(OWNER)
        self.assertTrue(store.drop_trash(tid))
        self.assertIsNone(self.news_row(nid))
        with store.conn() as c:
            for sql in ("SELECT COUNT(*) FROM notes WHERE news_id=? AND kind='news'",
                        "SELECT COUNT(*) FROM news_read WHERE news_id=?",
                        "SELECT COUNT(*) FROM stock_live_news WHERE news_id=?"):
                self.assertEqual(c.execute(sql, (nid,)).fetchone()[0], 0, sql)

    def test_admin_drop_keeps_soft_row(self):
        item = self.add_manual("管理员丢弃不真删")
        nid = item["id"]
        self.as_user(ADMIN)
        store.delete_news(nid, role="admin")
        tid = self.trash_items(ADMIN)[0]["id"]
        self.as_user(ADMIN)
        self.assertTrue(store.drop_trash(tid))
        row = self.news_row(nid)
        self.assertIsNotNone(row)
        self.assertIsNotNone(row["deleted_at"])         # 保留且仍不可见
        self.as_user(OWNER)
        self.assertIsNone(store.get_news(nid))

    def test_owner_clear_hard_deletes_soft_news(self):
        a = self.add_manual("清空彻底删一")
        b = self.add_manual("清空彻底删二")
        self.as_user(OWNER)
        store.delete_news(a["id"], role="owner")
        store.delete_news(b["id"], role="owner")
        self.assertEqual(store.clear_trash(), 2)
        self.assertIsNone(self.news_row(a["id"]))
        self.assertIsNone(self.news_row(b["id"]))

    def test_owner_purge_expired_soft_news_hard_deletes(self):
        item = self.add_manual("过期彻底删新闻")
        nid = item["id"]
        self.as_user(OWNER)
        store.delete_news(nid, role="owner")
        old = (datetime.now(timezone.utc) - timedelta(days=8)).strftime("%Y-%m-%d %H:%M:%S")
        with store.conn() as c:
            c.execute("UPDATE trash SET deleted_at=? WHERE user_id=?", (old, OWNER))
        self.as_user(OWNER)
        self.assertEqual(store.purge_trash(), 1)
        self.assertIsNone(self.news_row(nid))

    def test_admin_purge_expired_keeps_soft_row(self):
        item = self.add_manual("管理员过期不真删")
        nid = item["id"]
        self.as_user(ADMIN)
        store.delete_news(nid, role="admin")
        old = (datetime.now(timezone.utc) - timedelta(days=8)).strftime("%Y-%m-%d %H:%M:%S")
        with store.conn() as c:
            c.execute("UPDATE trash SET deleted_at=? WHERE user_id=?", (old, ADMIN))
        self.as_user(ADMIN)
        self.assertEqual(store.purge_trash(), 1)
        self.assertIsNotNone(self.news_row(nid)["deleted_at"])

    def test_purge_boundary_is_utc_exact(self):
        """A-34：deleted_at 是 UTC 存储，cutoff 同为 UTC，边界精确到小时。"""
        item = self.add_manual("回收站边界新闻")
        self.as_user(MEMBER)
        store.delete_news(item["id"], role="member")
        # 6 天 23 小时前（UTC）：未过期，哪怕换算成北京时间已跨过日期线
        recent = (datetime.now(timezone.utc)
                  - timedelta(days=7) + timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
        with store.conn() as c:
            c.execute("UPDATE trash SET deleted_at=? WHERE user_id=?", (recent, MEMBER))
        self.as_user(MEMBER)
        self.assertEqual(store.purge_trash(), 0)
        self.assertEqual(len(store.list_trash()), 1)
        # 7 天 1 小时前（UTC）：过期
        old = (datetime.now(timezone.utc)
               - timedelta(days=7) - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
        with store.conn() as c:
            c.execute("UPDATE trash SET deleted_at=? WHERE user_id=?", (old, MEMBER))
        self.assertEqual(store.purge_trash(), 1)
        # 成员隐藏过期不删公共行
        self.assertIsNone(self.news_row(item["id"])["deleted_at"])


class ShiftRolloutTest(CompatBase):
    def test_existing_user_not_reseeded_new_user_seeded(self):
        # 存量用户（created_at 早于 rollout）+ rollout 后新建用户
        self.make_users([(MEMBER, "2020-01-01 00:00:00", 1)])
        store.init()                                    # 触发 rollout 对账
        rollout = store.get_meta("shift_seed_rollout_at")
        self.assertTrue(rollout)
        self.assertEqual(store.get_meta(f"shift_seeded:{MEMBER}"), "1")
        # 存量用户删光/从未有班次：不补种
        self.as_user(MEMBER)
        self.assertEqual(store.shift_list()["types"], [])
        self.assertEqual(store.work_list()["shift"]["types"], [])
        # rollout 后新建用户：正常首次播种
        after = (datetime.strptime(rollout, "%Y-%m-%d %H:%M:%S")
                 + timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
        self.make_users([(OTHER, after, 1)])
        store.init()
        self.assertEqual(store.get_meta(f"shift_seeded:{OTHER}", ""), "")
        self.as_user(OTHER)
        types = store.shift_list()["types"]
        self.assertEqual([t["name"] for t in types], ["白班", "夜班"])
        # 播种后删光也不复活（原有标记语义）
        with store.conn() as c:
            c.execute("DELETE FROM shift_types WHERE user_id=?", (OTHER,))
            c.execute("DELETE FROM shift_rosters WHERE user_id=?", (OTHER,))
        self.assertEqual(store.shift_list()["types"], [])

    def test_rollout_without_users_table_does_not_crash(self):
        # setUp 已 init（无 users 表）；再 init 仍不崩，rollout 只记一次
        first = store.get_meta("shift_seed_rollout_at")
        store.init()
        self.assertEqual(store.get_meta("shift_seed_rollout_at"), first)


class NotifyMultiUserTest(CompatBase):
    GLOBAL = {"enabled": True, "thresholds": [30, 10, 1],
              "bark": {"url": "https://api.day.app", "key": "owner-key",
                       "group": "stock"},
              "ntfy": {"server": "", "topic": ""}}

    def fake_authmu(self, mapping):
        mod = types.ModuleType("authmu")
        mod.get_user_notify = lambda uid: dict(mapping.get(uid) or {})
        return mock.patch.dict(sys.modules, {"authmu": mod})

    def test_user_conf_personal_and_fallbacks(self):
        with self.fake_authmu({MEMBER: {"bark_url": "https://bark.example",
                                        "bark_key": "member-key",
                                        "ntfy_server": "", "ntfy_topic": ""}}):
            conf = notify.user_conf(MEMBER, self.GLOBAL)
            self.assertEqual(conf["bark"]["key"], "member-key")
            self.assertEqual(conf["bark"]["url"], "https://bark.example")
            self.assertEqual(conf["thresholds"], [30, 10, 1])
            self.assertEqual(notify._channels(conf), ["bark"])
            # owner 无个人配置 → 全局
            self.assertEqual(notify.user_conf(OWNER, self.GLOBAL)["bark"]["key"],
                             "owner-key")
            # 成员无个人配置 → 空通道，不借 owner 的
            conf2 = notify.user_conf(OTHER, self.GLOBAL)
            self.assertEqual(notify._channels(conf2), [])
            self.assertEqual(notify.send("t", "b", False, conf2, dry=False), [])

    def test_user_conf_without_get_user_notify(self):
        mod = types.ModuleType("authmu")                # 接口尚未实现
        with mock.patch.dict(sys.modules, {"authmu": mod}):
            self.assertEqual(notify.user_conf(OWNER, self.GLOBAL)["bark"]["key"],
                             "owner-key")
            self.assertEqual(notify._channels(notify.user_conf(MEMBER, self.GLOBAL)), [])

    def test_active_uids(self):
        self.assertEqual(notify.active_uids(), [OWNER])     # 无 users 表回退
        self.make_users([(OWNER, "2020-01-01 00:00:00", 1),
                         (MEMBER, "2020-01-01 00:00:00", 1),
                         (OTHER, "2020-01-01 00:00:00", 0)])
        self.assertEqual(notify.active_uids(), [OWNER, MEMBER])

    def _due_task(self, uid, title, minutes=10):
        due = (datetime.now(notify.BJ) + timedelta(minutes=minutes)).strftime(
            "%Y-%m-%d %H:%M")
        with store.conn() as c:
            cur = c.execute(
                "INSERT INTO work_types(name,sort,created_at,user_id) VALUES(?,1,?,?)",
                ("清单", store.now_bj(), uid))
            c.execute(
                "INSERT INTO work_tasks(type_id,title,note,due_at,created_at,user_id)"
                " VALUES(?,?,?, ?,?,?)",
                (cur.lastrowid, title, "", due, store.now_bj(), uid))
        return due

    def test_plan_daily_only_owner_and_keys_prefixed(self):
        now = datetime.now(notify.BJ).replace(second=0, microsecond=0)
        self._due_task(MEMBER, "成员任务")
        daily = [{"id": 1, "time": now.strftime("%H:%M"), "text": "每日提醒条目"}]
        with mock.patch.object(notify, "_daily", return_value=daily), \
                mock.patch.object(notify, "_state", return_value={"sent": {}}):
            member_items = notify.plan(now, self.GLOBAL, uid=MEMBER)
            owner_items = notify.plan(now, self.GLOBAL, uid=OWNER)
        self.assertEqual([i["title"] for i in member_items], ["成员任务"])
        self.assertTrue(member_items[0]["key"].startswith(f"{MEMBER}:"))
        self.assertIn("每日提醒条目", [i["title"] for i in owner_items])

    def test_tick_fanout_member_without_channel_not_pushed(self):
        self.make_users([(OWNER, "2020-01-01 00:00:00", 1),
                         (MEMBER, "2020-01-01 00:00:00", 1),
                         (OTHER, "2020-01-01 00:00:00", 1)])
        self._due_task(OWNER, "主人任务")
        self._due_task(MEMBER, "成员任务")
        self._due_task(OTHER, "无通道成员任务")
        sent = []

        def fake_send(title, body, urgent, conf, dry):
            sent.append((title, (conf.get("bark") or {}).get("key")))
            return ["bark"]

        state_path = Path(self.tmp.name) / "notify_state.json"
        conf_path = Path(self.tmp.name) / "notify.json"
        conf_path.write_text(json.dumps(self.GLOBAL), encoding="utf-8")
        with self.fake_authmu({MEMBER: {"bark_key": "member-key"}}), \
                mock.patch.object(notify, "CONF_PATH", conf_path), \
                mock.patch.object(notify, "STATE_PATH", state_path), \
                mock.patch.object(notify, "send", side_effect=fake_send), \
                mock.patch.object(notify, "price_events", return_value=[]), \
                mock.patch.object(sys, "argv", ["notify.py", "--tick"]):
            notify.main()
        self.assertIn(("主人任务", "owner-key"), sent)
        self.assertIn(("成员任务", "member-key"), sent)
        self.assertNotIn("无通道成员任务", [t for t, _ in sent])
        # 无通道成员不写 sent（配好后可补发）
        state = json.loads(state_path.read_text(encoding="utf-8"))
        self.assertFalse(any(k.startswith(f"{OTHER}:") for k in state["sent"]))
        self.assertTrue(any(k.startswith(f"{MEMBER}:") for k in state["sent"]))

    def test_tick_price_events_only_owner(self):
        self.make_users([(OWNER, "2020-01-01 00:00:00", 1),
                         (MEMBER, "2020-01-01 00:00:00", 1)])
        sent = []
        state_path = Path(self.tmp.name) / "notify_state.json"
        conf_path = Path(self.tmp.name) / "notify.json"
        conf_path.write_text(json.dumps(self.GLOBAL), encoding="utf-8")
        events = [{"id": 7, "code": "600000", "name": "浦发银行",
                   "kind": "up", "price": 10.5}]
        with self.fake_authmu({MEMBER: {"bark_key": "member-key"}}), \
                mock.patch.object(notify, "CONF_PATH", conf_path), \
                mock.patch.object(notify, "STATE_PATH", state_path), \
                mock.patch.object(notify, "send",
                                  side_effect=lambda t, b, u, c, dry:
                                  sent.append((t, (c.get("bark") or {}).get("key")))
                                  or ["bark"]), \
                mock.patch.object(notify, "price_events", return_value=events), \
                mock.patch.object(sys, "argv", ["notify.py", "--tick"]):
            notify.main()
        self.assertEqual(sent, [("浦发银行 涨到", "owner-key")])


if __name__ == "__main__":
    unittest.main()


class LegacyCompatTest(CompatBase):
    def test_old_db_without_deleted_columns_migrates(self):
        # 造一个没有 deleted_at/deleted_by 的老库，再 init 应自动补列
        import sqlite3
        old = Path(self.tmp.name) / "old.db"
        c = sqlite3.connect(old)
        c.execute("CREATE TABLE news (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                  " day TEXT NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL,"
                  " body TEXT NOT NULL DEFAULT '', weight INTEGER NOT NULL DEFAULT 1,"
                  " source TEXT NOT NULL DEFAULT 'report', created_at TEXT NOT NULL,"
                  " published_at TEXT, level TEXT, alert INTEGER NOT NULL DEFAULT 0,"
                  " saved INTEGER NOT NULL DEFAULT 0, memo TEXT NOT NULL DEFAULT '',"
                  " tag TEXT NOT NULL DEFAULT '', stock_code TEXT, read_at TEXT,"
                  " UNIQUE(day, category, title))")
        c.execute("INSERT INTO news(day,category,title,created_at) VALUES(?,?,?,?)",
                  (store.today_bj(), "宏观", "老库新闻", store.now_bj()))
        c.commit(); c.close()
        store.DB_PATH = old
        notify.DB_PATH = old
        store.init()
        with store.conn() as conn:
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(news)")}
        self.assertTrue({"deleted_at", "deleted_by"} <= cols)
        self.as_user(OWNER)
        nid = store.list_news()[0]["id"]
        self.assertTrue(store.delete_news(nid, role="owner"))
        self.assertIsNone(store.get_news(nid))

    def test_bulk_delete_forwards_role(self):
        a = self.add_manual("批量软删一")
        b = self.add_manual("批量软删二")
        self.as_user(ADMIN)
        out = store.bulk_delete("news", [a["id"], b["id"]], role="admin")
        self.assertEqual(out["deleted"], 2)
        self.assertEqual(self.news_row(a["id"])["deleted_by"], ADMIN)
        self.as_user(OTHER)
        self.assertEqual(store.list_news(), [])

    def test_upcoming_and_news_days_filtered(self):
        future = (datetime.now(store.BJ) + timedelta(days=3)).strftime("%Y-%m-%d")
        item = self.add_manual("未来日程条目", day=future, category="日程")
        self.as_user(OTHER)
        self.assertEqual([r["id"] for r in store.upcoming_events(14)], [item["id"]])
        self.assertIn(future, store.news_days(30))
        self.as_user(ADMIN)
        store.delete_news(item["id"], role="admin")
        self.as_user(OTHER)
        self.assertEqual(store.upcoming_events(14), [])
        self.assertNotIn(future, store.news_days(30))


class NotifyCliUidTest(CompatBase):
    def test_test_and_doctor_accept_uid(self):
        sent = []
        with mock.patch.object(notify, "send",
                               side_effect=lambda t, b, u, c, dry:
                               sent.append((c.get("bark") or {}).get("key"))
                               or ["bark"]), \
                mock.patch.object(notify, "_conf",
                                  return_value=NotifyMultiUserTest.GLOBAL), \
                mock.patch.object(sys, "argv",
                                  ["notify.py", "--test", "--uid", MEMBER]):
            notify.main()
        # 成员无个人配置：send 收到空通道配置（真实 send 会返回 []）
        self.assertEqual(sent, [None])
        with mock.patch.object(notify, "_conf",
                               return_value=NotifyMultiUserTest.GLOBAL), \
                mock.patch.object(notify, "price_events", return_value=[]), \
                mock.patch.object(sys, "argv",
                                  ["notify.py", "--doctor", "--uid", MEMBER]):
            notify.main()   # 不崩即可
