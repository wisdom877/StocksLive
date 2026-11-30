#!/usr/bin/env python3
"""07-接口服务 · 接口与静态资源契约抽检（只读）。

用法：
  python3 tools/contract_check.py            # 全量：静态契约 + 10 条接口
  python3 tools/contract_check.py static     # 只看静态资源契约
  python3 tools/contract_check.py api        # 只看接口状态码
  python3 tools/contract_check.py routes     # 全量路由清单：从 app.py 枚举并逐条探活（只读 GET）

判据（与 stock-site/app.py 的 _app_digest / _style_digest 同源）：
  assetver.app   = sha1(9 个 app-*.js 顺序拼接)[:10]
  assetver.style = sha1(static/style.css)[:10]
  index 里每个 static/xxx.js?v= 与 static/style*.css?v= 必须等于对应内容哈希

背景（2026-11-29）：/stocks/style.css 与 /stocks/glass.css 是 404（真实路径是
/stocks/static/style.css），拿 404 的 22 字节 JSON 体去算 md5 会得出"不一致"的假阳性。
本脚本一律按真实 URL 取内容再比对。

不出包、不改线上、不打印口令；appkey 只从 stock-site/data/appkey 读取用于本机鉴权。
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = "https://api.wisdomhqq.top/stocks"


def _find_root() -> Path:
    """向上找含 stock-site/app.py 的目录：脚本在 chats/tools 或 native/repo/tools 都能定位到项目根。"""
    here = Path(__file__).resolve()
    for base in here.parents:
        if (base / "stock-site" / "app.py").exists():
            return base
    return here.parents[1]


ROOT = _find_root()
APP_PARTS = ["app-base.js", "app-detail.js", "app-note.js", "app-tag.js",
             "app-trend.js", "app-chart.js", "app-work.js", "app-standby.js", "app-boot.js"]
API_SAMPLE = ["/", "/api/v1/boot", "/api/v1/market", "/api/v1/board", "/api/v1/calendar",
              "/api/v1/global-markets", "/api/v1/heat", "/api/v1/rank",
              "/api/v1/quote/600519", "/api/v1/weather"]


def fetch(path: str, key: str | None = None, timeout: float = 30, tries: int = 3) -> tuple[int, bytes, float]:
    """取一次远端内容；大文件偶发读超时，重试 3 次，仍然失败才返回 (599, b"")。"""
    url = BASE + path
    t0 = time.time()
    last = 599
    for i in range(tries):
        req = urllib.request.Request(url, headers={"User-Agent": "contract-check/1.0"})
        if key:
            req.add_header("X-App-Key", key)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read(), time.time() - t0
        except urllib.error.HTTPError as e:
            return e.code, e.read(), time.time() - t0
        except (TimeoutError, OSError):
            last = 599
            time.sleep(2 * (i + 1))
    return last, b"", time.time() - t0


def appkey() -> str | None:
    p = ROOT / "stock-site" / "data" / "appkey"
    try:
        return p.read_text().strip() or None
    except OSError:
        return None


def static_contract() -> list[dict]:
    rows = []
    h = hashlib.sha1()
    disk = {}
    for n in APP_PARTS:
        code, body, _ = fetch(f"/static/{n}")
        if code != 200:
            rows.append({"check": f"static/{n}", "result": "FAIL", "detail": f"HTTP {code}"})
            continue
        disk[n] = body
        h.update(body)
        rows.append({"check": f"static/{n}", "result": "OK", "detail": f"md5={hashlib.md5(body).hexdigest()[:10]}"})
    app_expected = h.hexdigest()[:10]
    code, css, _ = fetch("/static/style.css")
    style_expected = hashlib.sha1(css).hexdigest()[:10] if code == 200 else ""
    rows.append({"check": "static/style.css", "result": "OK" if code == 200 else "FAIL",
                 "detail": f"sha1[:10]={style_expected} md5={hashlib.md5(css).hexdigest()}" if code == 200 else f"HTTP {code}"})

    code, ver, _ = fetch("/api/v1/assetver")
    av = json.loads(ver) if code == 200 else {}
    ok_app = av.get("app") == app_expected
    ok_style = av.get("style") == style_expected
    rows.append({"check": "assetver.app", "result": "OK" if ok_app else "FAIL",
                 "detail": f"server={av.get('app')} expect={app_expected}"})
    rows.append({"check": "assetver.style", "result": "OK" if ok_style else "FAIL",
                 "detail": f"server={av.get('style')} expect={style_expected}"})

    code, html, _ = fetch("/")
    bad = []
    for m in re.finditer(r"static/([A-Za-z0-9_.-]+)\?v=([0-9a-fA-F]+)", html.decode("utf-8", "ignore")):
        name, key = m.group(1), m.group(2)
        if name in APP_PARTS:
            bad += [] if key == app_expected else [f"{name}?v={key}≠{app_expected}"]
        elif name == "style.css":
            bad += [] if key == style_expected else [f"style.css?v={key}≠{style_expected}"]
        elif name.startswith(("style-hd.css", "glass.css", "hd.js", "glass.js")):
            c, b, _ = fetch(f"/static/{name}")
            # 主包用 sha1[:10]；这几个辅助文件历史上按 md5[:10] 写键，两种都认
            alts = {hashlib.sha1(b).hexdigest()[:10], hashlib.md5(b).hexdigest()[:10]}
            bad += [] if key in alts else [f"{name}?v={key}∉{sorted(alts)}"]
    rows.append({"check": "index ?v= 键", "result": "OK" if not bad else "FAIL",
                 "detail": "全对" if not bad else "; ".join(bad[:6])})
    return rows


RISKY = ("sync", "run", "refresh", "reset", "delete", "clean", "push", "rebuild", "drop", "purge")


def routes_from_source() -> list[tuple[str, set[str]]]:
    """从 stock-site/app.py 枚举全部 @app.route/get/post/delete/patch/put，返回 (路径, 方法集)。"""
    src = (ROOT / "stock-site" / "app.py").read_text(encoding="utf-8", errors="ignore")
    found: dict[str, set[str]] = {}
    for m in re.finditer(r"@app\.(route|get|post|delete|patch|put)\(\s*[\"']([^\"']+)", src):
        verb, path = m.group(1), m.group(2)
        methods = {"GET"} if verb == "get" else ({"POST"} if verb == "post" else {verb.upper()})
        found.setdefault(path, set()).update(methods)
    return sorted(found.items())


def fill_dynamic(path: str) -> str:
    """把 <id>/<code>/<sym> 这类占位替换成样例值，便于探活。"""
    def rep(m: re.Match) -> str:
        name = m.group(1).lower()
        return "600519" if name in ("code", "symbol", "sym", "ts_code") else "1"
    path = re.sub(r"<(?:[a-z_]+:)?([A-Za-z_]+)>", rep, path)
    return re.sub(r"{([A-Za-z_]+)}", rep, path)


def routes_probe() -> dict:
    """全量路由探活：200=通；401=鉴权墙（路由存在）；404=源码有线上无（部署漂移）；405=仅 POST。"""
    key = appkey()
    entries = routes_from_source()
    rows, skipped, write_only = [], [], []
    for p, methods in entries:
        is_write_only = "GET" not in methods
        if is_write_only:
            write_only.append(f"{p} [{'/'.join(sorted(methods))}]")
        if p.startswith("/dl/"):   # 需要真实下载令牌，假 token 必 404，无法据此判漂移
            skipped.append(p)
            continue
        if any(w in p.lower() for w in RISKY):
            skipped.append(p)
            continue
        url = fill_dynamic(p)
        code, body, dt = fetch(url, key, timeout=15, tries=2)
        note = {200: "通", 401: "鉴权墙", 405: "存在·仅写方法", 404: "源码有·线上无"}.get(code, f"HTTP {code}")
        rows.append({"path": p, "code": code, "ms": round(dt * 1000), "note": note})
    cnt = {k: sum(1 for r in rows if r["code"] == k) for k in (200, 401, 404, 405)}
    bad = [r for r in rows if r["code"] >= 500 or r["code"] == 599]
    return {"total": len(entries), "probed": len(rows), "write_only_count": len(write_only),
            "write_only": write_only, "skipped_risky": skipped,
            "by_code": cnt, "server_err": bad, "rows": rows}


def api_status() -> list[dict]:
    key = appkey()
    rows = []
    for p in API_SAMPLE:
        code, body, dt = fetch(p, key)
        note = "200" if code == 200 else ("401 鉴权墙" if code == 401 else f"HTTP {code}")
        rows.append({"path": p, "code": code, "ms": round(dt * 1000),
                     "bytes": len(body), "note": note})
    return rows


def smoke(rounds: int = 20) -> dict:
    """连测：API_SAMPLE 每条跑 rounds 轮，统计 5xx 次数与耗时分位（D28 可观测指标）。"""
    key = appkey()
    codes: dict[int, int] = {}
    lat: list[int] = []
    err5: list[dict] = []
    for _ in range(rounds):
        for p in API_SAMPLE:
            code, body, dt = fetch(p, key, timeout=15, tries=1)
            codes[code] = codes.get(code, 0) + 1
            lat.append(round(dt * 1000))
            if code >= 500:
                err5.append({"path": p, "code": code, "ms": round(dt * 1000)})
    lat.sort()
    total = len(lat)
    return {"rounds": rounds, "requests": total, "by_code": codes,
            "five_xx": len(err5), "five_xx_detail": err5[:12],
            "p50_ms": lat[total // 2] if total else 0,
            "p95_ms": lat[min(total - 1, int(total * 0.95))] if total else 0,
            "max_ms": lat[-1] if total else 0}


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "all"
    t0 = time.time()
    out: dict = {"at": time.strftime("%Y-%m-%d %H:%M:%S"), "base": BASE}
    if mode in ("all", "static"):
        out["static"] = static_contract()
    if mode == "smoke":
        out["smoke"] = smoke(int(sys.argv[2]) if len(sys.argv) > 2 else 20)
    if mode == "routes":
        r = routes_probe()
        out["routes"] = {k: v for k, v in r.items() if k != "rows"}
        out["routes_bad_404"] = [x for x in r["rows"] if x["code"] in (404, 405)]
    if mode in ("all", "api"):
        rows = api_status()
        out["api"] = rows
        ok = sum(1 for r in rows if r["code"] == 200)
        out["api_200_rate"] = f"{ok}/{len(rows)}"
    out["ms"] = round((time.time() - t0) * 1000)
    print(json.dumps(out, ensure_ascii=False, indent=1))
    fails = [r for r in out.get("static", []) if r["result"] == "FAIL"] + out.get("routes", {}).get("server_err", [])
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
