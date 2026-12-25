#!/usr/bin/env bash
# 一条命令产出未签名 ipa（在 macOS + Xcode 15 上跑）
#   ./build-ipa.sh                 # iPhone → build/黄杨科技-0.0.3-b1.ipa
#   ./build-ipa.sh StocksLiveHD    # iPad HD → build/黄杨科技-HD-0.0.3-b1.ipa
# 产物命名按 docs/RELEASE-NAMING.md：黄杨科技[-HD]-<版本>-b<构建号>.ipa
# 版本号唯一真源：仓库根 VERSION；构建号由 BUILD_NUMBER 注入（CI 传运行号，本地默认 1）。
set -euo pipefail
cd "$(dirname "$0")"

VER="$(tr -d '[:space:]' < VERSION)"
if ! printf '%s' "$VER" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "VERSION 不合法：$VER（应为 0.0.x）" >&2
  exit 1
fi
BUILD="${BUILD_NUMBER:-1}"
case "$BUILD" in ''|*[!0-9]*) echo "BUILD_NUMBER 必须是整数：$BUILD" >&2; exit 1;; esac

SCHEME="${1:-StocksLive}"
PRODUCT="$SCHEME"
# 对外文件名用产品名，工程内部的 scheme 与 target 保持 StocksLive / StocksLiveHD 不动
case "$SCHEME" in
  StocksLiveHD) BRAND="黄杨科技-HD" ;;
  StocksLive)   BRAND="黄杨科技" ;;
  *) echo "未知 scheme：$SCHEME（只支持 StocksLive / StocksLiveHD）" >&2; exit 1 ;;
esac
OUT="${BRAND}-${VER}-b${BUILD}"

if ! command -v xcodegen >/dev/null 2>&1; then
  echo "缺 xcodegen：先跑  brew install xcodegen" >&2
  exit 1
fi
if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "缺 Xcode：需要装 Xcode 15 并在 xcode-select -s 指向它" >&2
  exit 1
fi

xcodegen generate

rm -rf "build/$SCHEME.xcarchive"
rm -rf build/Payload
rm -f "build/$OUT.ipa"
mkdir -p build

xcodebuild \
  -project StocksLive.xcodeproj \
  -scheme "$SCHEME" \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -archivePath "build/$SCHEME.xcarchive" \
  MARKETING_VERSION="$VER" \
  CURRENT_PROJECT_VERSION="$BUILD" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  archive

APP="build/$SCHEME.xcarchive/Products/Applications/$PRODUCT.app"
test -d "$APP"

rm -rf build/Payload
mkdir -p build/Payload
cp -R "$APP" build/Payload/

# 手表上（锁屏卡的镜像、表盘列表）取图标走的是包根目录的传统尺寸 PNG + CFBundleIcons，
# Xcode 15 起默认只导出 60x60@2x 一个，手表拿不到就显示通用网格图标。
# 这里把 29 / 40 / 60 三档补到包根目录，并写进 Info.plist（Assets.car 原样保留，手机桌面不受影响）
BUNDLE="build/Payload/$PRODUCT.app"
ICONS="App/Assets.xcassets/AppIcon.appiconset"
for pair in \
  "icon-29-29@2x.png:AppIcon29x29@2x.png" \
  "icon-29-29@3x.png:AppIcon29x29@3x.png" \
  "icon-40-40@2x.png:AppIcon40x40@2x.png" \
  "icon-40-40@3x.png:AppIcon40x40@3x.png" \
  "icon-60-60@2x.png:AppIcon60x60@2x.png" \
  "icon-60-60@3x.png:AppIcon60x60@3x.png"; do
  cp -f "$ICONS/${pair%%:*}" "$BUNDLE/${pair##*:}"
done
PB=/usr/libexec/PlistBuddy
PLIST="$BUNDLE/Info.plist"
"$PB" -c "Add :CFBundleIcons dict" "$PLIST" 2>/dev/null || true
"$PB" -c "Add :CFBundleIcons:CFBundlePrimaryIcon dict" "$PLIST" 2>/dev/null || true
"$PB" -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName string AppIcon" "$PLIST" 2>/dev/null || true
"$PB" -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles array" "$PLIST" 2>/dev/null || true
"$PB" -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon29x29" "$PLIST" 2>/dev/null || true
"$PB" -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:1 string AppIcon40x40" "$PLIST" 2>/dev/null || true
"$PB" -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:2 string AppIcon60x60" "$PLIST" 2>/dev/null || true
echo "包内图标："; ls "$BUNDLE" | grep -i icon

# ad-hoc 签名把 entitlements 写进 Mach-O：CODE_SIGNING_ALLOWED=NO 的产物
# 没有 entitlements blob，重签工具（AltStore/SideStore）读不到 App Group
# 能力声明，就不会给 app 与扩展配共享容器，小组件永远没数据。
# 先签扩展（各自 entitlements），再签主 app（不加 --deep，免得覆盖扩展的）。
for appex in "$BUNDLE"/PlugIns/*.appex; do
  [ -d "$appex" ] || continue
  codesign --force --sign - --entitlements Widget/DndLiveWidget.entitlements "$appex"
done
codesign --force --sign - --entitlements App/StocksLive.entitlements "$BUNDLE"
for target in "$BUNDLE" "$BUNDLE"/PlugIns/*.appex; do
  [ -d "$target" ] || continue
  if ! codesign -d --entitlements - "$target" 2>/dev/null | grep -q "group.top.wisdomhqq.stocks"; then
    echo "entitlements 缺失 App Group：$target" >&2; exit 1
  fi
done
echo "entitlements 已写入（App Group group.top.wisdomhqq.stocks）"

cd build
ditto -c -k --sequesterRsrc --keepParent Payload "$OUT.ipa"
cd ..

echo "✅ 产物：$(pwd)/build/$OUT.ipa"
echo "   自签：Sideloadly / AltStore / Xcode Devices 都可以；扩展会自动跟着签。"
