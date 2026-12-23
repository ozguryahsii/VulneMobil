#!/bin/bash
# Builds the trial Mac app with its own server inside and opens it. Run on a Mac.
#   scripts/mac.sh             installs to ~/Applications and opens the app
#   scripts/mac.sh --no-open   only builds, in apps/macos/out
# Optional settings, from the environment or the .env file in this folder's parent:
#   VM_APPLE_TEAM_ID           adds Sign in with Apple (paid Apple developer team)
#   EXPO_PUBLIC_GOOGLE_IOS_ID  adds Google sign-in
#   VM_BUNDLE_ID               same app identifier as the iPhone trial
set -euo pipefail
open_app=1
for arg in "$@"; do
  case "$arg" in
    --no-open) open_app= ;;
    *) echo "Bilinmeyen seçenek: $arg" >&2; exit 2 ;;
  esac
done
stop() { echo "✗ $1" >&2; exit 1; }
[ "$(uname)" = Darwin ] || stop "Bu komut yalnız Mac'te çalışır."
command -v node >/dev/null || stop "Node bulunamadı. Şunu çalıştır: brew install node@24"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || stop "Node 22 veya üstü gerekli. Şu an: $(node -v)"
cd "$(dirname "$0")/../apps/macos"
# Read as text, never run as a script.
setting() {
  local value="${!1:-}"
  [ -n "$value" ] || [ ! -f ../../.env ] ||
    value=$(sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" ../../.env | tail -1 | tr -d "\"'[:space:]")
  printf %s "$value"
}
team=$(setting VM_APPLE_TEAM_ID)
EXPO_PUBLIC_GOOGLE_IOS_ID=$(setting EXPO_PUBLIC_GOOGLE_IOS_ID)
VM_BUNDLE_ID=$(setting VM_BUNDLE_ID)
VM_BUNDLE_ID=${VM_BUNDLE_ID:-com.vulnemobil.deneme}
export EXPO_PUBLIC_GOOGLE_IOS_ID VM_BUNDLE_ID
[ -z "$team" ] || [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || stop "VM_APPLE_TEAM_ID 10 harf ve rakamdan oluşmalı. developer.apple.com > Membership sayfasında yazar."
echo "1/3 Bağımlılıklar kuruluyor"
npm ci --no-audit --no-fund
echo "2/3 Uygulama ve yerel sunucu paketleniyor (ilk seferde yaklaşık 150 MB iner)"
npm run trial
bundle="$PWD/out/VulneMobil-darwin-$(node -p process.arch)/VulneMobil.app"
echo "3/3 Bu Mac için imzalanıyor"
helper="$bundle/Contents/Resources/AppleSignIn.app"
if [ -n "$team" ]; then
  xcodebuild -version >/dev/null 2>&1 || stop "Apple ile giriş için Xcode gerekli. Xcode'u bir kez aç, sonra şunu çalıştır: sudo xcode-select -s /Applications/Xcode.app"
  echo "    Apple ile giriş hazırlanıyor. macOS anahtar için sorarsa Her Zaman İzin Ver'i seç."
  xcodebuild -project apple/AppleSignIn.xcodeproj -scheme AppleSignIn -configuration Release \
    -destination "platform=macOS,arch=$(uname -m)" -derivedDataPath out/apple -quiet \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    DEVELOPMENT_TEAM="$team" PRODUCT_BUNDLE_IDENTIFIER="$VM_BUNDLE_ID" build ||
    stop "Apple ile giriş imzalanamadı. Xcode > Settings > Accounts içinde Apple hesabınla giriş yaptığını ve ekip kimliğini kontrol et. Apple girişi olmadan kurmak için .env dosyasından VM_APPLE_TEAM_ID satırını çıkar."
  ditto out/apple/Build/Products/Release/AppleSignIn.app "$helper"
fi
codesign --force --deep --sign - "$bundle"
# The app's own signature must leave the helper's team signature alone.
[ -z "$team" ] || codesign -d --entitlements - "$helper" 2>/dev/null | grep -q applesignin ||
  stop "Apple ile giriş imzası bozuldu. Bu bir paketleme hatasıdır."
if [ -z "$open_app" ]; then
  echo "✓ Hazır: $bundle"
  exit
fi
target="$HOME/Applications/VulneMobil Deneme.app"
osascript -e 'quit app id "com.vulnemobil.mac"' >/dev/null 2>&1 || true
mkdir -p "$HOME/Applications"
rm -rf "$target"
ditto "$bundle" "$target"
open "$target"
echo "✓ VulneMobil açıldı. Sonraki açılışlar: $target"
