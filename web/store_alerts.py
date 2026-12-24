"""价格提醒存储（批次4架构拆分：由 store.py 等价搬移，行为不变）。

conn/uid/now_bj/_lock 从 store 取同一对象：conn 的全局仍是 store 模块，
monkeypatch store.DB_PATH 照常生效；_lock 与 store 内其余写路径共用一把。
store.py 在原位置再导出本模块全部名字，原 import 接口不变。
"""
from __future__ import annotations

from store import _lock, conn, now_bj, uid  # noqa: F401


# ---------- alerts ----------
ALERT_KINDS = ("up", "down", "pct")


def list_price_alerts(active_only: bool = False) -> list[dict]:
    sql = "SELECT * FROM alerts WHERE user_id=?" + (" AND active=1" if active_only else "") \
        + " ORDER BY created_at DESC"
    with conn() as c:
        return [dict(r) for r in c.execute(sql, (uid(),))]


def get_price_alert(code: str, kind: str) -> dict | None:
    with conn() as c:
        r = c.execute("SELECT * FROM alerts WHERE code=? AND kind=? AND user_id=?",
                      (code, kind, uid())).fetchone()
    return dict(r) if r else None


def upsert_price_alert(code: str, name: str, kind: str, value: float) -> dict:
    if kind not in ALERT_KINDS:
        raise ValueError("kind 只支持 up / down / pct")
    with _lock, conn() as c:
        c.execute(
            "INSERT INTO alerts(code,name,kind,value,active,created_at,user_id) VALUES(?,?,?,?,1,?,?)"
            # 改阈值就重新武装一次，否则把「涨到 5」改到 6 时，价格已经在 6 以上却永远不会响
            " ON CONFLICT(user_id,code,kind) DO UPDATE SET value=excluded.value, active=1, name=excluded.name,"
            " armed=CASE WHEN alerts.value<>excluded.value THEN 1 ELSE alerts.armed END",
            (code, name or code, kind, float(value), now_bj(), uid()),
        )
        return dict(c.execute("SELECT * FROM alerts WHERE code=? AND kind=? AND user_id=?",
                              (code, kind, uid())).fetchone())


def delete_price_alert(aid: int) -> None:
    with _lock, conn() as c:
        c.execute("DELETE FROM alerts WHERE id=? AND user_id=?", (aid, uid()))


def _alert_gap_ok(last: str, ts: str, minutes: int = 30) -> bool:
    """距上次触发是否已过冷却时间（分钟）。时间都是北京时间字符串。"""
    if not last:
        return True
    try:
        a = datetime.strptime(last[:19], "%Y-%m-%d %H:%M:%S")
        b = datetime.strptime(ts[:19], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return True
    return (b - a).total_seconds() >= minutes * 60


def fire_price_alert(alert_id: int, price: float) -> dict | None:
    """触发一次：写事件 + 记 last_fired。条件没回落的这段时间里不再重复发（边沿触发）。"""
    ts = now_bj()
    with _lock, conn() as c:
        a = c.execute("SELECT * FROM alerts WHERE id=? AND user_id=?", (alert_id, uid())).fetchone()
        if not a:
            return None
        if not int(a["armed"] if a["armed"] is not None else 1):
            return None
        if not _alert_gap_ok(a["last_fired"] or "", ts):
            return None
        c.execute("UPDATE alerts SET last_fired=?, armed=0 WHERE id=?", (ts, alert_id))
        cur = c.execute(
            "INSERT INTO alert_events(alert_id,code,name,kind,value,price,fired_at,user_id)"
            " VALUES(?,?,?,?,?,?,?,?)",
            (alert_id, a["code"], a["name"], a["kind"], a["value"], price, ts, uid()),
        )
        return dict(c.execute("SELECT * FROM alert_events WHERE id=? AND user_id=?",
                              (cur.lastrowid, uid())).fetchone())


def arm_price_alert(alert_id: int) -> None:
    """条件回落：重新武装，等下一次命中再发。已经是武装状态就不写库。"""
    with _lock, conn() as c:
        c.execute("UPDATE alerts SET armed=1 WHERE id=? AND armed=0 AND user_id=?", (alert_id, uid()))


def list_price_alert_events(limit: int = 50, unread_only: bool = False) -> list[dict]:
    sql = "SELECT * FROM alert_events WHERE user_id=?" + (" AND read_at IS NULL" if unread_only else "") \
        + " ORDER BY fired_at DESC LIMIT ?"
    with conn() as c:
        return [dict(r) for r in c.execute(sql, (uid(), int(limit)))]


def mark_price_alert_events_read() -> int:
    with _lock, conn() as c:
        cur = c.execute("UPDATE alert_events SET read_at=? WHERE read_at IS NULL AND user_id=?",
                        (now_bj(), uid()))
        return cur.rowcount


