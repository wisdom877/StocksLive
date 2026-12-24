import time
import unittest
from unittest import mock

import notify
import quotes


class MergePushTest(unittest.TestCase):
    def test_single_unchanged(self):
        self.assertEqual(
            notify.merge_push([{"title": "吃药", "body": "还有 1 分钟", "urgent": True}]),
            ("吃药", "还有 1 分钟", True))

    def test_multi_merged_one_message(self):
        title, body, urgent = notify.merge_push([
            {"title": "准备健身结束", "body": "下一步健身中", "urgent": False},
            {"title": "吃药", "body": "20:00 截止", "urgent": True},
            {"title": "纳指ETF 价格提醒", "body": "现价 2.7", "urgent": True},
        ])
        self.assertEqual(title, "3 条提醒")
        self.assertEqual(body.count("\n"), 2)
        self.assertIn("吃药", body)
        self.assertTrue(urgent)


class SourceStatusTest(unittest.TestCase):
    def setUp(self):
        self.rows = {"000001": {"source": "tx", "stale": True, "price": 1}}
        for st in quotes._source_state.values():
            st.update(ok_at=0.0, fail_at=0.0, error="")

    def test_closed_market_stale_not_degraded(self):
        quotes._source_state["eastmoney"].update(fail_at=time.time(), error="断连")
        with mock.patch.object(quotes, "market_status",
                               return_value={"state": "closed", "text": "已收盘"}):
            out = quotes.source_status(self.rows)
        self.assertFalse(out["degraded"])
        self.assertEqual(out["message"], "")

    def test_backup_fail_only_not_anomaly(self):
        quotes._source_state["eastmoney"].update(fail_at=time.time(), error="断连")
        quotes._source_state["sina"].update(fail_at=time.time(), error="空响应")
        with mock.patch.object(quotes, "market_status",
                               return_value={"state": "open", "text": "交易中"}):
            out = quotes.source_status(self.rows)
        self.assertNotEqual(out["message"], "行情源异常，沿用上次数据")

    def test_tencent_fail_open_is_anomaly(self):
        quotes._source_state["tencent"].update(fail_at=time.time(), error="timeout")
        with mock.patch.object(quotes, "market_status",
                               return_value={"state": "open", "text": "交易中"}):
            out = quotes.source_status(self.rows)
        self.assertTrue(out["degraded"])
        self.assertEqual(out["message"], "行情源异常，沿用上次数据")


if __name__ == "__main__":
    unittest.main()
