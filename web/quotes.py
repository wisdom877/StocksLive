"""行情：统一快照解析 + 三源降级（腾讯主源 → 新浪 → 东财），服务端短缓存。

全站快照解析只有这一套：parse_tencent_line / parse_sina_line /
parse_eastmoney_quote 输出同构 dict，fetch() 按 _fetch_chain 顺序降级
（主源失败/缺数据自动切备用源），market / market_batch 不再各写一份解析，
统一走 fetch_symbols()。对外字段与降级前一致（source 标明实际来源）。

A 股 Level-1 快照约 3 秒一笔，所以前端最快也只值得 3 秒一刷；缓存略短于 3 秒，
保证每一拍都能拿到新快照。并发请求用一把锁做 single-flight，避免同时打上游。
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import time
from datetime import date, datetime, time as dtime, timedelta, timezone
from pathlib import Path

import requests

BJ = timezone(timedelta(hours=8))
# 前端 3s 轮询；缓存 2.5s，避免请求恰好落在 3s 边界时吃到上一拍
CACHE_TTL = 2.5
# 超过 30s 没更新才在界面上标「延迟」
CACHE_STALE_AFTER = 30.0
# 腾讯整体失败后 30 秒内直接用新浪兜底，别每一拍都等满腾讯 6 秒；
# 两个源都失败才整体退避 3 秒，避免空转。
TENCENT_FAIL_BACKOFF = 30.0
FETCH_FAIL_BACKOFF = 3.0
_cache: dict[str, tuple[float, dict]] = {}
_lock = threading.Lock()          # single-flight：保护缓存 + 上游抓取
_tencent_fail_until = 0.0
_miss_until: dict[str, float] = {}   # 单只取不到的代码单独退避，不连累全批（B-04）
MISS_BACKOFF = 15.0
_fail_until = 0.0
_last_error = ""
# 三源最近成败（source_status 用）：ok_at/fail_at 为 epoch 秒
_source_state = {name: {"ok_at": 0.0, "fail_at": 0.0, "error": ""}
                 for name in ("tencent", "sina", "eastmoney")}
# 备用源（新浪/东财）失败退避：服务器 IP 被两家反爬时（新浪 403、东财断连），
# 每拍都重试只会拖慢整拍并刷 recent_fail 误报异常；失败后 10 分钟内跳过该源，
# 主源腾讯正常时界面完全无感，退避到期自动再探。
_backup_fail_until: dict[str, float] = {}
BACKUP_FAIL_BACKOFF = 600.0
_stock_news_state = {"ok_at": 0.0, "fail_at": 0.0, "error": ""}
_last_warn = 0.0
log = logging.getLogger("stock-site.quotes")

# 复用连接：3s 一刷时避免每次都重新做 TCP/TLS 握手
_session = requests.Session()
_session.mount("https://", requests.adapters.HTTPAdapter(
    pool_connections=4, pool_maxsize=16, max_retries=0))
_session.mount("http://", requests.adapters.HTTPAdapter(
    pool_connections=4, pool_maxsize=16, max_retries=0))

INDICES = [
    ("sh000001", "上证指数"),
    ("sz399001", "深证成指"),
    ("sz399006", "创业板指"),
    ("sh000688", "科创50"),
    ("sh000300", "沪深300"),
]

HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://finance.qq.com/"}
SINA_URL = "https://hq.sinajs.cn/list="
SINA_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn/"}


# ---- 场外基金（支付宝里的 ETF 联接 / QDII）净值兜底 ----
# A 股行情源没有场外基金代码，命中 data/fund_codes.json 的代码改走天天基金官方净值
# （f10/lsjz，与场外 T+1 口径一致；QDII 净值有 1 天滞后）。
BASE = Path(__file__).resolve().parent
FUND_CODES_FILE = BASE / "data" / "fund_codes.json"
FUND_NAV_URL = "https://api.fund.eastmoney.com/f10/lsjz"
FUND_SUGGEST_URL = "https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx"
FUND_SUGGEST_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://fund.eastmoney.com/" }
FUND_NEG_TTL = 60.0                 # 取不到净值的代码，60 秒后再试一次
_fund_failed: dict[str, float] = {}
FUND_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://fundf10.eastmoney.com/"}
FUND_TTL = 600.0                    # 场外基金一天只更一次净值，缓存 10 分钟足够
_fund_cache: dict[str, tuple[float, dict]] = {}


def fund_codes() -> set[str]:
    """data/fund_codes.json：本机认定为「场外基金」的代码清单。"""
    try:
        return {str(c).strip() for c in json.loads(FUND_CODES_FILE.read_text())}
    except Exception:
        return set()


def fund_lookup(q: str, limit: int = 6) -> list[dict]:
    """天天基金联想：代码或名称 → 场外基金（带最新净值，免 key）。

    只返回 6 位数字代码；名称同名多份额（A/C/美元现汇…）会各占一行，由用户自己选。
    """
    q = (q or "").strip()
    if len(q) < 2:
        return []
    try:
        r = _session.get(FUND_SUGGEST_URL, params={"m": 1, "key": q},
                         headers=FUND_SUGGEST_HEADERS, timeout=(3.05, 6))
        d = r.json()
    except Exception:
        return []
    if not isinstance(d, dict):
        return []
    out: list[dict] = []
    for x in (d.get("Datas") or []):
        if not isinstance(x, dict):
            continue
        code = str(x.get("CODE") or "").strip()
        if not (code.isdigit() and len(code) == 6):
            continue
        base = x.get("FundBaseInfo") or {}
        if not isinstance(base, dict):
            base = {}
        try:
            nav = float(base.get("DWJZ") or 0)
        except (TypeError, ValueError):
            nav = 0.0
        out.append({
            "code": code,
            "name": str(x.get("NAME") or base.get("SHORTNAME") or "").strip(),
            "market": "fund",
            "type": "基金",
            "pinyin": x.get("JP") or "",
            "ftype": base.get("FTYPE") or "",
            "nav": nav or None,
            "nav_date": base.get("FSRQ") or "",
        })
        if len(out) >= limit:
            break
    return out


def _fund_name(code: str) -> str:
    for x in fund_lookup(code, 2):
        if x["code"] == code:
            return x["name"]
    return ""

def _fund_fetch(codes: list[str]) -> dict[str, dict]:
    """逐只取最新公布净值，返回与 A 股行情同构的 dict。"""
    out: dict[str, dict] = {}
    for c in codes:
        try:
            r = _session.get(FUND_NAV_URL, headers=FUND_HEADERS, timeout=(3.05, 8),
                             params={"fundCode": c, "pageIndex": 1, "pageSize": 1})
            row = ((r.json().get("Data") or {}).get("LSJZList") or [{}])[0]
            nav = float(row.get("DWJZ") or 0)
            if nav <= 0:
                continue
            try:
                pct = float(row.get("JZZZL"))
            except (TypeError, ValueError):
                pct = 0.0
            prev = nav / (1 + pct / 100.0) if pct > -100 else nav
            out[c] = {
                "code": c, "name": _fund_name(c), "price": round(nav, 4),
                "prev_close": round(prev, 4), "open": None, "high": None, "low": None,
                "change": round(nav - prev, 4), "pct": round(pct, 2),
                "volume": None, "amount": None, "turnover": "",
                "turnover_rate": None, "pe": None, "float_cap": None, "total_cap": None,
                "pb": None, "vol_ratio": None,
                "time": str(row.get("FSRQ") or ""),
                "source": "fund_nav",
            }
        except Exception:
            continue
    return out


FUND_MOB_BASE = "https://fundmobapi.eastmoney.com/FundMNewApi/"
FUND_MOB_HEADERS = {"User-Agent": "EMProjJijin/6.2.8 (iPhone; iOS 16.6; Scale/3.00)",
                    "Referer": "https://fund.eastmoney.com/"}
FUND_MOB_PARAMS = {"deviceid": "Wap", "plat": "Iphone", "product": "EFund", "version": "6.2.8"}
FUND_PZ_URL = "https://fund.eastmoney.com/pingzhongdata/{code}.js"
FUND_PROFILE_TTL = 1800.0      # 档案/净值历史半小时一刷足够
FUND_PROFILE_NEG_TTL = 300.0
_fund_profile: dict[str, tuple[float, dict]] = {}
_fund_profile_fail: dict[str, float] = {}
_profile_lock = threading.Lock()

FUND_POS_TTL = 43200.0          # 季报持仓，半天刷一次足够
_fund_pos: dict[str, tuple[float, dict]] = {}
STOCK_NEWS_URL = "https://np-listapi.eastmoney.com/comm/web/getListInfo"
STOCK_NEWS_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://quote.eastmoney.com/"}
STOCK_NEWS_TTL = 900.0
_stock_news: dict[tuple[str, int], tuple[float, list]] = {}
_news_lock = threading.Lock()
# 东财资讯的 mTypeAndCode：1=沪 0=深 116=港股
TEXCH_MARKET = {"1": "1", "0": "0", "116": "116", "5": "116", "7": "105"}


def fund_position(code: str) -> dict:
    """基金季报前十大持仓 + 联接基金的目标 ETF（天天基金公开接口）。"""
    code = str(code or "").strip()
    now = time.time()
    with _news_lock:
        hit = _fund_pos.get(code)
        if hit and now - hit[0] < FUND_POS_TTL:
            return hit[1]
    out: dict = {"stocks": [], "etf": None, "report": ""}
    try:
        r = _session.get(FUND_MOB_BASE + "FundMNInverstPosition",
                         params={**FUND_MOB_PARAMS, "FCODE": code},
                         headers=FUND_MOB_HEADERS, timeout=(3.05, 10))
        j = r.json() or {}
        d = j.get("Datas") or {}
        if isinstance(d, dict):
            out["report"] = str(j.get("Expansion") or "")
            stocks = []
            for x in (d.get("fundStocks") or []):
                if not isinstance(x, dict):
                    continue
                c = str(x.get("GPDM") or "").strip()
                nm = str(x.get("GPJC") or "").strip()
                if not c or not nm:
                    continue
                stocks.append({"code": c, "name": nm,
                               "weight": _fnum(x.get("JZBL"), 2),
                               "market": TEXCH_MARKET.get(str(x.get("TEXCH") or ""), "")})
            out["stocks"] = stocks
            etf_code = str(d.get("ETFCODE") or "").strip()
            if etf_code:
                out["etf"] = {"code": etf_code, "name": str(d.get("ETFSHORTNAME") or "").strip()}
    except Exception:
        pass
    with _news_lock:
        # 空结果（多半是上游失败）只短缓存 5 分钟，别把失败当成功缓存 12 小时（B-21）
        empty = not out["stocks"] and not out["etf"] and not out["report"]
        _fund_pos[code] = (time.time() - (FUND_POS_TTL - 300) if empty else time.time(), out)
    return out


def stock_news(code: str, market: str = "1", size: int = 6) -> list[dict]:
    """东财个股资讯（免 key，公开接口）：按代码取最近 N 条新闻标题。"""
    if not market:
        market = "1" if str(code)[0] in "569" else "0"
    key = (f"{market}.{code}", int(size))
    now = time.time()
    with _news_lock:
        hit = _stock_news.get(key)
        if hit and now - hit[0] < STOCK_NEWS_TTL:
            return hit[1]
    items: list[dict] = []
    try:
        r = _session.get(STOCK_NEWS_URL, headers=STOCK_NEWS_HEADERS, timeout=(3.05, 8),
                         params={"client": "web", "mTypeAndCode": f"{market}.{code}",
                                 "type": "1", "pageIndex": 1, "pageSize": max(1, min(int(size), 20)),
                                 "fields": "code,title,showTime,uniqueUrl,mediaName"})
        lst = ((r.json() or {}).get("data") or {}).get("list") or []
        for x in lst:
            if not isinstance(x, dict):
                continue
            title = str(x.get("Art_Title") or "").strip()
            if not title:
                continue
            items.append({"title": title,
                          "time": str(x.get("Art_ShowTime") or "")[:16],
                          "url": x.get("Art_Url") or x.get("Art_OriginUrl") or "",
                          "source": str(x.get("Art_MediaName") or "")})
        _stock_news_state.update(ok_at=time.time(), error="")
    except Exception as e:
        _stock_news_state.update(fail_at=time.time(), error=str(e)[:200])
        items = []
    with _news_lock:
        # 空结果短缓存 60 秒（B-21），真有新闻才缓存满 TTL
        _stock_news[key] = (time.time() - (STOCK_NEWS_TTL - 60) if not items else time.time(), items)
    return items


FUND_PERIOD_LABEL = {"Z": "近1周", "Y": "近1月", "3Y": "近3月", "6Y": "近6月", "1N": "近1年",
                     "2N": "近2年", "3N": "近3年", "JN": "今年来", "LN": "成立来"}


def _fnum(v, nd: int = 2):
    """东财字段大量用 "--" 表示无值，统一转成 None。"""
    try:
        x = float(str(v).replace("%", "").replace(",", "").strip())
    except (TypeError, ValueError):
        return None
    if x != x:      # NaN
        return None
    return round(x, nd)


def fund_nav_history(code: str) -> list[dict]:
    """天天基金 pingzhongdata：一次请求拿到全部单位净值历史（含当日增长率）。"""
    try:
        r = _session.get(FUND_PZ_URL.format(code=code), headers=FUND_SUGGEST_HEADERS,
                         timeout=(3.05, 12))
        m = re.search(r"Data_netWorthTrend\s*=\s*(\[[^\]]*\])", r.text)
        if not m:
            return []
        arr = json.loads(m.group(1))
    except Exception:
        return []
    out: list[dict] = []
    for x in arr:
        try:
            nav = float(x.get("y"))
            ts = int(float(x.get("x"))) / 1000.0
        except (TypeError, ValueError):
            continue
        if nav <= 0:
            continue
        # 东财的 x 是北京时间当天 0 点，按 UTC 转会整体偏早一天（净值日会写成前一天）
        day = datetime.fromtimestamp(ts, BJ).strftime("%Y-%m-%d")
        pct = _fnum(x.get("equityReturn")) or 0.0
        out.append({"date": day, "nav": round(nav, 4), "pct": round(pct, 2)})
    return out


_acc_trend: dict[str, tuple[float, list[dict]]] = {}
_ACC_TTL = 1800


def fund_acc_trend(code: str) -> list[dict]:
    """天天基金 pingzhongdata 的 Data_ACWorthTrend：累计净值走势（[[毫秒, 累计], …]）。
    单独缓存，避免为了一个累计值把整个 pingzhongdata 再拉一遍。"""
    code = str(code or "").strip()
    now = time.time()
    hit = _acc_trend.get(code)
    if hit and now - hit[0] < _ACC_TTL:
        return hit[1]
    try:
        r = _session.get(FUND_PZ_URL.format(code=code), headers=FUND_SUGGEST_HEADERS,
                         timeout=(3.05, 12))
        # 累计净值是「嵌套数组」：[[毫秒,值],[…]]，里面的 ] 会截断简单正则，必须跨行惰性匹配到 ; 为止
        m = re.search(r"Data_ACWorthTrend\s*=\s*(\[.*?\])\s*;", r.text, re.S)
        arr = json.loads(m.group(1)) if m else []
    except Exception:
        arr = []
    out = []
    for x in arr:
        try:
            ts = int(float(x[0])) / 1000.0
            v = float(x[1])
        except (TypeError, ValueError, IndexError):
            continue
        if v <= 0:
            continue
        out.append({"date": datetime.fromtimestamp(ts, BJ).strftime("%Y-%m-%d"),
                    "acc": round(v, 4)})
    if out:
        _acc_trend[code] = (now, out)
    return out


def fund_accnav(code: str, near_date: str = "", near_nav: float | None = None) -> float | None:
    """累计净值：优先取与净值同一天的值；差一天就对最后几根做邻近匹配。"""
    rows = fund_acc_trend(code)
    if not rows:
        return None
    if near_date:
        for x in reversed(rows[-6:]):
            if x["date"] == near_date:
                return x["acc"]
    return rows[-1]["acc"]


def fund_profile(code: str) -> dict:
    """场外基金档案：基本信息 + 阶段涨幅/同类排名 + 净值历史（全部走公开接口，无 key）。"""
    code = str(code or "").strip()
    if not (code.isdigit() and len(code) == 6):
        return {"code": code, "ok": False, "error": "不是 6 位基金代码"}
    now = time.time()
    with _profile_lock:
        hit = _fund_profile.get(code)
        if hit and now - hit[0] < FUND_PROFILE_TTL:
            return hit[1]
        failed = _fund_profile_fail.get(code)
        if failed and now - failed < FUND_PROFILE_NEG_TTL:
            return {"code": code, "ok": False, "error": "暂时取不到这只基金的公开数据"}

    basic: dict = {}
    periods: list = []
    try:
        r = _session.get(FUND_MOB_BASE + "FundMNBasicInformation",
                         params={**FUND_MOB_PARAMS, "FCODE": code},
                         headers=FUND_MOB_HEADERS, timeout=(3.05, 10))
        basic = r.json().get("Datas") or {}
        if not isinstance(basic, dict):
            basic = {}
    except Exception:
        basic = {}
    try:
        r2 = _session.get(FUND_MOB_BASE + "FundMNPeriodIncrease",
                          params={**FUND_MOB_PARAMS, "FCODE": code},
                          headers=FUND_MOB_HEADERS, timeout=(3.05, 10))
        d2 = r2.json().get("Datas") or []
        if isinstance(d2, list):
            periods = [x for x in d2 if isinstance(x, dict)]
    except Exception:
        periods = []

    hist = fund_nav_history(code)
    if not basic and not hist:
        with _profile_lock:
            _fund_profile_fail[code] = now
        return {"code": code, "ok": False, "error": "暂时取不到这只基金的公开数据"}

    nav = _fnum(basic.get("DWJZ"), 4)
    nav_date = str(basic.get("FSRQ") or "")
    pct = _fnum(basic.get("RZDF"))
    if (nav is None or not nav_date) and hist:
        nav, nav_date, pct = hist[-1]["nav"], hist[-1]["date"], hist[-1]["pct"]

    out = {
        "code": code,
        "ok": True,
        "name": (basic.get("SHORTNAME") or _fund_name(code) or "").strip(),
        "ftype": basic.get("FTYPE") or "",
        "nav": nav,
        "nav_date": nav_date,
        "pct": pct,
        "accnav": None,   # 下面用 Data_ACWorthTrend 填，basic 的 LJJZ 常与单位净值相同
        "w1": _fnum(basic.get("SYL_Z")), "m1": _fnum(basic.get("SYL_Y")),
        "m3": _fnum(basic.get("SYL_3Y")), "m6": _fnum(basic.get("SYL_6Y")),
        "y1": _fnum(basic.get("SYL_1N")), "y2": _fnum(basic.get("SYL_2N")),
        "y3": _fnum(basic.get("SYL_3N")), "ytd": _fnum(basic.get("SYL_JN")),
        "since": _fnum(basic.get("SYL_LN")),
        "sgzt": basic.get("SGZT") or "",
        "sgzt_mark": basic.get("SGZTMARK") or "",
        "shzt": basic.get("SHZT") or "",
        "rate": _fnum(basic.get("RATE"), 2),
        "source_rate": _fnum(basic.get("SOURCERATE"), 2),
        "minsg": basic.get("MINSG") or "",
        "maxsg": _fnum(basic.get("MAXSG"), 0),          # 单日/单笔申购上限（限大额时的额度）
        "risk": basic.get("RISKLEVEL") or "",
        "company": basic.get("JJGS") or "",
        "manager": basic.get("JJJL") or "",
        "found": str(basic.get("ISSBDATE") or "")[:10],
        "endnav": _fnum(basic.get("ENDNAV"), 0),
        "scale": (round(_fnum(basic.get("ENDNAV"), 0) / 1e8, 2)
                  if _fnum(basic.get("ENDNAV"), 0) else None),
        "periods": [{
            "key": x.get("title"),
            "label": FUND_PERIOD_LABEL.get(str(x.get("title") or ""), str(x.get("title") or "")),
            "syl": _fnum(x.get("syl")), "avg": _fnum(x.get("avg")),
            "hs300": _fnum(x.get("hs300")), "rank": _fnum(x.get("rank"), 0),
            "sc": _fnum(x.get("sc"), 0),
        } for x in periods if FUND_PERIOD_LABEL.get(str(x.get("title") or ""))],
        "history": hist[-800:],
    }
    try:
        out["accnav"] = fund_accnav(code, out.get("nav_date") or "", out.get("nav"))
    except Exception:
        out["accnav"] = _fnum(basic.get("LJJZ"), 4)
    if out["accnav"] and out["nav"] and abs(out["accnav"] - out["nav"]) < 1e-6:
        out["accnav"] = _fnum(basic.get("LJJZ"), 4) or out["accnav"]
    # pingzhongdata 的最后一根有时比基本信息慢一天（数值相同、日期落后）：直接把日期对齐
    if out["history"] and out["nav"] and out["nav_date"] \
            and out["history"][-1]["date"] < out["nav_date"] \
            and abs((out["history"][-1]["nav"] or 0) - out["nav"]) < 1e-6:
        out["history"][-1]["date"] = out["nav_date"]
    with _profile_lock:
        _fund_profile[code] = (time.time(), out)
        _fund_profile_fail.pop(code, None)
    return out


# A 股工作日休市日（周末由 weekday 判断）。
# 手动表（来源：上交所 2026 年休市安排）是兜底，永不删除；自动同步表
# （cn_stock_holidays 公开数据集，沪深休市日 YYYYMMDD 一行一个）落盘
# data/market_holidays.json，有效表 = 手动 ∪ 同步。同步只增不减手动项：
# 数据集若与手动年冲突（缺手动日期）整批拒绝、保留旧表并在 health 警告，
# 等人工核对后再更新手动表。同步失败同样保留手动表/上次同步结果。
MANUAL_HOLIDAYS = {
    "2026-01-01", "2026-01-02",
    "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-02-23",
    "2026-04-06",
    "2026-05-01", "2026-05-04", "2026-05-05",
    "2026-06-19",
    "2026-09-25",
    "2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07",
}
# 旧名保留（手动表）；有效表走 effective_holidays()
MARKET_HOLIDAYS = MANUAL_HOLIDAYS
HOLIDAY_SYNC_URLS = [
    "https://raw.githubusercontent.com/rainx/cn_stock_holidays/main/cn_stock_holidays/data.txt",
    "https://cdn.jsdelivr.net/gh/rainx/cn_stock_holidays@main/cn_stock_holidays/data.txt",
]
HOLIDAY_SYNC_OK_TTL = 3 * 86400     # 同步成功后 3 天内不重复拉
HOLIDAY_SYNC_RETRY = 6 * 3600       # 同步失败后至少 6 小时再试
_holiday_cache: dict = {"path": "", "mtime": None, "checked": 0.0,
                        "synced": frozenset(), "meta": {}}
_holiday_lock = threading.Lock()


def _holiday_path() -> Path:
    env = os.environ.get("STOCK_HOLIDAY_PATH", "").strip()
    return Path(env) if env else BASE / "data" / "market_holidays.json"


def _load_holiday_state(force: bool = False) -> tuple[frozenset, dict]:
    """读同步落盘（mtime 变化才重读，stat 最多 30 秒一次）；坏文件当无同步。"""
    path = _holiday_path()
    now_m = time.monotonic()
    with _holiday_lock:
        c = _holiday_cache
        if not force and c["path"] == str(path) and now_m - c["checked"] < 30:
            return c["synced"], c["meta"]
        c["checked"] = now_m
        try:
            mtime = path.stat().st_mtime
        except OSError:
            mtime = None
        if not force and c["path"] == str(path) and c["mtime"] == mtime:
            return c["synced"], c["meta"]
        synced, meta = frozenset(), {}
        if mtime is not None:
            try:
                d = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(d, dict):
                    meta = d
                    synced = frozenset(
                        x for x in (d.get("holidays") or [])
                        if isinstance(x, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", x))
            except (OSError, ValueError) as e:
                log.warning("休市同步表读取失败，退回手动表：%s", e)
        c.update(path=str(path), mtime=mtime, synced=synced, meta=meta)
        return synced, meta


def effective_holidays() -> frozenset:
    """有效休市表 = 手动表 ∪ 同步表。"""
    synced, _ = _load_holiday_state()
    return frozenset(MANUAL_HOLIDAYS) | synced


def holiday_info() -> dict:
    """health 用：手动/同步/有效年份覆盖 + 同步状态（不含完整日期表）。"""
    synced, meta = _load_holiday_state()
    eff = frozenset(MANUAL_HOLIDAYS) | synced
    years = sorted({int(d[:4]) for d in eff})
    cur = datetime.now(BJ).year
    fetched = meta.get("fetched_at")
    return {
        "years": years,
        "manual_years": sorted({int(d[:4]) for d in MANUAL_HOLIDAYS}),
        "synced_years": sorted({int(d[:4]) for d in synced}),
        "stale": cur not in years,
        "source": meta.get("source") or "",
        "fetched_at": (datetime.fromtimestamp(fetched, BJ).strftime("%Y-%m-%d %H:%M:%S")
                       if isinstance(fetched, (int, float)) and fetched else None),
        "last_error": str(meta.get("last_error") or "")[:200],
    }


def parse_holiday_text(text: str, today: date | None = None) -> set[str]:
    """解析 cn_stock_holidays data.txt（YYYYMMDD/行）并做完整性校验。

    校验不过抛 ValueError（整批拒绝）：总行数太少、坏行占比高、当年/明年
    （12 月起含明年）休市数不在 8~25、或与手动表当年冲突（缺手动日期）。
    只保留去年起的日期，周末行过滤掉（有效表只管工作日休市）。
    """
    today = today or datetime.now(BJ).date()
    out: set[str] = set()
    bad = 0
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if not re.fullmatch(r"\d{8}", line):
            bad += 1
            continue
        try:
            d = date(int(line[:4]), int(line[4:6]), int(line[6:8]))
        except ValueError:
            bad += 1
            continue
        if d.year >= today.year - 1 and d.weekday() < 5:
            out.add(d.isoformat())
    if len(out) < 30:
        raise ValueError(f"休市数据太少（{len(out)} 条），疑似截断/空响应")
    if bad > max(5, len(out) * 0.05):
        raise ValueError(f"休市数据坏行太多（{bad} 行），格式可能已变")
    by_year: dict[int, set[str]] = {}
    for d in out:
        by_year.setdefault(int(d[:4]), set()).add(d)
    need_years = [today.year] + ([today.year + 1] if today.month == 12 else [])
    for y in need_years:
        n = len(by_year.get(y) or ())
        if not 8 <= n <= 25:
            raise ValueError(f"{y} 年休市日 {n} 条，不在合理范围 8~25")
    for y, days in by_year.items():
        if y >= today.year and not 8 <= len(days) <= 25:
            raise ValueError(f"{y} 年休市日 {len(days)} 条，不在合理范围 8~25")
    for y in {int(d[:4]) for d in MANUAL_HOLIDAYS if int(d[:4]) >= today.year}:
        missing = {d for d in MANUAL_HOLIDAYS if int(d[:4]) == y} - by_year.get(y, set())
        if missing:
            raise ValueError(f"同步表与手动表 {y} 年冲突，缺 {sorted(missing)}，拒绝整批")
    return out


def _write_holiday_state(meta: dict) -> None:
    path = _holiday_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp-{os.getpid()}")
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)
    with _holiday_lock:
        _holiday_cache.update(path="", mtime=None, checked=0.0)  # 下次读重载


def _holiday_job_record(ok: bool, detail: str) -> None:
    try:
        import jobhealth
        if ok:
            jobhealth.record_success("holiday_sync", detail)
        else:
            jobhealth.record_failure("holiday_sync", detail)
            jobhealth.maybe_alert("holiday_sync", "failure")
    except Exception as e:  # 健康记录不能反噬同步本身
        log.warning("holiday_sync 健康记录失败：%s", e)


def sync_holidays(force: bool = False, fetch=None,
                  now: float | None = None) -> dict:
    """从公开数据集同步休市表；失败保留手动表/上次同步并记 jobhealth。

    fetch(url)->text 可注入（测试用模拟响应）；默认走 _session。
    非 force 时按落盘状态节流：成功 3 天内不重复拉（明年覆盖缺失且已
    11 月时改为每天试），失败 6 小时内不重试。
    """
    now = time.time() if now is None else now
    synced_old, meta_old = _load_holiday_state(force=True)
    if not force:
        last_ok = float(meta_old.get("fetched_at") or 0)
        last_try = float(meta_old.get("last_attempt_at") or 0)
        today = datetime.fromtimestamp(now, BJ).date()
        synced_years = {int(d[:4]) for d in synced_old}
        need_next = today.month >= 11 and (today.year + 1) not in synced_years
        if last_ok and now - last_ok < HOLIDAY_SYNC_OK_TTL and not need_next:
            return {"ok": True, "skipped": True, "source": meta_old.get("source") or "",
                    "years": sorted(synced_years), "error": ""}
        if (last_try and now - last_try < HOLIDAY_SYNC_RETRY
                and (not last_ok or meta_old.get("last_error"))):
            return {"ok": False, "skipped": True, "source": "",
                    "years": sorted(synced_years),
                    "error": str(meta_old.get("last_error") or "")}

    def _default_fetch(url: str) -> str:
        r = _session.get(url, headers={"User-Agent": "Mozilla/5.0"},
                         timeout=(3.05, 10))
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
        return r.text

    errors = []
    for url in HOLIDAY_SYNC_URLS:
        try:
            text = (fetch or _default_fetch)(url)
            days = parse_holiday_text(
                text, today=datetime.fromtimestamp(now, BJ).date())
        except Exception as e:
            errors.append(f"{url.split('/')[2]}: {e}")
            continue
        years = sorted({int(d[:4]) for d in days})
        meta = {"version": 1, "source": url, "fetched_at": now,
                "last_attempt_at": now, "last_error": "",
                "holidays": sorted(days),
                "years": {str(y): sum(1 for d in days if int(d[:4]) == y)
                          for y in years}}
        try:
            _write_holiday_state(meta)
        except OSError as e:
            errors.append(f"落盘失败: {e}")
            break
        added = sorted(days - set(MANUAL_HOLIDAYS) - set(synced_old))
        _holiday_job_record(True, f"years={years} n={len(days)}")
        log.info("休市日历同步成功：%s 年共 %d 条（新增 %d）", years, len(days), len(added))
        return {"ok": True, "skipped": False, "source": url, "years": years,
                "count": len(days), "added": added, "error": ""}
    err = "; ".join(errors)[:300] or "未知错误"
    meta = dict(meta_old)
    meta.update(version=1, last_attempt_at=now, last_error=err,
                holidays=sorted(synced_old))
    try:
        _write_holiday_state(meta)
    except OSError as e:
        log.warning("休市同步失败状态落盘失败：%s", e)
    _holiday_job_record(False, err)
    log.warning("休市日历同步失败，保留手动表/上次同步：%s", err)
    return {"ok": False, "skipped": False, "source": "",
            "years": sorted({int(d[:4]) for d in synced_old}), "error": err}



def is_trading_day(day: str) -> bool:
    """day=YYYY-MM-DD；周末和节假日为 False。"""
    try:
        d = datetime.strptime(day, "%Y-%m-%d")
    except ValueError:
        return False
    return d.weekday() < 5 and day not in effective_holidays()


# 美股代码形如 NVDA / BRK.B / BRK-A；港股 5 位数字（00700 / 700）
_US_CODE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9.\-]{0,9}$")


def secid(code: str) -> str:
    """A 股 / 场内基金 / 港股 / 美股统一成腾讯的符号写法（usNVDA、hk00700）。"""
    code = (code or "").strip()
    low = code.lower()
    if low.startswith(("sh", "sz", "bj")):
        return low
    if low.startswith("us") and _US_CODE_RE.match(code[2:] or ""):
        return "us" + code[2:].upper()
    if low.startswith("hk") and (code[2:] or "").isdigit():
        return "hk" + code[2:].zfill(5)
    # 港股指数（hkHSI / hkHSTECH / hkHSCEI）：字母后缀必须留 hk，否则会被当成美股拼成 usHKHSI
    if low.startswith("hk") and re.fullmatch(r"[a-z]{2,8}", code[2:] or "", re.I):
        return "hk" + code[2:].upper()
    if code.isdigit():
        if len(code) <= 5:          # 港股：700 / 00700
            return "hk" + code.zfill(5)
        # 北交所要放在 9 开头（沪 B）之前，否则 920xxx 会被误判成 sh
        if code[0] == "8" or code[:2] in ("43", "87", "92"):
            return "bj" + code
        if code[0] in "569":
            return "sh" + code
        return "sz" + code
    if _US_CODE_RE.match(code):
        return "us" + code.upper()
    return "sz" + code


def market_of(sym: str) -> str:
    """sym 是 secid 形式：a / hk / us。"""
    if sym.startswith("us"):
        return "us"
    if sym.startswith("hk"):
        return "hk"
    return "a"


def market_status() -> dict:
    now = datetime.now(BJ)
    hm = now.hour * 100 + now.minute
    weekday = now.weekday() < 5
    today = now.strftime("%Y-%m-%d")
    if not weekday:
        st = ("closed", "周末休市")
    elif today in effective_holidays():
        st = ("closed", "节假日休市")
    elif 915 <= hm < 925:
        st = ("pre", "集合竞价")
    elif 925 <= hm < 930:
        st = ("pre", "等待开盘")
    elif 930 <= hm < 1130:
        st = ("open", "交易中")
    elif 1130 <= hm < 1300:
        st = ("lunch", "午间休市")
    elif 1300 <= hm < 1500:
        st = ("open", "交易中")
    elif hm >= 1500:
        st = ("closed", "已收盘")
    else:
        st = ("closed", "未开盘")
    return {"state": st[0], "text": st[1], "server_time": now.strftime("%Y-%m-%d %H:%M:%S")}


def _next_trading_day(day: date) -> date:
    d = day + timedelta(days=1)
    while not is_trading_day(d.strftime("%Y-%m-%d")):
        d += timedelta(days=1)
    return d


def next_open_at(now: datetime | None = None) -> int:
    """下一次「行情可能变化」的北京时间，epoch 毫秒；已开盘/竞价中返回 0。

    由服务端统一计算，前端就不用自己猜 9:14/9:15 和节假日。集合竞价 9:15 开始，
    所以 9:14 醒来的旧逻辑会把下一次错误地推到明天；这里以 9:15 为准。
    """
    if now is None:
        now = datetime.now(BJ)
    elif now.tzinfo is None:
        now = now.replace(tzinfo=BJ)
    else:
        now = now.astimezone(BJ)
    today = now.date()
    hm = now.hour * 100 + now.minute
    if is_trading_day(today.strftime("%Y-%m-%d")):
        if hm < 915:
            target = datetime.combine(today, dtime(9, 15), tzinfo=BJ)
        elif hm < 1130:
            return 0
        elif hm < 1300:
            target = datetime.combine(today, dtime(13, 0), tzinfo=BJ)
        elif hm < 1500:
            return 0
        else:
            target = datetime.combine(_next_trading_day(today), dtime(9, 15), tzinfo=BJ)
    else:
        target = datetime.combine(_next_trading_day(today), dtime(9, 15), tzinfo=BJ)
    return int(target.timestamp() * 1000)



def _num(f: list, i: int) -> float | None:
    try:
        v = f[i].strip()
        return float(v) if v not in ("", "-") else None
    except (IndexError, ValueError):
        return None


def parse_var_lines(text: str, sep: str) -> dict[str, list[str]]:
    """拆腾讯/新浪的 var 赋值行：v_sh600519="a~b~…" / var hq_str_sh600519="a,b,…"。

    返回 {符号: 字段表}。快照（~ 分隔）与外盘期货 hf_*（, 分隔）共用这一套拆行，
    各模块不再自己 split。空 body 给空表，调用方按字段数过滤。
    """
    out: dict[str, list[str]] = {}
    for line in (text or "").splitlines():
        if '="' not in line:
            continue
        key = line.split("=", 1)[0].replace("var hq_str_", "").replace("v_", "").strip()
        body = line.split('="', 1)[1].rstrip('";')
        out[key] = body.split(sep) if body else []
    return out


def parse_tencent_line(line: str, sym: str = "") -> dict | None:
    """腾讯快照一行（~ 分隔）→ 同构行情 dict；字段不足/数值坏返回 None。"""
    try:
        body = line.split('="', 1)[1].rstrip('";').rstrip('"')
        f = body.split("~")
        if len(f) < 40:
            return None
        price = float(f[3] or 0)
        mkt = market_of(sym)
        prev = float(f[4] or 0)
        pct = float(f[32] or 0)
        return {
            "code": f[2],
            "name": f[1],
            "price": price,
            "prev_close": prev,
            "open": float(f[5] or 0),
            "high": float(f[33] or 0),
            "low": float(f[34] or 0),
            "change": float(f[31] or 0),
            "pct": pct,
            "volume": float(f[36] or 0),      # 手
            "amount": float(f[37] or 0),      # 万元
            "turnover": f[38] if len(f) > 38 else "",
            "turnover_rate": _num(f, 38),
            "pe": _num(f, 39),
            "float_cap": _num(f, 44),   # 亿元
            "total_cap": _num(f, 45),   # 亿元
            "pb": _num(f, 46),
            "vol_ratio": _num(f, 49),
            "time": f[30] if len(f) > 30 else "",
            "market": mkt,
            # A 股成交量按「手」、成交额按「万元」；港股/美股按股、按原币种「元」
            "vol_unit": "hand" if mkt == "a" else "share",
            "money_unit": "wan" if mkt == "a" else "yuan",
            # 美股的 f[35] 是 USD 这类币种；港股这个位置是别的数，别照抄
            "currency": ("USD" if mkt == "us" else "HKD") if mkt in ("us", "hk") else "CNY",
            "source": "tx",
        }
    except (IndexError, ValueError):
        return None


# 旧名保留：tests 与历史调用点认 _parse
_parse = parse_tencent_line


def _warn(msg: str) -> None:
    """日志限流：上游持续失败时不要每 3 秒刷一行。"""
    global _last_warn
    now = time.time()
    if now - _last_warn >= 60:
        _last_warn = now
        log.warning("%s", msg)


def _mark_error(msg: str) -> None:
    global _last_error
    _last_error = msg[:300]
    _warn(msg)


def _mark_source(name: str, ok: bool, error: str = "") -> None:
    st = _source_state.get(name)
    if st is None:
        return
    if ok:
        st["ok_at"] = time.time()
        st["error"] = ""
        _backup_fail_until.pop(name, None)
    else:
        st["fail_at"] = time.time()
        st["error"] = str(error or "")[:200]
        if name in ("sina", "eastmoney"):
            _backup_fail_until[name] = time.time() + BACKUP_FAIL_BACKOFF


def source_status(served: dict | None = None, detail: bool = False) -> dict:
    """行情源状态：ok / backup（备用源）/ stale（沿用旧数据）/ down（无数据）。

    served 为本次实际下发的 {代码: 行情}（可空）。正常时 degraded=False、
    message=""，前端不提示；降级时 message 是可直接展示的短句。
    detail=True 时附带各源成败时间与退避（health 用，字段随时间变，
    不要放进带 ETag 的 board/feed 响应）。
    """
    now = time.time()
    rows = [d for d in (served or {}).values() if isinstance(d, dict)]
    rows = [d for d in rows if d.get("source") != "fund_nav"]
    sources = sorted({str(d.get("source")) for d in rows if d.get("source")})
    stale_n = sum(1 for d in rows if d.get("stale"))
    backup = [x for x in sources if x in ("sina", "eastmoney")]
    tx_backoff = _tencent_fail_until > now
    fail_backoff = _fail_until > now
    # 只认主源腾讯的近期失败：备用源被反爬（新浪 403/东财断连）而腾讯正常时，
    # 数据是新鲜的，不该报「行情源异常」（2026-12-24 20:00 误报根因之一）。
    _tx = _source_state["tencent"]
    recent_fail = _tx["fail_at"] > _tx["ok_at"] and now - _tx["fail_at"] < 180
    # 非交易时段（已收盘/未开盘/午休/周末/节假日）沿用收盘数据是正常状态，
    # 缓存年龄再大也不报异常；只有交易/竞价时段 stale 才算真异常。
    trading = market_status()["state"] in ("open", "pre")
    if not rows:
        if trading and (fail_backoff or recent_fail):
            level, message = "down", "行情源暂不可用"
        else:
            level, message = "ok", ""
    elif not trading:
        level, message = "ok", ""
    elif stale_n == len(rows) and (fail_backoff or tx_backoff or recent_fail):
        level, message = "stale", "行情源异常，沿用上次数据"
    elif backup or tx_backoff:
        level, message = "backup", "行情源降级，备用源数据"
    elif stale_n:
        level, message = "stale", "部分行情延迟"
    else:
        level, message = "ok", ""
    out = {"degraded": level != "ok", "level": level, "message": message,
           "sources": sources}
    if detail:
        out.update({
            "served": len(rows), "stale_count": stale_n,
            "last_error": _last_error,
            "fail_backoff": max(0.0, round(_fail_until - now, 1)),
            "tencent_backoff": max(0.0, round(_tencent_fail_until - now, 1)),
            "sources_detail": {
                name: {"ok_age": (round(now - st["ok_at"], 1) if st["ok_at"] else None),
                       "fail_age": (round(now - st["fail_at"], 1) if st["fail_at"] else None),
                       "error": st["error"]}
                for name, st in _source_state.items()},
        })
    return out


def stock_news_status(detail: bool = False) -> dict:
    """个股资讯（东财）源状态，形状与 source_status 一致。"""
    st = _stock_news_state
    if st["fail_at"] > st["ok_at"] and st["fail_at"]:
        out = {"degraded": True, "level": "down",
               "message": "个股资讯源暂不可用", "sources": ["eastmoney"]}
    else:
        out = {"degraded": False, "level": "ok", "message": "",
               "sources": ["eastmoney"]}
    if detail:
        now = time.time()
        out.update({"ok_age": (round(now - st["ok_at"], 1) if st["ok_at"] else None),
                    "fail_age": (round(now - st["fail_at"], 1) if st["fail_at"] else None),
                    "last_error": st["error"]})
    return out


def parse_sina_line(line: str, sym: str) -> dict | None:
    """新浪快照一行（, 分隔）→ 同构行情 dict；没有量比/换手等扩展字段，给 None。"""
    if '="' not in line:
        return None
    try:
        f = line.split('="', 1)[1].rstrip('";').split(",")
        if len(f) < 32:
            return None
        name = f[0].strip()
        if not name:
            return None
        open_p = float(f[1] or 0)
        prev = float(f[2] or 0)
        price = float(f[3] or 0)
        high = float(f[4] or 0)
        low = float(f[5] or 0)
        vol = float(f[8] or 0) / 100.0       # 股 -> 手（与腾讯口径一致）
        amount = float(f[9] or 0) / 1e4       # 元 -> 万元
        change = price - prev if prev else 0.0
        pct = (change / prev * 100.0) if prev else 0.0
    except (ValueError, IndexError):
        return None
    return {
        "code": sym[2:], "name": name, "price": price, "prev_close": prev,
        "open": open_p, "high": high, "low": low, "change": change,
        "pct": round(pct, 2), "volume": vol, "amount": amount,
        "turnover": "", "turnover_rate": None, "pe": None,
        "float_cap": None, "total_cap": None, "pb": None,
        "vol_ratio": None,
        "time": f"{f[30]} {f[31]}" if len(f) > 31 else "",
        "source": "sina",
    }


def _sina_fetch(symbols: list[str]) -> dict[str, dict]:
    """新浪备用源：腾讯失败/缺数据时补齐价格、涨跌幅（只补 A 股符号）。"""
    out: dict[str, dict] = {}
    chunk_all = list(dict.fromkeys(
        s for s in symbols if s.startswith(("sh", "sz", "bj"))
    ))
    round_error = ""
    for i in range(0, len(chunk_all), 200):
        chunk = chunk_all[i:i + 200]
        try:
            r = _session.get(SINA_URL + ",".join(chunk), headers=SINA_HEADERS, timeout=8)
            text = r.content.decode("gbk", errors="ignore")
        except requests.RequestException as e:
            _mark_error(f"sina quote failed: {e}")
            _mark_source("sina", False, str(e))
            round_error = str(e)
            continue
        for line in text.splitlines():
            if '="' not in line:
                continue
            key = line.split("=", 1)[0].replace("var hq_str_", "").strip()
            if key not in chunk:
                continue
            d = parse_sina_line(line, key)
            if d:
                out[key] = d
    if chunk_all:
        if out:
            _mark_source("sina", True)
        elif not round_error:
            _mark_source("sina", False, "空响应")
    return out


EM_QUOTE_URL = "https://push2.eastmoney.com/api/qt/stock/get"
EM_QUOTE_HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://quote.eastmoney.com/"}
EM_QUOTE_FIELDS = "f43,f44,f45,f46,f47,f48,f57,f58,f60,f116,f117,f162,f167,f168,f169,f170"


def parse_eastmoney_quote(symbol: str, d: dict) -> dict | None:
    """东财 stock/get → 与腾讯同构的行情 dict（价格类字段东财都是「分」，要 /100）。"""
    def num(v, k=1.0, nd=2):
        try:
            x = float(v) / k
        except (TypeError, ValueError):
            return None
        return round(x, nd) if x == x else None

    price = num(d.get("f43"), 100)
    if price is None or price <= 0:
        return None
    prev = num(d.get("f60"), 100) or 0.0
    change = num(d.get("f169"), 100) or (price - prev if prev else 0.0)
    pct = num(d.get("f170"), 100)
    return {
        "code": symbol[2:],
        "name": str(d.get("f58") or "").strip(),
        "price": price,
        "prev_close": prev,
        "open": num(d.get("f46"), 100),
        "high": num(d.get("f44"), 100),
        "low": num(d.get("f45"), 100),
        "change": change,
        "pct": pct if pct is not None else round((price / prev - 1) * 100, 2) if prev else 0.0,
        "volume": num(d.get("f47"), 1, 0),
        "amount": num(d.get("f48"), 1e4, 2),        # 元 → 万元
        "turnover": "",
        "turnover_rate": num(d.get("f168"), 100),
        "pe": num(d.get("f162"), 100),
        "pb": num(d.get("f167"), 100),
        "float_cap": num(d.get("f116"), 1e8),        # 元 → 亿元
        "total_cap": num(d.get("f117"), 1e8),
        "vol_ratio": None,
        "time": "",
        "source": "eastmoney",
    }


# 旧名保留：tests 与历史调用点认 _em_quote_dict
_em_quote_dict = parse_eastmoney_quote


def _em_fetch(symbols: list[str]) -> dict[str, dict]:
    """东财兜底（第三顺位）：腾讯、新浪都取不到时才逐只问一次，避免界面空白。"""
    out: dict[str, dict] = {}
    attempted = False
    round_error = ""
    for sym in symbols:
        if not sym.startswith(("sh", "sz", "bj")):
            continue
        mkt = {"sh": 1, "sz": 0, "bj": 0}[sym[:2]]
        attempted = True
        try:
            r = _session.get(EM_QUOTE_URL, headers=EM_QUOTE_HEADERS, timeout=(3.05, 6),
                             params={"secid": f"{mkt}.{sym[2:]}", "fields": EM_QUOTE_FIELDS})
            d = (r.json() or {}).get("data") or {}
        except Exception as e:
            _mark_error(f"eastmoney quote failed: {e}")
            _mark_source("eastmoney", False, str(e))
            round_error = str(e)
            continue
        q = parse_eastmoney_quote(sym, d)
        if q:
            out[sym] = q
    if attempted:
        if out:
            _mark_source("eastmoney", True)
        elif not round_error:
            _mark_source("eastmoney", False, "空响应")
    return out


def _tencent_fetch(symbols: list[str]) -> dict[str, dict]:
    """腾讯批量快照（HTTPS，避免明文行情数据被中间人改写）。"""
    try:
        r = _session.get("https://qt.gtimg.cn/q=" + ",".join(symbols),
                         headers=HEADERS, timeout=(3.05, 6))
        r.encoding = "gbk"
    except requests.RequestException as e:
        _mark_error(f"tencent quote failed: {e}")
        _mark_source("tencent", False, str(e))
        return {}
    out: dict[str, dict] = {}
    for line in r.text.splitlines():
        if "=" not in line:
            continue
        key = line.split("=", 1)[0].replace("v_", "").strip()
        d = parse_tencent_line(line, key)
        if d:
            out[key] = d
    if symbols:
        _mark_source("tencent", bool(out), "" if out else "空响应")
    return out


_offsite_cache: dict[str, tuple[float, bool, float]] = {}   # code -> (ts, ok, ttl)


def _is_offsite_fund(code: str) -> bool:
    """腾讯联想把这个代码认成 jj（场外基金）时返回 True。

    场内 LOF/ETF 在联想里是 sz/sh；真 A 股也是 sz/sh。只有 jj 说明它是
    支付宝式场外基金，A 股行情源（腾讯/新浪/东财）必然查不到，应改用官方净值。
    """
    now = time.time()
    hit = _offsite_cache.get(code)
    if hit and now - hit[0] < (hit[2] if len(hit) > 2 else 1800):
        return hit[1]
    ok = False
    ttl = 1800.0
    try:
        r = requests.get(SEARCH_URL, params={"q": code, "t": "all"},
                         headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"},
                         timeout=2.5)
        text = r.content.decode("gbk", errors="ignore")
        inner = text.split('"', 1)[1].rsplit('"', 1)[0] if '"' in text else ""
        # 只看联想的第一条：腾讯按相关度排序，000001 这种数字既是平安银行又是
        # 华夏成长，往后翻能翻到基金，只看首条才不会被同名基金顶掉
        first = inner.split("^")[0].split("~")
        ok = len(first) >= 2 and first[0] == "jj" and first[1] == code
    except Exception:
        ok = False
        ttl = 60.0      # 探测失败≠不是基金：短缓存，别误判 30 分钟（B-19）
    _offsite_cache[code] = (now, ok, ttl)
    return ok


def _is_fund_sym(symbol: str, fc: set[str]) -> bool:
    """这个 secid 是不是场外基金（已登记fund_codes.json，或探测确认过）。

    场外基金拿不到 A 股三源的行情，必须只走天天基金净值；混进 stale/need
    会让每次刷新都白跑腾讯→新浪→东财，并把整拍拖成秒级。只在 fetch 锁内调用。
    """
    raw = symbol[2:]
    if raw in fc:
        return True
    return bool(_offsite_cache.get(raw, (0.0, False, 0.0))[1])


def _fetch_chain(stale: list[str], fund_syms: set[str], now: float) -> None:
    """三源降级链（须在 _lock 内调用）：腾讯主源 → 新浪 → 东财，逐级只补缺口。

    - 腾讯整体失败后 30 秒退避期内直接跳过它，让每一拍都走更快的新浪；
    - 新浪/东财只补 A 股符号且不覆盖已有新鲜数据；东财逐只问，只问仍缺的；
    - 结果直接写 _cache，调用方从缓存组装返回值（含 stale 标记）。
    """
    global _tencent_fail_until, _last_error
    # 腾讯 30 秒退避期内直接跳过它，让每一拍都走更快的新浪
    if now >= _tencent_fail_until:
        got = _tencent_fetch(stale)
        if got:
            ts = time.time()
            for key, d in got.items():
                _cache[key] = (ts, d)
            _last_error = ""
            _tencent_fail_until = 0.0
        else:
            _tencent_fail_until = time.time() + TENCENT_FAIL_BACKOFF
    # 腾讯没取到/仍过期的代码，走新浪兜底（不覆盖腾讯已有数据）
    need = [s for s in stale
            if s not in fund_syms and time.time() - _cache.get(s, (0, {}))[0] > CACHE_TTL]
    if need and now >= _backup_fail_until.get("sina", 0.0):
        sina = _sina_fetch(need)
        if sina:
            ts = time.time()
            for symbol, d in sina.items():
                _cache[symbol] = (ts, d)
    # 新浪没拿到（或在失败退避期）的，最后问一次东财（逐只，数量通常很少）；
    # 东财也在退避期就整段跳过，别每拍白等断连超时。
    still = [s for s in need
             if s not in fund_syms and time.time() - _cache.get(s, (0, {}))[0] > CACHE_TTL]
    if still and now >= _backup_fail_until.get("eastmoney", 0.0):
        em = _em_fetch(still)
        if em:
            ts = time.time()
            for symbol, d in em.items():
                _cache[symbol] = (ts, d)


def fetch_symbols(symbols: list[str]) -> dict[str, dict]:
    """按 secid 符号（sh600519 / hk00700 / usAAPL / hkHSI）取快照，返回 {符号: 行情}。

    market / market_batch 等模块统一走这里：共用 fetch() 的缓存、退避与
    腾讯→新浪→东财降级链，不再各自请求+解析。注意同一批符号的裸代码
    （符号[2:]）不能重复（如 sh000001 与 sz000001 同批），fetch 按裸代码组装。
    """
    syms = list(dict.fromkeys(s for s in symbols if s))
    if not syms:
        return {}
    got = fetch(syms)
    return {s: got[s[2:]] for s in syms if s[2:] in got}


def fetch(codes: list[str]) -> dict[str, dict]:
    """返回 {原始代码: 行情}；缓存 2.5s，腾讯→新浪→东财逐级降级补缺。

    并发请求用一把锁串行化：第二个请求等第一个抓完，直接复用新缓存，
    避免同一时刻重复打上游（腾讯按 IP 限流时会直接返回空）。
    """
    global _fail_until, _tencent_fail_until, _last_error
    wanted = []
    for c in codes:
        s = secid(c)
        raw = s[2:]
        wanted.append((raw, s))
    if not wanted:
        return {}
    fc = fund_codes()
    with _lock:
        now = time.time()
        # 场外基金一律不进 A 股三源抓取集合：它们只走下面的天天基金净值分支。
        # 以前一视同仁导致 5 只基金就把一拍拖到 6 秒，并误触发 _fail_until 连累正常股票。
        fund_syms = {s for _, s in wanted if _is_fund_sym(s, fc)}
        stale = [s for _, s in wanted
                 if s not in fund_syms and now - _cache.get(s, (0, {}))[0] > CACHE_TTL
                 and now >= _miss_until.get(s, 0.0)]
        attempted = bool(stale and now >= _fail_until)
        if attempted:
            _fetch_chain(stale, fund_syms, now)
        if attempted:
            ts_m = time.time()
            for s_ in stale:
                if ts_m - _cache.get(s_, (0, {}))[0] > CACHE_TTL:
                    _miss_until[s_] = ts_m + MISS_BACKOFF
                else:
                    _miss_until.pop(s_, None)
        out: dict[str, dict] = {}
        now = time.time()
        missing: list[str] = []
        for raw, s_ in wanted:
            ts, d = _cache.get(s_, (0, {}))
            if d:
                fund = d.get("source") == "fund_nav"
                out[raw] = dict(d, stale=(now - ts) > (FUND_TTL if fund else CACHE_STALE_AFTER))
            else:
                missing.append(raw)

    # 锁外：只有 A 股三源都拿不到的代码才去探「是不是场外基金」（最多 4 只、每只最多
    # 2.5 秒）。普通股票走完三源就有数据了，根本到不了这里；探测也不再占着全局锁。
    def _probe_due(r: str) -> bool:
        hit = _offsite_cache.get(r)
        return hit is None or time.time() - hit[0] > (hit[2] if len(hit) > 2 else 1800)
    probe = [r for r in missing
             if len(r) == 6 and r.isdigit() and r not in fc and _probe_due(r)][:4]
    for r in probe:
        _is_offsite_fund(r)

    fund_list = [r for r in missing
                 if r in fc or _offsite_cache.get(r, (0.0, False, 0.0))[1]]
    if fund_list:
        now_t = time.time()
        todo = [c for c in fund_list
                if now_t - _fund_cache.get(c, (0, {}))[0] > FUND_TTL
                and now_t - _fund_failed.get(c, 0) > FUND_NEG_TTL]
        if todo:
            got_f = _fund_fetch(todo)
            ts_f = time.time()
            for c, d in got_f.items():
                _fund_cache[c] = (ts_f, d)
                _fund_failed.pop(c, None)
            for c in todo:
                if c not in got_f:
                    _fund_failed[c] = ts_f
        for raw in fund_list:
            ts, d = _fund_cache.get(raw, (0, {}))
            if d:
                out[raw] = dict(d, stale=(time.time() - ts) > FUND_TTL)

    # 只有本轮真抓过、且一只都没抓到（两源都失败）才整体退避（B-04）：
    # 退避期内纯吃缓存的轮次绝不续期，否则轮询<3s 时全站行情无限冻结；
    # 部分成功时坏代码走 _miss_until 单独退避，不连累全批。
    if attempted and not out and [r for r in missing
            if not _offsite_cache.get(r, (0.0, False, 0.0))[1]]:
        _fail_until = time.time() + FETCH_FAIL_BACKOFF
        _warn("quotes upstream unavailable; serving last cache")
    return out


def cache_info() -> dict:
    """给 /api/v1/health 用的上游状态快照（不包含行情内容）。"""
    now = time.time()
    with _lock:
        ages = [now - ts for ts, _ in _cache.values()]
        return {
            "symbols": len(_cache),
            "oldest_age": round(max(ages), 1) if ages else None,
            "newest_age": round(min(ages), 1) if ages else None,
            "last_error": _last_error,
            "fail_backoff": max(0.0, round(_fail_until - now, 1)),
            "tencent_backoff": max(0.0, round(_tencent_fail_until - now, 1)),
            "source_status": source_status(detail=True),
        }


SEARCH_URL = "https://smartbox.gtimg.cn/s3/"
OK_TYPES = {"GP-A", "GP-B", "ETF", "QDII-ETF", "LOF", "REITs"}
SEARCH_TTL = 300.0
SEARCH_CACHE_MAX = 200
_search_cache: dict[tuple[str, int], tuple[float, list[dict]]] = {}
_search_lock = threading.Lock()


def search(q: str, limit: int = 12) -> list[dict]:
    """按名称/拼音/代码搜 A 股与场内基金（腾讯 smartbox，GBK）。

    至少 2 个字符；名称/代码结果缓存 5 分钟，避免边输入边打腾讯接口。
    行情由调用方另行批量补，缓存里只放搜索元数据。
    """
    q = (q or "").strip()
    if len(q) < 2:
        return []
    limit = max(1, min(int(limit or 12), 20))
    key = (q.lower(), limit)
    now = time.time()
    with _search_lock:
        hit = _search_cache.get(key)
        if hit and now - hit[0] < SEARCH_TTL:
            return [dict(x) for x in hit[1][:limit]]
    try:
        # 搜索是低频路径，单独建连接，避免与 fetch 的 Session 并发使用
        r = requests.get(SEARCH_URL, params={"q": q, "t": "all"},
                         headers={"User-Agent": "Mozilla/5.0", "Referer": "https://finance.qq.com/"},
                         timeout=6)
        text = r.content.decode("gbk", errors="ignore")
        inner = text.split('"', 1)[1].rsplit('"', 1)[0] if '"' in text else ""
    except Exception:
        return []  # 抓取失败不缓存，下次输入/刷新会重试
    out = []
    for part in inner.split("^"):
        f = part.split("~")
        if len(f) < 5:
            continue
        market, code, name, py, typ = f[0], f[1], f[2], f[3], f[4]
        if market not in ("sh", "sz", "bj") or not code.isdigit() or len(code) != 6:
            continue
        # 科创板返回 GP-A-KCB（如宇树科技 688836），不能只精确匹配 GP-A
        if not (typ in OK_TYPES or typ.startswith("GP-A") or typ.startswith("GP-B")):
            continue
        try:
            name = bytes(name, "utf-8").decode("unicode_escape")
        except Exception:
            pass
        out.append({"code": code, "name": name, "market": market, "type": typ, "pinyin": py})
        if len(out) >= limit:
            break
    # 场外基金（支付宝里的 ETF 联接 / QDII / 主动基金）：腾讯联想没有，另取天天基金
    seen = {x["code"] for x in out}
    for x in fund_lookup(q, min(6, limit)):
        if x["code"] in seen:
            continue
        out.append(x)
        seen.add(x["code"])
        if len(out) >= limit:
            break
    with _search_lock:
        _search_cache[key] = (now, [dict(x) for x in out])
        if len(_search_cache) > SEARCH_CACHE_MAX:
            oldest = min(_search_cache, key=lambda k: _search_cache[k][0])
            _search_cache.pop(oldest, None)
    return out


def snapshot(codes: list[str]) -> dict:
    quotes = fetch(codes)
    return {"server_time": datetime.now(BJ).strftime("%H:%M:%S"),
            "market": market_status(), "quotes": quotes,
            "source_status": source_status(quotes)}
