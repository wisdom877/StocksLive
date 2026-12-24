#!/bin/bash
# 手工构建 WebView APK（aapt2 + javac + d8 + apksigner），不依赖 Gradle。
set -euo pipefail

SDK=${SDK:-/opt/android-sdk}
BT=$SDK/build-tools/34.0.0
JAR=$SDK/platforms/android-34/android.jar
export JAVA_HOME=${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}
PATH=$JAVA_HOME/bin:$BT:$PATH

cd "$(dirname "$0")"
ROOT=$(cd .. && pwd)
source ./site.conf
: "${SITE_ORIGIN:?site.conf 缺少 SITE_ORIGIN}"
: "${SITE_BASE:?site.conf 缺少 SITE_BASE}"
# 注意：APK 内嵌 appkey 走旧兼容通道（只读降级 + 首页换 cookie）。
# 服务端关闭 appkey 兼容（STOCK_SITE_APPKEY_COMPAT=0 或 data/appkey-compat.json
# {"enabled": false}）后，本包将无法自动登录，需改走设备配对。
KEY=$(cat "$ROOT/data/appkey")
KS=astock.keystore
# 签名口令不进仓库：优先环境变量，其次 android/.kspass（本机文件，已 gitignore）
KSPASS=${KSPASS:-$(cat .kspass 2>/dev/null || true)}
: "${KSPASS:?缺少 APK 签名口令：export KSPASS=... 或写入 android/.kspass（该文件不入库）}"

rm -rf build
mkdir -p build/gen build/classes build/dex build/res build/src
python3 make_icons.py

# 源码是模板：复制到 build/src 后注入站点地址和 appkey，再整体编译
cp -r java/com build/src/
sed -i -e "s|__APP_KEY__|$KEY|g" \
    -e "s|__SITE_ORIGIN__|$SITE_ORIGIN|g" \
    -e "s|__SITE_BASE__|$SITE_BASE|g" \
    build/src/com/astock/journal/SiteConfig.java

aapt2 compile --dir res -o build/res.zip
aapt2 link -o build/app-unsigned.apk -I "$JAR" \
  --manifest AndroidManifest.xml -R build/res.zip --auto-add-overlay \
  --java build/gen --min-sdk-version 24 --target-sdk-version 34 \
  --version-code 7 --version-name 2.5

javac --release 17 -encoding UTF-8 -classpath "$JAR" -d build/classes \
  $(find build/src -name '*.java') build/gen/com/astock/journal/R.java
d8 --release --lib "$JAR" --output build/dex $(find build/classes -name '*.class')

cp build/app-unsigned.apk build/app.apk
python3 - <<EOF
import zipfile
with zipfile.ZipFile("build/app.apk", "a", zipfile.ZIP_DEFLATED) as z:
    z.write("build/dex/classes.dex", "classes.dex")
EOF

if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias astock -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$KSPASS" -keypass "$KSPASS" \
    -dname "CN=A Stock Journal, OU=Personal, O=Personal, L=Shanghai, C=CN"
fi

zipalign -f -p 4 build/app.apk build/app-aligned.apk
apksigner sign --ks "$KS" --ks-pass "pass:$KSPASS" --key-pass "pass:$KSPASS" \
  --out build/astock.apk build/app-aligned.apk
apksigner verify --print-certs build/astock.apk | head -6

# 不再把 APK 拷进 static/app 公开目录（含 appkey 的包不走静态直链；
# 发布走后端 token 化 /dl/ 链接）。产物留在 build/，手动上传到 data/release。
ls -lh build/astock.apk
echo "OK: android/build/astock.apk（未拷入 static/）"
