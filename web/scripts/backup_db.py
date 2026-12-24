#!/usr/bin/env python3
"""SQLite 全量在线备份：6 个库 + 加密密钥，每天一份，保留最近 14 份。

默认（cron 无参，北京 02:30 经 scripts/db_backup.sh）跑全量集：
    data/backups/full-<时间戳>/  (700)
      stock.db market.db etf.db trend_bars.db trend_etf_bars.db
      wind_cache.db key-encryption.key manifest.json   (均 600)
    data/backups/stock-<时间戳>.db  —— 与集内 stock.db 硬链接，
      兼容 backup_audit / restore_drill 认 stock-*.db 的既有口径。
6 个库：stock / market / etf / trend/bars / trend_etf/bars / wind_cache。
当前不存在的库（如 trend 模式未启用、wind_cache 未生成）在 manifest 里
记 missing 不算失败；但上一份备份里有、这次没了 = 失败告警（库被删了）。
stock.db 与 data/key-encryption.key 是必需项，缺失直接失败——
ai_keys/bark_key 用该密钥加密，备份 DB 不带密钥等于恢复不出来。

每份备份真验证：sqlite 能打开、integrity_check=ok、关键表齐全，
全部通过才 rename 落盘；验证不过不留半成品、不动旧备份。
保留策略只清理本脚本生成的 full-* 集（及同时间戳的 stock 硬链接）
超过 keep 份的最旧者；既有备份（ai.json、旧 stock-*.db 等）永不删。

--db <path> 为旧单库模式（只备指定库到 --out，保留策略同旧版，
但跳过硬链接进全量集的文件）。--help 只打印用法不跑备份。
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
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))
DB = BASE / "data" / "stock.db"
OUT = BASE / "data" / "backups"
KEEP = 14
KEY_PATH = BASE / "data" / "key-encryption.key"

# (逻辑名, 源相对路径, 集内文件名, 关键表, 是否必需)
DATABASES = [
    ("stock", "data/stock.db", "stock.db",
     {"users", "stocks", "work_tasks", "notes", "sessions", "ai_keys"}, True),
    ("market", "data/market.db", "market.db",
     {"snap", "bars", "idx_snap", "cal_events", "runs"}, False),
    ("etf", "data/etf.db", "etf.db", {"holdings", "perf"}, False),
    ("trend_bars", "data/trend/bars.db", "trend_bars.db", {"bars"}, False),
    ("trend_etf_bars", "data/trend_etf/bars.db", "trend_etf_bars.db",
     {"bars"}, False),
    ("wind_cache", "data/wind_cache.db", "wind_cache.db",
     {"wind_cache"}, False),
]

_NAME_RX = re.compile(r"^stock-(\d{8})-(\d{6})(?:-(\d+))?(?:-\d+)?\.db$")
_FULL_RX = re.compile(r"^full-(\d{8})-(\d{6})-(\d{6})$")


def _name_time(p: Path) -> datetime | None:
    """文件名内嵌时间戳（保留排序以它为准，不看 mtime：cp -p/时钟回拨都不影响）。"""
    m = _NAME_RX.match(p.name)
    if not m:
        return None
    try:
        base = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
    except ValueError:
        return None
    if m.group(3):  # 微秒后缀
        base = base.replace(microsecond=int(m.group(3)[:6].ljust(6, "0")))
    return base


def _is_valid_backup(p: Path) -> bool:
    """能打开且 quick_check ok 才算一份真备份（垃圾/半成品不占保留名额）。"""
    try:
        if p.stat().st_size == 0:
            return False
        uri = "file:" + str(p.resolve()) + "?mode=ro&immutable=1"
        with sqlite3.connect(uri, uri=True, timeout=10) as c:
            return c.execute("PRAGMA quick_check").fetchone()[0] == "ok"
    except (OSError, sqlite3.Error):
        return False


def _unique_dst(out: Path) -> Path:
    now = datetime.now()
    stem = f"stock-{now:%Y%m%d-%H%M%S}-{now.microsecond:06d}"
    dst = out / f"{stem}.db"
    i = 1
    while dst.exists():
        dst = out / f"{stem}-{i}.db"
        i += 1
    return dst


def _backup_one(src_path: Path, dst_path: Path) -> None:
    """在线热备单个库到 dst（创建即 600）。"""
    fd = os.open(dst_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    # 普通连接而不是 mode=ro：服务停机时 WAL 没有 -shm，只读连接可能打不开；
    # backup() 本身只读源库，不会改动数据。
    src = sqlite3.connect(src_path, timeout=30)
    dst_con = sqlite3.connect(dst_path, timeout=30)
    try:
        src.execute("PRAGMA busy_timeout=30000")
        src.backup(dst_con)
    finally:
        dst_con.close()
        src.close()
    os.chmod(dst_path, 0o600)
    with open(dst_path, "rb") as f:
        os.fsync(f.fileno())


def verify_db(path: Path, key_tables: set[str]) -> dict:
    """真验证一份备份库：能打开、integrity_check=ok、关键表齐全。"""
    if not path.exists() or path.stat().st_size == 0:
        return {"ok": False, "error": "文件缺失或为空"}
    try:
        uri = "file:" + str(path.resolve()) + "?mode=ro&immutable=1"
        with sqlite3.connect(uri, uri=True, timeout=30) as c:
            integrity = c.execute("PRAGMA integrity_check").fetchone()[0]
            tables = {r[0] for r in c.execute(
                "SELECT name FROM sqlite_master WHERE type='table'")}
    except sqlite3.Error as e:
        return {"ok": False, "error": f"打不开：{e}"}
    missing = sorted(key_tables - tables)
    ok = integrity == "ok" and not missing
    return {"ok": ok, "integrity_check": integrity,
            "tables": len(tables), "missing_tables": missing,
            "size": path.stat().st_size}


def _prev_manifest(out: Path) -> dict:
    sets = sorted((d for d in out.iterdir()
                   if d.is_dir() and _FULL_RX.match(d.name)),
                  key=lambda d: d.name, reverse=True) if out.is_dir() else []
    for d in sets:
        try:
            return json.loads((d / "manifest.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
    return {}


def _prune_full_sets(out: Path, keep: int, current: Path) -> int:
    """只删本脚本的 full-* 集超额最旧者（含同时间戳 stock 硬链接）；
    既有备份与未来时间戳的集永不删。返回删除集数。"""
    future_limit = datetime.now().timestamp() + 3600
    sets = []
    for d in out.iterdir():
        m = _FULL_RX.match(d.name)
        if not d.is_dir() or not m:
            continue
        try:
            t = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
        except ValueError:
            continue
        if t.timestamp() > future_limit:
            continue  # 时钟错乱/手工目录：不占名额、不删
        sets.append(d)
    sets.sort(key=lambda d: d.name, reverse=True)
    removed = 0
    for d in sets[keep:]:
        if d == current:
            continue
        stamp = d.name[len("full-"):]
        shutil.rmtree(d, ignore_errors=True)
        (out / f"stock-{stamp}.db").unlink(missing_ok=True)
        removed += 1
    return removed


def run_full(out: Path, keep: int) -> int:
    out.mkdir(parents=True, exist_ok=True)
    os.chmod(out, 0o700)
    if not DB.exists():
        print(f"backup failed: {DB} not found")
        return 1
    if not KEY_PATH.exists() or KEY_PATH.stat().st_size == 0:
        print(f"backup failed: {KEY_PATH} 缺失/为空（加密密钥必须随库备份）")
        return 1
    prev = _prev_manifest(out)
    prev_present = {name for name, info in (prev.get("databases") or {}).items()
                    if isinstance(info, dict) and info.get("state") == "ok"}

    now = datetime.now()
    stamp = f"{now:%Y%m%d-%H%M%S}-{now.microsecond:06d}"
    final = out / f"full-{stamp}"
    tmp = out / f".full-{stamp}.tmp-{os.getpid()}"
    if final.exists() or tmp.exists():
        print("backup failed: 目标已存在（同微秒重跑？）")
        return 1
    tmp.mkdir(mode=0o700)
    manifest: dict = {"created_at": now.strftime("%Y-%m-%d %H:%M:%S"),
                      "databases": {}, "key": {}}
    try:
        for name, rel, fname, key_tables, required in DATABASES:
            src_path = BASE / rel
            if not src_path.exists():
                if required or name in prev_present:
                    print(f"backup failed: {rel} 缺失"
                          + ("（上一份备份里有，疑似被删）" if name in prev_present
                             else "（必需库）"))
                    return 1
                manifest["databases"][name] = {"state": "missing", "source": rel}
                print(f"backup note: {rel} 不存在，记 missing 跳过")
                continue
            dst_path = tmp / fname
            _backup_one(src_path, dst_path)
            v = verify_db(dst_path, key_tables)
            manifest["databases"][name] = {
                "state": "ok" if v["ok"] else "invalid", "source": rel,
                "file": fname, **{k: v[k] for k in
                                  ("integrity_check", "tables",
                                   "missing_tables", "size") if k in v}}
            if not v["ok"]:
                print(f"backup failed: {name} 验证不过 {v}")
                return 1
            print(f"backup ok: {name} {v['size']} bytes, "
                  f"tables={v['tables']}, integrity={v['integrity_check']}")
        # 密钥随集备份：600，内容与源逐字节比对（不打印内容/哈希）
        key_dst = tmp / "key-encryption.key"
        fd = os.open(key_dst, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(KEY_PATH.read_bytes())
            f.flush()
            os.fsync(f.fileno())
        if hashlib.sha256(key_dst.read_bytes()).digest() != \
                hashlib.sha256(KEY_PATH.read_bytes()).digest():
            print("backup failed: key-encryption.key 拷贝不一致")
            return 1
        manifest["key"] = {"file": "key-encryption.key",
                           "size": key_dst.stat().st_size, "verified": True}
        mf = tmp / "manifest.json"
        fd = os.open(mf, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=1)
            f.flush()
            os.fsync(f.fileno())
        os.rename(tmp, final)
        dir_fd = os.open(out, os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    finally:
        if tmp.exists():
            shutil.rmtree(tmp, ignore_errors=True)
    # 顶层 stock-*.db 硬链接：兼容 audit/drill 既有口径，不占双份空间
    link = out / f"stock-{stamp}.db"
    try:
        os.link(final / "stock.db", link)
    except OSError as e:
        print(f"backup note: stock 硬链接失败（集本身完整）：{e}")
    removed = _prune_full_sets(out, keep, final)
    present = [n for n, i in manifest["databases"].items()
               if i["state"] == "ok"]
    missing = [n for n, i in manifest["databases"].items()
               if i["state"] == "missing"]
    print(f"backup ok: {final} dbs={','.join(present)}"
          + (f" missing={','.join(missing)}" if missing else "")
          + f" key=ok kept<={keep} pruned={removed}")
    return 0


def run(db: Path, out: Path, keep: int) -> int:
    """旧单库模式：只备指定库（--db 显式调用时）。"""
    if not db.exists():
        print(f"backup failed: {db} not found")
        return 1
    out.mkdir(parents=True, exist_ok=True)
    os.chmod(out, 0o700)
    dst = _unique_dst(out)
    tmp = out / f".{dst.name}.tmp-{os.getpid()}"
    try:
        _backup_one(db, tmp)
        with sqlite3.connect(tmp, timeout=10) as c:
            ok = c.execute("PRAGMA integrity_check").fetchone()[0]
        if ok != "ok":
            print(f"backup failed: integrity_check={ok}")
            return 1
        os.rename(tmp, dst)
        dir_fd = os.open(out, os.O_RDONLY)
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    finally:
        tmp.unlink(missing_ok=True)

    valid, invalid = [], 0
    future_limit = datetime.now().timestamp() + 3600
    for p in out.glob("stock-*.db"):
        t = _name_time(p)
        if t is None or t.timestamp() > future_limit or not _is_valid_backup(p):
            invalid += 1
            continue
        if p.stat().st_nlink > 1:
            continue  # 硬链接进全量集的 stock 副本，归全量集保留策略管
        valid.append(p)
    valid.sort(key=lambda p: (_name_time(p), p.name), reverse=True)
    kept = 0
    for p in valid:
        if p == dst or kept < keep:
            kept += 1
            continue
        p.unlink(missing_ok=True)
    print(f"backup ok: {dst} ({dst.stat().st_size} bytes), kept {kept}"
          + (f", ignored {invalid} invalid file(s)" if invalid else ""))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="全量备份 6 库+加密密钥到 data/backups（--db 为旧单库模式）")
    ap.add_argument("--db", default="",
                    help="旧单库模式：只备指定库（缺省跑全量集）")
    ap.add_argument("--out", default=str(OUT), help="备份目录（默认 data/backups）")
    ap.add_argument("--keep", type=int, default=KEEP, help=f"保留份数（默认 {KEEP}）")
    a = ap.parse_args(argv)
    if a.keep < 1:
        ap.error("--keep 必须 >= 1")
    if a.db:
        return run(Path(a.db), Path(a.out), a.keep)
    rc = run_full(Path(a.out), a.keep)
    # 任务健康：只有默认目录的全量备份（即 cron 那班）记状态
    if Path(a.out).resolve() == OUT.resolve():
        try:
            import jobhealth
            if rc == 0:
                jobhealth.record_success("db_backup")
            else:
                jobhealth.record_failure("db_backup", f"exit {rc}")
                jobhealth.maybe_alert("db_backup", "failure")
        except Exception as e:
            print(f"backup note: jobhealth 记录失败：{e}")
    return rc


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BaseException as e:
        # cron 全量备份异常也要进任务健康（参数错误 SystemExit 除外）
        if not isinstance(e, SystemExit):
            try:
                import jobhealth
                jobhealth.record_failure(
                    "db_backup", f"{type(e).__name__}: {e}")
                jobhealth.maybe_alert("db_backup", "failure")
            except Exception:
                pass
        raise
