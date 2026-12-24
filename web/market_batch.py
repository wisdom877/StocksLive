"""夜批：把当日能稳定拿到的行情固化进 market.db。

跑什么：
1. A 股 ETF 全场（417 只，来自趋势页 universe.json）→ snap，用于涨幅/成交额/换手排行；
2. A 股五大指数 + 全球/港美指数 → idx_snap 与 bars；
3. 持仓与自选标的的日线（给关键位/绩效兜底）；
4. 财报 / 除权日历（东财数据中心，能取到才写，取不到不编）。

用法：
  venv/bin/python market_batch.py --once          # 立即跑一次（收盘后）
  venv/bin/python market_batch.py --once --fast   # 跳过日线，只更新快照
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import jobhealth
import marketdb
import quotes

BJ = ZoneInfo("Asia/Shanghai")
ROOT = Path(__file__).resolve().parent
UNIVERSE = ROOT / "data" / "trend_etf" / "universe.json"
A_INDEX = [("sh000001", "上证"), ("sz399001", "深证"), ("sz399006", "创业板"),
           ("sh000688", "科创50"), ("sh000300", "沪深300")]

# 港美没有「全市场名单」的稳定来源（东财 clist 在服务器侧常被断），
# 所以榜单用一份固定的头部名单：腾讯行情按代码直接取，名单里新增几只不用改代码。
HK_UNIVERSE = [
    ("00700", "腾讯控股"), ("09988", "阿里巴巴-W"), ("03690", "美团-W"), ("01810", "小米集团-W"),
    ("09618", "京东集团-SW"), ("01024", "快手-W"), ("09999", "网易-S"), ("09888", "百度集团-SW"),
    ("09961", "携程集团-S"), ("02318", "中国平安"), ("00939", "建设银行"), ("01398", "工商银行"),
    ("01299", "友邦保险"), ("00005", "汇丰控股"), ("00388", "香港交易所"), ("00941", "中国移动"),
    ("00883", "中国海洋石油"), ("01211", "比亚迪股份"), ("02020", "安踏体育"), ("02331", "李宁"),
]
US_UNIVERSE = [
    ("AAPL", "苹果"), ("MSFT", "微软"), ("NVDA", "英伟达"), ("GOOGL", "谷歌-A"), ("AMZN", "亚马逊"),
    ("META", "Meta"), ("TSLA", "特斯拉"), ("AVGO", "博通"), ("AMD", "超威半导体"), ("NFLX", "奈飞"),
    ("TSM", "台积电"), ("BABA", "阿里巴巴"), ("JPM", "摩根大通"), ("XOM", "埃克森美孚"),
    ("COST", "好市多"), ("V", "Visa"), ("MA", "万事达"), ("JNJ", "强生"), ("WMT", "沃尔玛"), ("DIS", "迪士尼"),
]
# 美股指数的日线要带交易所后缀（us.DJI / us.IXIC / us.INX），带后缀的报价接口反而取不到
HK_US_INDEX = [("hkHSI", "恒生指数", "hkHSI"), ("hkHSCEI", "国企指数", "hkHSCEI"),
               ("hkHSTECH", "恒生科技", "hkHSTECH"), ("usDJI", "道指", "us.DJI"),
               ("usIXIC", "纳指", "us.IXIC"), ("usINX", "标普500", "us.INX")]


def log(msg: str) -> None:
    print(f"[{datetime.now(BJ).strftime('%H:%M:%S')}] {msg}", flush=True)


def load_universe() -> list[dict]:
    try:
        d = json.loads(UNIVERSE.read_text(encoding="utf-8"))
        return d.get("items") or []
    except Exception as e:
        log(f"universe 读取失败：{e}")
        return []


def batch_a(rid: int, fast: bool) -> int:
    rows = load_universe()
    if not rows:
        raise RuntimeError("universe 为空，A 股快照未写")
    codes = [r["code"] for r in rows if r.get("code")]
    log(f"A 股 ETF 名单 {len(codes)} 只，取实时报价…")
    q = {}
    t0 = time.time()
    for i in range(0, len(codes), 60):
        try:
            q.update(quotes.fetch(codes[i:i + 60]))
        except Exception as e:
            log(f"报价批次 {i} 失败：{e}")
    log(f"报价 {len(q)} 只，用时 {time.time() - t0:.1f}s")

    snap = []
    for r in rows:
        code = str(r.get("code") or "")
        d = q.get(code) or {}
        price = d.get("price") or r.get("trade") or r.get("price")
        pct = d.get("pct") if d.get("pct") is not None else r.get("pct")
        amount = d.get("amount") or r.get("amount")
        # 腾讯的 amount 是万元，universe 里是元：统一成元，榜单按亿元展示
        if amount and amount < 1e7:
            amount = float(amount) * 10000
        snap.append({
            "code": code, "name": d.get("name") or r.get("name") or "",
            "price": price, "pct": pct, "amount": amount,
            "turnover": r.get("turnover"), "pe": r.get("pe"),
            "cap": r.get("total_cap") or r.get("float_cap"),
        })
    # 快照日期用行情源日期（B-23）：周末/节假日手动跑别把旧价写成今日快照
    qdays = []
    for d in q.values():
        t = str(d.get("time") or "")
        if len(t) >= 8 and t[:8].isdigit():
            qdays.append(f"{t[:4]}-{t[4:6]}-{t[6:8]}")
        elif len(t) >= 10 and t[4] == "-":
            qdays.append(t[:10])
    snap_day = max(qdays) if qdays else ""
    if not snap_day:
        today = datetime.now(BJ).strftime("%Y-%m-%d")
        if not quotes.is_trading_day(today):
            log("非交易日且无行情日期，跳过 A 股快照写入")
            return 0
        snap_day = today
    n = marketdb.save_snap("a", snap, date=snap_day)
    log(f"A 股快照写入 {n} 行（{snap_day}）")

    if not fast:
        try:
            import kline
        except Exception as e:
            log(f"kline 不可用：{e}")
            return n
        for code, label in A_INDEX:
            try:
                items = (kline.fetch(code, "day", 250) or {}).get("items") or []
                marketdb.save_bars("a", code, items)
                log(f"  {label} 日线 {len(items)} 根")
            except Exception as e:
                log(f"  {label} 日线失败：{e}")
    return n


def _tencent(codes: list[str]) -> dict:
    """批量报价（hk/us 代码直接带前缀 hk00700 / usAAPL）→ {符号: 子集字段}。

    解析与降级统一走 quotes.fetch_symbols（腾讯→新浪→东财 + 共享缓存），
    本模块不再自写腾讯解析；返回形状与旧版一致（name/code/price/pct/amount/pe）。
    """
    out = {}
    for i in range(0, len(codes), 30):
        chunk = codes[i:i + 30]
        try:
            got = quotes.fetch_symbols(chunk)
        except Exception as e:
            log(f"报价失败（{chunk[0]}…）：{e}")
            continue
        for sym in chunk:
            d = got.get(sym)
            if not d:
                continue
            out[sym] = {"name": d.get("name") or "", "code": d.get("code") or "",
                        "price": d.get("price"), "pct": d.get("pct"),
                        "amount": d.get("amount"), "pe": d.get("pe")}
    return out


def batch_hk_us(fast: bool = False) -> int:
    """港股 / 美股头部名单 → snap（榜单用），并补指数与头部个股日线。"""
    total_rows = 0
    for market, uni, prefix in (("hk", HK_UNIVERSE, "hk"), ("us", US_UNIVERSE, "us")):
        codes = [prefix + c for c, _ in uni]
        q = _tencent(codes)
        snap = []
        for c, nm in uni:
            d = q.get(prefix + c) or q.get(c) or {}
            snap.append({"code": c, "name": d.get("name") or nm, "price": d.get("price"),
                         "pct": d.get("pct"), "amount": d.get("amount"),
                         "turnover": None, "pe": d.get("pe"), "cap": None})
        priced = [x for x in snap if x["price"]]
        n = marketdb.save_snap(market, priced) if priced else 0
        total_rows += n
        log(f"{'港股' if market == 'hk' else '美股'}快照写入 {n} 行")
    if fast:
        return total_rows
    import requests
    q2 = _tencent(["us" + c for c, _ in US_UNIVERSE])
    for code, label, kc in HK_US_INDEX:
        try:
            r = requests.get("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get",
                             params={"param": f"{kc},day,,,250,qfq"},
                             headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com"}, timeout=15)
            d = (r.json().get("data") or {}).get(kc) or {}
            rows = d.get("qfqday") or d.get("day") or []
            if len(rows) < 5:
                log(f"  {label} 日线只有 {len(rows)} 根，跳过")
                continue
            marketdb.save_bars("hk" if code.startswith("hk") else "us", code,
                               [{"t": x[0], "o": float(x[1]), "c": float(x[2]), "h": float(x[3]),
                                 "l": float(x[4]), "v": float(x[5])} for x in rows if len(x) >= 6])
            log(f"  {label} 日线 {len(rows)} 根")
        except Exception as e:
            log(f"  {label} 日线失败：{e}")
    # 美股日线的代码要带交易所后缀（AAPL.OQ / MSFT.OQ），从报价里取规范代码
    canon = {c: ((q2.get("us" + c) or {}).get("code") or c) for c, _ in US_UNIVERSE}
    for market, uni, prefix in (("hk", HK_UNIVERSE[:6], "hk"), ("us", US_UNIVERSE[:6], "us")):
        for c, nm in uni:
            try:
                kc2 = f"us{canon.get(c, c)}" if market == "us" else f"hk{c}"
                r = requests.get("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get",
                                 params={"param": f"{kc2},day,,,120,qfq"},
                                 headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com"}, timeout=15)
                d = (r.json().get("data") or {}).get(kc2) or {}
                rows = d.get("qfqday") or d.get("day") or []
                if len(rows) < 5:
                    log(f"  {market} {c} 日线 {len(rows)} 根，跳过")
                    continue
                marketdb.save_bars(market, c,
                                   [{"t": x[0], "o": float(x[1]), "c": float(x[2]), "h": float(x[3]),
                                     "l": float(x[4]), "v": float(x[5])} for x in rows if len(x) >= 6])
            except Exception as e:
                log(f"  {market} {c} 日线失败：{e}")
    log("港美指数/头部个股日线补齐")
    return total_rows


def batch_index() -> int:
    """指数快照；空结果不覆盖旧快照（B-23），全空抛错让 run 标 partial/fail。"""
    saved = 0
    errors = []
    try:
        import market
        a = [x for x in market.indices_a() if x.get("price")]
        if a:
            marketdb.save_idx_snap("a", a)
            saved += len(a)
            log(f"A 股指数快照 {len(a)} 条")
        else:
            errors.append("A股指数为空")
    except Exception as e:
        errors.append(f"A股指数：{e}")
    try:
        import market
        g = market.global_indices()
        if g:
            marketdb.save_idx_snap("global", g)
            saved += len(g)
        else:
            errors.append("全球指数为空")
    except Exception as e:
        errors.append(f"全球指数：{e}")
    try:
        import market
        m = market.global_markets()
        for grp in ("hk", "us"):
            rows = m.get(grp) or []
            if rows:
                marketdb.save_idx_snap(grp, rows)
                saved += len(rows)
        log(f"港美指数快照 {len(m.get('hk') or [])}+{len(m.get('us') or [])} 条")
        if not (m.get("hk") or m.get("us")):
            errors.append("港美指数为空")
    except Exception as e:
        errors.append(f"港美指数：{e}")
    if errors:
        log("指数快照部分失败：" + "；".join(errors))
    if not saved:
        raise RuntimeError("指数快照全空：" + "；".join(errors))
    return saved


def batch_hold_bars(uid: str | None = None, uids: list[str] | None = None) -> int:
    """持仓/自选日线：按账号扇出取并集（B-08），不再只补 owner 前 20 只。"""
    try:
        import kline, store
    except Exception as e:
        raise RuntimeError(f"依赖不可用：{e}") from e
    if uids is None:
        if uid:
            uids = [uid]
        else:
            try:
                import authmu
                uids = authmu.active_uids()
            except Exception:
                uids = [store.uid()]
    codes: list[str] = []
    prev = store.uid()
    try:
        for u in uids:
            store.set_uid(u)
            for r in store.list_stocks():
                if float(r.get("shares") or 0) > 0 or r.get("bucket") == "watch":
                    if r.get("code") and r["code"] not in codes:
                        codes.append(r["code"])
    finally:
        store.set_uid(prev)
    if len(codes) > 100:
        log(f"持仓/自选共 {len(codes)} 只，夜批上限 100 只，其余跳过")
        codes = codes[:100]
    done = 0
    for code in codes:
        try:
            items = (kline.fetch(code, "day", 250) or {}).get("items") or []
            if items:
                marketdb.save_bars("cn", code, items)
                done += 1
        except Exception as e:
            log(f"  {code} 日线失败：{e}")
    log(f"持仓/自选日线补齐 {done}/{len(codes)} 只（{len(uids)} 个账号）")
    return done


def batch_calendar() -> int:
    """财报预约披露 + 除权除息。东财数据中心取不到就跳过，不写占位数据。"""
    import requests
    base = "https://datacenter-web.eastmoney.com/api/data/v1/get"
    hdr = {"User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/"}
    events = []
    ok_sources = 0
    try:
        r = requests.get(base, params={
            "reportName": "RPT_PUBLIC_BS_APPOIN", "columns": "ALL", "pageNumber": 1, "pageSize": 200,
            "sortColumns": "APPOINT_PUBLISH_DATE", "sortTypes": 1,
            "filter": f"(FIRST_CHANGE_DATE>='{datetime.now(BJ).strftime('%Y-%m-%d')}')",
        }, headers=hdr, timeout=10)
        for it in ((r.json() or {}).get("result") or {}).get("data") or []:
            events.append({"code": str(it.get("SECURITY_CODE") or ""), "name": str(it.get("SECURITY_NAME_ABBR") or ""),
                           "kind": "report", "date": str(it.get("APPOINT_PUBLISH_DATE") or "")[:10],
                           "title": f"预约披露 {it.get('REPORT_YEAR') or ''} 年报表".replace("  ", " "),
                           "source": "eastmoney"})
        ok_sources += 1
    except Exception as e:
        log(f"财报日历跳过：{e}")
    try:
        r = requests.get(base, params={
            "reportName": "RPT_SHAREBONUS_DET", "columns": "ALL", "pageNumber": 1, "pageSize": 300,
            "sortColumns": "EX_DIVIDEND_DATE", "sortTypes": 1,
            "filter": f"(EX_DIVIDEND_DATE>='{datetime.now(BJ).strftime('%Y-%m-%d')}')",
        }, headers=hdr, timeout=10)
        for it in ((r.json() or {}).get("result") or {}).get("data") or []:
            bonus = it.get("PRETAX_BONUS_RMB")
            title = "除权除息"
            try:
                if bonus is not None and float(bonus) > 0:
                    title = f"除权除息 · 每股派息 {float(bonus):.3f} 元"
            except Exception:
                pass
            events.append({"code": str(it.get("SECURITY_CODE") or ""), "name": str(it.get("SECURITY_NAME_ABBR") or ""),
                           "kind": "dividend", "date": str(it.get("EX_DIVIDEND_DATE") or "")[:10],
                           "title": title, "source": "eastmoney"})
        ok_sources += 1
    except Exception as e:
        log(f"除权日历跳过：{e}")
    if not ok_sources:
        raise RuntimeError("财报/除权日历两源都失败")
    if events:
        n = marketdb.save_cal_events(events)
        log(f"日历事件写入 {n} 条")
        return n
    return 0


def batch_auto_note() -> bool:
    """收盘后自动生成当天的一条「分析」记录（在 app 里的 dashboard 逻辑里写，按日去重）。

    放在夜批里跑，是为了保证用户当天第一次打开页面之前记录就已经存在。
    dashboard(request, ...) 的 request 只用来取 uid（current_uid 读
    request.state.uid），且持仓/记录都按 store 当前 uid 隔离——夜批没有
    真实请求，按账号扇出构造最小 request 并同步 set_uid，逐个生成；
    任一账号失败返回 False，让夜批标 partial 并在 health 里看得见。
    """
    import types

    try:
        import app
        import authmu
        import store
    except Exception as e:
        log(f"自动复盘记录跳过：{e}")
        return False
    try:
        uids = authmu.active_uids()
    except Exception:
        uids = [store.uid()]
    prev = store.uid()
    errors = []
    try:
        for uid in uids:
            store.set_uid(uid)
            req = types.SimpleNamespace(state=types.SimpleNamespace(uid=uid))
            try:
                app.dashboard(req, _=None)
            except Exception as e:
                errors.append(f"{uid}: {e}")
    finally:
        store.set_uid(prev)
    if errors:
        log("自动复盘记录部分失败：" + "; ".join(errors))
        return False
    log(f"今日复盘记录已生成（{len(uids)} 个账号，无重复则跳过）")
    return True


def run(fast: bool = False) -> dict:
    """夜批汇总各子批成败（B-23）：全成 ok、部分成 partial、全败 fail，不再恒报 ok。"""
    marketdb.init()
    rid = marketdb.start_run("night")
    t0 = time.time()
    parts: list[tuple[str, bool, int, str]] = []

    def _part(name, fn):
        try:
            n = fn()
            parts.append((name, True, int(n or 0), ""))
            return int(n or 0)
        except Exception as e:
            parts.append((name, False, 0, str(e)[:160]))
            log(f"{name} 失败：{e}")
            return 0

    rows = _part("batch_a", lambda: batch_a(rid, fast))
    rows += _part("batch_index", batch_index)
    rows += _part("batch_hk_us", lambda: batch_hk_us(fast))
    if not fast:
        _part("batch_hold_bars", batch_hold_bars)
    _part("batch_calendar", batch_calendar)
    _part("batch_auto_note", lambda: 1 if batch_auto_note() else (_ for _ in ()).throw(RuntimeError("复盘记录未生成")))
    ok_n = sum(1 for _, ok, _, _ in parts if ok)
    status = "ok" if ok_n == len(parts) else ("partial" if ok_n else "fail")
    note = f"{time.time() - t0:.0f}s fast={fast} " + "; ".join(
        f"{n}={'ok' if ok else 'FAIL:' + err}" for n, ok, _, err in parts)
    marketdb.finish_run(rid, rows, status, note)
    log(f"完成（{status}）：{rows} 行，用时 {time.time() - t0:.1f}s")
    return {"status": status, "rows": rows, "parts": parts}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--fast", action="store_true")
    a = ap.parse_args()
    if a.once:
        # 任务健康：partial/fail 都算失败（子批失败要在 health 里看得见），
        # 退出码保持 0 不变，避免 timer 语义变化。
        try:
            _res = run(a.fast)
        except BaseException as _e:
            jobhealth.record_failure("market_batch", f"{type(_e).__name__}: {_e}")
            jobhealth.maybe_alert("market_batch", "failure")
            raise
        if _res.get("status") == "ok":
            jobhealth.record_success("market_batch", f"rows={_res.get('rows')}")
        else:
            _bad = "; ".join(f"{n}:{err}" for n, ok, _c, err in _res.get("parts", [])
                             if not ok)
            jobhealth.record_failure(
                "market_batch", f"status={_res.get('status')} {_bad}")
            jobhealth.maybe_alert("market_batch", "failure")
    else:
        print(__doc__)
        sys.exit(0)
