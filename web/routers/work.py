"""工作台路由（批次4架构拆分：由 app.py 等价搬移，行为不变）。

工作类型/日程/专注/值班 + 每日提醒（data/daily.json，_daily_lock 保护读-改-写；
AI 助手经 app.py 再导出的 _daily_read/_daily_write 共用同一把锁与同一份文件）。
app.py 在原位置 include 本 router，注册顺序不变。
"""
from __future__ import annotations

import json
import os
import re
import threading
import time

from fastapi import APIRouter, Body, Depends, HTTPException

import store
from webcore import DATA, FileRLock, _opt_int, _req_str, log, require_auth

router = APIRouter()


@router.get("/api/v1/work")
def work_all(_: None = Depends(require_auth)):
    """工作台全量：类型清单 + 所有日程 + 每日提醒。"""
    d = store.work_list()
    d["daily"] = _daily_read()
    return d


# ---------- 每日提醒：一句话 + 一个时刻，按天重复 ----------
# 不进 work_tasks（那张表是 type_id + due_at 的一次性日程），单独一份 JSON，
# 前端跟着工作页一起取，服务端 notify.py --tick 也读同一份，两处只有一处真源。
DAILY = DATA / "daily.json"
_daily_lock = FileRLock(DATA / "daily.lock")   # A-14: 读-改-写全程持锁（跨进程），防并发丢更新


def _daily_read() -> list:
    with _daily_lock:
        try:
            raw = DAILY.read_text(encoding="utf-8")
        except OSError:
            return []
        try:
            items = json.loads(raw)
        except ValueError:
            items = None
        if not isinstance(items, list):
            # A-14: 文件损坏先把原文件挪走留底再降级为空，
            # 否则下一次 add 会把残存数据整体覆盖清空且无从恢复。
            try:
                DAILY.replace(DATA / f"daily.json.corrupt-{int(time.time())}")
                log.warning("daily.json 损坏，已备份原文件并降级为空")
            except OSError:
                pass
            return []
        return [x for x in items if isinstance(x, dict) and x.get("time")]


def _daily_write(items: list) -> None:
    """A-14: tmp + rename 原子写（同 hr 模式），写一半崩溃不损坏原文件。"""
    with _daily_lock:
        tmp = DAILY.with_suffix(".json.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(json.dumps(items, ensure_ascii=False, indent=1))
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(DAILY)


def _daily_id(x: dict) -> int:
    try:
        return int(x.get("id") or 0)
    except (TypeError, ValueError):
        return 0


def _daily_norm(payload: dict, base: dict | None = None) -> dict:
    it = dict(base or {})
    t = str(payload.get("time", it.get("time", ""))).strip()[:5]
    if not re.match(r"^\d{1,2}:\d{2}$", t):
        raise HTTPException(400, "时间要 HH:MM")
    hh, mm = t.split(":")
    if int(hh) > 23 or int(mm) > 59:
        raise HTTPException(400, "时间要 HH:MM")
    it["time"] = "%02d:%s" % (int(hh), mm)
    if "text" in payload or not it.get("text"):
        it["text"] = str(payload.get("text", it.get("text", ""))).strip()[:24] or "每日提醒"
    if "days" in payload or not it.get("days"):
        it["days"] = "work" if str(payload.get("days", it.get("days", "all"))) == "work" else "all"
    it["on"] = bool(payload.get("on", it.get("on", True)))
    return it


@router.get("/api/v1/daily")
def daily_list(_: None = Depends(require_auth)):
    return {"items": _daily_read()}


@router.post("/api/v1/daily")
def daily_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    with _daily_lock:
        items = _daily_read()
        it = _daily_norm(payload)
        it["id"] = (max([_daily_id(x) for x in items] or [0]) + 1)
        items.append(it)
        items.sort(key=lambda x: x["time"])
        _daily_write(items)
        return it


@router.patch("/api/v1/daily/{rid}")
def daily_edit(rid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    with _daily_lock:
        items = _daily_read()
        cur = next((x for x in items if _daily_id(x) == rid), None)
        if not cur:
            raise HTTPException(404, "这条每日提醒不在了")
        new_it = _daily_norm(payload, cur)
        items[items.index(cur)] = new_it
        items.sort(key=lambda x: x["time"])
        _daily_write(items)
        return new_it   # A-37: 返回更新后的对象，不再返回改前的旧值


@router.delete("/api/v1/daily/{rid}")
def daily_del(rid: int, _: None = Depends(require_auth)):
    with _daily_lock:
        items = _daily_read()
        keep = [x for x in items if _daily_id(x) != rid]
        if len(keep) == len(items):
            raise HTTPException(404, "这条每日提醒不在了")
        _daily_write(keep)
        return {"ok": True}


@router.post("/api/v1/work/types")
def work_type_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.work_add_type(payload.get("name") or "")
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/api/v1/work/types/{tid}")
def work_type_patch(tid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        ok = store.work_update_type(tid, payload.get("name") or "")
    except ValueError as e:
        raise HTTPException(400, str(e))
    if not ok:
        raise HTTPException(404, "没有这个类型")
    return {"ok": True}


@router.delete("/api/v1/work/types/{tid}")
def work_type_del(tid: int, _: None = Depends(require_auth)):
    return {"ok": True, "removed": store.work_del_type(tid)}


@router.post("/api/v1/work/tasks")
def work_task_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        days = payload.get("days") or []
        if not isinstance(days, list):
            raise HTTPException(400, "days 需为数组")
        return store.work_add_task(_opt_int(payload.get("type_id"), "type_id", 0),
                                   _req_str(payload, "title"),
                                   _req_str(payload, "note"),
                                   _req_str(payload, "due_at"),
                                   days)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/api/v1/work/tasks/{tid}")
def work_task_patch(tid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    patch = {}
    for k in ("title", "note", "due_at", "type_id", "done", "notified_at", "snooze_at", "days"):
        if k in payload:
            patch[k] = payload[k]
    try:
        ok = store.work_update_task(tid, patch)
    except ValueError as e:
        # A-44 接线：store 校验（due_at/type_id/title/days 等）抛 ValueError，
        # 与 add 入口一致回 400，不再 500。
        raise HTTPException(400, str(e))
    if not ok:
        raise HTTPException(404, "没有这条日程")
    return {"ok": True}


@router.delete("/api/v1/work/tasks/{tid}")
def work_task_del(tid: int, _: None = Depends(require_auth)):
    return {"ok": True, "removed": store.work_del_task(tid)}


# ---- 专注模式 ----
@router.get("/api/v1/work/day")
def work_day(day: str, _: None = Depends(require_auth)):
    try:
        return store.work_day_brief(day)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/api/v1/work/overview")
def work_overview(start: str = "", end: str = "", mode: int | None = None, q: str = "",
                  _: None = Depends(require_auth)):
    """数据总览：按天汇总专注时长/场次/步数 + 任务完成数；批注和分析记录按天计数，q 只筛这两类。"""
    try:
        return store.work_overview(start, end, mode, q)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/api/v1/work/focus")
def work_focus(_: None = Depends(require_auth)):
    return store.focus_list()


@router.post("/api/v1/work/focus/modes")
def focus_mode_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.focus_save_mode(None, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/api/v1/work/focus/modes/{mid}")
def focus_mode_patch(mid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.focus_save_mode(mid, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.delete("/api/v1/work/focus/modes/{mid}")
def focus_mode_del(mid: int, _: None = Depends(require_auth)):
    return {"ok": True, "removed": store.focus_del_mode(mid)}


@router.post("/api/v1/work/focus/runs")
def focus_run_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.focus_start_run(int(payload.get("mode_id") or 0), str(payload.get("plan") or "auto"))
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/api/v1/work/focus/runs/{rid}")
def focus_run_patch(rid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.focus_update_run(rid, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---- 步完成（跨设备共用一条账）----
@router.get("/api/v1/work/focus/done")
def focus_done_list(day: str = "", days: int = 3, _: None = Depends(require_auth)):
    try:
        return store.focus_step_done_list(day or store.today_bj(), days)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.post("/api/v1/work/focus/done")
def focus_done_set(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.focus_set_step_done(
            str(payload.get("day") or ""), int(payload.get("mode_id") or 0),
            int(payload.get("step_idx") or 0), bool(payload.get("done")),
            str(payload.get("by") or ""))
    except ValueError as e:
        raise HTTPException(400, str(e))


# ---- 值班模式 ----
@router.get("/api/v1/work/shift")
def work_shift(_: None = Depends(require_auth)):
    return store.shift_list()


@router.post("/api/v1/work/shift/types")
def shift_type_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.shift_save_type(None, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/api/v1/work/shift/types/{tid}")
def shift_type_patch(tid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.shift_save_type(tid, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.delete("/api/v1/work/shift/types/{tid}")
def shift_type_del(tid: int, _: None = Depends(require_auth)):
    return store.shift_del_type(tid)


@router.post("/api/v1/work/shift/rosters")
def shift_roster_add(payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.shift_save_roster(None, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.patch("/api/v1/work/shift/rosters/{rid}")
def shift_roster_patch(rid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.shift_save_roster(rid, payload)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.delete("/api/v1/work/shift/rosters/{rid}")
def shift_roster_del(rid: int, _: None = Depends(require_auth)):
    return {"ok": True, "removed": store.shift_del_roster(rid)}


@router.put("/api/v1/work/shift/overrides/{day}")
def shift_override_set(day: str, payload: dict = Body(...), _: None = Depends(require_auth)):
    try:
        return store.shift_set_override(day, payload.get("shift_id"))
    except ValueError as e:
        raise HTTPException(400, str(e))


