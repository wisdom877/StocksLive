#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""09-通知与锁屏·到点提醒链路只读自检（每班可跑，不部署、不改任何文件）

用法：
  python3 tools/notify_check.py            # 在仓库根（native/repo）下跑
  python3 tools/notify_check.py --no-net   # 不联网，只查本地/仓库侧

检查 7 项，全 PASS 退出码 0，任一 FAIL 退出码 1；无法取证记 WARN（不算 PASS，也不算 FAIL）。
只读取：网页真源、main 快照、Info.plist、AppDelegate、WebViewController、Resources 音频。
"""
import hashlib, io, os, re, sys, wave, urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.environ.get("WS_PATH") or os.path.join(
    os.path.dirname(os.path.dirname(REPO)), "stock-site")   # 项目根/stock-site（可用 WS_PATH 覆盖）
ONLINE = "https://api.wisdomhqq.top/stocks/static/app-work.js"

rows = []   # (level, 项目, 实测值)
def rec(level, name, value):
    rows.append((level, name, value))

def md5_bytes(b):
    return hashlib.md5(b).hexdigest()

def read(p):
    try:
        with open(p, "rb") as f:
            return f.read()
    except Exception:
        return None

def check_md5(no_net):
    local_p = os.path.join(WS, "static", "app-work.js")
    main_p = os.path.join(REPO, "web", "static", "app-work.js")
    lb, mb = read(local_p), read(main_p)
    lm = md5_bytes(lb) if lb else "缺文件"
    mm = md5_bytes(mb) if mb else "缺文件"
    online = None
    if no_net:
        rec("WARN", "线上 app-work md5", "本轮 --no-net，未联网：待证据")
    else:
        try:
            with urllib.request.urlopen(ONLINE, timeout=15) as r:
                online = md5_bytes(r.read())
        except Exception as e:
            rec("WARN", "线上 app-work md5", "取不到（%s）：待证据" % type(e).__name__)
    if online:
        rec("PASS" if online == lm else "FAIL", "线上 == 本地真源",
            "线上 %s / 本地 %s" % (online[:12], lm[:12]))
    rec("PASS" if mm == lm else "FAIL", "main 快照 == 本地真源",
        "main %s / 本地 %s%s" % (mm[:12], lm[:12], "" if mm == lm else "（脱钩：重建/回滚会静默回退线上改动）"))
    return lb

def check_patches(js):
    if not js:
        rec("FAIL", "网页真源可读", "缺 stock-site/static/app-work.js")
        return
    t = js.decode("utf-8", "ignore")
    cases = [
        ("铃存活自检 wkRingAlive", r"wkRingAlive\(\)", 3),
        ("响铃上限 wkRingCapMs（日程120s/专注600s）", r"wkRingCapMs\(\)", 2),
        ("起铃退后台即收（!wkRingAlive → wkStopRing）", r"if \(!wkRingAlive\(\)\) \{ wkStopRing\(null\); return; \}", 1),
        ("点「知道了」落完成（done:true PATCH）", r"done: true, notified_at", 1),
        ("整分后 1 秒到期扫描 wkArmMinute", r"60000 - \(Date\.now\(\) % 60000\) \+ 1000", 1),
        ("退后台停铃挂 visibilitychange", r"visibilitychange", 1),
    ]
    for name, pat, least in cases:
        n = len(re.findall(pat, t))
        rec("PASS" if n >= least else "FAIL", name, "命中 %d/%d" % (n, least))
    cap = re.search(r"function wkRingCapMs\(\) \{(.*?)\}", t, re.S)
    seg = cap.group(1) if cap else ""
    rec("PASS" if "600000" in seg and "120000" in seg else "FAIL",
        "上限数值（600000/120000）", "600000=%s 120000=%s" % ("600000" in seg, "120000" in seg))

def check_wav():
    for nm, want_sec in (("alarm.wav", 3.0), ("standby.wav", None)):
        p = os.path.join(REPO, "App", "Resources", nm)
        b = read(p)
        if not b:
            rec("FAIL", nm + " 存在", "缺 App/Resources/%s" % nm)
            continue
        try:
            w = wave.open(io.BytesIO(b))
            sec = round(w.getnframes() / float(w.getframerate()), 2)
            desc = "%d ch / %d Hz / %.2f s / %d B" % (w.getnchannels(), w.getframerate(), sec, len(b))
            ok = True if want_sec is None else (abs(sec - want_sec) <= 0.3)
            rec("PASS" if ok else "FAIL", nm + " 规格", desc)
        except Exception as e:
            rec("FAIL", nm + " 可解析", "wave 读失败：%s" % e)

def check_swift():
    pl = (read(os.path.join(REPO, "App", "Info.plist")) or b"").decode("utf-8", "ignore")
    rec("PASS" if re.search(r"<key>UIBackgroundModes</key>\s*<array>\s*<string>audio</string>", pl) else "FAIL",
        "Info.plist 后台音频模式", "audio 在 UIBackgroundModes 内=%s" % bool(re.search(r"UIBackgroundModes[\s\S]{0,80}<string>audio</string>", pl)))
    ad = (read(os.path.join(REPO, "App", "AppDelegate.swift")) or b"").decode("utf-8", "ignore")
    rec("PASS" if "completionHandler([])" in ad else "FAIL",
        "前台不叠系统横幅（willPresent 返回 []）", "completionHandler([]) 命中=%s（设计如此：前台走 App 内卡+铃）" % ("completionHandler([])" in ad))
    wv = (read(os.path.join(REPO, "App", "WebViewController.swift")) or b"").decode("utf-8", "ignore")
    ln = len(re.findall(r"numberOfLoops = loop \? -1 : 0", wv))
    rec("PASS" if ln >= 1 else "FAIL", "响铃循环受网页上限约束", "受控循环 %d 处（其余 -1 属待机保活，音量 0.01）" % ln)
    cap = sum(1 for line in wv.splitlines() if "64" in line)
    rec("WARN", "系统通知条数上限处理",
        "壳内提到 64 的行 %d，无显式上限常量；iOS 64 条属系统约束，超出部分静默丢弃（真机才能验）" % cap)

def main():
    no_net = "--no-net" in sys.argv
    js = check_md5(no_net)
    check_patches(js)
    check_wav()
    check_swift()
    w = max(len(r[1]) for r in rows)
    for lv, name, val in rows:
        print("%-4s %-*s %s" % (lv, w, name, val))
    bad = sum(1 for r in rows if r[0] == "FAIL")
    warn = sum(1 for r in rows if r[0] == "WARN")
    print("\n合计：PASS %d / FAIL %d / WARN %d" % (len(rows) - bad - warn, bad, warn))
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main())
