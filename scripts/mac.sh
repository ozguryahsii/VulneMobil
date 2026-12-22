#!/bin/bash
# Builds the trial Mac app with its own server inside and opens it. Run on a Mac.
#   scripts/mac.sh             installs to ~/Applications and opens the app
#   scripts/mac.sh --no-open   only builds, in apps/macos/out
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
echo "1/3 Bağımlılıklar kuruluyor"
npm ci --no-audit --no-fund
echo "2/3 Uygulama ve yerel sunucu paketleniyor (ilk seferde yaklaşık 150 MB iner)"
npm run trial
bundle="$PWD/out/VulneMobil-darwin-$(node -p process.arch)/VulneMobil.app"
echo "3/3 Bu Mac için imzalanıyor"
codesign --force --deep --sign - "$bundle"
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
