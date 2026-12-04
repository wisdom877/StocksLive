#!/usr/bin/env python3
"""从 web/static/style.css 抽取设计令牌，生成 TokensCss.java（单向、只读源、可重复）。

用法:
  python3 tools/tokens_from_css.py                # 生成 + 打印摘要
  python3 tools/tokens_from_css.py --check         # 只比较，不写文件；有漂移则退出码 1
"""
import re
import sys
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
_cands = [ROOT.parent / "stock-site" / "static" / "style.css",
          ROOT.parent / "web" / "static" / "style.css"]
CSS = next((c for c in _cands if c.exists()), _cands[0])
OUT = ROOT / "app" / "src" / "main" / "java" / "com" / "yang" / "workbench" / "TokensCss.java"

VAR = re.compile(r"--([a-z0-9-]+)\s*:\s*([^;}]+)[;}]")


def block(css, start_marker):
    i = css.find(start_marker)
    if i < 0:
        return ""
    j = css.find("}", i)
    return css[i:j]


def collect(text):
    out = {}
    for m in VAR.finditer(text):
        out.setdefault(m.group(1), m.group(2).strip())
    return out


def main():
    check = "--check" in sys.argv
    css = CSS.read_text(encoding="utf-8")
    light = collect(block(css, ":root{"))
    dark = collect(block(css, ':root[data-theme="dark"]{'))
    # 深色块只覆盖部分变量，其余沿用浅色
    full_dark = dict(light)
    full_dark.update(dark)

    lines = ["package com.yang.workbench;", "",
             "/** 由 tools/tokens_from_css.py 从 web/static/style.css 生成，勿手改。 */",
             "public final class TokensCss {", "    private TokensCss() {}", ""]
    for k in sorted(full_dark):
        ident = "V_" + k.upper().replace("-", "_")
        val = full_dark[k].replace('"', '\\"').replace("\n", " ").strip()
        lines.append(f'    public static final String {ident} = "{val}";  // --{k}')
    lines += ["", f"    public static final int COUNT = {len(full_dark)};", "}", ""]
    text = "\n".join(lines)

    if check:
        if not OUT.exists():
            print("!! 尚未生成 TokensCss.java，先跑不带 --check 的一次")
            return 1
        if OUT.read_text(encoding="utf-8") != text:
            print("!! style.css 的令牌已变化，TokensCss.java 过期：请重新生成并核对 Tokens.java")
            return 1
        print(f"令牌一致：{len(full_dark)} 个变量")
        return 0

    OUT.write_text(text, encoding="utf-8")
    print(f"写入 {OUT.relative_to(ROOT)}：{len(full_dark)} 个变量（浅色 {len(light)} / 深色覆盖 {len(dark)}）")
    for key in ("bg", "card", "text", "muted", "line", "up", "down", "radius", "glass-blur"):
        print(f"  --{key:12s} = {full_dark.get(key)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
