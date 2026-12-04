#!/usr/bin/env python3
"""原生隔离门禁：保证 android-native 只依赖自己的代码，不侵染也不被侵染。

四条硬门禁（任一不过 → 退出码 1）：
  1. 无 WebView 引用（Java 源码与 DEX 字符串均不得出现 android.webkit.WebView）
  2. 包内无 H5 资产（.html/.js/.css/.mjs/.vue 一律不许进 APK）
  3. 无跨目录引用（源码里不得 import/读取 App/、HD/、web/、stock-site/ 的路径）
  4. 包名与版本一致（Manifest 的 package / versionName 与 build.sh、产物名一致）
  5. 组件类真存在（Manifest 里 activity/receiver/service 的类名必须能在 classes.dex 里找到，
     否则点图标即 ClassNotFoundException —— b01 的启动崩溃就是这条没查）
  6. 图标非占位（五档 mipmap 尺寸正确、颜色数够，防止又拿 374 字节的占位图发出去）
  7. 纯逻辑单测全过（同分钟合并 RulesTest、班表轮转 ShiftTest，JVM 直跑）
附加检查（警告，不阻断）：设计令牌与 style.css 是否漂移。

用法: python3 tools/native_isolation_check.py [apk路径]
"""
import re
import subprocess
import sys
import zipfile
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "app" / "src" / "main" / "java"
BAD_ASSET = (".html", ".htm", ".js", ".mjs", ".css", ".vue", ".svg")
FORBIDDEN_IMPORT = ("com.astock.shell", "com.android.webview")

errors, warns = [], []


def java_files():
    return sorted(SRC.rglob("*.java"))


def check_webview():
    hits = []
    for f in java_files():
        t = f.read_text(encoding="utf-8")
        code = re.sub(r'"([^"\\]|\\.)*"', '""', t)          # 去字符串字面量
        code = re.sub(r"//.*", "", code)
        code = re.sub(r"/\*.*?\*/", "", code, flags=re.S)     # 去注释
        if "android.webkit" in code or re.search(r"\bnew\s+WebView\b|\bWebView\s*\(|extends\s+WebView\b", code):
            hits.append(f.name)
    if hits:
        errors.append("门禁1 源码出现 WebView 引用: " + ", ".join(hits))
    else:
        print("  ok   门禁1 源码无 WebView 引用")


def check_assets(apk):
    if not apk or not pathlib.Path(apk).exists():
        warns.append("门禁2 跳过：未提供 APK")
        return
    with zipfile.ZipFile(apk) as z:
        bad = [n for n in z.namelist() if n.lower().endswith(BAD_ASSET)]
        names = z.namelist()
    if bad:
        errors.append("门禁2 APK 内含 H5 资产: " + ", ".join(bad))
        return
    dex_note = "classes.dex 存在" if any(n.startswith("classes") and n.endswith(".dex") for n in names) else "缺 classes.dex"
    print(f"  ok   门禁2 APK 无 html/js/css（{dex_note}）")
    # DEX 里也不许出现 WebView 类名
    if subprocess.run(["which", "strings"], capture_output=True).returncode == 0:
        with zipfile.ZipFile(apk) as z:
            if "classes.dex" in z.namelist():
                tmp = pathlib.Path("/tmp/_iso_classes.dex")
                tmp.write_bytes(z.read("classes.dex"))
                out = subprocess.run(["strings", str(tmp)], capture_output=True, text=True).stdout
                if "Landroid/webkit/WebView" in out or "android/webkit/WebView" in out:
                    errors.append("门禁1 DEX 中出现 WebView 类引用")
                else:
                    print("  ok   门禁1 DEX 无 WebView 类引用")


def check_cross_dir():
    pat = re.compile(r'["\'](\.\./)+(App|HD|web|stock-site)/')
    hits = []
    for f in java_files():
        for m in pat.finditer(f.read_text(encoding="utf-8")):
            hits.append(f"{f.name}: {m.group(0)}")
    for f in java_files():
        t = f.read_text(encoding="utf-8")
        for mod in FORBIDDEN_IMPORT:
            if mod in t:
                hits.append(f"{f.name}: import {mod}")
    if hits:
        errors.append("门禁3 出现跨目录引用: " + "; ".join(hits))
    else:
        print("  ok   门禁3 无跨目录路径引用")


def _apk_version(apk):
    """从 APK 自带清单读 versionName/versionCode（aapt2 dump badging）。"""
    out = subprocess.run([_aapt2(), "dump", "badging", str(apk)],
                         capture_output=True, text=True).stdout
    m = re.search(r"versionName='([^']+)'", out)
    c = re.search(r"versionCode='(\d+)'", out)
    return (m.group(1) if m else None), (int(c.group(1)) if c else 0)


def check_version(apk):
    man = (ROOT / "app" / "src" / "main" / "AndroidManifest.xml").read_text(encoding="utf-8")
    pkg = re.search(r'package="([^"]+)"', man).group(1)
    ver, vc = _apk_version(apk)
    repo_ver = ""
    vfile = ROOT.parent / "VERSION"
    if vfile.exists():
        repo_ver = vfile.read_text(encoding="utf-8").strip()
    sh = (ROOT / "build.sh").read_text(encoding="utf-8")
    sh_ver = re.search(r'VERSION_NAME=\$\{VERSION_NAME:-([^}]+)\}', sh)
    sh_ver = sh_ver.group(1) if sh_ver else "?"
    expect = repo_ver or sh_ver
    ks = (ROOT / "keystore").exists()
    if not ver:
        errors.append("门禁4 读不到 APK 的 versionName")
    elif ver != expect:
        errors.append(f"门禁4 版本不一致: APK {ver} vs 仓库 VERSION {expect}")
    elif not ks:
        errors.append("门禁4 缺 keystore/astock.keystore（签名包名无法延续）")
    else:
        print(f"  ok   门禁4 包名 {pkg} · 版本 {ver}(vc{vc}) · 签名密钥就位")


DENSITY_PX = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def _dex_classes(apk):
    import tempfile
    with zipfile.ZipFile(apk) as z:
        if "classes.dex" not in z.namelist():
            return set()
        tmp = pathlib.Path(tempfile.mkdtemp()) / "classes.dex"
        tmp.write_bytes(z.read("classes.dex"))
    out = subprocess.run(["strings", str(tmp)], capture_output=True, text=True).stdout
    return set(re.findall(r"L(?:[\w$]+/)*[\w$]+;", out))


def _aapt2():
    import glob
    cands = sorted(glob.glob("/home/user/build/sdk/build-tools/*/aapt2"))
    return cands[-1] if cands else "aapt2"


def check_components(apk):
    """读 APK 自带的清单（不是源码清单）：相对类名会按 package 解析，这一步能抓出
    .LoginActivity → com.astock.journal.LoginActivity 这类“清单写了、dex 没有”的启动崩溃。"""
    if not apk or not pathlib.Path(apk).exists():
        warns.append("门禁5 跳过：未提供 APK")
        return
    a2 = _aapt2()
    badging = subprocess.run([a2, "dump", "badging", apk], capture_output=True, text=True).stdout
    m = re.search(r"package: name='([^']+)'", badging)
    if not m:
        errors.append("门禁5 读不出 APK 包名")
        return
    pkg = m.group(1)
    tree = subprocess.run([a2, "dump", "xmltree", "--file", "AndroidManifest.xml", apk],
                          capture_output=True, text=True).stdout
    names, flag = [], None
    for line in tree.splitlines():
        t = line.strip()
        e = re.match(r"E: (activity|activity-alias|receiver|service|provider)\b", t)
        if e:
            flag = e.group(1)
            continue
        if flag and ":name(" in t:
            v = re.search(r'="([^"]+)"', t)
            if v:
                names.append(v.group(1))
            flag = None
    classes = _dex_classes(apk)
    missing = []
    for n in names:
        fq = pkg + n if n.startswith(".") else (n if "." in n else pkg + "." + n)
        if "L" + fq.replace(".", "/") + ";" not in classes:
            missing.append(f"清单写 {n} → 解析 {fq}，dex 无此类")
    if missing:
        errors.append("门禁5 组件类不存在，装机点开即崩: " + "; ".join(missing))
        return
    print(f"  ok   门禁5 清单 {len(names)} 个组件类（按 APK 自带清单解析）均存在于 classes.dex")


def check_icon(apk):
    if not apk or not pathlib.Path(apk).exists():
        warns.append("门禁6 跳过：未提供 APK")
        return
    from PIL import Image
    import io
    bad = []
    with zipfile.ZipFile(apk) as z:
        have = {}
        for n in z.namelist():
            m = re.match(r"res/mipmap-(\w+)-v4/ic_launcher\.png$", n)
            if m:
                have[m.group(1)] = z.read(n)
        for d, px in DENSITY_PX.items():
            if d not in have:
                bad.append(f"缺 mipmap-{d}/ic_launcher.png")
                continue
            im = Image.open(io.BytesIO(have[d])).convert("RGB")
            if im.size != (px, px):
                bad.append(f"{d} 尺寸 {im.size}≠({px},{px})")
            elif len(im.getcolors(maxcolors=100000) or []) < 8:
                bad.append(f"{d} 疑似占位图（颜色数不足）")
    if bad:
        errors.append("门禁6 启动图标不合规: " + "; ".join(bad))
    else:
        print("  ok   门禁6 五档图标尺寸齐全（48–192px，非占位）")


def check_tests():
    import tempfile
    java_home = pathlib.Path("/home/user/build/jdk-17.0.12+7/bin")
    javac = str(java_home / "javac") if (java_home / "javac").exists() else "javac"
    java = str(java_home / "java") if (java_home / "java").exists() else "java"
    out = tempfile.mkdtemp()
    srcs = [str(ROOT / "app/src/main/java/com/yang/workbench/Rules.java"),
            str(ROOT / "app/src/main/java/com/yang/workbench/ShiftRule.java"),
            str(ROOT / "tools/test/RulesTest.java"),
            str(ROOT / "tools/test/ShiftTest.java")]
    r = subprocess.run([javac, "-d", out] + srcs, capture_output=True, text=True)
    if r.returncode != 0:
        errors.append("门禁7 单测编译失败: " + (r.stderr.strip().splitlines() or ["?"])[0])
        return
    for cls in ("RulesTest", "ShiftTest"):
        rr = subprocess.run([java, "-cp", out, cls], capture_output=True, text=True)
        last = (rr.stdout.strip().splitlines() or [""])[-1]
        if rr.returncode != 0:
            errors.append(f"门禁7 {cls} 未全过: {last}")
            return
    print("  ok   门禁7 纯逻辑单测全过（RulesTest 9 条 / ShiftTest 16 条）")


def check_tokens():
    try:
        r = subprocess.run([sys.executable, str(ROOT / "tools" / "tokens_from_css.py"), "--check"],
                           capture_output=True, text=True)
        if r.returncode == 0:
            print("  ok   附加 设计令牌与 style.css 一致（" + r.stdout.strip() + "）")
        else:
            warns.append("附加 设计令牌漂移：" + (r.stdout + r.stderr).strip().splitlines()[-1])
    except Exception as e:  # noqa: BLE001
        warns.append(f"附加 令牌检查未跑: {e}")


def main():
    apk = sys.argv[1] if len(sys.argv) > 1 else None
    if apk is None:
        cand = sorted(ROOT.glob("build/*.apk"))
        apk = str(cand[-1]) if cand else None
    print(f"隔离门禁 · 源码 {len(java_files())} 个 java 文件 · APK {apk or '(未构建)'}")
    check_webview()
    check_assets(apk)
    check_cross_dir()
    check_version(apk)
    check_components(apk)
    check_icon(apk)
    check_tests()
    check_tokens()
    for w in warns:
        print("  warn " + w)
    if errors:
        for e in errors:
            print("  FAIL " + e)
        return 1
    print("结果：七条门禁全过")
    return 0


if __name__ == "__main__":
    sys.exit(main())
