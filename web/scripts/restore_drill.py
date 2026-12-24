#!/usr/bin/env python3
"""05-存储与备份：恢复演练（真验备份，不拷现库充数）

用途：从备份目录取最新一份 stock-*.db 备份，拷到临时目录后在副本上做
     integrity_check 与表数核对，证明「备份能恢复、恢复后能读」。
     默认模式另验最新全量集 full-<时间戳>/：manifest 里每个 ok 的库
     integrity_check+关键表、key-encryption.key 存在且非空。

用法：
    python3 scripts/restore_drill.py                  # 验 data/backups 最新备份
    python3 scripts/restore_drill.py --backup-dir /x  # 指定备份目录
    python3 scripts/restore_drill.py --backup /x/stock-....db  # 指定某份备份
    python3 scripts/restore_drill.py --db stock       # 显式演练现库 data/stock.db（旧模式）
    python3 scripts/restore_drill.py --out /tmp/x     # 指定产物目录

判定：备份缺失/过旧（默认 >48h，--max-age-hours 0 关闭）/integrity 非 ok/表数 0
     → 退出码 1；--db 指定的现库不存在同样算失败，不再 missing 也 PASS。
本脚本不写 data/、不删备份、不改 VERSION。产物目录 700、副本 600；
D-13: 同级 drill-* 产物目录限量保留（默认最近 5 份，--keep 调整），旧的自动清理。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
_NAME_RX = re.compile(r"^stock-(\d{8})-(\d{6})(?:-\d+)?(?:-\d+)?\.db$")
_OLD_RX = re.compile(r"^stock-(\d{4})-(\d{2})-(\d{2})\.db$")


def md5(p: Path) -> str:
    h = hashlib.md5()
    with p.open("rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()[:12]


def _name_time(p: Path) -> datetime | None:
    m = _NAME_RX.match(p.name)
    if m:
        try:
            return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
        except ValueError:
            return None
    m = _OLD_RX.match(p.name)
    if m:
        try:
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    return None


def latest_backup(backup_dir: Path) -> Path | None:
    cands = [(t, p) for p in backup_dir.glob("stock-*.db")
             if (t := _name_time(p)) is not None]
    if not cands:
        return None
    return max(cands, key=lambda x: (x[0], x[1].name))[1]


def _check_copy(dst: Path) -> tuple[int, str]:
    with sqlite3.connect(dst, timeout=10) as c:
        tbl = len(c.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall())
        qc = c.execute("PRAGMA integrity_check").fetchone()[0]
    return tbl, qc


def drill_backup(src: Path, out: Path, max_age_hours: float) -> dict:
    """把备份文件拷到产物目录再验副本——模拟真恢复，而不是打开现库。"""
    row: dict = {"db": "stock", "source": "backup", "backup": str(src)}
    if not src.exists():
        row.update({"state": "missing", "error": "备份文件不存在"})
        return row
    when = _name_time(src)
    if when is not None:
        age_h = (datetime.now() - when).total_seconds() / 3600
        row["backup_age_hours"] = round(age_h, 1)
        if max_age_hours > 0 and age_h > max_age_hours:
            row.update({"state": "fail",
                        "error": f"最新备份已 {age_h:.1f}h 未更新（上限 {max_age_hours}h）"})
            return row
    row["size"] = src.stat().st_size
    if row["size"] == 0:
        row.update({"state": "fail", "error": "备份是空文件"})
        return row
    dst = out / "stock.db"
    try:
        shutil.copyfile(src, dst)
        os.chmod(dst, 0o600)
        tbl, qc = _check_copy(dst)
        row.update({"copy_size": dst.stat().st_size, "copy_md5": md5(dst),
                    "tables": tbl, "integrity_check": qc})
        row["state"] = "ok" if (qc == "ok" and tbl > 0) else "fail"
    except Exception as e:  # 演练失败也要留证据，不吞异常
        row.update({"state": "error", "error": f"{type(e).__name__}: {e}"})
    return row


def drill_live(name: str, out: Path, data_dir: Path) -> dict:
    """显式 --db 时的旧模式：在线拷贝现库。缺失算失败。"""
    src = data_dir / f"{name}.db"
    row: dict = {"db": name, "source": "live"}
    if not src.exists():
        row.update({"state": "missing", "error": f"现库不存在：{src}"})
        return row
    before = md5(src)
    dst = out / f"{name}.db"
    row.update({"size": src.stat().st_size, "src_md5_before": before})
    try:
        # 普通连接（非 mode=ro）：停机 WAL 无 -shm 时只读连接可能打不开
        with sqlite3.connect(src, timeout=10) as s, sqlite3.connect(dst) as d:
            s.backup(d)
        os.chmod(dst, 0o600)
        tbl, qc = _check_copy(dst)
        row.update({"copy_size": dst.stat().st_size, "copy_md5": md5(dst),
                    "tables": tbl, "integrity_check": qc})
        row["state"] = "ok" if (qc == "ok" and tbl > 0) else "fail"
    except Exception as e:
        row.update({"state": "error", "error": f"{type(e).__name__}: {e}"})
    row["src_md5_after"] = md5(src)
    row["readonly_ok"] = row["src_md5_after"] == before
    return row


_DRILL_RX = re.compile(r"^drill-\d{8}-\d{6}$")


def _prune_drills(out: Path, keep: int) -> int:
    """D-13: 限量保留产物目录。只清理与本次产物同级、命名为 drill-时间戳、
    且内含 .db 副本的目录（本脚本自己的产物），绝不碰其它目录。"""
    if keep < 0:
        return 0
    try:
        cands = [d for d in out.parent.iterdir()
                 if d.is_dir() and _DRILL_RX.match(d.name) and d != out
                 and any(d.glob("*.db"))]
    except OSError:
        return 0
    cands.sort(key=lambda d: d.stat().st_mtime, reverse=True)
    removed = 0
    for d in cands[max(keep - 1, 0):]:   # keep 含本次产物
        try:
            shutil.rmtree(d)
            removed += 1
        except OSError:
            pass
    return removed


def main() -> int:
    ap = argparse.ArgumentParser(description="恢复演练：默认验最新 stock 备份")
    ap.add_argument("--out", default="")
    ap.add_argument("--db", default="", help="显式演练现库 data/<db>.db（缺失算失败）")
    ap.add_argument("--backup", default="", help="指定要验的备份文件")
    ap.add_argument("--backup-dir", default="", help="备份目录（默认 data/backups）")
    ap.add_argument("--data-dir", default="", help="现库目录（默认 data/，配合 --db）")
    ap.add_argument("--keep", type=int, default=5,
                    help="同级 drill-* 产物目录保留份数（含本次，默认 5，0=只留本次）")
    ap.add_argument("--max-age-hours", type=float, default=48,
                    help="最新备份允许的最大龄期小时数，0=不查（默认 48）")
    a = ap.parse_args()
    if a.max_age_hours < 0:
        ap.error("--max-age-hours 不能为负数")
    out = Path(a.out or f"/tmp/drill-{time.strftime('%Y%m%d-%H%M%S')}")
    out.mkdir(parents=True, exist_ok=True)
    os.chmod(out, 0o700)
    if a.db:
        rows = [drill_live(a.db, out, Path(a.data_dir) if a.data_dir else DATA)]
    else:
        if a.backup:
            src = Path(a.backup)
        else:
            backup_dir = Path(a.backup_dir) if a.backup_dir else DATA / "backups"
            src = latest_backup(backup_dir) if backup_dir.is_dir() else None
            if src is None:
                rows = [{"db": "stock", "source": "backup", "state": "missing",
                         "error": f"备份目录无 stock-*.db 备份：{backup_dir}"}]
                src = None
        if src is not None:
            rows = [drill_backup(src, out, a.max_age_hours)]
    if not a.db and not a.backup:
        # 全量集演练：最新 full-* 集内每库真验 + 密钥在场
        backup_dir = Path(a.backup_dir) if a.backup_dir else DATA / "backups"
        full_sets = sorted((d for d in backup_dir.glob("full-*") if d.is_dir()),
                           key=lambda d: d.name, reverse=True) \
            if backup_dir.is_dir() else []
        if not full_sets:
            rows.append({"db": "full-set", "source": "backup",
                         "state": "missing",
                         "error": f"无全量备份集 full-*/：{backup_dir}"})
        else:
            latest = full_sets[0]
            try:
                manifest = json.loads(
                    (latest / "manifest.json").read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                manifest = {}
                rows.append({"db": "full-set", "source": "backup",
                             "state": "error", "error": f"manifest 读不了：{e}"})
            key_tables = {
                "stock": {"users", "stocks", "work_tasks"},
                "market": {"snap", "bars", "runs"},
                "etf": {"holdings", "perf"},
                "trend_bars": {"bars"}, "trend_etf_bars": {"bars"},
                "wind_cache": {"wind_cache"}}
            for name, info in (manifest.get("databases") or {}).items():
                if not isinstance(info, dict) or info.get("state") != "ok":
                    continue
                f = latest / str(info.get("file") or "")
                row = {"db": name, "source": "full-set", "backup": str(f)}
                if not f.exists() or f.stat().st_size == 0:
                    row.update({"state": "missing", "error": "集内文件缺失/为空"})
                else:
                    try:
                        uri = "file:" + str(f.resolve()) + "?mode=ro&immutable=1"
                        with sqlite3.connect(uri, uri=True, timeout=30) as c:
                            qc = c.execute(
                                "PRAGMA integrity_check").fetchone()[0]
                            tables = {r[0] for r in c.execute(
                                "SELECT name FROM sqlite_master"
                                " WHERE type='table'")}
                        miss = sorted(key_tables.get(name, set()) - tables)
                        row.update({"tables": len(tables),
                                    "integrity_check": qc,
                                    "missing_tables": miss,
                                    "state": "ok" if qc == "ok" and not miss
                                    else "fail"})
                    except Exception as e:
                        row.update({"state": "error",
                                    "error": f"{type(e).__name__}: {e}"})
                rows.append(row)
            key_f = latest / "key-encryption.key"
            rows.append({"db": "key-encryption.key", "source": "full-set",
                         "state": "ok" if key_f.exists()
                         and key_f.stat().st_size > 0 else "missing",
                         **({} if key_f.exists() and key_f.stat().st_size > 0
                            else {"error": "密钥未随集备份"})})
    bad = [r for r in rows if r["state"] != "ok"]
    pruned = _prune_drills(out, max(a.keep, 1)) if a.keep >= 0 else 0
    summary = {"when": time.strftime("%Y-%m-%d %H:%M:%S"), "out": str(out),
               "pruned_old_drills": pruned,
               "dbs": rows, "fail": len(bad),
               "result": "PASS" if not bad else "FAIL"}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
