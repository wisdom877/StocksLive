#!/usr/bin/env python3
"""首屏基线：headless chromium 冷启三次取中位数，和 tools/perf_baseline.json 比阈值。

用法：
  python3 tools/perf_baseline.py            # 只测并与基线比，打印 PASS/REGRESS
  python3 tools/perf_baseline.py --save     # 测完把当前中位数写回基线文件
  python3 tools/perf_baseline.py --url ...  # 换地址（默认线上）

退出码：0 通过；1 退化（任一项超阈值）；2 环境缺 chromium。
阈值：fcp/dcl/load 超基线 1.25 倍或 +200ms（取大者）；首 4 秒请求数超基线 +8 记退化。
"""
import argparse, json, os, statistics, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.join(HERE, "perf_baseline.json")
KEYS = ["ttfb", "fcp", "dcl", "load", "req4s", "api4s"]


def measure(url):
    from playwright.sync_api import sync_playwright
    runs = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/local/bin/chromium",
                              # --no-proxy-server：本机沙箱出口代理（vortex）会偶发 502 / TUNNEL 失败，
                              # 走代理测出来的数字既虚高又会插进失败样本，必须直连
                              args=["--no-sandbox", "--headless=new", "--no-proxy-server"])
        got, tries = 0, 0
        while got < 3 and tries < 9:
            tries += 1
            ctx = b.new_context()
            pg = ctx.new_page()
            reqs, t0 = [], time.time()
            pg.on("request", lambda r: reqs.append((time.time() - t0, r.url)))
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)[:80]))
            try:
                pg.goto(url, wait_until="load", timeout=45000)
                nav = pg.evaluate("()=>{const n=performance.getEntriesByType('navigation')[0]||{};"
                                  "const f=performance.getEntriesByName('first-contentful-paint')[0]||{};"
                                  "return {ttfb:n.responseStart,dcl:n.domContentLoadedEventEnd,"
                                  "load:n.loadEventEnd,fcp:f.startTime}}")
                time.sleep(4)
                f4 = [r for r in reqs if r[0] <= 4]
                runs.append({
                    "ttfb": round(nav.get("ttfb") or 0),
                    "fcp": round(nav.get("fcp") or 0),
                    "dcl": round(nav.get("dcl") or 0),
                    "load": round(nav.get("load") or 0),
                    "req4s": len(f4),
                    "api4s": len([r for r in f4 if "/api/" in r[1]]),
                    "errs": errs,
                })
                got += 1
            except Exception as e:
                runs.append({"fail": str(e)[:100]})
            ctx.close()
        b.close()
    ok = [r for r in runs if "ttfb" in r]
    if not ok:
        return None, runs
    med = {k: round(statistics.median([r[k] for r in ok])) for k in KEYS}
    return med, runs


def judge(med, base):
    bad = []
    for k in ("fcp", "dcl", "load"):
        limit = max(base[k] * 1.25, base[k] + 200)
        if med[k] > limit:
            bad.append("%s %d>%d" % (k, med[k], round(limit)))
    if med["req4s"] > base["req4s"] + 8:
        bad.append("req4s %d>%d" % (med["req4s"], base["req4s"] + 8))
    return bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="https://api.wisdomhqq.top/stocks/")
    ap.add_argument("--save", action="store_true")
    a = ap.parse_args()
    try:
        med, runs = measure(a.url)
    except ImportError:
        print("缺 playwright", file=sys.stderr)
        return 2
    if not med:
        print(json.dumps({"ok": False, "runs": runs}, ensure_ascii=False))
        return 2
    base = None
    if os.path.exists(BASE):
        with open(BASE, encoding="utf-8") as f:
            base = json.load(f)
    out = {"url": a.url, "at": time.strftime("%Y-%m-%d %H:%M"), "median": med, "runs": runs}
    if base and not a.save:
        bad = judge(med, base)
        out["baseline"] = base
        out["verdict"] = "REGRESS: " + "; ".join(bad) if bad else "PASS"
        print(json.dumps(out, ensure_ascii=False))
        return 1 if bad else 0
    base = dict(med, url=a.url, at=out["at"])
    with open(BASE, "w", encoding="utf-8") as f:
        json.dump(base, f, ensure_ascii=False, indent=2)
    out["saved"] = base
    out["verdict"] = "SAVED"
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
