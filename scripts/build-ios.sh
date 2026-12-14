#!/usr/bin/env bash
# 在 macOS 上一条命令产出未签名 ipa。
#
#   ./scripts/build-ios.sh
#
# 产物：dist/LedgerApp-unsigned.ipa
# 未签名 ipa 不能直接双击安装，需要用 Sideloadly / AltStore / 爱思助手
# 之类工具用自己的 Apple ID 重签后装到设备上。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IOS_DIR="$ROOT/ios"
OUT_DIR="$ROOT/dist"
IPA="$OUT_DIR/LedgerApp-unsigned.ipa"

step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "找不到 xcodebuild。这一步必须在 macOS 上做，Windows / Linux 无法编译 iOS 应用。"
  exit 1
fi

if ! command -v xcodegen >/dev/null 2>&1; then
  step "安装 XcodeGen"
  if command -v brew >/dev/null 2>&1; then
    brew install xcodegen
  else
    echo "请先安装 Homebrew，或手动执行：brew install xcodegen"
    exit 1
  fi
fi

step "生成 Xcode 工程"
cd "$IOS_DIR"
xcodegen generate

step "编译（Release / arm64 / 关闭签名）"
xcodebuild \
  -project LedgerApp.xcodeproj \
  -scheme LedgerApp \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath build \
  CODE_SIGN_IDENTITY="" \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGNING_ALLOWED=NO \
  DEVELOPMENT_TEAM="" \
  build

APP="build/Build/Products/Release-iphoneos/LedgerApp.app"
if [ ! -d "$APP" ]; then
  echo "编译没有产出 .app，检查上面的报错。"
  exit 1
fi

step "打包为 ipa"
rm -rf Payload "$IPA"
mkdir -p Payload "$OUT_DIR"
cp -R "$APP" Payload/
zip -qry "$IPA" Payload
rm -rf Payload

echo
echo "产物：$IPA"
ls -lh "$IPA"
/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APP/Info.plist" 2>/dev/null || true
lipo -info "$APP/LedgerApp" 2>/dev/null || true
echo
echo "安装方式：把 ipa 拖进 Sideloadly，用 Apple ID 重签后安装（免费账号 7 天有效，到期重签）。"
