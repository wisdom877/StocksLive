#!/usr/bin/env python3
"""后台任务健康状态：最近成功/失败落盘 + health 暴露 + owner 告警限频。

状态文件 data/job_health.json（600，原子写，跨进程 flock 串行化读-改-写）。
每个注册任务记录 last_success_at / last_failure_at / last_error /
consecutive_failures 等；health 接口读 snapshot() 暴露各任务状态。

告警：任务失败（record_failure 后调 maybe_alert）或超期未成功
（check_overdue，由 notify tick 与 app live_loop 互为看门狗每分钟扫）
时推 owner 现有 bark/ntfy 通道——复用 notify 的配置与 send()，
不新建通道。全局 notify enabled 是总开关（既有语义）：关着或 owner
无通道时只记日志、不消费限频额度，配好后仍能补发。
同任务同类告警 6 小时最多一条（last_alert_at 落盘，跨进程生效）。

环境变量（测试/演练用）：
  STOCK_JOB_HEALTH_PATH     状态文件路径覆盖
  STOCK_JOB_HEALTH_ALERTS=0 只记录不推送
  STOCK_JOB_HEALTH_DISABLE=1 完全不落盘（单测隔离）
"""
from __future__ import annotations

import fcntl
import json
import logging
import os
import re
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
BJ = timezone(timedelta(hours=8))
log = logging.getLogger("jobhealth")

ALERT_INTERVAL_SEC = 6 * 3600

# name -> (中文名, 超期阈值秒, 调度说明)
# 工作日任务阈值 4 天：周五成功后周一才再跑，中间约 3 天不算超期。
REGISTRY: dict[str, tuple[str, int, str]] = {
    "notify_tick": ("提醒推送 tick", 900, "systemd timer 每分钟"),
    "monitor": ("异动监控", 900, "app 内每 2 分钟"),
    "livefeed": ("实时新闻刷新", 900, "app 内每分钟"),
    "report_sync": ("报告同步", 1800, "app 内每 5 分钟"),
    "stock_news_sync": ("个股新闻同步", 10800, "app 内每小时"),
    "market_warm": ("行情缓存预热", 900, "app 内 45-150 秒"),
    "brief": ("简报生成", 3600, "app 内每 15 分钟"),
    "market_batch": ("夜批 market.db", 4 * 86400, "工作日 15:10 timer"),
    "kline_health": ("K线健康巡检", 4 * 86400, "工作日 16:35 timer"),
    "trend_scan": ("趋势扫描", 4 * 86400, "工作日 16:05/16:20 cron"),
    "hot_snapshot": ("热门板块快照", 4 * 86400, "工作日 15:05 cron"),
    "news_digest": ("新闻总结", 36 * 3600, "每日 08:00/20:00 cron"),
    "db_backup": ("数据库备份", 36 * 3600, "每日 02:30 cron"),
    "cptrace_collect": ("取证埋点采集", 900, "cron 每分钟"),
    "holiday_sync": ("休市日历同步", 10 * 86400, "app 内每 6 小时检查，成功后 3 天内不重复拉"),
}


def state_path() -> Path:
    p = os.environ.get("STOCK_JOB_HEALTH_PATH", "").strip()
    return Path(p) if p else BASE / "data" / "job_health.json"


def _disabled() -> bool:
    return os.environ.get("STOCK_JOB_HEALTH_DISABLE") == "1"


def _iso(ts: float | None) -> str | None:
    if not ts:
        return None
    return datetime.fromtimestamp(ts, BJ).strftime("%Y-%m-%d %H:%M:%S")


_SECRET_RX = re.compile(
    r"(?i)(key|token|secret|password|passwd|authorization|appkey)"
    r"([\"'\s:=]+)([^\s\"',}]+)")
_LONG_HEX_RX = re.compile(r"\b[0-9a-fA-F]{32,}\b")


def _scrub(text: object, limit: int = 300) -> str:
    s = str(text or "").replace("\n", " ").strip()
    s = _SECRET_RX.sub(r"\1\2***", s)
    s = _LONG_HEX_RX.sub("***", s)
    return s[:limit]


@contextmanager
def _locked_state():
    """持 flock 读状态，退出时原子写回。yield 出可变 dict。"""
    path = state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.with_suffix(path.suffix + ".lock")
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        try:
            st = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(st, dict) or not isinstance(st.get("tasks"), dict):
                st = {"version": 1, "tasks": {}}
        except (OSError, ValueError):
            st = {"version": 1, "tasks": {}}
        yield st
        tmp = path.with_suffix(path.suffix + f".tmp-{os.getpid()}")
        tmp.write_text(json.dumps(st, ensure_ascii=False, indent=1),
                       encoding="utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(path)
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


def _task(st: dict, name: str, now: float) -> dict:
    t = st["tasks"].get(name)
    if not isinstance(t, dict):
        t = {"first_seen_at": now, "last_success_at": None,
             "last_failure_at": None, "last_run_at": None,
             "last_error": "", "last_detail": "",
             "consecutive_failures": 0, "total_success": 0,
             "total_failure": 0, "last_alert_at": {}}
        st["tasks"][name] = t
    t.setdefault("first_seen_at", now)
    t.setdefault("last_alert_at", {})
    return t


def record(name: str, ok: bool, error: object = "", detail: str = "",
           now: float | None = None) -> None:
    """记录一次任务结果。落盘失败只记日志，绝不拖垮任务本身。"""
    if _disabled():
        return
    now = time.time() if now is None else now
    try:
        with _locked_state() as st:
            t = _task(st, name, now)
            t["last_run_at"] = now
            if ok:
                t["last_success_at"] = now
                t["consecutive_failures"] = 0
                t["total_success"] = int(t.get("total_success") or 0) + 1
                t["last_detail"] = _scrub(detail, 200)
            else:
                t["last_failure_at"] = now
                t["last_error"] = _scrub(error) or "未知错误"
                t["consecutive_failures"] = \
                    int(t.get("consecutive_failures") or 0) + 1
                t["total_failure"] = int(t.get("total_failure") or 0) + 1
    except Exception as e:  # 健康记录不能反噬业务
        log.warning("jobhealth 记录 %s 失败：%s", name, e)


def record_success(name: str, detail: str = "") -> None:
    record(name, True, detail=detail)


def record_failure(name: str, error: object) -> None:
    record(name, False, error=error)


@contextmanager
def track(name: str):
    """with track('x'): ... 正常退出记成功，抛异常记失败并原样抛出，
    同时触发失败告警（限频）。"""
    try:
        yield
    except BaseException as e:
        record_failure(name, f"{type(e).__name__}: {e}")
        maybe_alert(name, "failure")
        raise
    record_success(name)


def run_main(name: str, fn) -> int:
    """包装返回 int 退出码的 main：非 0 记失败+告警，异常同理。"""
    try:
        rc = fn()
    except BaseException as e:
        record_failure(name, f"{type(e).__name__}: {e}")
        maybe_alert(name, "failure")
        raise
    rc = int(rc or 0)
    if rc == 0:
        record_success(name)
    else:
        record_failure(name, f"exit {rc}")
        maybe_alert(name, "failure")
    return rc


def _owner_send(title: str, body: str) -> list[str]:
    """复用 notify 现有配置与 send() 推 owner。无通道/总开关关返回 []。"""
    import notify  # 延迟 import：notify 也 import 本模块，避免循环
    conf = notify._conf()
    if not conf.get("enabled"):
        return []
    oc = notify.user_conf(notify.OWNER_UID, conf)
    if not notify._channels(oc):
        return []
    return notify.send(title, body, True, oc, dry=False)


def maybe_alert(name: str, kind: str, send_fn=None,
                now: float | None = None) -> bool:
    """失败/超期告警，限频 6 小时/任务/类。真正发出才消费额度。"""
    if _disabled() or os.environ.get("STOCK_JOB_HEALTH_ALERTS") == "0":
        return False
    now = time.time() if now is None else now
    label = REGISTRY.get(name, (name, 0, ""))[0]
    try:
        with _locked_state() as st:
            t = _task(st, name, now)
            last = float((t.get("last_alert_at") or {}).get(kind) or 0)
            if now - last < ALERT_INTERVAL_SEC:
                return False
            # 先占位再发送，防止两个看门狗并发双发；发送失败回滚占位
            t["last_alert_at"][kind] = now
            err = t.get("last_error") or ""
            last_ok = t.get("last_success_at")
    except Exception as e:
        log.warning("jobhealth 告警状态读写失败 %s：%s", name, e)
        return False
    if kind == "overdue":
        since = _iso(last_ok) or "从未成功"
        title = f"后台任务超期 · {label}"
        body = f"{name} 最近成功：{since}，已超过预期周期，请查 health/日志。"
    else:
        title = f"后台任务失败 · {label}"
        body = f"{name} 失败：{err or '未知错误'}（{_iso(now)}）"
    try:
        got = (send_fn or _owner_send)(title, body)
    except Exception as e:
        got = []
        log.warning("jobhealth 告警发送异常 %s：%s", name, e)
    if got:
        log.warning("jobhealth 已告警 %s/%s via %s", name, kind, got)
        return True
    # 没发出去（总开关关/无通道/发送失败）：回滚占位，配好后可补发
    try:
        with _locked_state() as st:
            t = _task(st, name, now)
            if float((t.get("last_alert_at") or {}).get(kind) or 0) == now:
                t["last_alert_at"].pop(kind, None)
    except Exception:
        pass
    log.warning("jobhealth 告警未发出 %s/%s（notify 未启用或 owner 无通道）",
                name, kind)
    return False


def check_overdue(send_fn=None, now: float | None = None) -> list[str]:
    """扫全部注册任务，超期未成功则告警（限频）。返回超期任务名。

    从未记录过的任务先记 first_seen 给一个完整周期宽限，避免刚部署
    就把周末不跑的工作日任务误报；宽限期内 health 显示 unknown。
    """
    if _disabled():
        return []
    now = time.time() if now is None else now
    overdue: list[str] = []
    try:
        with _locked_state() as st:
            for name, (_label, stale, _sched) in REGISTRY.items():
                t = _task(st, name, now)
                ref = t.get("last_success_at") or t.get("first_seen_at") or now
                if now - float(ref) > stale:
                    overdue.append(name)
    except Exception as e:
        log.warning("jobhealth 超期检查失败：%s", e)
        return []
    for name in overdue:
        maybe_alert(name, "overdue", send_fn=send_fn, now=now)
    return overdue


def snapshot(now: float | None = None) -> dict:
    """health 接口用：各任务状态（ok/failing/overdue/unknown）。"""
    now = time.time() if now is None else now
    tasks: dict = {}
    try:
        st = json.loads(state_path().read_text(encoding="utf-8"))
        raw = st.get("tasks") or {}
    except (OSError, ValueError):
        raw = {}
    problems: list[str] = []
    for name, (label, stale, sched) in REGISTRY.items():
        t = raw.get(name) if isinstance(raw.get(name), dict) else {}
        last_ok = t.get("last_success_at")
        last_fail = t.get("last_failure_at")
        if not t:
            status = "unknown"
        elif last_ok and now - float(last_ok) > stale:
            status = "overdue"
        elif last_fail and (not last_ok or float(last_fail) > float(last_ok)):
            status = "failing"
        elif last_ok:
            status = "ok"
        else:
            status = "unknown"
        if status in ("failing", "overdue"):
            problems.append(name)
        tasks[name] = {
            "label": label,
            "schedule": sched,
            "status": status,
            "stale_after_sec": stale,
            "last_success_at": _iso(last_ok),
            "last_failure_at": _iso(last_fail),
            "last_run_at": _iso(t.get("last_run_at")),
            "last_success_age_sec": (int(now - float(last_ok))
                                     if last_ok else None),
            "last_error": t.get("last_error") or "",
            "last_detail": t.get("last_detail") or "",
            "consecutive_failures": int(t.get("consecutive_failures") or 0),
            "total_success": int(t.get("total_success") or 0),
            "total_failure": int(t.get("total_failure") or 0),
            "last_alert_at": {k: _iso(v) for k, v in
                              (t.get("last_alert_at") or {}).items()},
        }
    # 注册表外的历史任务也如实暴露，不藏
    for name, t in raw.items():
        if name not in tasks and isinstance(t, dict):
            tasks[name] = {"label": name, "status": "unknown",
                           "last_success_at": _iso(t.get("last_success_at")),
                           "last_failure_at": _iso(t.get("last_failure_at")),
                           "last_error": t.get("last_error") or ""}
    return {"tasks": tasks, "problems": problems,
            "alert_interval_sec": ALERT_INTERVAL_SEC}


if __name__ == "__main__":
    import argparse
    import sys
    ap = argparse.ArgumentParser(description="后台任务健康记录（shell 任务用）")
    ap.add_argument("--record", metavar="NAME", help="任务名")
    ap.add_argument("--ok", action="store_true")
    ap.add_argument("--fail", metavar="MSG", default=None)
    ap.add_argument("--check-overdue", action="store_true")
    ap.add_argument("--snapshot", action="store_true")
    a = ap.parse_args()
    logging.basicConfig(level=logging.WARNING)
    if a.record:
        if a.fail is not None:
            record_failure(a.record, a.fail)
            maybe_alert(a.record, "failure")
        else:
            record_success(a.record)
    if a.check_overdue:
        print("overdue:", ",".join(check_overdue()) or "none")
    if a.snapshot:
        print(json.dumps(snapshot(), ensure_ascii=False, indent=1))
    sys.exit(0)
