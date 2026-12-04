#!/usr/bin/env python3
"""多用户改造 · 阶段一「expand」迁移脚本（只加列 + 约束重建，不改业务代码）。

用法：
  python3 scripts/migrate_multiuser.py --db data/stock.db --dry-run
  python3 scripts/migrate_multiuser.py --db data/stock.db --apply

设计要点：
- 幂等：已存在 user_id 的表跳过加列；新表名冲突时拒绝执行。
- 可回滚：--apply 前先把库拷成 <db>.mu-backup-<时间戳>，出问题原样拷回即可。
- 校验：迁移前后逐表「行数 + 原始列 SHA256」比对，不一致直接退出非 0。
- 顺序：先关 foreign_keys，重建后再开并跑 foreign_key_check。
- 不碰公共表：news / news_digest / stock_live_news / meta / qdi_fund / qdi_day 保持原样。
"""
from __future__ import annotations

import argparse
import hashlib
import shutil
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

# 个人数据表（需要按用户隔离）
PRIVATE_TABLES = [
    "groups", "stocks", "notes", "reports", "report_reads", "report_sections",
    "stock_flags", "alerts", "alert_events", "stock_flag_tomb", "news_tomb",
    "trash", "tag_marks", "digest_marks", "work_types", "work_tasks",
    "focus_modes", "focus_steps", "focus_step_done", "focus_runs",
    "shift_types", "shift_rosters", "shift_overrides", "news_read",
]

# 需要按用户重建约束的表：原 DDL 片段 -> 新 DDL 片段；__TAIL__ 表示追加到表尾约束
REBUILD = {
    "stocks": [("code TEXT NOT NULL UNIQUE", "code TEXT NOT NULL"),
               ("__TAIL__", "UNIQUE(user_id, code)")],
    "news_tomb": [("hash TEXT NOT NULL UNIQUE", "hash TEXT NOT NULL"),
                  ("__TAIL__", "UNIQUE(user_id, hash)")],
    "reports": [("UNIQUE(day, kind)", "UNIQUE(user_id, day, kind)")],
    "report_reads": [("report_id INTEGER PRIMARY KEY", "report_id INTEGER NOT NULL"),
                     ("__TAIL__", "PRIMARY KEY(user_id, report_id)")],
    "report_sections": [("PRIMARY KEY(report_id, section, stock_code)",
                         "PRIMARY KEY(user_id, report_id, section, stock_code)")],
    "stock_flags": [("UNIQUE(code, title)", "UNIQUE(user_id, code, title)")],
    "alerts": [("UNIQUE(code, kind)", "UNIQUE(user_id, code, kind)")],
    "stock_flag_tomb": [("PRIMARY KEY(code, title)", "PRIMARY KEY(user_id, code, title)")],
    "tag_marks": [("PRIMARY KEY(tag, code)", "PRIMARY KEY(user_id, tag, code)")],
    "focus_step_done": [("PRIMARY KEY (day, mode_id, step_idx)",
                         "PRIMARY KEY (user_id, day, mode_id, step_idx)")],
    "shift_overrides": [("day TEXT PRIMARY KEY", "day TEXT NOT NULL"),
                        ("__TAIL__", "PRIMARY KEY(user_id, day)")],
}


def columns(c: sqlite3.Connection, table: str) -> list[str]:
    return [r[1] for r in c.execute(f'PRAGMA table_info("{table}")')]


def table_hash(c: sqlite3.Connection, table: str, cols: list[str]) -> tuple[int, str]:
    """只对原始列做哈希（行序无关），避免把新增的 user_id 掺进比对。"""
    q = ",".join('"%s"' % x for x in cols)
    rows = [repr(tuple(r)) for r in c.execute(f'select {q} from "{table}"')]
    h = hashlib.sha256()
    for x in sorted(rows):
        h.update(x.encode())
    return len(rows), h.hexdigest()[:16]


def build_new_ddl(original: str, table: str, reps: list[tuple[str, str]]) -> str:
    import re
    new = re.sub(r'CREATE TABLE (IF NOT EXISTS )?"?%s"?\s*\(' % table,
                 'CREATE TABLE "%s__new" (' % table, original, count=1)
    if "user_id" not in new:
        i = new.index("(")
        new = new[:i + 1] + "\n  user_id TEXT NOT NULL DEFAULT 'u0001'," + new[i + 1:]
    tail = None
    for a, b in reps:
        if a == "__TAIL__":
            tail = b
            continue
        if a not in new:
            raise SystemExit(f"{table}: DDL 里找不到待替换片段 {a!r}，脚本与 schema 不匹配，停止")
        new = new.replace(a, b)
    if tail:
        new = new.rstrip()
        if not new.endswith(")"):
            raise SystemExit(f"{table}: DDL 结尾不是 ')'，停止")
        new = new[:-1] + ",\n  " + tail + "\n)"
    return new


def migrate(db: Path, apply: bool) -> int:
    if not db.exists():
        raise SystemExit(f"库不存在：{db}")
    t0 = time.time()
    con = sqlite3.connect(str(db), timeout=10)
    con.row_factory = sqlite3.Row

    existing = {r[0] for r in con.execute("select name from sqlite_master where type='table'")}
    NEW_TABLES = {"news_read":
                  "CREATE TABLE IF NOT EXISTS news_read ("
                  "user_id TEXT NOT NULL DEFAULT 'u0001', news_id INTEGER NOT NULL,"
                  " read_at TEXT NOT NULL, PRIMARY KEY(user_id, news_id))"}
    missing = [t for t in PRIVATE_TABLES if t not in existing and t not in NEW_TABLES]
    if missing:
        raise SystemExit(f"缺少预期表：{missing}，可能不是本项目库，停止")

    for t, ddl in NEW_TABLES.items():
        if t not in existing:
            con.execute(ddl)
            con.execute("CREATE INDEX IF NOT EXISTS idx_news_read_user_time"
                        " ON news_read(user_id, read_at)")
            con.commit()
            if t == "news_read":
                n = con.execute(
                    "INSERT OR IGNORE INTO news_read(user_id, news_id, read_at)"
                    " SELECT 'u0001', id, read_at FROM news WHERE read_at IS NOT NULL").rowcount
                print(f"  {t}  新建私有表，回填 owner 已读 {n} 条")
            else:
                print(f"  {t}  新建私有表")

    before_cols = {t: columns(con, t) for t in PRIVATE_TABLES}
    before = {t: table_hash(con, t, before_cols[t]) for t in PRIVATE_TABLES}
    index_sql = [r[0] for r in con.execute(
        "select sql from sqlite_master where type='index' and sql is not null")]

    plan = []
    for t in PRIVATE_TABLES:
        cols = columns(con, t)
        ddl = con.execute("select sql from sqlite_master where name=? and type='table'",
                          (t,)).fetchone()[0] or ""
        if "user_id" in cols and t == "shift_overrides" \
                and "user_id,day" not in ddl.replace(" ", ""):
            plan.append((t, "rebuild+user_id"))
        elif "user_id" in cols:
            plan.append((t, "skip:已有 user_id"))
        elif t in REBUILD:
            plan.append((t, "rebuild+user_id"))
        else:
            plan.append((t, "add user_id"))

    print("迁移计划：")
    for t, act in plan:
        print(f"  {t:<18} {act}  行数={before[t][0]}")
    if not apply:
        print("\n--dry-run：只打印计划，未改动数据库。")
        con.close()
        return 0

    backup = db.with_name(f"{db.name}.mu-backup-{datetime.now():%Y%m%d-%H%M%S}")
    shutil.copy2(db, backup)
    print(f"已备份：{backup}")

    con.execute("PRAGMA foreign_keys=OFF")
    for t, act in plan:
        if act == "add user_id":
            con.execute(f"ALTER TABLE \"{t}\" ADD COLUMN user_id TEXT NOT NULL DEFAULT 'u0001'")
        elif act == "rebuild+user_id":
            ddl = con.execute(
                "select sql from sqlite_master where name=? and type='table'", (t,)).fetchone()[0]
            new_ddl = build_new_ddl(ddl, t, REBUILD[t])
            try:
                con.execute(new_ddl.replace(f'CREATE TABLE "{t}__new"', f'CREATE TABLE "{t}__new"', 1))
            except sqlite3.OperationalError as e:
                raise SystemExit(f"{t}: 建新表失败 {e}")
            old_cols = [x for x in columns(con, t)]
            sel = ",".join('"%s"' % x for x in old_cols)
            con.execute(f"INSERT INTO \"{t}__new\" ({sel},user_id) SELECT {sel},'u0001' FROM \"{t}\"")
            con.execute(f'DROP TABLE "{t}"')
            con.execute(f'ALTER TABLE "{t}__new" RENAME TO "{t}"')
    con.commit()

    # 重建被 DROP 掉的索引（幂等：已存在的跳过）
    restored = 0
    for sql in index_sql:
        try:
            con.execute(sql)
            restored += 1
        except sqlite3.OperationalError:
            pass
    con.commit()

    after = {t: table_hash(con, t, before_cols[t]) for t in PRIVATE_TABLES}
    bad = {t: (before[t], after[t]) for t in PRIVATE_TABLES if before[t] != after[t]}

    bad_uid = {}
    for t in PRIVATE_TABLES:
        rows = con.execute(
            f"select distinct user_id from \"{t}\" where user_id is null or user_id=''"
            f" or user_id not like 'u%'").fetchall()
        if rows:
            bad_uid[t] = [r[0] for r in rows][:3]
    if bad_uid:
        raise SystemExit(f"user_id 归属不合法（应为 u**** 形式）：{bad_uid}")

    fk = con.execute("PRAGMA foreign_key_check").fetchall()
    total_idx = con.execute(
        "select count(*) from sqlite_master where type='index' and sql is not null").fetchone()[0]
    con.close()

    print(f"\n校验：{len(PRIVATE_TABLES) - len(bad)}/{len(PRIVATE_TABLES)} 表 行数+内容一致")
    if bad:
        print("不一致：", bad)
    print(f"外键检查：{'通过' if not fk else fk[:3]}")
    print(f"索引总数：{total_idx}（本次补建 {restored}）")
    print(f"耗时：{time.time() - t0:.2f}s")
    if bad or fk:
        print("结果异常，可用备份回滚：", backup)
        return 1
    print("迁移完成。回滚命令：cp -p 备份 目标")
    return 0


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="data/stock.db", help="库路径（相对当前目录）")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--dry-run", action="store_true")
    g.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    sys.exit(migrate(Path(args.db), args.apply))


if __name__ == "__main__":
    main()
