#!/usr/bin/env python3
"""截止提醒：把 work_tasks.due_at 变成「快到了」的系统通知。

网页做不到「通知里每秒走字」，能做的是准点提醒。这个脚本就是那一半：
每分钟跑一次，扫今天还没完成的任务，在 T-30 / T-10 / T-1 分钟各推一条，
同一条任务同一个阈值只发一次（状态落在 data/notify_state.json）。

用法：
  python3 notify.py --dry      # 只打印这一分钟该发什么，不发
  python3 notify.py --tick     # 按配置发（data/notify.json 里 enabled=true 才真的发）
  python3 notify.py --test     # 立刻发一条测试通知（--uid 指定用户）
  python3 notify.py --list     # 看今天剩下的任务
  python3 notify.py --doctor   # 自检（--uid 指定用户）

配置 data/notify.json（不存在=未启用，脚本安静退出）：
  {
    "enabled": false,
    "thresholds": [30, 10, 1],
    "bark": {"url": "https://api.day.app", "key": "", "group": "stock"},
    "ntfy": {"server": "", "topic": "", "priority": "high"}
  }

多用户：tick 扇出 users 表里所有 active=1 的用户（表不存在回退 owner）。
每人通道优先 authmu.get_user_notify(uid) 的个人配置；owner 没个人配置时
回退上面的全局配置，成员没个人配置 = 不推（不借用 owner 的通道）。
enabled / thresholds 仍是全局一套；daily 提醒（data/daily.json）与价格
提醒（appkey 通道）都是 owner 的，只推 owner。
"""
from __future__ import annotations

import argparse
import json
import logging
import sqlite3
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

import jobhealth
import store

BASE = Path(__file__).resolve().parent
DB_PATH = BASE / "data" / "stock.db"
CONF_PATH = BASE / "data" / "notify.json"
STATE_PATH = BASE / "data" / "notify_state.json"
BJ = timezone(timedelta(hours=8))

log = logging.getLogger("notify")


def _conf() -> dict:
    try:
        return json.loads(CONF_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


OWNER_UID = "u0001"


def user_conf(uid: str | None, global_conf: dict) -> dict:
    """组装某个用户的推送配置（send() 吃的形状，签名不变）。

    优先 authmu.get_user_notify(uid)（返回 {bark_url,bark_key,ntfy_server,
    ntfy_topic} 或空 dict）；authmu 尚未实现该接口 / import 失败 / 无个人
    配置时：owner 回退全局 data/notify.json，成员返回空通道（不推）。
    thresholds/enabled/mark_notified 等全局项始终继承 global_conf。
    authmu import 只定义函数、无副作用（它 import 的 store 本脚本已 import）；
    延迟 import 是为了接口不存在时也能安静兜底。
    """
    who = (uid or OWNER_UID).strip() or OWNER_UID
    base = dict(global_conf or {})
    personal: dict = {}
    try:
        import authmu
        fn = getattr(authmu, "get_user_notify", None)
        if callable(fn):
            got = fn(who)
            if isinstance(got, dict):
                personal = got
    except Exception as e:
        log.warning("读用户 %s 的推送配置失败，按无个人配置处理：%s", who, e)
    bark_key = str(personal.get("bark_key") or "").strip()
    ntfy_topic = str(personal.get("ntfy_topic") or "").strip()
    if bark_key or ntfy_topic:
        g_bark = base.get("bark") or {}
        g_ntfy = base.get("ntfy") or {}
        base["bark"] = {
            "url": str(personal.get("bark_url") or "").strip() or "https://api.day.app",
            "key": bark_key,
            "group": g_bark.get("group") or "stock",
        }
        base["ntfy"] = {
            "server": (str(personal.get("ntfy_server") or "").strip()
                       or ("https://ntfy.sh" if ntfy_topic else "")),
            "topic": ntfy_topic,
            "priority": g_ntfy.get("priority") or "high",
        }
        return base
    if who == OWNER_UID:
        return base
    base["bark"] = {}
    base["ntfy"] = {}
    return base


def active_uids() -> list[str]:
    """要扇出的用户：users 表 active=1（owner 在前）；
    表不存在/为空/读失败回退 owner（身份层还没登记时 owner 仍是 u0001）。"""
    if not DB_PATH.exists():
        return [OWNER_UID]
    try:
        c = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=5)
        try:
            rows = c.execute(
                "SELECT uid FROM users WHERE active=1"
                " ORDER BY (uid='u0001') DESC, uid").fetchall()
        finally:
            c.close()
    except sqlite3.Error:
        return [OWNER_UID]
    return [str(r[0]) for r in rows] or [OWNER_UID]


def _state() -> dict:
    try:
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"sent": {}}


def _save_state(st: dict) -> None:
    cutoff = time.time() - 3 * 86400
    st["sent"] = {k: v for k, v in st.get("sent", {}).items() if float(v) >= cutoff}
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, ensure_ascii=False), encoding="utf-8")
    tmp.replace(STATE_PATH)


def due_tasks(now: datetime, horizon_min: int, uid: str | None = None) -> list[dict]:
    """今天还没完成、且截止时间落在 [now, now+horizon] 的任务。"""
    if not DB_PATH.exists():
        return []
    lo = now.strftime("%Y-%m-%d %H:%M")
    hi = (now + timedelta(minutes=horizon_min)).strftime("%Y-%m-%d %H:%M")
    c = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=5)
    c.row_factory = sqlite3.Row
    try:
        # 窗口要按「这次实际该响的时刻」算：推迟过的任务（snooze_at 晚于 due_at）
        # 若只拿 due_at 过滤，推迟后的时刻就落不进窗口，等于推迟失效
        eff = ("CASE WHEN snooze_at IS NOT NULL AND snooze_at > due_at"
               " THEN snooze_at ELSE due_at END")
        rows = c.execute(
            "SELECT id, title, note, due_at, snooze_at, done FROM work_tasks "
            f"WHERE done = 0 AND user_id=? AND {eff} >= ? AND {eff} <= ? ORDER BY due_at",
            (uid or store.uid(), lo, hi),
        ).fetchall()
    except sqlite3.Error as e:
        log.warning("读任务失败：%s", e)
        return []
    finally:
        c.close()
    return [dict(r) for r in rows]


def _effective_due(t: dict) -> str:
    """这次到底几点该响：用户「晚点提醒」挪过的，以 snooze_at 为准。

    snooze_at 只推迟「这一次」，不动 due_at；以前脚本只读 due_at，
    所以推迟过的任务照样按原时间提前响，和网页上的表现对不上。
    """
    due = (t.get("due_at") or "").strip()[:16]
    sn = (t.get("snooze_at") or "").strip()[:16]
    return sn if sn and sn > due else due


DAILY_PATH = BASE / "data" / "daily.json"


def _daily() -> list:
    try:
        items = json.loads(DAILY_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [x for x in items if isinstance(x, dict) and x.get("time") and x.get("on", True)]


def _pick_threshold(remain_min: float, thresholds: list[int]) -> int | None:
    """取最紧的那个还没越过的阈值，避免一次任务连发三条。"""
    for t in sorted(thresholds):
        if remain_min <= t:
            return t
    return None


def plan(now: datetime, conf: dict, uid: str | None = None) -> list[dict]:
    thresholds = sorted({int(x) for x in (conf.get("thresholds") or [30, 10, 1])})
    tasks = due_tasks(now, max(thresholds) + 1, uid=uid)
    st = _state()
    out: list[dict] = []
    for t in tasks:
        due_s = _effective_due(t)
        if not due_s:
            continue
        due = datetime.strptime(due_s, "%Y-%m-%d %H:%M").replace(tzinfo=BJ)
        remain = (due - now).total_seconds() / 60.0
        if remain < 0:
            continue
        th = _pick_threshold(remain, thresholds)
        if th is None:
            continue
        # key 带上这次的实际截止时刻：任务改期/推迟后是另一回事，得重新提醒；
        # 只按 id+阈值去重会让改过期的任务在 3 天内彻底静默。
        key = f"{uid or store.uid()}:{t['id']}:{th}:{due_s}"
        if key in st.get("sent", {}):
            continue
        mins = int(round(remain))
        snoozed = due_s != (t.get("due_at") or "").strip()[:16] and due_s
        out.append({
            "key": key,
            "task_id": t["id"],
            "title": t["title"],
            "due": due_s,
            "remain": mins,
            "body": f"还有 {mins} 分钟 · {due_s[11:]} 截止（已推迟）" if snoozed
                    else f"还有 {mins} 分钟 · {due_s[11:]} 截止",
            "urgent": th <= 1,
        })
    # 每日提醒只推 owner：data/daily.json 是 owner 的一份，没有按用户拆
    if (uid or store.uid()) != OWNER_UID:
        return out
    # 每日提醒：App 没开着的时候由这一支兜住（同一分钟内只发一次，key 带日期）
    hm = now.strftime("%H:%M")
    wd = now.weekday()
    for it in _daily():
        if it["time"] != hm:
            continue
        if it.get("days") == "work" and wd >= 5:
            continue
        key = f"d{it.get('id')}:{now.strftime('%Y-%m-%d')}"
        if key in st.get("sent", {}):
            continue
        out.append({
            "key": key,
            "title": it.get("text") or "每日提醒",
            "due": f"{now.strftime('%Y-%m-%d')} {hm}",
            "remain": 0,
            "body": f"每日提醒 · {hm}",
            "urgent": False,
        })
    return out


def _bark(cfg: dict, title: str, body: str, urgent: bool) -> bool:
    key = (cfg.get("key") or "").strip()
    if not key:
        return False
    base = (cfg.get("url") or "https://api.day.app").rstrip("/")
    # Bark 的路径式接口：/key/title/body，参数走 query
    url = (f"{base}/{key}/{requests.utils.quote(title, safe='')}"
           f"/{requests.utils.quote(body, safe='')}")
    params = {"group": cfg.get("group") or "stock", "level": "timeSensitive"}
    if urgent:
        params["sound"] = "alarm"
    r = requests.get(url, params=params, timeout=6)
    if not (200 <= r.status_code < 300):
        log.warning("bark 推送失败 HTTP %s", r.status_code)
        return False
    try:  # Bark 业务层失败也回 200 + code!=200
        code = (r.json() or {}).get("code")
        if code is not None and int(code) != 200:
            log.warning("bark 推送失败 code=%s", code)
            return False
    except Exception:
        pass
    return True


def _ntfy(cfg: dict, title: str, body: str, urgent: bool) -> bool:
    server = (cfg.get("server") or "").rstrip("/")
    topic = (cfg.get("topic") or "").strip()
    if not (server and topic):
        return False
    # ntfy 的 JSON 发布口：中文标题/正文放 body 里，别塞 HTTP 头（头只能 ASCII）
    payload = {
        "topic": topic,
        "title": title,
        "message": body,
        "priority": 5 if urgent else 3,
        "tags": ["alarm_clock"] if urgent else ["hourglass"],
    }
    r = requests.post(server + "/", json=payload, timeout=6)
    if not (200 <= r.status_code < 300):
        log.warning("ntfy 推送失败 HTTP %s", r.status_code)
        return False
    return True


def _channels(conf: dict) -> list[str]:
    """真正可用的通道。注意 bark 只填了 url 不算——key 空就是发不出去。"""
    got: list[str] = []
    if ((conf.get("bark") or {}).get("key") or "").strip():
        got.append("bark")
    nf = conf.get("ntfy") or {}
    if (nf.get("server") or "").strip() and (nf.get("topic") or "").strip():
        got.append("ntfy")
    return got


_KIND_LABEL = {"up": "涨到", "down": "跌到", "pct": "日涨跌幅超"}


def _appkey() -> str:
    """服务器上的只读 appkey，用它在 127.0.0.1 调自己的接口。"""
    for p in (BASE / "data" / "appkey", BASE / "data" / "secret"):
        try:
            v = p.read_text(encoding="utf-8").strip()
            if v:
                return v
        except OSError:
            continue
    return ""


def price_events() -> list[dict]:
    """让服务端自己算一遍价格提醒。

    前端那支 60 秒轮询要求页面可见，App 一退到后台就停，所以「关掉 App 永远收不到
    价格提醒」。这里复用同一支接口：触发判定、armed 与 30 分钟间隔都由 store 保证，
    和前端同时跑也不会重复发。
    """
    key = _appkey()
    if not key:
        return []
    try:
        # appkey 走请求头而不是 ?k=，否则每分钟一条的 URL 会把凭证抄进 access log
        r = requests.get("http://127.0.0.1:8100/api/v1/price-alerts/check",
                         headers={"X-App-Key": key}, timeout=12)
        if r.status_code != 200:
            return []
        return list((r.json() or {}).get("events") or [])
    except Exception as e:
        # 别把带 appkey 的完整 URL 写进日志
        log.warning("价格提醒检查失败：%s", str(e).replace(key, "***")[:140])
        return []


def _mark_notified(task_id: int, when: str, uid: str | None = None) -> None:
    """推出去之后在任务上打戳，别的通道（前端 15 秒轮询）别再为同一条响一遍。

    只写空值，不碰前端已经写过的 notified_at。
    """
    try:
        c = sqlite3.connect(DB_PATH, timeout=5)
        c.execute("UPDATE work_tasks SET notified_at=? WHERE id=? AND user_id=? "
                  "AND (notified_at IS NULL OR notified_at='')",
                  (when, task_id, uid or store.uid()))
        c.commit()
        c.close()
    except sqlite3.Error as e:
        log.warning("写 notified_at 失败：%s", e)


def merge_push(items: list[dict]) -> tuple[str, str, bool]:
    """同一 tick 到期的多条提醒合并成一条推送（标题 + 多行正文）。

    items 每条 {title, body, urgent}。单条保持原样；多条标题「N 条提醒」，
    正文逐条列「标题 · 说明」，任一条 urgent 则整条 urgent。不丢条目。
    """
    items = [it for it in items if it]
    if not items:
        return "", "", False
    if len(items) == 1:
        it = items[0]
        return str(it.get("title") or ""), str(it.get("body") or ""), bool(it.get("urgent"))
    lines = []
    for it in items:
        t, b = str(it.get("title") or ""), str(it.get("body") or "")
        lines.append(f"{t} · {b}" if b else t)
    return f"{len(items)} 条提醒", "\n".join(lines), any(it.get("urgent") for it in items)

def send(title: str, body: str, urgent: bool, conf: dict, dry: bool) -> list[str]:
    cfg = conf or {}
    done: list[str] = []
    for name, fn in (("bark", _bark), ("ntfy", _ntfy)):
        sub = cfg.get(name) or {}
        if not any(sub.values()):
            continue
        if dry:
            done.append(f"[dry] {name}: {title} / {body}")
            continue
        try:
            if fn(sub, title, body, urgent):
                done.append(name)
        except Exception as e:
            log.warning("%s 发送失败：%s", name, e)
    return done


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tick", action="store_true", help="按配置发一轮（扇出所有启用用户）")
    ap.add_argument("--dry", action="store_true", help="只打印")
    ap.add_argument("--test", action="store_true", help="发一条测试")
    ap.add_argument("--list", action="store_true", help="列出今天剩余任务")
    ap.add_argument("--doctor", action="store_true", help="自检：开关 / 通道 / 待发条数")
    ap.add_argument("--uid", default=None,
                    help="指定用户（--test/--doctor 用；缺省 owner u0001）")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    conf = _conf()
    now = datetime.now(BJ).replace(second=0, microsecond=0)
    who = (args.uid or OWNER_UID).strip() or OWNER_UID

    if args.doctor:
        st = _state().get("sent", {})
        uconf = user_conf(who, conf)
        ch = _channels(uconf)
        waiting = plan(now, uconf, uid=who)
        print("enabled:", bool(conf.get("enabled")))
        print("用户   :", who, "（扇出名单:", ", ".join(active_uids()) or "无", "）")
        print("通道   :", ", ".join(ch) or "无（外部推送一条都发不出去）")
        print("阈值   :", conf.get("thresholds") or [30, 10, 1])
        print("已发记录:", len(st), "条")
        print("这一分钟待发:", len(waiting), "条")
        # 价格提醒是 appkey 通道，只属于 owner
        print("价格提醒事件:", len(price_events()) if who == OWNER_UID else 0,
              "条（服务端每分钟自检一次，仅 owner）")
        for it in waiting[:6]:
            print("  -", it["due"], it["title"], "→", it["body"])
        return

    if args.list:
        for t in due_tasks(now, 24 * 60, uid=who):
            print(t["due_at"], t["title"])
        return

    if args.test:
        got = send("测试 · 关闭免打扰", "还有 10 分钟 · 10:00 截止", False,
                   user_conf(who, conf), dry=False)
        print("已发送：", got or
              f"用户 {who} 没有可用的通道（owner 查 data/notify.json，成员查个人推送配置）")
        return

    if not (args.tick or args.dry):
        ap.print_help()
        return

    if args.tick and not conf.get("enabled"):
        # 推送开关关着也要算价格提醒：那是站内事件，进「提醒中心」；
        # 以前只有 App 前台轮询才会触发，关掉 App 就等于没有价格提醒。
        if not conf.get("price_check", True):
            return
        price_events()
        return                      # 不推系统通知，别在日志里刷存在感

    # 扇出：每个启用用户按自己的通道与任务算一遍（state key 已带 uid 前缀，
    # daily 只在 owner 的 plan 里出现，见 plan()）。
    uids = active_uids()
    if args.dry and args.uid:
        uids = [who]
    per_user = [(u, user_conf(u, conf)) for u in uids]
    planned = [(u, uconf, plan(now, uconf, uid=u)) for u, uconf in per_user]

    if args.dry:
        shown = 0
        for u, _uconf, items in planned:
            for it in items:
                print(f"[{u}] {it['due']} {it['title']} → {it['body']} [dry，未发送]")
                shown += 1
        if not shown:
            print("这一分钟没有要发的提醒")
        return

    # 价格提醒先算：只写 alert_events，有没有通道只影响能不能顺带推出去。
    # appkey 通道只属于 owner，事件也只推 owner。
    fired = price_events()
    owner_conf = user_conf(OWNER_UID, conf)

    st = _state()
    # 开关开着、owner 通道却是空的：以前是静默空转，日志里什么都看不到。
    # 每天只喊一次，别把 journald 刷满。成员没配通道是正常状态，不喊。
    if not _channels(owner_conf):
        k = "warn:" + now.strftime("%Y-%m-%d")
        if k not in st.get("sent", {}):
            log.warning("notify 已启用但 owner 没有可用通道（bark.key / ntfy server+topic 皆空），"
                        "提醒只写进站内记录，不会推到系统通知")
            st.setdefault("sent", {})[k] = time.time()

    # 同一 tick 到期的多条合并成一条推送（日程/每日/价格提醒一起），
    # 不再同一分钟连发几个通知框；sent 标记仍逐条落，不丢不重。
    owner_items: list[dict] = []
    for u, uconf, items in planned:
        if not items:
            continue
        if u == OWNER_UID:
            owner_items.extend(items)
            continue
        if not _channels(uconf):
            # 成员无通道 = 不推，也不写 sent：配好通道后同一阈值还能补发
            continue
        title, body, urgent = merge_push(items)
        got = send(title, body, urgent, uconf, dry=False)
        print(f"[{u}] {len(items)} 条合并 → {title} {got}")
        if got:
            for it in items:
                st.setdefault("sent", {})[it["key"]] = time.time()
                if conf.get("mark_notified", True) and it.get("task_id"):
                    _mark_notified(int(it["task_id"]),
                                   now.strftime("%Y-%m-%d %H:%M"), uid=u)

    price_items = []
    for ev in fired:
        k = f"a:{ev.get('id')}"
        if k in st.get("sent", {}):
            continue
        label = _KIND_LABEL.get(str(ev.get("kind") or ""), "提醒")
        price_items.append({"key": k, "title": f"{ev.get('name') or ev.get('code')} {label}",
                            "body": f"现价 {ev.get('price')}", "urgent": True})
    owner_all = owner_items + price_items
    if owner_all and _channels(owner_conf):
        title, body, urgent = merge_push(owner_all)
        got = send(title, body, urgent, owner_conf, dry=False)
        print(f"[{OWNER_UID}] {len(owner_all)} 条合并 → {title} {got}")
        if got:
            for it in owner_all:
                st.setdefault("sent", {})[it["key"]] = time.time()
                if conf.get("mark_notified", True) and it.get("task_id"):
                    _mark_notified(int(it["task_id"]),
                                   now.strftime("%Y-%m-%d %H:%M"), uid=OWNER_UID)

    _save_state(st)


if __name__ == "__main__":
    # 任务健康：tick 记成功/失败，并作为看门狗扫其它任务是否超期。
    # 只在脚本入口记，单测 import 调 main() 不污染生产状态。
    if "--tick" in sys.argv:
        try:
            _rc = main()
        except BaseException as _e:
            jobhealth.record_failure("notify_tick", f"{type(_e).__name__}: {_e}")
            jobhealth.maybe_alert("notify_tick", "failure")
            raise
        jobhealth.record_success("notify_tick")
        jobhealth.check_overdue()
        sys.exit(_rc)
    sys.exit(main())
