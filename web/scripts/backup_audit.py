#!/usr/bin/env python3
"""备份目录健康自检（只读）：一次输出 05 席三项指标。
用法：python3 scripts/backup_audit.py --dir data/backups [--keep 14] [--log 备份日志] [--json]
指标：当日备份数 / 最老一份日期与龄期 / 所在磁盘水位% / 备份脚本最近 exit code（从日志尾取）
判定：当日有 stock-*.db 备份、最新一份 integrity_check 通过且非空、无超 keep 天文件、
     磁盘水位 < 90% 全过才 exit 0，否则 exit 2。目录里任意文件不算备份。
     script_exit 只展示不参与判定（日志缺失/格式不一时不误报，见 --log）。
不写目标目录、不删任何文件；目录不存在即如实报 missing，不造假数字。
全量集在 data/backups/full-<时间戳>/（6 库+加密密钥+manifest），
本审计仍以顶层 stock-*.db 硬链接为当日备份证据，集内完整性由 restore_drill 验。
"""
import argparse
import json
import os
import re
import sqlite3
import sys
from datetime import date, datetime
from pathlib import Path
from urllib.parse import quote

_NAME_RX = re.compile(r"^stock-(\d{8})-(\d{6})(?:-\d+)?(?:-\d+)?\.db$")
# db_backup.sh 旧格式 stock-YYYY-MM-DD.db 也认（历史备份），日期取文件名
_OLD_RX = re.compile(r"^stock-(\d{4})-(\d{2})-(\d{2})\.db$")


def backup_files(d):
    """只认 stock-*.db 备份文件，日期以文件名时间戳为准（不看 mtime）。"""
    out = []
    for root, _, names in os.walk(d):
        for n in names:
            when = None
            m = _NAME_RX.match(n)
            if m:
                try:
                    when = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
                except ValueError:
                    continue
            else:
                m = _OLD_RX.match(n)
                if not m:
                    continue
                try:
                    when = datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                except ValueError:
                    continue
            out.append((os.path.join(root, n), when))
    return sorted(out, key=lambda x: x[1])


def latest_integrity(path):
    """最新一份备份真验：非空 + integrity_check。返回 (ok, detail)。"""
    try:
        size = os.path.getsize(path)
    except OSError as e:
        return False, f"stat 失败 {e}", 0
    if size == 0:
        return False, "空文件", 0
    try:
        uri = "file:" + quote(str(Path(path).resolve())) + "?mode=ro&immutable=1"
        with sqlite3.connect(uri, uri=True, timeout=30) as c:
            result = c.execute("PRAGMA integrity_check").fetchone()[0]
    except sqlite3.Error as e:
        return False, f"打不开 {e}", size
    return result == "ok", result, size


def log_script_exit(path):
    """从日志尾部取备份脚本 exit code：只认 backup 相关行或显式 exit=，不认任意 code=。"""
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - 65536))
            tail = f.read().decode("utf-8", "replace")
    except OSError:
        return None
    hits = re.findall(r"(?im)^.*\bbackup\b.*\bexit(?:ed)?[=: ]+(\d+)", tail)
    if not hits:
        hits = re.findall(r"(?im)^\s*exit(?:ed)?[=: ]+(\d+)\s*$", tail)
    return int(hits[-1]) if hits else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--keep", type=int, default=14)
    ap.add_argument("--log", default="")
    ap.add_argument("--today", default="")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    if a.keep < 0:
        ap.error("--keep 不能为负数")
    try:
        today = datetime.strptime(a.today, "%Y-%m-%d").date() if a.today else date.today()
    except ValueError:
        ap.error("--today 格式应为 YYYY-MM-DD")

    res = {"dir": a.dir, "today": today.isoformat(), "keep_days": a.keep}
    if not os.path.isdir(a.dir):
        res.update({"exists": False, "files_today": None, "oldest_date": None,
                    "disk_used_pct": None, "script_exit": None,
                    "verdict": "MISSING", "reason": "备份目录不存在"})
    else:
        fs = backup_files(a.dir)
        dates = [w.date() for _, w in fs]
        res["exists"] = True
        res["file_count"] = len(fs)
        res["files_today"] = sum(1 for d in dates if d == today)
        res["oldest_date"] = min(dates).isoformat() if dates else None
        res["oldest_age_days"] = max(0, (today - min(dates)).days) if dates else None
        res["future_files"] = sum(1 for d in dates if d > today)
        st = os.statvfs(a.dir)
        # f_bavail：普通用户实际可用（f_bfree 含 root 保留块，水位偏乐观）
        res["disk_used_pct"] = (round((st.f_blocks - st.f_bavail) * 100.0 / st.f_blocks, 1)
                                if st.f_blocks else None)
        over = sorted({d.isoformat() for d in dates if (today - d).days > a.keep})
        res["over_keep_dates"] = over[:12]
        res["script_exit"] = None
        why = []
        if not fs:
            why.append("无 stock-*.db 备份文件")
            res["latest_backup"] = None
            res["latest_integrity"] = None
        else:
            latest_path, latest_when = fs[-1]
            ok, detail, size = latest_integrity(latest_path)
            res["latest_backup"] = os.path.basename(latest_path)
            res["latest_date"] = latest_when.date().isoformat()
            res["latest_size"] = size
            res["latest_integrity"] = detail
            if not ok:
                why.append(f"最新备份完整性失败：{detail}")
        if res["files_today"] == 0:
            why.append("当日 0 个备份")
        if over:
            why.append("超 %d 天未清：%d 个日期" % (a.keep, len(over)))
        if res["disk_used_pct"] is not None and res["disk_used_pct"] >= 90:
            why.append("磁盘水位 %.1f%%≥90%%" % res["disk_used_pct"])
        res["verdict"] = "FAIL" if why else "PASS"
        if why:
            res["reason"] = "；".join(why)

    if a.log and os.path.isfile(a.log):
        res["script_exit"] = log_script_exit(a.log)
    if res.get("script_exit") is None:
        res["script_exit"] = "待证据"

    if a.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
    else:
        print("dir=%s exists=%s files_today=%s oldest=%s age=%s disk=%s%% exit=%s verdict=%s%s"
              % (a.dir, res.get("exists"), res.get("files_today"), res.get("oldest_date"),
                 res.get("oldest_age_days"), res.get("disk_used_pct"), res.get("script_exit"),
                 res["verdict"], (" reason=" + res["reason"]) if res.get("reason") else ""))
    return 0 if res["verdict"] == "PASS" else 2


if __name__ == "__main__":
    sys.exit(main())
