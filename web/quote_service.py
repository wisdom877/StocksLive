"""统一行情读取层：TTL 一处登记、stale 统一标记、刷新单飞。

背景：quotes / market / kline / etf / fund 各自维护缓存与 TTL（2.5s / 60s / 300s / 600s），
口径漂移会直接体现在「同一只票不同页面刷新节奏不一致」和趋势预筛与判定打架上。
2026-11-25 起已从「只服务 watch_summary」升级为唯一读取入口：quotes 快照/单票、
market 全市场与全球指数、kline、基金档案/持仓、ETF 成分全部走 read()，
app.py 里不再有直连 quotes/market/kline/etf 的行情调用。每一层做四件事：

1. TTL 登记表 —— 所有缓存时效从这里取，新增数据源不再散落魔法数字；
2. SWR 缓存 —— 先返回上次结果（带 stale 标记），刷新丢后台线程，首屏不再等上游；
3. 单飞 —— 同一时刻只允许一个刷新任务，避免轮询把上游打穿；
4. 降级顺序 —— 主源空/异常时按 backups 链依次回退，返回体统一带 stale / age /
   fallback，前端只需要认这三个字段，不用关心下面是哪家上游。
"""
from __future__ import annotations

import threading
import time
from datetime import datetime
from typing import Any, Callable
from zoneinfo import ZoneInfo

import quotes

BJ = ZoneInfo("Asia/Shanghai")

import logging

log = logging.getLogger("stock-site.quotes")

# 唯一的时效口径表（秒）。旧模块里的常量按这张表对齐。
TTL: dict[str, float] = {
    "quote": 2.5,          # 实时快照（盘中）
    "market": 60.0,        # 全球指数 / 期货等扩展行情
    "breadth": 300.0,      # 涨跌家数
    "extra": 60.0,         # 商品 / 板块补充
    "fund": 600.0,         # 场外基金净值（一天一更）
    "kline": 300.0,        # K 线
    "watch_summary": 15.0,  # 手表快照
    "board": 2.0,           # 持仓 / 关注列表
    "market_global": 60.0,   # 全球指数 / 商品
    "fund_profile": 1800.0,  # 基金档案 + 净值历史（半小时）
    "fund_position": 43200.0,  # 基金季报持仓（半天）
    "etf_holdings": 3600.0,  # ETF 成分（本地库）
}

# 超过这个年龄的旧数据一律不再返回（宁可报错也不要给出错得离谱的价）
DEFAULT_STALE_MAX = 900.0


def ttl_of(kind: str, default: float = 60.0) -> float:
    return float(TTL.get(kind, default))


def _empty(v: Any) -> bool:
    """失败/空响应判定（B-10）：{ok:False}、{items:[]}、{quotes:{}} 都不算成功。"""
    if v is None:
        return True
    if isinstance(v, list):
        return not v
    if isinstance(v, dict):
        if not v or v.get("ok") is False:
            return True
        if isinstance(v.get("items"), list) and not v["items"]:
            return True
        if isinstance(v.get("quotes"), dict) and not v["quotes"]:
            return True
    return False


class SWR:
    """stale-while-revalidate 缓存：命中即回、过期先回旧的、后台单飞刷新。"""

    __slots__ = ("name", "ttl", "stale_max", "_data", "_ts", "_lk", "_fly")

    def __init__(self, name: str, ttl: float | None = None, stale_max: float | None = None):
        self.name = name
        self.ttl = float(ttl if ttl is not None else ttl_of(name))
        # stale_max 必须大于 ttl，否则长 TTL 槽位过期必超 stale_max、SWR 永不先回旧值（B-11）
        self.stale_max = float(stale_max if stale_max is not None
                               else max(DEFAULT_STALE_MAX, self.ttl * 2))
        self._data: Any = None
        self._ts = 0.0
        self._lk = threading.Lock()
        self._fly = threading.Lock()

    def get(self, build: Callable[[], Any]) -> tuple[Any, bool, float]:
        """返回 (数据, 是否 stale, 数据年龄秒)。从没算过时同步算一次。"""
        age = time.time() - self._ts
        with self._lk:
            data = self._data
        if data is not None and age < self.ttl:
            return data, False, age
        if data is not None and age <= self.stale_max:
            self._kick(build)
            return data, True, age
        # 同步计算也单飞（B-11）：并发过期请求只放一个打上游，其余等它算完吃新缓存
        with self._fly:
            with self._lk:
                data2, ts2 = self._data, self._ts
            age2 = time.time() - ts2
            if data2 is not None and age2 < self.ttl:
                return data2, False, age2
            fresh = self._compute(build)
        if fresh is not None:
            return fresh, False, 0.0
        return (data, True, age) if data is not None else (None, True, age)

    def store(self, data: Any) -> None:
        with self._lk:
            self._data, self._ts = data, time.time()

    def peek(self) -> tuple[Any, float]:
        with self._lk:
            return self._data, (time.time() - self._ts if self._data is not None else -1.0)

    def _kick(self, build: Callable[[], Any]) -> None:
        if not self._fly.acquire(blocking=False):
            return          # 已有刷新在跑，直接吃旧数据
        def _run() -> None:
            try:
                self._compute(build)
            finally:
                self._fly.release()
        threading.Thread(target=_run, daemon=True, name=f"swr-{self.name}").start()

    def _compute(self, build: Callable[[], Any]) -> Any:
        try:
            data = build()
        except Exception as e:            # 上游挂了不影响返回旧数据
            log.warning("swr[%s] 刷新失败：%s", self.name, e)
            return None
        if data is None:
            return None
        with self._lk:
            # 失败/空结果只留作「上次结果」形状兜底，时间戳拨到已过期，
            # 下一请求立刻后台重试，绝不缓存满 TTL（B-10）
            self._data = data
            self._ts = time.time() - (self.ttl + 1) if _empty(data) else time.time()
        return data


_registry: dict[str, SWR] = {}
_registry_lk = threading.Lock()
# 每个 kind 的上游失败次数（主源抛错或返回空都算），进程内累计，重启清零
_fails: dict[str, int] = {}
_fails_lk = threading.Lock()


def swr(name: str, build: Callable[[], Any], ttl: float | None = None,
        stale_max: float | None = None) -> tuple[Any, bool, float]:
    """按名字取一个全局 SWR 实例并取值，调用方不必自己持有对象。"""
    with _registry_lk:
        box = _registry.get(name)
        if box is None:
            box = _registry[name] = SWR(name, ttl, stale_max)
    return box.get(build)


def warm(name: str, build: Callable[[], Any], delay: float = 3.0) -> None:
    """进程启动后在后台预热一次，别让第一个用户替所有人等上游。"""
    def _run() -> None:
        time.sleep(delay)
        try:
            swr(name, build)
        except Exception as e:
            log.warning("预热 %s 失败：%s", name, e)
    threading.Thread(target=_run, daemon=True, name=f"warm-{name}").start()

# ---------------- 统一读取门面 ----------------
# 所有行情读取都从这里走：TTL 取 TTL 表、失败先回旧值、payload 统一带 stale/age。
# 上层模块（quotes / market / kline / etf / fund）继续管自己的上游顺序与解析，
# 这里只管「多久算旧、旧了怎么给、给不出来能不能退到备用源」。

import quotes
import market
import kline as kline_mod
import etf as etf_mod


def _box(kind: str, key: str, ttl: float | None = None, stale_max: float | None = None) -> SWR:
    name = f"{kind}:{key}"
    with _registry_lk:
        box = _registry.get(name)
        if box is None:
            box = _registry[name] = SWR(name, ttl if ttl is not None else ttl_of(kind), stale_max)
        return box


def _tag(payload: Any, stale: bool, age: float, source: str = "") -> Any:
    if isinstance(payload, dict):
        payload = dict(payload)   # 不改缓存原对象，stale/age 不污染后续响应
        payload["stale"] = bool(stale)
        payload["age"] = round(age, 1) if age >= 0 else None
        if source:
            payload["source"] = payload.get("source") or source
    return payload


def read(kind: str, key: str, build: Callable[[], Any], ttl: float | None = None,
         stale_max: float | None = None, force: bool = False,
         backups: list[tuple[str, Callable[[], Any]]] | None = None) -> tuple[Any, bool, float]:
    """统一读取：force 直算并写回；否则 SWR；主源空/异常时按 backups 顺序降级。"""
    box = _box(kind, key, ttl, stale_max)

    def _bump() -> None:
        """记一次上游失败：health 里按 kind 汇总，market/kline 不再是沉默的 stale。"""
        with _fails_lk:
            _fails[kind] = _fails.get(kind, 0) + 1

    def _with_fallback() -> Any:
        try:
            d = build()
        except Exception as e:
            log.warning("read[%s:%s] 主源失败：%s", kind, key, e)
            _bump()
            d = None
        if not _empty(d):
            return d
        _bump()
        for name, fn in backups or []:
            try:
                d2 = fn()
            except Exception as e:
                log.warning("read[%s:%s] 备用源 %s 失败：%s", kind, key, name, e)
                continue
            if not _empty(d2):
                log.info("read[%s:%s] 用备用源 %s", kind, key, name)
                if isinstance(d2, dict):
                    d2.setdefault("source", name)
                    d2.setdefault("fallback", True)
                return d2
        return d

    if force:
        fresh = _with_fallback()
        if not _empty(fresh):
            box.store(fresh)
            return fresh, False, 0.0
    return box.get(_with_fallback)


def _raw_code(code: str) -> str:
    """把 sh600519 / 600519 统一剥成 600519，用来认场外基金。"""
    c = str(code or "").strip()
    try:
        return quotes.secid(c)[2:]
    except Exception:
        return c


def quotes_snapshot(codes: list[str]) -> dict:
    """quotes.snapshot 的统一入口：A 股 / 场外基金分开缓存。

    以前整批共用一个 2.5 秒槽，而基金净值一天一更，health 里的
    quote:000217,… 就永远 stale=true，真正的上游异常全被这条噪音盖住。
    """
    want = sorted({str(c) for c in codes if c})
    if not want:
        # 空账户（新用户还没加自选）也要给出完整骨架，board 直接取 server_time/market
        return {"server_time": datetime.now(BJ).strftime("%Y-%m-%d %H:%M:%S"),
                "market": quotes.market_status(), "quotes": {},
                "source_status": quotes.source_status({}),
                "stale": True, "age": -1.0}
    try:
        fc = quotes.fund_codes()
    except Exception:
        fc = set()
    groups = [("quote", [c for c in want if _raw_code(c) not in fc], None),
              ("fund", [c for c in want if _raw_code(c) in fc], ttl_of("fund"))]
    merged: dict = {}
    stale_any, age_max = False, 0.0
    for kind, group, ttl in groups:
        if not group:
            continue
        data, stale, age = read(kind, ",".join(group),
                                lambda g=group: quotes.snapshot(g), ttl=ttl)
        # 注：quotes.snapshot 内部已有腾讯→新浪→东财降级，不再挂同函数假备份（B-10）
        if not isinstance(data, dict):
            continue
        merged.setdefault("server_time", data.get("server_time"))
        merged.setdefault("market", data.get("market"))
        merged.setdefault("quotes", {}).update(data.get("quotes") or {})
        stale_any = stale_any or bool(stale)
        age_max = max(age_max, float(age or 0.0))
    # 源状态按本次实际下发的数据重算（SWR 旧快照里的状态可能已过期）；
    # SWR 旧值超过 30 秒还没刷出来，按沿用旧数据降级提示
    status = quotes.source_status(merged.get("quotes") or {})
    # 非交易时段 SWR 旧快照是正常状态（收盘后沿用），不报行情源异常
    _trading = (merged.get("market") or quotes.market_status()).get("state") in ("open", "pre")
    if _trading and stale_any and age_max > 30 and not status["degraded"]:
        status = {**status, "degraded": True, "level": "stale",
                  "message": "行情源异常，沿用上次数据"}
    merged["source_status"] = status
    return _tag(merged, stale_any, age_max)


def quotes_fetch(codes: list[str]) -> dict:
    key = ",".join(sorted({str(c) for c in codes if c}))
    data, stale, age = read("quote", key or "-", lambda: quotes.fetch(codes))
    out = _tag(data or {}, stale, age)
    if isinstance(out, dict):
        out["source_status"] = quotes.source_status(
            {k: v for k, v in out.items() if isinstance(v, dict)})
    return out


def kline(code: str, period: str = "day", limit: int = 160) -> dict:
    ttl = 300.0 if period == "day" else 60.0
    data, stale, age = read("kline", f"{code}:{period}:{limit}",
                            lambda: kline_mod.fetch(code, period, limit), ttl=ttl)
    return _tag(data or {}, stale, age)


def market_all(force: bool = False) -> dict:
    def _build() -> dict:
        return market.all_market(force=force)

    def _global_backup() -> dict:
        # global_markets 是 {hk,us} 形状，与 all_market 不同构，必须适配成骨架再下发（B-10）
        g = market.global_markets(force=force) or {}
        rows = list(g.get("hk") or []) + list(g.get("us") or [])
        if not rows:
            return {}
        return {"a": [], "global": rows, "commodity": [], "commodity_groups": [],
                "breadth": {}, "turnover": {}, "market": quotes.market_status(),
                "quotes_at": g.get("at") or "", "quotes_stale": True,
                "global_at": g.get("at") or "", "global_stale": True,
                "commodity_at": "", "commodity_stale": True, "fallback": True,
                "source_status": {"degraded": True, "level": "backup",
                                  "message": "行情源降级，备用源数据",
                                  "sources": ["tencent"]}}

    data, stale, age = read("market", "all", _build, force=force,
                            backups=[("global", _global_backup)])
    return _tag(data or {}, stale, age)


def market_global(force: bool = False) -> dict:
    data, stale, age = read("market_global", "global",
                            lambda: market.global_markets(force=force), force=force)
    return _tag(data or {}, stale, age)


def fund_profile(code: str) -> dict:
    def _kline_backup() -> dict:
        # kline 形状 {items:[{t,c}]} 与 fund_profile 不同构，适配后再下发（B-10）
        d = kline_mod.fetch(code, "day", 400) or {}
        items = [x for x in (d.get("items") or []) if isinstance(x, dict) and x.get("c")]
        if not items:
            return {}
        hist = [{"date": str(x.get("t") or "")[:10], "nav": x.get("c"), "pct": 0.0}
                for x in items]
        return {"code": code, "ok": True, "name": d.get("name") or "",
                "nav": items[-1].get("c"), "nav_date": hist[-1]["date"],
                "pct": None, "history": hist, "periods": [], "fallback": True}

    data, stale, age = read("fund_profile", code, lambda: quotes.fund_profile(code),
                            backups=[("kline_fund", _kline_backup)])
    return _tag(data or {}, stale, age)


def fund_position(code: str) -> dict:
    data, stale, age = read("fund_position", code, lambda: quotes.fund_position(code))
    return _tag(data or {}, stale, age)


def etf_holdings(code: str, force: bool = False) -> dict:
    data, stale, age = read("etf_holdings", code, lambda: etf_mod.get_holdings(code, force=force),
                            force=force)
    return _tag(data or {}, stale, age)


def stats() -> dict:
    """给 /health 看的统一层状态：每个槽的年龄与是否过期。"""
    out = {}
    with _registry_lk:
        boxes = list(_registry.items())
    for name, box in boxes:
        data, age = box.peek()
        if age < 0:
            continue
        out[name] = {"age": round(age, 1), "ttl": box.ttl, "stale": age > box.ttl}
    return out


def fail_stats() -> dict:
    """上游失败次数（按 kind）。market / kline 这类没有退避字段的来源靠它可见。"""
    with _fails_lk:
        return dict(_fails)
