#!/usr/bin/env python3
"""多用户改造 · 阶段一「expand」迁移脚本（只加列 + 约束重建，不改业务代码）。

用法：
  python3 scripts/migrate_multiuser.py --db data/stock.db --dry-run
  python3 scripts/migrate_multiuser.py --db data/stock.db --apply

设计要点：
- --dry-run 真只读：以 mode=ro 打开，只打印计划（含 news_read 待回填条数、
  重建 DDL 预校验），不建表、不写任何数据。
- 幂等：判定看复合约束是否存在（不只看 user_id 列）——init 先补了 user_id
  列但约束未重建的表，仍会走重建；约束已到位的表跳过。
- 可回滚：--apply 在任何写操作之前用 SQLite backup API 备份成
  <db>.mu-backup-<时间戳>（文件名不覆盖已有备份，备份做 integrity_check）。
- 整体事务：全部 DDL / 回填 / 索引与触发器恢复 / 校验都在一个事务内，
  任一步失败整体回滚，库不留半迁移状态。
- 校验：提交前逐表「行数 + 原始列 SHA256」比对 + user_id 合法性 +
  foreign_key_check，不一致回滚并退出非 0。
- 顺序：先关 foreign_keys，重建后再开并跑 foreign_key_check。
- 不碰公共表：news / news_digest / stock_live_news / meta / qdi_fund / qdi_day 保持原样。
"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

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

# 重建后应存在的复合唯一/PK 列组（判定「约束是否已到位」用，不只看 user_id 列）
EXPECTED_UNIQUE = {
    "stocks": ("user_id", "code"),
    "news_tomb": ("user_id", "hash"),
    "reports": ("user_id", "day", "kind"),
    "report_reads": ("user_id", "report_id"),
    "report_sections": ("user_id", "report_id", "section", "stock_code"),
    "stock_flags": ("user_id", "code", "title"),
    "alerts": ("user_id", "code", "kind"),
    "stock_flag_tomb": ("user_id", "code", "title"),
    "tag_marks": ("user_id", "tag", "code"),
    "focus_step_done": ("user_id", "day", "mode_id", "step_idx"),
    "shift_overrides": ("user_id", "day"),
}

NEW_TABLES = {"news_read":
              "CREATE TABLE IF NOT EXISTS news_read ("
              "user_id TEXT NOT NULL DEFAULT 'u0001', news_id INTEGER NOT NULL,"
              " read_at TEXT NOT NULL, PRIMARY KEY(user_id, news_id))"}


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


def unique_column_sets(c: sqlite3.Connection, table: str) -> list[tuple[str, ...]]:
    """表上全部唯一约束（PK / UNIQUE）的列组，含表内约束与独立唯一索引。"""
    out = []
    for row in c.execute(f'PRAGMA index_list("{table}")'):
        # row: seq, name, unique, origin, partial
        if not row[2]:
            continue
        cols = tuple(r[2] for r in c.execute(f'PRAGMA index_info("{row[1]}")'))
        if cols and all(cols):
            out.append(cols)
    return out


def needs_rebuild(c: sqlite3.Connection, table: str) -> bool:
    """REBUILD 表是否仍需重建：复合约束缺失，或旧单用户唯一约束仍在。"""
    expect = EXPECTED_UNIQUE[table]
    sets = unique_column_sets(c, table)
    if expect not in sets:
        return True
    # 旧约束（如 stocks.code 单列 UNIQUE）还在时，第二用户加同代码仍冲突
    old = expect[1:]
    return old in sets


def build_new_ddl(original: str, table: str, reps: list[tuple[str, str]]) -> str:
    new = re.sub(r'CREATE TABLE (IF NOT EXISTS )?\"?%s\"?\s*\(' % table,
                 'CREATE TABLE "%s__new" (' % table, original, count=1)
    if f'"{table}__new"' not in new:
        raise SystemExit(f"{table}: 无法改写建表 DDL，停止")
    if "user_id" not in new:
        i = new.index("(")
        new = new[:i + 1] + "\n  user_id TEXT NOT NULL DEFAULT 'u0001'," + new[i + 1:]
    tail = None
    for a, b in reps:
        if a == "__TAIL__":
            tail = b
            continue
        if a not in new:
            # 约束片段可能已是新版（如 init 补列后 DDL 含复合约束的一部分）：
            # 只要目标片段已在，就不算不匹配。
            if b in new:
                continue
            raise SystemExit(f"{table}: DDL 里找不到待替换片段 {a!r}，脚本与 schema 不匹配，停止")
        new = new.replace(a, b)
    if tail:
        compact = re.sub(r"\s+", "", new)
        if re.sub(r"\s+", "", tail) not in compact:
            new = new.rstrip()
            if not new.endswith(")"):
                raise SystemExit(f"{table}: DDL 结尾不是 ')'，停止")
            new = new[:-1] + ",\n  " + tail + "\n)"
    return new


def _backup_db(con: sqlite3.Connection, db: Path) -> Path:
    """用 backup API 备份（WAL 下也一致），文件名唯一、不覆盖已有备份。"""
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    for i in range(100):
        suffix = "" if i == 0 else f"-{i}"
        backup = db.with_name(f"{db.name}.mu-backup-{stamp}{suffix}")
        try:
            fd = os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            continue
        os.close(fd)
        break
    else:
        raise SystemExit("备份文件名冲突过多，停止")
    dst = sqlite3.connect(str(backup), timeout=10)
    try:
        con.backup(dst)
        ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        dst.close()
    if ok != "ok":
        backup.unlink(missing_ok=True)
        raise SystemExit(f"备份 integrity_check 失败（{ok}），未做任何改动，停止")
    os.chmod(backup, 0o600)
    return backup


def migrate(db: Path, apply: bool) -> int:
    if not db.exists():
        raise SystemExit(f"库不存在：{db}")
    t0 = time.time()
    if apply:
        con = sqlite3.connect(str(db), timeout=10, isolation_level=None)
    else:
        # dry-run 真只读：mode=ro，任何写都会被 SQLite 拒绝
        uri = "file:" + quote(str(db.resolve())) + "?mode=ro"
        con = sqlite3.connect(uri, uri=True, timeout=10)
    con.row_factory = sqlite3.Row
    try:
        return _migrate(con, db, apply, t0)
    finally:
        con.close()


def _migrate(con: sqlite3.Connection, db: Path, apply: bool, t0: float) -> int:
    existing = {r[0] for r in con.execute("select name from sqlite_master where type='table'")}
    missing = [t for t in PRIVATE_TABLES if t not in existing and t not in NEW_TABLES]
    if missing:
        raise SystemExit(f"缺少预期表：{missing}，可能不是本项目库，停止")
    leftovers = sorted(t for t in existing if t.endswith("__new"))
    if leftovers:
        raise SystemExit(f"存在上次迁移残留表 {leftovers}，请先人工核对后再跑，停止")

    # news_read 回填预览/计划：表不存在，或表存在但为空（旧版 dry-run 建的空表）
    # 且 news 有历史已读时，apply 时回填。表已有数据则不再回填，避免复活已取消的已读。
    news_cols = columns(con, "news") if "news" in existing else []
    backfill_n = 0
    if "read_at" in news_cols:
        backfill_n = con.execute(
            "SELECT count(*) FROM news WHERE read_at IS NOT NULL").fetchone()[0]
    news_read_rows = (con.execute("SELECT count(*) FROM news_read").fetchone()[0]
                      if "news_read" in existing else None)
    do_backfill = backfill_n > 0 and (news_read_rows is None or news_read_rows == 0)

    present = [t for t in PRIVATE_TABLES if t in existing]
    before_cols = {t: columns(con, t) for t in present}
    before = {t: table_hash(con, t, before_cols[t]) for t in present}
    index_rows = con.execute(
        "select name, tbl_name, sql from sqlite_master where type='index' and sql is not null"
    ).fetchall()
    trigger_rows = con.execute(
        "select name, tbl_name, sql from sqlite_master where type='trigger' and sql is not null"
    ).fetchall()

    plan = []
    new_ddls: dict[str, str] = {}
    for t in PRIVATE_TABLES:
        if t not in existing:
            plan.append((t, "create+backfill" if do_backfill else "create"))
            continue
        cols = columns(con, t)
        if t in REBUILD and needs_rebuild(con, t):
            ddl = con.execute("select sql from sqlite_master where name=? and type='table'",
                              (t,)).fetchone()[0] or ""
            # 预校验（含 dry-run）：DDL 片段不匹配在动手前就停
            new_ddls[t] = build_new_ddl(ddl, t, REBUILD[t])
            plan.append((t, "rebuild+user_id"))
        elif "user_id" in cols:
            extra = "（空表，待回填已读）" if t == "news_read" and do_backfill else ""
            plan.append((t, f"skip:已有 user_id{extra}"))
        else:
            plan.append((t, "add user_id"))

    print("迁移计划：")
    for t, act in plan:
        n = before[t][0] if t in before else 0
        print(f"  {t:<18} {act}  行数={n}")
    if do_backfill:
        print(f"  news_read 回填 owner 历史已读 {backfill_n} 条（apply 时执行）")
    if not apply:
        print("\n--dry-run：只打印计划，未改动数据库。")
        return 0

    # 备份在任何写操作之前
    backup = _backup_db(con, db)
    print(f"已备份：{backup}")

    rebuilt = {t for t, act in plan if act == "rebuild+user_id"}
    con.execute("PRAGMA foreign_keys=OFF")
    con.execute("BEGIN IMMEDIATE")
    try:
        for t, ddl in NEW_TABLES.items():
            if t not in existing:
                con.execute(ddl)
        con.execute("CREATE INDEX IF NOT EXISTS idx_news_read_user_time"
                    " ON news_read(user_id, read_at)")
        if do_backfill:
            n = con.execute(
                "INSERT OR IGNORE INTO news_read(user_id, news_id, read_at)"
                " SELECT 'u0001', id, read_at FROM news WHERE read_at IS NOT NULL").rowcount
            print(f"  news_read 回填 owner 已读 {n} 条")

        for t, act in plan:
            if act == "add user_id":
                con.execute(f"ALTER TABLE \"{t}\" ADD COLUMN user_id TEXT NOT NULL DEFAULT 'u0001'")
            elif act == "rebuild+user_id":
                con.execute(new_ddls[t])
                old_cols = before_cols[t]
                sel_cols = []
                for x in old_cols:
                    if x == "user_id":
                        # 已有 user_id 保留原值（空值归 owner），列清单不重复
                        sel_cols.append("COALESCE(NULLIF(\"user_id\",''),'u0001')")
                    else:
                        sel_cols.append(f'"{x}"')
                target = ",".join(f'"{x}"' for x in old_cols)
                sel = ",".join(sel_cols)
                if "user_id" not in old_cols:
                    target += ",user_id"
                    sel += ",'u0001'"
                con.execute(f"INSERT INTO \"{t}__new\" ({target}) SELECT {sel} FROM \"{t}\"")
                con.execute(f'DROP TABLE "{t}"')
                con.execute(f'ALTER TABLE "{t}__new" RENAME TO "{t}"')

        # 恢复被 DROP 带走的索引/触发器。重建表上「不含 user_id 的独立唯一索引」
        # 会把单用户唯一加回来，跳过并告警；其余恢复失败一律回滚，不吞错。
        restored = 0
        for name, tbl, sql in index_rows:
            if tbl not in rebuilt:
                continue
            if con.execute("select 1 from sqlite_master where type='index' and name=?",
                           (name,)).fetchone():
                continue
            m = re.match(r"\s*CREATE\s+(UNIQUE\s+)?INDEX", sql, re.I)
            cols_m = re.search(r"\(([^)]*)\)\s*$", sql.strip())
            idx_cols = [c.strip().strip('"').split()[0].strip('"')
                        for c in (cols_m.group(1).split(",") if cols_m else [])]
            if m and m.group(1) and "user_id" not in idx_cols:
                print(f"  警告：跳过恢复单用户唯一索引 {name}（{tbl} 已改复合约束）")
                continue
            con.execute(sql)
            restored += 1
        for name, tbl, sql in trigger_rows:
            if tbl not in rebuilt:
                continue
            if con.execute("select 1 from sqlite_master where type='trigger' and name=?",
                           (name,)).fetchone():
                continue
            con.execute(sql)
            restored += 1

        # 提交前校验：不一致就回滚，迁移不生效
        # news_read 本次回填是预期变化，不参与前后哈希比对
        hash_tables = [t for t in present if not (t == "news_read" and do_backfill)]
        after = {t: table_hash(con, t, before_cols[t]) for t in hash_tables}
        bad = {t: (before[t], after[t]) for t in hash_tables if before[t] != after[t]}
        bad_uid = {}
        for t in PRIVATE_TABLES:
            rows = con.execute(
                f"select distinct user_id from \"{t}\" where user_id is null or user_id=''"
                f" or user_id not like 'u%'").fetchall()
            if rows:
                bad_uid[t] = [r[0] for r in rows][:3]
        fk = con.execute("PRAGMA foreign_key_check").fetchall()
        total_idx = con.execute(
            "select count(*) from sqlite_master where type='index' and sql is not null"
        ).fetchone()[0]
        if bad or bad_uid or fk:
            con.execute("ROLLBACK")
            print(f"校验失败，已整体回滚（备份：{backup}）")
            if bad:
                print("不一致：", bad)
            if bad_uid:
                print("user_id 归属不合法（应为 u**** 形式）：", bad_uid)
            if fk:
                print("外键检查失败：", fk[:3])
            return 1
        con.execute("COMMIT")
    except BaseException:
        try:
            con.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        con.execute("PRAGMA foreign_keys=ON")

    print(f"\n校验：{len(hash_tables)}/{len(hash_tables)} 表 行数+内容一致")
    print("外键检查：通过")
    print(f"索引总数：{total_idx}（本次补建 {restored}）")
    print(f"耗时：{time.time() - t0:.2f}s")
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
