#!/usr/bin/env python3
"""WebView 壳门禁（v3.1 语义）：验证包内网页产物可追溯、桥白名单、版本签名。

用法: python3 tools/shell_check.py <apk> [--ver 0.0.12] [--build 12]
"""
import hashlib, os, re, subprocess, sys, zipfile

BT = "/home/user/build/sdk/build-tools/34.0.0"
SIG = "0c6b451c29b5bdf5986dd6dce619b38c2bca9acf00fbb958ade79eaf16aa5d7c"
WEB = ["app-base.js","app-boot.js","app-chart.js","app-detail.js","app-note.js","app-standby.js",
       "app-tag.js","app-trend.js","app-work.js","glass.css","glass.js","hd.js","style.css",
       "style-hd.css","icon-180.png","icon-512.png","manifest.webmanifest"]
BRIDGE = ["haptic","vibrate","brightness","themeBar","account","openExternal","wkNative"]

def md5(b): return hashlib.md5(b).hexdigest()

def main(apk, ver, build):
    ok, bad = [], []
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # android-native/
    src_static = os.environ.get("WEB_SRC", "/home/user/Doubao/chats/38456223694514946/stock-site/static")
    z = zipfile.ZipFile(apk)
    names = set(z.namelist())

    # 1 assets 与网页真源逐字节一致
    if "assets/web/index.html" not in names: bad.append("缺 assets/web/index.html")
    else:
        a = md5(z.read("assets/web/index.html"))
        b = md5(open(os.path.join(src_static, "index.html"), "rb").read())
        (ok if a == b else bad).append("门禁1 index.html md5 %s" % a[:8])
    miss = [f for f in WEB if "assets/web/static/" + f not in names]
    if miss: bad.append("缺静态: " + ",".join(miss[:4]))
    else:
        diff = [f for f in WEB
                if md5(z.read("assets/web/static/" + f)) != md5(open(os.path.join(src_static, f), "rb").read())]
        (ok if not diff else bad).append("门禁1 %d 个静态文件与 stock-site/static 一致" % len(WEB)
                                         if not diff else "静态与真源不同: " + ",".join(diff[:4]))

    # 2 dex 含壳类
    if "classes.dex" not in names: bad.append("缺 classes.dex")
    else:
        dex = z.read("classes.dex")
        for c in (b"Lcom/yang/workbench/Shell;", b"Lcom/yang/workbench/Shell$Bridge;",
                  b"Lcom/yang/workbench/MainActivity;"):
            (ok if c in dex else bad).append("门禁2 dex 含 %s" % c.decode().replace("Lcom/yang/workbench/", "").rstrip(";"))

    # 3 桥白名单
    jf = os.path.join(root, "app/src/main/java/com/yang/workbench/Shell.java")
    src = open(jf, encoding="utf-8").read()
    found = re.findall(r"@JavascriptInterface\s+public\s+\w+\s+(\w+)\s*\(", src)
    extra = [f for f in found if f not in BRIDGE]
    (ok if not extra else bad).append("门禁3 桥方法 %d 个: %s" % (len(found), ",".join(found)))
    if extra: bad.append("桥多出: " + ",".join(extra))

    # 4 壳不改 DOM/CSS（evaluateJavascript 只允许只读与点击）
    evals = re.findall(r'evaluateJavascript\("(.{0,90})', src)
    dirty = [e for e in evals if re.search(r"style\.|classList|innerHTML|document\.write|appendChild", e)]
    (ok if not dirty else bad).append("门禁4 evaluateJavascript 无改写 DOM/CSS（%d 处）" % len(evals))

    # 5 版本
    out = subprocess.run([BT + "/aapt2", "dump", "badging", apk], capture_output=True, text=True).stdout
    m = re.search(r"versionCode='(\d+)' versionName='([^']+)'", out)
    vc = int(ver.split(".")[2]) * 1000 + build
    if m and m.group(1) == str(vc) and m.group(2) == ver: ok.append("门禁5 versionCode=%s versionName=%s" % m.groups())
    else: bad.append("版本不符: %s（期望 %s/%s）" % (m.groups() if m else "?", vc, ver))

    # 6 签名
    cert = subprocess.run([BT + "/apksigner", "verify", "--print-certs", apk], capture_output=True, text=True).stdout
    (ok if SIG in cert else bad).append("门禁6 签名 SHA-256 " + ("一致" if SIG in cert else "不一致"))

    # 7 无多余原生库/第三方 jar
    extra_libs = [n for n in names if n.startswith("lib/")]
    third = [n for n in names if n.startswith("META-INF/") and n.endswith(".version")]
    (ok if not extra_libs and not third else bad).append("门禁7 无第三方 SDK（lib %d / version %d）" % (len(extra_libs), len(third)))

    print("== 壳门禁 %s ==" % os.path.basename(apk))
    for x in ok: print("  OK  " + x)
    for x in bad: print("  !!  " + x)
    print("结果: %s（%d 过 / %d 败）" % ("PASS" if not bad else "FAIL", len(ok), len(bad)))
    return 0 if not bad else 1

if __name__ == "__main__":
    apk = sys.argv[1]
    ver = sys.argv[sys.argv.index("--ver") + 1] if "--ver" in sys.argv else "0.0.12"
    build = int(sys.argv[sys.argv.index("--build") + 1]) if "--build" in sys.argv else 12
    sys.exit(main(apk, ver, build))
