#!/usr/bin/env python3
"""定时任务用：把检索到的个股新闻/公告推进站点，持仓/关注列表里该股会标红，
用户点开该股（已读）后自动恢复颜色。

用法（在 /root/stock-site 下）：
    venv/bin/python scripts/flag_push.py --stocks        # 先看站点当前持仓/关注（代码以此为准）
    venv/bin/python scripts/flag_push.py --code 603278 \
        --title "大业股份：拟发行可转债募资 6 亿元扩产（上交所公告）" \
        --kind announcement --source 巨潮资讯 \
        --url "https://www.sse.com.cn/..." \
        --published-at "2026-10-26 07:40"
    venv/bin/python scripts/flag_push.py --json '[{"code":"002747","title":"..."}]'
    venv/bin/python scripts/flag_push.py --list        # 看当前未读红标

kind: news / announcement / report / policy
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import store  # noqa: E402

KINDS = ("news", "announcement", "report", "policy")
_CODE_RX = re.compile(r"^[A-Za-z0-9.]{1,16}$")


def validate_items(items) -> str | None:
    """入库前整批校验：任一不合法整批拒绝，避免先入库后崩溃/部分成功。"""
    if not isinstance(items, list) or not items:
        return "items 必须是非空数组"
    for i, it in enumerate(items):
        if not isinstance(it, dict):
            return f"第 {i + 1} 条不是对象"
        code = it.get("code")
        if not isinstance(code, str) or not _CODE_RX.match(code.strip()):
            return f"第 {i + 1} 条 code 不合法：{code!r}"
        title = it.get("title")
        if not isinstance(title, str) or len(title.strip()) < 6:
            return f"第 {i + 1} 条 title 缺失或太短"
        kind = it.get("kind") or "announcement"
        if kind not in KINDS:
            return f"第 {i + 1} 条 kind 不合法：{kind!r}（只收 {'/'.join(KINDS)}）"
        url = it.get("url") or ""
        if not isinstance(url, str):
            return f"第 {i + 1} 条 url 必须是字符串"
        if url:
            u = urlparse(url)
            if u.scheme not in ("http", "https") or not u.netloc:
                return f"第 {i + 1} 条 url 只收 http/https：{url!r}"
        source = it.get("source") or ""
        if not isinstance(source, str):
            return f"第 {i + 1} 条 source 必须是字符串"
        published = it.get("published_at") or ""
        if not isinstance(published, str):
            return f"第 {i + 1} 条 published_at 必须是字符串"
        if published:
            ok = False
            for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
                try:
                    datetime.strptime(published.strip(), fmt)
                    ok = True
                    break
                except ValueError:
                    continue
            if not ok:
                return f"第 {i + 1} 条 published_at 格式不合法：{published!r}"
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--code")
    ap.add_argument("--title")
    ap.add_argument("--kind", default="announcement")
    ap.add_argument("--source", default="")
    ap.add_argument("--url", default="")
    ap.add_argument("--published-at", dest="published_at", default="")
    ap.add_argument("--json", help="直接传 [{code,title,kind,source,url,published_at}, ...]")
    ap.add_argument("--list", action="store_true", help="列出当前未读红标")
    ap.add_argument("--stocks", action="store_true", help="列出站点里的持仓/关注（定时任务用来确认代码）")
    a = ap.parse_args()

    if a.stocks or a.list:
        store.init()
    if a.stocks:
        for s in store.list_stocks():
            p = s.get("priority") or ""
            tag = s["bucket"] + (f"/{p}" if p else "")
            print(f"{s['code']} {s['name']}  [{tag}]")
        return 0
    if a.list:
        summ = store.flag_summary()
        if not summ:
            print("当前没有未读红标")
        for code, d in summ.items():
            print(f"{code} {d['name']}  未读 {d['n']} 条 · {d['last']}\n    {d['title'][:80]}")
        return 0

    if a.json:
        try:
            items = json.loads(a.json)
        except json.JSONDecodeError as e:
            print(f"JSON 解析失败：{e}", file=sys.stderr)
            return 2
        if isinstance(items, dict):
            items = [items]
    else:
        if not a.code or not a.title:
            print("需要 --code 和 --title（或用 --json / --list）", file=sys.stderr)
            return 2
        items = [{"code": a.code, "title": a.title, "kind": a.kind,
                  "source": a.source, "url": a.url, "published_at": a.published_at}]

    err = validate_items(items)
    if err:
        print(f"校验失败，整批拒绝（未入库）：{err}", file=sys.stderr)
        return 2
    store.init()
    n = store.flag_push(items)
    print(f"新增红标 {n} 条")
    for it in items:
        code = str(it.get("code") or "")
        if store.get_stock(code):
            print(f"  {code} {store.get_stock(code)['name']} ← {str(it.get('title'))[:60]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
