#!/usr/bin/env python3
"""安卓包发布清单：从 APK 读回真实版本与包名，产出与 iOS 同构的 manifest。"""
import hashlib
import json
import os
import subprocess
import sys


def main() -> int:
    apk = sys.argv[1]
    aapt = sys.argv[2]
    out = sys.argv[3]
    blob = open(apk, "rb").read()
    line = subprocess.run([aapt, "dump", "badging", apk],
                          capture_output=True, text=True, check=True).stdout.splitlines()[0]
    pkg = line.split("name='", 1)[1].split("'", 1)[0]
    vcode = line.split("versionCode='", 1)[1].split("'", 1)[0]
    vname = line.split("versionName='", 1)[1].split("'", 1)[0]
    m = {
        "platform": "android",
        "version": os.environ["VER"],
        "build": int(os.environ["BUILD"]),
        "commit": os.environ["COMMIT"],
        "package": pkg,
        "version_code": int(vcode),
        "version_name": vname,
        "file": os.path.basename(apk),
        "size": len(blob),
        "sha256": hashlib.sha256(blob).hexdigest(),
    }
    if vname != m["version"]:
        print(f"版本不一致：APK={vname} VERSION={m['version']}", file=sys.stderr)
        return 1
    json.dump(m, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(json.dumps(m, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())