#!/usr/bin/env bash
# 原生安卓 APK 构建（无 Gradle）：aapt2 → javac → d8 → zipalign → apksigner
# 版本口径与 iOS/HD 一致：versionName 取仓库根 VERSION，构建号取 BUILD_NO/BUILD_NUMBER，
# versionCode = patch*1000 + 构建号（0.0.10-b2 → 10002，跨版本单调递增）。
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
ROOT=$(cd .. && pwd)

SDK=${SDK:-${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/home/user/build/sdk}}}
JAVA_HOME=${JAVA_HOME:-/home/user/build/jdk-17.0.12+7}
BT="$SDK/build-tools/34.0.0"
[ -d "$BT" ] || BT=$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)
PLATFORM="$SDK/platforms/android-34/android.jar"
OUT=${OUT:-build}
OUT_ABS="$HERE/$OUT"
KS=${KS:-keystore/astock.keystore}
KS_PASS=${KS_PASS:-astockjournal}

# —— 版本号：单一真源 = 仓库根 VERSION ——
VERSION_NAME=${VERSION_NAME:-$(tr -d ' \r\n' < "$ROOT/VERSION" 2>/dev/null || true)}
[ -n "$VERSION_NAME" ] || { echo "!! 读不到 $ROOT/VERSION" >&2; exit 2; }
BUILD_NO=${BUILD_NO:-${BUILD_NUMBER:-1}}
BUILD_NO=$(printf '%02d' "$((10#$BUILD_NO))")
PATCH=$(echo "$VERSION_NAME" | awk -F. '{print $3+0}')
VC=$(( PATCH * 1000 + 10#$BUILD_NO ))
APK_NAME="黄杨科技-Android-${VERSION_NAME}-b${BUILD_NO}.apk"

rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/dex" "$OUT/src"
echo "== 版本 $VERSION_NAME / b$BUILD_NO / versionCode=$VC"

echo "== 0/6 源码与清单注入版本"
cp -r app/src/main/java/. "$OUT/src/"
sed -i "s|__VERSION_NAME__|$VERSION_NAME|g" "$OUT/src/com/yang/workbench/Version.java"
# 清单里的 versionCode/versionName 必须就地改：aapt2 link 的同名参数不会覆盖清单已有属性
sed -e "s/android:versionCode=\"[0-9]*\"/android:versionCode=\"$VC\"/" \
    -e "s/android:versionName=\"[^\"]*\"/android:versionName=\"$VERSION_NAME\"/" \
    app/src/main/AndroidManifest.xml > "$OUT/AndroidManifest.xml"
grep -q "versionCode=\"$VC\"" "$OUT/AndroidManifest.xml" || { echo "!! 清单版本注入失败" >&2; exit 2; }

echo "== 1/6 aapt2 compile"
"$BT/aapt2" compile --dir app/src/main/res -o "$OUT/res.zip"

echo "== 2/6 aapt2 link (versionCode=$VC versionName=$VERSION_NAME)"
"$BT/aapt2" link -o "$OUT/base.apk" \
  --manifest "$OUT/AndroidManifest.xml" \
  -I "$PLATFORM" \
  --version-code "$VC" --version-name "$VERSION_NAME" \
  --min-sdk-version 24 --target-sdk-version 34 \
  --auto-add-overlay \
  --java "$OUT/gen" \
  "$OUT/res.zip"

echo "== 3/6 javac"
find "$OUT/src" -name '*.java' > "$OUT/srcs.txt"
[ -d "$OUT/gen" ] && find "$OUT/gen" -name '*.java' >> "$OUT/srcs.txt"
"$JAVA_HOME/bin/javac" -source 11 -target 11 -encoding UTF-8 -Xlint:-options \
  -classpath "$PLATFORM" \
  -d "$OUT/classes" @"$OUT/srcs.txt"

echo "== 4/6 d8"
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --release --lib "$PLATFORM" --min-api 24 --output "$OUT/dex" @"$OUT/classes.txt"

echo "== 5/6 打包 + 对齐"
( cd "$OUT/dex" && zip -q -u "$OUT_ABS/base.apk" classes.dex )
"$BT/zipalign" -f -p 4 "$OUT_ABS/base.apk" "$OUT_ABS/aligned.apk"

echo "== 6/6 签名"
if [ ! -f "$KS" ]; then
  echo "!! 缺少 keystore：$KS" >&2; exit 2
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --v1-signing-enabled true --v2-signing-enabled true \
  --out "$OUT_ABS/$APK_NAME" "$OUT_ABS/aligned.apk"

"$BT/apksigner" verify --print-certs "$OUT/$APK_NAME" | head -6
ls -lh "$OUT/$APK_NAME"
echo "OK → $OUT/$APK_NAME"