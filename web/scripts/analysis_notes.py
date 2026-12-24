#!/usr/bin/env python3
"""想法页「需分析」条目的读写辅助（给盘后复盘 / 盘前简报的 cron 用）。

用法
  python3 scripts/analysis_notes.py                 # 列出待分析（近 14 天、未标「已分析」）
  python3 scripts/analysis_notes.py --days 30       # 放宽回看天数
  python3 scripts/analysis_notes.py --all           # 连已分析的也列出来（只看不做）
  python3 scripts/analysis_notes.py --done 12 15    # 给这些 id 追加「已分析」标签
  python3 scripts/analysis_notes.py --answer 12 "今天的答案…"
                                                    # 写回回答（answer）+ 打「已分析」；
                                                    # 回答里可以有换行：用 --answer-file 或传 "-" 从 stdin 读
  python3 scripts/analysis_notes.py --answer-file 12 /tmp/ans.txt

参数错误（未知参数/非数字 id/天数<=0/缺文件名）一律 exit 2，不再静默 exit 0；
目标条目不存在或回答为空 exit 1，cron 能靠退出码感知失败。

输出格式（每条形如）：
  #12 [10-24 21:03] 关联:002179宏昌电子 标签:待验证,PCB
    待验证什么：…
    为什么重要：…
    怎么验证：…
    见分晓：…
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import store  # noqa: E402

DONE_TAG = "已分析"


def _cutoff(days: int) -> str:
    return (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")


def _analysis_rows() -> list[dict]:
    """「需分析」= kind 为 analysis 的条目，或标签里写了「需分析」的条目。

    在 SQL 层按 kind/标签过滤后全量取回，不再先 LIMIT 500 再内存过滤
    （更新的普通笔记再多也不会把待分析条目挤出窗口）。
    """
    with store.conn() as c:
        rows = c.execute(
            "SELECT * FROM notes WHERE deleted=0 AND user_id=?"
            " AND (kind='analysis' OR tags LIKE ?)"
            " ORDER BY pinned DESC, created_at DESC",
            (store.uid(), '%"需分析"%'),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["tags"] = json.loads(d.get("tags") or "[]")
        except (ValueError, TypeError):
            d["tags"] = []
        if d.get("kind") == "analysis" or "需分析" in d["tags"]:
            out.append(d)
    return out


def pending(days: int = 14, include_done: bool = False) -> list[dict]:
    rows = _analysis_rows()
    cut = _cutoff(days)
    out = []
    for r in rows:
        if (r.get("created_at") or "")[:10] < cut:
            continue
        if not include_done and DONE_TAG in (r.get("tags") or []):
            continue
        out.append(r)
    return out


def mark_done(ids: list[int]) -> int:
    by_id = {r["id"]: r for r in _analysis_rows()}
    n = 0
    for nid in ids:
        row = by_id.get(nid)
        if row is None:
            print(f"#{nid} 不存在或不是需分析条目，跳过", file=sys.stderr)
            continue
        tags = list(row.get("tags") or [])
        if DONE_TAG not in tags:
            tags.append(DONE_TAG)
            store.update_note(nid, tags=tags)
        n += 1
    return n


def answer_note(nid: int, text: str) -> bool:
    """把复盘结论写回这条「分析」并在标签里打上「已分析」。"""
    rows = [r for r in _analysis_rows() if r["id"] == nid]
    if not rows:
        print(f"#{nid} 不存在或不是分析条目，跳过", file=sys.stderr)
        return False
    text = (text or "").strip()
    if not text:
        print(f"#{nid} 回答为空，跳过", file=sys.stderr)
        return False
    tags = list(rows[0].get("tags") or [])
    if DONE_TAG not in tags:
        tags.append(DONE_TAG)
    store.update_note(nid, tags=tags, answer=text)
    print(f"#{nid} 已写回回答（{len(text)} 字）")
    return True


def _positive_id(text: str) -> int:
    try:
        v = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"id 必须是正整数：{text!r}")
    if v <= 0:
        raise argparse.ArgumentTypeError(f"id 必须是正整数：{text!r}")
    return v


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="列出/标记/回答「需分析」条目")
    ap.add_argument("--days", type=int, default=14, help="回看天数（默认 14）")
    ap.add_argument("--all", action="store_true", help="连已分析的也列出来")
    ap.add_argument("--done", type=_positive_id, nargs="+", metavar="ID",
                    help="给这些 id 追加「已分析」标签")
    ap.add_argument("--answer", nargs=2, metavar=("ID", "TEXT"),
                    help="写回回答并打「已分析」；TEXT 为 - 时从 stdin 读")
    ap.add_argument("--answer-file", nargs=2, metavar=("ID", "FILE"),
                    help="从文件读回答写回；FILE 为 - 时从 stdin 读")
    a = ap.parse_args(argv)
    if a.days <= 0:
        ap.error("--days 必须为正整数")
    modes = sum(bool(x) for x in (a.done, a.answer, a.answer_file))
    if modes > 1:
        ap.error("--done / --answer / --answer-file 只能选一个")

    if a.answer or a.answer_file:
        raw_id, body = a.answer or a.answer_file
        try:
            nid = _positive_id(raw_id)
        except argparse.ArgumentTypeError as e:
            ap.error(str(e))
        if a.answer_file:
            if body == "-":
                text = sys.stdin.read()
            else:
                try:
                    text = Path(body).read_text(encoding="utf-8")
                except OSError as e:
                    print(f"读回答文件失败：{e}", file=sys.stderr)
                    return 2
        else:
            text = sys.stdin.read() if body == "-" else body
        return 0 if answer_note(nid, text) else 1
    if a.done:
        n = mark_done(a.done)
        print(f"已标记 {n} 条为「{DONE_TAG}」")
        return 0 if n == len(a.done) else 1
    days = a.days
    rows = pending(days, include_done=a.all)
    if not rows:
        print(f"近 {days} 天没有待分析的需分析条目")
        return 0
    print(f"待分析 {len(rows)} 条（近 {days} 天）：")
    for r in rows:
        code = r.get("stock_code") or ""
        name = ""
        if code:
            s = store.get_stock(code)
            name = (s or {}).get("name") or ""
        tags = ",".join(t for t in (r.get("tags") or []) if t != DONE_TAG)
        head = f"#{r['id']} [{(r.get('created_at') or '')[5:16]}]"
        if code:
            head += f" 关联:{code}{name}"
        if tags:
            head += f" 标签:{tags}"
        print(head)
        for line in (r.get("content") or "").splitlines():
            print("    " + line.strip())
        ans = (r.get("answer") or "").strip()
        if ans:
            print(f"    [已回答 {(r.get('answered_at') or '')[5:16]}]")
            for line in ans.splitlines():
                print("    → " + line.strip())
        else:
            print("    [待回答]")
        print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
