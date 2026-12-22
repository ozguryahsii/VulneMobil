#!/bin/bash
# Prepares the trial iPhone app and opens it in Xcode. Run on a Mac.
#   scripts/iphone.sh             connects to the VulneMobil server on your Mac
#   scripts/iphone.sh --demo      sample data only, no server needed
#   VM_PAID_TEAM=1                keeps Sign in with Apple and push (paid team)
#   VM_BUNDLE_ID=com.example.app  overrides the app identifier
set -euo pipefail
mode=api
open_xcode=1
for arg in "$@"; do
  case "$arg" in
    --demo) mode=mock ;;
    --no-open) open_xcode= ;;
    *) echo "Bilinmeyen seçenek: $arg" >&2; exit 2 ;;
  esac
done
stop() { echo "✗ $1" >&2; exit 1; }
[ "$(uname)" = Darwin ] || stop "Bu komut yalnız Mac'te çalışır."
xcodebuild -version >/dev/null 2>&1 || stop "Xcode hazır değil. Xcode'u bir kez aç, sonra şunu çalıştır: sudo xcode-select -s /Applications/Xcode.app"
xcrun --sdk iphoneos --show-sdk-version >/dev/null 2>&1 || stop "iOS bileşeni eksik. Xcode > Settings > Components bölümünden iOS'u indir."
command -v node >/dev/null || stop "Node bulunamadı. Şunu çalıştır: brew install node@24"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || stop "Node 20 veya üstü gerekli. Şu an: $(node -v)"
command -v pod >/dev/null || stop "CocoaPods bulunamadı. Şunu çalıştır: brew install cocoapods"

export LANG=en_US.UTF-8
export EXPO_PUBLIC_TRIAL=1 EXPO_PUBLIC_MODE=$mode EXPO_NO_TELEMETRY=1
cd "$(dirname "$0")/../apps/mobile"
echo "1/3 Bağımlılıklar kuruluyor"
npm ci --no-audit --no-fund
echo "2/3 Xcode projesi oluşturuluyor"
# --clean regenerates ios/, which is generated and git-ignored. Prebuild also
# adds run scripts to package.json, so that file is put back afterwards.
saved=$(mktemp)
cp package.json "$saved"
trap 'cp "$saved" package.json' EXIT
npx expo prebuild --clean --platform ios --no-install
# Release embeds the JavaScript, so the app also works without the cable.
scheme=ios/VulneMobil.xcodeproj/xcshareddata/xcschemes/VulneMobil.xcscheme
/usr/bin/sed -i '' '/<LaunchAction/,/>/s/"Debug"/"Release"/' "$scheme"
echo "3/3 iOS kitaplıkları indiriliyor"
(cd ios && pod install)
# Xcode does not see this shell's environment, so the bundle step reads it here.
cat > ios/.xcode.env.local <<ENV
export NODE_BINARY="$(command -v node)"
export EXPO_PUBLIC_TRIAL=1
export EXPO_PUBLIC_MODE=$mode
# Metro caches inlined EXPO_PUBLIC values, so switching modes needs a reset.
export EXTRA_PACKAGER_ARGS=--reset-cache
ENV
echo
echo "✓ Hazır. Xcode'da: Signing & Capabilities > Team seç, üstten iPhone'unu seç, ▶ düğmesine bas."
[ -z "$open_xcode" ] || open ios/VulneMobil.xcworkspace
