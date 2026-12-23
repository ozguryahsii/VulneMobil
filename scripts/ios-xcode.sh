#!/bin/bash
# One command for the whole trial: installs the Mac app, which holds the server, then
# builds the iPhone app and puts it on the phone on the cable. Run on a Mac.
#   scripts/ios-xcode.sh           both
#   scripts/ios-xcode.sh --phone   only the iPhone app
#   --server https://...           the iPhone app uses this server, now and in later runs
#   --server mac                   back to the server in the Mac app
set -euo pipefail
. "$(dirname "$0")/setup.sh"
mac=1
while [ $# -gt 0 ]; do
  case "$1" in
    --phone) mac= ;;
    --server) save_server "${2:?--server için adres gerekli}"; shift ;;
    *) stop "Bilinmeyen seçenek: $1" ;;
  esac
  shift
done
[ "$(uname)" = Darwin ] || stop "Bu komut yalnız Mac'te çalışır."
echo "==> Hazırlık"
find_tools node pod
find_xcode
find_team
[ -n "$team" ] || stop "Apple hesabı bulunamadı. Xcode > Settings > Accounts içinde + ile Apple hesabını ekle, sonra bu betiği yeniden çalıştır."
find_phone
echo "Telefon: $phone_name. Apple ekibi: $team"
if [ -n "$mac" ]; then
  echo
  echo "==> Mac uygulaması"
  # Packaging takes minutes, so an unchanged version is only opened.
  app="$HOME/Applications/VulneMobil Deneme.app"
  mark="$HOME/Library/Caches/VulneMobil/mac-version"
  version="$(git -C "$root" rev-parse HEAD:apps HEAD:assets HEAD:backend HEAD:scripts/mac.sh | tr '\n' ' ')$team $(setting EXPO_PUBLIC_GOOGLE_IOS_ID) $(setting VM_BUNDLE_ID)"
  if [ -d "$app" ] && [ "$(cat "$mark" 2>/dev/null)" = "$version" ] && [ -z "$(git -C "$root" status --porcelain)" ]; then
    echo "Güncel, yeniden kurulmadı."
    open "$app"
  else
    "$root/scripts/mac.sh"
    mkdir -p "$(dirname "$mark")"
    printf %s "$version" >"$mark"
  fi
fi
echo
echo "==> iPhone uygulaması"
exec "$root/scripts/iphone.sh"
