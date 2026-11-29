#!/usr/bin/env python3
"""06-安全与密钥 席位只读基线自检（不改任何东西、不打印任何密钥内容）。

用途：一条命令复现本席四项指标，供班次自检与出包前复核：
  1) 路由鉴权覆盖：装饰器总数 / require_auth / require_app / 未鉴权路由清单
  2) cookie 安全：set_cookie 处数 / secure=True 处数
  3) ?k= 通道：app.py 中读取 query 参数 k 的行号
  4) 凭证文件：data/appkey、data/auth.json、data/secret 是否存在与权限位（只读元信息）

用法：python3 tools/sec_check.py [--repo-root <仓库根>] [--json]
纯只读：不读凭证内容、不写文件、不联网、不部署。
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys

ROUTES_RE = re.compile(r'@app\.(get|post|put|delete)\("([^"]+)"')
AUTH_TOKENS = ("require_auth", "require_app", "Depends")
CRED_FILES = ("data/appkey", "data/auth.json", "data/secret")
WINDOW = 40  # 与既有口径一致：装饰器后 40 行内查鉴权依赖


def scan_routes(text):
    lines = text.splitlines()
    routes = []
    for i, line in enumerate(lines):
        m = ROUTES_RE.match(line.strip())
        if not m:
            continue
        body = []
        for j in range(i + 1, min(i + 1 + WINDOW, len(lines))):
            if lines[j].startswith("@"):
                break
            body.append(lines[j])
        block = "\n".join(body)
        routes.append({
            "path": m.group(2),
            "line": i + 1,
            "authed": any(tok in block for tok in AUTH_TOKENS),
        })
    return routes


def find_app_py(start):
    """从 start 目录向上找 stock-site/app.py，兼容脚本放在 native/repo/tools 或仓库根 tools。"""
    cur = os.path.abspath(start)
    for _ in range(4):
        cand = os.path.join(cur, "stock-site", "app.py")
        if os.path.exists(cand):
            return cand, cur
        cur = os.path.dirname(cur)
    return None, os.path.abspath(start)


def git_head(start):
    cur = os.path.abspath(start)
    for _ in range(3):
        if os.path.isdir(os.path.join(cur, ".git")):
            try:
                return subprocess.check_output(
                    ["git", "-C", cur, "rev-parse", "--short=7", "HEAD"],
                    text=True, stderr=subprocess.DEVNULL).strip()
            except Exception:
                return None
        cur = os.path.dirname(cur)
    return None


def cred_state(root):
    out = []
    for rel in CRED_FILES:
        p = os.path.join(root, rel)
        if not os.path.exists(p):
            out.append({"file": rel, "present": False, "mode": None})
            continue
        out.append({"file": rel, "present": True,
                    "mode": oct(os.stat(p).st_mode)[-3:]})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo-root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    # --repo-root 只需是任意仓库内目录，脚本会向上找 stock-site/app.py 与 .git
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    app_py, root = find_app_py(a.repo_root)
    if app_py is None:
        print(f"stock-site/app.py not found under {a.repo_root} (向上查找 4 层)", file=sys.stderr)
        return 2

    text = open(app_py, encoding="utf-8").read()
    routes = scan_routes(text)
    unprotected = [r for r in routes if not r["authed"]]
    k_lines = [i + 1 for i, ln in enumerate(text.splitlines())
               if 'query_params.get("k"' in ln or "query_params.get('k'" in ln]
    ver_path = os.path.join(root, "stock-site", "VERSION")
    ver = open(ver_path, encoding="utf-8").read().strip() if os.path.exists(ver_path) else None
    head = git_head(a.repo_root)

    report = {
        "app_py_md5": hashlib.md5(text.encode("utf-8")).hexdigest(),
        "app_py_lines": len(text.splitlines()),
        "version": ver,
        "repo_head": head,
        "routes_total": len(routes),
        "require_auth": text.count("require_auth"),
        "require_app": text.count("require_app"),
        "unprotected_total": len(unprotected),
        "unprotected": [{"path": r["path"], "line": r["line"]} for r in unprotected],
        "set_cookie": text.count("set_cookie"),
        "cookie_secure": text.count("secure=True"),
        "k_query_lines": k_lines,
        "credentials": cred_state(root),
    }
    if a.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0
    print(f"md5 app.py      : {report['app_py_md5']}  ({report['app_py_lines']} lines)")
    print(f"VERSION / HEAD  : {report['version']} / {report['repo_head']}")
    print(f"routes          : {report['routes_total']}  require_auth {report['require_auth']}  "
          f"require_app {report['require_app']}")
    print(f"unprotected     : {report['unprotected_total']}")
    for r in report["unprotected"]:
        print(f"  - {r['path']}  (line {r['line']})")
    print(f"set_cookie      : {report['set_cookie']}   secure=True {report['cookie_secure']}")
    print(f"?k= read lines  : {report['k_query_lines']}")
    for c in report["credentials"]:
        print(f"cred {c['file']:<14}: present={c['present']} mode={c['mode']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
