#!/usr/bin/env bash
# 原生安卓 APK 构建（无 Gradle）：aapt2 → javac → d8 → zipalign → apksigner
set -euo pipefail

SDK=${SDK:-/home/user/build/sdk}
JAVA_HOME=${JAVA_HOME:-/home/user/build/jdk-17.0.12+7}
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
OUT=${OUT:-build}
OUT_ABS="$(pwd)/$OUT"
KS=${KS:-keystore/astock.keystore}
KS_PASS=${KS_PASS:-astockjournal}
BUILD_NO=${BUILD_NO:-01}

cd "$(dirname "$0")"
# 版本唯一真源：仓库 stock-site/VERSION（只读，不改编号）
VERSION_NAME=${VERSION_NAME:-$(cat ../stock-site/VERSION 2>/dev/null || echo 0.0.10)}
VERSION_NAME=$(printf '%s' "$VERSION_NAME" | tr -d ' \n\r')
PATCH=$(printf '%s' "$VERSION_NAME" | awk -F. '{print $3}')
VC=$(( ${PATCH:-0} * 1000 + 10#$BUILD_NO ))
APK_NAME="黄杨科技-Android-${VERSION_NAME}-b${BUILD_NO}.apk"
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/dex"

echo "== 1/6 aapt2 compile"
"$BT/aapt2" compile --dir app/src/main/res -o "$OUT/res.zip"

echo "== 2/6 aapt2 link (versionCode=$VC versionName=$VERSION_NAME)"
"$BT/aapt2" link -o "$OUT/base.apk" \
  --manifest app/src/main/AndroidManifest.xml \
  -I "$PLATFORM" \
  --version-code "$VC" --version-name "$VERSION_NAME" \
  --min-sdk-version 24 --target-sdk-version 34 \
  --auto-add-overlay \
  -A app/src/main/assets \
  "$OUT/res.zip"

echo "== 3/6 javac"
find app/src/main/java -name '*.java' > "$OUT/srcs.txt"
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
