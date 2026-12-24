"""新闻总结/标注存储（批次4架构拆分：由 store.py 等价搬移，行为不变）。

conn/uid/now_bj/_lock/_row/BJ 从 store 取同一对象（conn 全局仍是 store，
monkeypatch store.DB_PATH 照常生效）。store.py 原位置再导出，接口不变；
DIGEST_KEEP_DAYS 等常量随段搬移并再导出，默认值绑定语义与拆分前一致。
"""
from __future__ import annotations

from datetime import datetime, timedelta

from store import BJ, _lock, _row, conn, now_bj, uid  # noqa: F401


# ---------- 新闻总结（每天 08:00 / 20:00 各一张：上一张卡以来的新闻分领域汇总） ----------
DIGEST_KEEP_DAYS = 30  # 用户要求：故事线看更长周期；留最近 30 天（每天早/晚两张，最多 60 张）供跨卡反查
DIGEST_SLOTS = ("am", "pm")


def prune_digests(keep_days: int = DIGEST_KEEP_DAYS) -> int:
    """删掉早于「今天-(keep_days-1)」的总结卡片，只留最近 keep_days 天。"""
    cutoff = (datetime.now(BJ) - timedelta(days=max(0, keep_days - 1))).strftime("%Y-%m-%d")
    with _lock, conn() as c:
        n = c.execute("SELECT COUNT(*) FROM news_digest WHERE day < ?", (cutoff,)).fetchone()[0]
        c.execute("DELETE FROM news_digest WHERE day < ?", (cutoff,))
        # 用户选择「标注随总结一起清理」：卡片过期后，上面的标红 / 批注也一起走
        c.execute("DELETE FROM digest_marks WHERE day < ? AND user_id=?", (cutoff, uid()))
    return n


def upsert_digest(day: str, content: str, total: int = 0, slot: str = "am",
                  window_start: str = "", window_end: str = "") -> dict:
    slot = (slot or "am").strip().lower()
    if slot not in DIGEST_SLOTS:
        raise ValueError(f"bad digest slot: {slot!r}")
    ts = now_bj()
    with _lock, conn() as c:
        c.execute(
            "INSERT INTO news_digest(day,slot,content,total,window_start,window_end,created_at,updated_at)"
            " VALUES(?,?,?,?,?,?,?,?)"
            " ON CONFLICT(day,slot) DO UPDATE SET content=excluded.content, total=excluded.total,"
            " window_start=excluded.window_start, window_end=excluded.window_end,"
            " updated_at=excluded.updated_at",
            (day, slot, content, int(total or 0), window_start or "", window_end or "", ts, ts),
        )
        r = c.execute("SELECT * FROM news_digest WHERE day=? AND slot=?", (day, slot)).fetchone()
    prune_digests()
    return _row(r)


def get_digest(day: str, slot: str = "am") -> dict | None:
    """取某天某个时段的一张总结；语音朗读按 day+slot 取正文做缓存键。"""
    with conn() as c:
        r = c.execute("SELECT * FROM news_digest WHERE day=? AND slot=?", (day, slot)).fetchone()
    return _row(r) if r else None


def list_digests(frm: str | None = None, to: str | None = None, limit: int = 60) -> list[dict]:
    sql = "SELECT * FROM news_digest WHERE 1=1"
    args: list = []
    if frm:
        sql += " AND day>=?"
        args.append(frm)
    if to:
        sql += " AND day<=?"
        args.append(to)
    # 同一天晚班（pm）排在早班（am）前面，最新一张永远在最上面
    sql += " ORDER BY day DESC, slot DESC LIMIT ?"
    args.append(limit)
    with conn() as c:
        return [_row(r) for r in c.execute(sql, args).fetchall()]


def count_digests(frm: str | None = None, to: str | None = None) -> int:
    """当前保留的总结卡片总数（前端「查看更多」用真实总数，不按已加载条数算）。"""
    sql = "SELECT COUNT(*) FROM news_digest WHERE 1=1"
    args: list = []
    if frm:
        sql += " AND day>=?"
        args.append(frm)
    if to:
        sql += " AND day<=?"
        args.append(to)
    with conn() as c:
        return int(c.execute(sql, args).fetchone()[0])


def delete_digest(day: str, slot: str | None = None) -> bool:
    with _lock, conn() as c:
        if slot:
            cur = c.execute("DELETE FROM news_digest WHERE day=? AND slot=?", (day, slot))
            c.execute("DELETE FROM digest_marks WHERE day=? AND slot=? AND user_id=?",
                      (day, slot, uid()))
        else:
            cur = c.execute("DELETE FROM news_digest WHERE day=?", (day,))
            c.execute("DELETE FROM digest_marks WHERE day=? AND user_id=?", (day, uid()))
    return cur.rowcount > 0


# ---------- 新闻总结标注（标红 / 下划线 / 批注） ----------
DIGEST_MARK_STYLES = ("red", "underline", "note")


def list_digest_marks(frm: str | None = None, to: str | None = None,
                      q: str | None = None, limit: int = 500) -> list[dict]:
    sql = "SELECT * FROM digest_marks WHERE user_id=?"
    args: list = [uid()]
    if frm:
        sql += " AND day>=?"
        args.append(frm)
    if to:
        sql += " AND day<=?"
        args.append(to)
    if q:
        sql += " AND (quote LIKE ? OR note LIKE ?)"
        args += [f"%{q}%", f"%{q}%"]
    sql += " ORDER BY day DESC, slot DESC, block, start_off, id LIMIT ?"
    args.append(max(1, min(int(limit or 500), 2000)))
    with conn() as c:
        return [_row(r) for r in c.execute(sql, args).fetchall()]


def add_digest_mark(day: str, slot: str, block: str, start_off: int, end_off: int,
                    quote: str, style: str = "red", note: str = "") -> dict:
    slot = (slot or "am").strip().lower()
    style = (style or "red").strip().lower()
    if slot not in DIGEST_SLOTS:
        raise ValueError(f"bad digest slot: {slot!r}")
    if style not in DIGEST_MARK_STYLES:
        raise ValueError(f"bad digest mark style: {style!r}")
    ts = now_bj()
    with _lock, conn() as c:
        cur = c.execute(
            "INSERT INTO digest_marks(day,slot,block,start_off,end_off,quote,style,note,created_at,updated_at,user_id)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (day, slot, block, int(start_off), int(end_off), quote, style, note or "", ts, ts, uid()),
        )
        r = c.execute("SELECT * FROM digest_marks WHERE id=? AND user_id=?",
                      (cur.lastrowid, uid())).fetchone()
    return _row(r)


def update_digest_mark(mid: int, style: str | None = None, note: str | None = None) -> dict | None:
    with _lock, conn() as c:
        row = c.execute("SELECT * FROM digest_marks WHERE id=? AND user_id=?", (mid, uid())).fetchone()
        if not row:
            return None
        new_style = (style or "").strip().lower() if style is not None else row["style"]
        if new_style not in DIGEST_MARK_STYLES:
            raise ValueError(f"bad digest mark style: {new_style!r}")
        c.execute(
            "UPDATE digest_marks SET style=?, note=?, updated_at=? WHERE id=? AND user_id=?",
            (new_style, note if note is not None else row["note"], now_bj(), mid, uid()),
        )
        r = c.execute("SELECT * FROM digest_marks WHERE id=? AND user_id=?", (mid, uid())).fetchone()
    return _row(r)


def delete_digest_mark(mid: int) -> bool:
    with _lock, conn() as c:
        cur = c.execute("DELETE FROM digest_marks WHERE id=? AND user_id=?", (mid, uid()))
    return cur.rowcount > 0


def news_between(start: str, end: str, limit: int = 4000) -> list[dict]:
    """按发布时间的闭区间取新闻（新闻总结的取数口）。"""
    with conn() as c:
        rows = c.execute(
            "SELECT id,day,category,title,body,source,level,published_at,created_at FROM news"
            " WHERE deleted_at IS NULL"
            " AND COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) <= ?"
            " ORDER BY COALESCE(published_at, created_at) ASC LIMIT ?",
            (start, end, limit),
        ).fetchall()
    return [_row(r) for r in rows]


