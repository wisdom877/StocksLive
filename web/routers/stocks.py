"""持仓/关注、分组、笔记路由（批次4架构拆分：由 app.py 等价搬移，行为不变）。

含个股 live-news / ETF news / related-notes（原在 stocks 段内，一并搬移）。
app.py 在原位置 include 本 router，注册顺序不变；stocks/notes 函数再导出
供 board/global-search/fund-news 直接调用（与拆分前同一函数对象）。
"""
from __future__ import annotations

import re

from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException

import etf as etf_mod
import quote_service
import store
import tags as tags_mod
from webcore import _req_str, require_auth

router = APIRouter()


# ---------------- stocks ----------------
@router.get("/api/v1/stocks")
def stocks(bucket: str | None = None, _: None = Depends(require_auth)):
    return store.list_stocks(bucket)


def _fill_auto_tags(code: str) -> None:
    """后台补外网标签：快速关注先返回，不让 F10 接口拖住请求。"""
    try:
        if not store.get_stock(code):
            return
        new = tags_mod.auto_tags(code)
        if new:
            store.set_external_tags(code, new)  # 只 UPDATE 已存在的行，避免删了又被写回来
    except Exception:
        pass


@router.post("/api/v1/stocks")
def add_stock(background: BackgroundTasks, payload: dict = Body(...), _: None = Depends(require_auth)):
    code = (payload.get("code") or "").strip()
    if not code.isdigit() or len(code) != 6:
        raise HTTPException(400, "代码需为 6 位数字")
    fast = bool(payload.get("fast"))
    name = (payload.get("name") or "").strip()
    if not (fast and name):  # 搜索/热度榜带名称时跳过同步行情校验
        d = quote_service.quotes_fetch([code]).get(code)
        if not d:
            raise HTTPException(400, "取不到该代码的行情，请确认代码正确")
        name = name or d["name"]
    payload["code"] = code
    payload["name"] = name
    payload.setdefault("bucket", "watch")
    has_tags = bool(payload.get("tags"))
    if not has_tags and not fast:
        payload["tags"] = tags_mod.auto_tags(code)
    elif has_tags:
        payload["tags"] = payload["tags"][:4]
    existing = store.get_stock(code)
    if existing:  # 已存在：不改所属页，避免把持仓改成关注；空的标签不覆盖旧值
        payload.pop("bucket", None)
        if not payload.get("tags"):
            payload.pop("tags", None)
        if not payload.get("custom_tags"):
            payload.pop("custom_tags", None)
    result = store.upsert_stock(payload)
    if fast and not has_tags:
        background.add_task(_fill_auto_tags, code)
    return result


@router.get("/api/v1/stocks/{code}/external-tags")
def external_tags(code: str, _: None = Depends(require_auth)):
    """给「添加个股」弹窗预览外网 API 标签；不写库。"""
    code = code.strip()
    if not code.isdigit() or len(code) != 6:
        raise HTTPException(400, "代码需为 6 位数字")
    return {"code": code, "tags": tags_mod.auto_tags(code)}


@router.post("/api/v1/stocks/{code}/autotag")
def autotag_stock(code: str, _: None = Depends(require_auth)):
    s = store.get_stock(code)
    if not s:
        raise HTTPException(404, "个股不存在")
    # 刷新外网标签，最多 4 个；抓取失败（空结果）时保留旧标签
    new = tags_mod.auto_tags(code)
    return store.set_external_tags(code, new) if new else s


@router.patch("/api/v1/stocks/{code}")
def edit_stock(code: str, payload: dict = Body(...), _: None = Depends(require_auth)):
    if not store.get_stock(code):
        raise HTTPException(404, "个股不存在")
    return store.upsert_stock(payload, code)


@router.post("/api/v1/stocks/{code}/bucket")
def move_stock(code: str, payload: dict = Body(...), _: None = Depends(require_auth)):
    r = store.set_bucket(code, _req_str(payload, "bucket").strip())
    if not r:
        raise HTTPException(400, "bucket 需为 hold 或 watch")
    return r


@router.get("/api/v1/stocks/{code}/live-news")
def stock_live_news(code: str, hours: int = 2, name: str = "",
                    _: None = Depends(require_auth)):
    """个股详情「公司 · 消息」：只给近 N 小时（默认 2h）的实时新闻。

    不做历史记录检索（笔记 / 日报 / 更早的新闻都不查），后台每小时刷新一次。
    港股/美股没有个股级扫描，改在实时新闻库里按名称/代码匹配。
    """
    code = (code or "").strip()
    if not code.isdigit() or len(code) != 6:
        terms = [x for x in (name.strip(), code) if len(x) >= 2][:4]
        h = max(1, min(int(hours or 24), 24))
        return {"hours": h, "items": store.search_live_recent(terms, hours=h * 24, limit=12) if terms else []}
    return {"hours": max(1, min(int(hours or 2), 24)),
            "items": store.list_live_news(code, hours=hours)}


@router.get("/api/v1/etf/news/{code}")
def etf_news(code: str, name: str = "", hours: int = 24,
             _: None = Depends(require_auth)):
    """ETF「最新新闻」：近 N 小时新闻标题里，命中 ETF 名称或其前十大成分股名的消息。"""
    code = (code or "").strip()
    if not etf_mod.is_etf_code(code):
        raise HTTPException(400, "代码需为 6 位 ETF 代码")
    nm = (name or "").strip()
    if not nm:
        try:
            nm = (quote_service.quotes_fetch([code]).get(code) or {}).get("name") or ""
        except Exception:
            nm = ""
    etf_terms = []
    if nm:
        etf_terms.append(nm)
        i = nm.find("ETF")
        if i > 0:
            etf_terms.append(nm[:i + 3])
            base = nm[:i]
            # 只保留较长的指数名（沪深300/中证500/红利低波…），避免「通信」「银行」
            # 这种两字行业词把无关新闻（例如空管通信故障）也匹配进来。
            if len(base) >= 4:
                etf_terms.append(base)
    hold_terms = []
    try:
        h = quote_service.etf_holdings(code)
        for x in (h.get("stocks") or [])[:6]:
            n = str(x.get("name") or "").strip()
            if len(n) >= 2 and n not in hold_terms:
                hold_terms.append(n)
    except Exception:
        pass
    terms = list(dict.fromkeys(etf_terms + hold_terms))
    etf_set = set(etf_terms)
    items = store.search_live_recent(terms, hours=hours, limit=30)
    for it in items:
        it["match"] = "ETF" if it.get("match") in etf_set else "成分股"
    h = max(1, min(int(hours or 24), 72))
    return {"hours": h, "terms": terms[:12], "items": items}


@router.get("/api/v1/stocks/{code}/related-notes")
def stock_related_notes(code: str, _: None = Depends(require_auth)):
    """删个股前问一句：笔记里还有多少跟它相关的内容。"""
    return store.related_notes(code)


@router.delete("/api/v1/stocks/{code}")
def rm_stock(code: str, with_notes: bool = False, _: None = Depends(require_auth)):
    removed = store.delete_stock(code, with_notes=with_notes)
    return {"ok": True, "notes_removed": removed}


# ---------------- groups（兼容保留） ----------------
@router.get("/api/v1/groups")
def groups(_: None = Depends(require_auth)):
    return store.list_groups()


@router.post("/api/v1/groups")
def add_group(payload: dict = Body(...), _: None = Depends(require_auth)):
    name = _req_str(payload, "name").strip()
    if not name:
        raise HTTPException(400, "组名不能为空")
    return store.create_group(name, _req_str(payload, "color", "#0a84ff") or "#0a84ff")


@router.patch("/api/v1/groups/{gid}")
def edit_group(gid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    r = store.update_group(gid, payload.get("name"), payload.get("color"), payload.get("sort"))
    if not r:
        raise HTTPException(404, "分组不存在")
    return r


@router.delete("/api/v1/groups/{gid}")
def rm_group(gid: int, _: None = Depends(require_auth)):
    store.delete_group(gid)
    return {"ok": True}


# ---------------- notes ----------------
@router.get("/api/v1/notes")
def notes(tag: str | None = None, q: str | None = None, code: str | None = None,
          kind: str | None = None, day: str | None = None, stage: str | None = None,
          _: None = Depends(require_auth)):
    return {"items": store.list_notes(tag=tag, q=q, code=code, kind=kind, day=day, stage=stage),
            "tags": store.all_note_tags(), "days": store.note_days(),
            "today": store.today_bj()}


@router.post("/api/v1/notes")
def add_note(payload: dict = Body(...), _: None = Depends(require_auth)):
    content = _req_str(payload, "content").strip()
    if not content:
        raise HTTPException(400, "内容不能为空")
    tags = payload.get("tags") or []
    if not isinstance(tags, list) or not all(isinstance(t, str) for t in tags):
        raise HTTPException(400, "tags 需为字符串数组")
    # day：按某一天写批注（created_at 落到那天中午，记录页/总览页看到的就是那天）
    day = _req_str(payload, "day").strip()[:10]
    when = f"{day} 12:00:00" if re.match(r"^\d{4}-\d{2}-\d{2}$", day) else None
    return store.add_note(content, tags, _req_str(payload, "stock_code") or None,
                          _req_str(payload, "kind", "idea") or "idea", when=when,
                          stage=(_req_str(payload, "stage", "idea") or "idea"))


@router.patch("/api/v1/notes/{nid}")
def edit_note(nid: int, payload: dict = Body(...), _: None = Depends(require_auth)):
    r = store.update_note(nid, payload.get("content"), payload.get("tags"),
                          payload.get("pinned"), payload.get("stock_code"), payload.get("kind"),
                          payload.get("answer"), payload.get("memo"), payload.get("stage"))
    if not r:
        raise HTTPException(404, "笔记不存在")
    return r


@router.delete("/api/v1/notes/{nid}")
def rm_note(nid: int, _: None = Depends(require_auth)):
    if not store.delete_note(nid):
        raise HTTPException(404, "笔记不存在")
    return {"ok": True}


