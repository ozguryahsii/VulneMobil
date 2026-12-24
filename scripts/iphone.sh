#!/bin/bash
# Builds the trial iPhone app and installs it on the phone on the cable. Run on a Mac.
# scripts/ios-xcode.sh does this and installs the Mac app too.
#   scripts/iphone.sh             connects to VM_SERVER_URL, or without one to your Mac
#   scripts/iphone.sh --demo      sample data only, no server needed
#   scripts/iphone.sh --simulator the simulator on this Mac with sample data, no cable or Apple account
#   scripts/iphone.sh --simulator --real   the same with the records of the server in the Mac app
#   scripts/iphone.sh --xcode     opens the project in Xcode instead of installing
#   scripts/iphone.sh --no-open   only prepares the project
#   scripts/iphone.sh --store     builds the App Store version and sends it to App Store Connect
#   VM_PAID_TEAM=0                for a free Apple ID: no Sign in with Apple, no push
# Reads VM_SERVER_URL, EXPO_PUBLIC_GOOGLE_IOS_ID, VM_APPLE_TEAM_ID, VM_BUNDLE_ID and, for the
# store, VM_STORE_BUNDLE_ID from the environment or from .env in the project folder (see .env.example).
set -euo pipefail
. "$(dirname "$0")/setup.sh"
mode=api
action=install
store=
real=
for arg in "$@"; do
  case "$arg" in
    --demo) mode=mock ;;
    --simulator) action=simulator ;;
    --real) real=1 ;;
    --xcode) action=open ;;
    --no-open) action=prepare ;;
    --store) store=1 ;;
    *) stop "Bilinmeyen seçenek: $arg" ;;
  esac
done
[ -z "$store" ] || [ "$mode" = api ] || stop "--store ile --demo birlikte kullanılamaz."
[ -z "$store" ] || [ "$action" != simulator ] || stop "--store ile --simulator birlikte kullanılamaz."
[ -z "$real" ] || [ "$action" = simulator ] || stop "--real yalnız --simulator ile kullanılır."
[ "$action" != simulator ] || [ -n "$real" ] || mode=mock
[ -z "$store" ] || [ "$action" != install ] || action=upload
[ "$(uname)" = Darwin ] || stop "Bu komut yalnız Mac'te çalışır."
find_tools node pod
find_xcode
if [ "$action" = simulator ]; then
  team= team_kind=unknown
  find_simulator
  echo "Simülatör: $sim_name"
else
  find_team
fi
if [ "$action" = install ]; then
  [ -n "$team" ] || stop "Apple hesabı bulunamadı. Xcode > Settings > Accounts içinde + ile Apple hesabını ekle, sonra bu betiği yeniden çalıştır."
  find_phone
fi
if [ "$action" = upload ]; then
  [ -n "$team" ] || stop "Apple hesabı bulunamadı. Xcode > Settings > Accounts içinde + ile Apple hesabını ekle, sonra bu betiği yeniden çalıştır."
  [ "$team_kind" != free ] || stop "Bu Apple ekibi ücretsiz. App Store için ücretli ekibi .env dosyasına VM_APPLE_TEAM_ID olarak yaz."
  node -e 'const l = require(process.argv[1]); process.exit(l.operator && l.contact && l.country ? 0 : 1)' "$root/backend/vm/legal.json" ||
    stop "Gizlilik metninde yayımlayanın adı, iletişim adresi veya sunucunun ülkesi eksik (backend/vm/legal.json)."
fi

export LANG=en_US.UTF-8
# The trial has test accounts and may use a server on the Mac. The store version has neither.
trial=1
[ -z "$store" ] || trial=
export EXPO_PUBLIC_TRIAL=$trial EXPO_PUBLIC_MODE=$mode EXPO_NO_TELEMETRY=1
cd "$root/apps/mobile"
EXPO_PUBLIC_GOOGLE_IOS_ID=$(setting EXPO_PUBLIC_GOOGLE_IOS_ID)
VM_BUNDLE_ID=$(setting VM_BUNDLE_ID)
EXPO_PUBLIC_API_URL=$(setting VM_SERVER_URL)
[ "$mode" = api ] && [ "$action" != simulator ] || EXPO_PUBLIC_API_URL=
[[ -z "$EXPO_PUBLIC_API_URL" || "$EXPO_PUBLIC_API_URL" =~ ^https://[0-9A-Za-z.-]+(:[0-9]+)?$ ]] || stop "VM_SERVER_URL https://ornek.com biçiminde olmalı."
VM_BUNDLE_ID=${VM_BUNDLE_ID:-com.vulnemobil.deneme}
if [ -n "$store" ]; then
  [ -n "$EXPO_PUBLIC_API_URL" ] || stop "Mağaza sürümü bir sunucu ister. Şunu çalıştır, sonra yeniden dene: ./scripts/ios-xcode.sh --phone --server https://sunucu.adresin"
  # Its own id, so that the trial app can stay on the phone. It cannot change after release.
  VM_BUNDLE_ID=$(setting VM_STORE_BUNDLE_ID)
  VM_BUNDLE_ID=${VM_BUNDLE_ID:-com.vulnemobil.app}
  # A Google client belongs to one bundle id, and the one in .env belongs to the trial.
  EXPO_PUBLIC_GOOGLE_IOS_ID=
  VM_BUILD_NUMBER=$(date -u +%Y%m%d%H%M)
  export VM_BUILD_NUMBER
fi
VM_APPLE_TEAM_ID=$team
[[ -z "$EXPO_PUBLIC_GOOGLE_IOS_ID" || "$EXPO_PUBLIC_GOOGLE_IOS_ID" =~ ^[0-9A-Za-z-]+\.apps\.googleusercontent\.com$ ]] || stop "EXPO_PUBLIC_GOOGLE_IOS_ID .apps.googleusercontent.com ile bitmeli."
[[ "$VM_BUNDLE_ID" =~ ^[0-9A-Za-z.-]+$ ]] || stop "VM_BUNDLE_ID geçersiz."
# A free Apple ID cannot sign Sign in with Apple.
[ "$team_kind" != free ] || VM_PAID_TEAM=0
VM_PAID_TEAM=${VM_PAID_TEAM:-1}
apple=1
[ "$VM_PAID_TEAM" != 0 ] || apple=
export EXPO_PUBLIC_API_URL EXPO_PUBLIC_GOOGLE_IOS_ID VM_APPLE_TEAM_ID VM_BUNDLE_ID VM_PAID_TEAM EXPO_PUBLIC_APPLE_SIGNIN=$apple
if [ -n "$EXPO_PUBLIC_API_URL" ]; then
  echo "Sunucu: $EXPO_PUBLIC_API_URL"
  curl -fsS -m 15 -o /dev/null "$EXPO_PUBLIC_API_URL/healthz" ||
    echo "Uyarı: sunucu şu an yanıt vermiyor. Uygulama yine de kurulacak, sunucu açılınca çalışır."
  curl -fsS -m 15 -o /dev/null "$EXPO_PUBLIC_API_URL/v1/public/products?q=nginx" ||
    echo "Uyarı: sunucudaki VulneMobil AnyAny bağlantısını desteklemiyor ya da yanıt vermiyor. Sunucu güncellenmeli."
elif [ "$mode" = mock ]; then
  echo "Sunucu: yok. Bu kurulum yalnız örnek veri gösterir."
else
  echo "Sunucu adresi ayarlanmamış ($root/.env içinde VM_SERVER_URL yok). Uygulama Mac'teki deneme sunucusunun adresini soracak."
fi
echo "1/4 Bağımlılıklar kuruluyor"
npm ci --no-audit --no-fund
echo "2/4 Xcode projesi oluşturuluyor"
# --clean regenerates ios/, which is generated and git-ignored. Prebuild also
# adds run scripts to package.json, so that file is put back afterwards.
saved=$(mktemp)
cp package.json "$saved"
trap 'cp "$saved" package.json' EXIT
npx expo prebuild --clean --platform ios --no-install
cp "$saved" package.json
# Release embeds the JavaScript, so the app also works without the cable.
scheme=ios/VulneMobil.xcodeproj/xcshareddata/xcschemes/VulneMobil.xcscheme
/usr/bin/sed -i '' '/<LaunchAction/,/>/s/"Debug"/"Release"/' "$scheme"
echo "3/4 iOS kitaplıkları indiriliyor"
(cd ios && pod install)
# Xcode does not see this shell's environment, so the bundle step reads it here.
cat > ios/.xcode.env.local <<ENV
export NODE_BINARY="$(command -v node)"
export EXPO_PUBLIC_TRIAL=$trial
export EXPO_PUBLIC_MODE=$mode
export EXPO_PUBLIC_APPLE_SIGNIN=$apple
export EXPO_PUBLIC_API_URL=$EXPO_PUBLIC_API_URL
export EXPO_PUBLIC_GOOGLE_IOS_ID=$EXPO_PUBLIC_GOOGLE_IOS_ID
# Metro caches inlined EXPO_PUBLIC values, so switching modes needs a reset.
export EXTRA_PACKAGER_ARGS=--reset-cache
ENV
echo
echo "Uygulama kimliği: $VM_BUNDLE_ID. Apple ekibi: $VM_APPLE_TEAM_ID."
echo "Apple ile giriş: $([ -n "$apple" ] && echo açık || echo kapalı). Google ile giriş: $([ -n "$EXPO_PUBLIC_GOOGLE_IOS_ID" ] && echo açık || echo "kapalı, istemci kimliği girilmedi")."
if [ "$action" = upload ]; then
  . "$root/scripts/store.sh"
  exit
fi
if [ "$action" = simulator ]; then
  echo "4/4 Simülatör için derleniyor. İlk sefer uzun sürer."
  build="$HOME/Library/Caches/VulneMobil/simulator"
  log="$HOME/Library/Caches/VulneMobil/simulator.log"
  mkdir -p "$build"
  xcodebuild -workspace ios/VulneMobil.xcworkspace -scheme VulneMobil -configuration Release -sdk iphonesimulator \
    -destination "id=$sim" -derivedDataPath "$build" -quiet \
    CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO ONLY_ACTIVE_ARCH=YES build >"$log" 2>&1 || {
    grep -E "error:" "$log" | sort -u | head -15 >&2 || true
    stop "Derleme tamamlanmadı. Yukarıdaki satırları Claude'a gönder.
Tam kayıt: $log"
  }
  xcrun simctl install "$sim" "$build/Build/Products/Release-iphonesimulator/VulneMobil.app"
  xcrun simctl launch "$sim" "$VM_BUNDLE_ID" >/dev/null
  echo "✓ VulneMobil simülatöre kuruldu: $sim_name. AnyAny'yi de aynı simülatöre kur."
  [ -z "$real" ] || echo "Mac'te VulneMobil menüsünden Deneme > iPhone erişimi'ni aç. Uygulamaya 127.0.0.1 adresini ve görünen kodu yaz."
  echo "AnyAny olmadan denemek için:"
  echo "  xcrun simctl openurl booted 'vulnemobil://incele?v=1&urun=nginx&surum=1.18.0&kaynak=anyany'"
  exit
fi
if [ "$action" != install ]; then
  echo "✓ Hazır. Xcode'da: Signing & Capabilities > Team seç, üstten iPhone'unu seç, ▶ düğmesine bas."
  [ "$action" != open ] || open ios/VulneMobil.xcworkspace
  exit
fi

echo "4/4 Derleniyor ve telefona yükleniyor. İlk sefer uzun sürer. macOS anahtar için sorarsa Her Zaman İzin Ver'i seç."
# Kept outside ios/, which is regenerated, so that later builds are faster.
build="$HOME/Library/Caches/VulneMobil/iphone"
log="$HOME/Library/Caches/VulneMobil/iphone.log"
mkdir -p "$build"
(while sleep 20; do printf .; done) &
dots=$!
built=1
xcodebuild -workspace ios/VulneMobil.xcworkspace -scheme VulneMobil -configuration Release \
  -destination "id=$phone" -destination-timeout 120 -derivedDataPath "$build" -quiet \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration build >"$log" 2>&1 || built=
kill "$dots" 2>/dev/null || true
wait "$dots" 2>/dev/null || true
echo
if [ -z "$built" ]; then
  if [ -n "$apple" ] && grep -qi "personal development team" "$log"; then
    if [ -n "$team_next" ]; then
      echo "Bu Apple ekibi ücretsiz. Diğer ekip deneniyor: $team_next"
      VM_APPLE_TEAM_ID=$team_next exec "$root/scripts/iphone.sh" "$@"
    fi
    echo "Bu Apple ekibi ücretsiz. Apple ile giriş düğmesi olmadan yeniden deneniyor."
    VM_PAID_TEAM=0 exec "$root/scripts/iphone.sh" "$@"
  fi
  grep -E "error:|errSec" "$log" | sort -u | head -15 >&2 || true
  hint="Yukarıdaki satırları Claude'a gönder."
  if grep -qiE "No Accounts?|Unable to log in|session has expired" "$log"; then
    hint="Xcode > Settings > Accounts içinde Apple hesabınla yeniden giriş yap, sonra betiği çalıştır."
  elif grep -qiE "agreement" "$log"; then
    hint="https://developer.apple.com/account adresinde bekleyen sözleşmeyi onayla, sonra betiği çalıştır."
  elif grep -qiE "errSecInternalComponent|User interaction is not allowed" "$log"; then
    hint="macOS imza anahtarına izin vermedi. Betiği yeniden çalıştır, sorulunca Mac parolanı yazıp Her Zaman İzin Ver'i seç."
  elif grep -qiE "is not installed" "$log"; then
    hint="Xcode > Settings > Components bölümünden iOS'u indir, sonra betiği çalıştır."
  elif grep -qiE "cannot be registered" "$log"; then
    hint="Uygulama kimliği bu ekipte kullanılamıyor. Şunu çalıştır: echo 'VM_BUNDLE_ID=com.adin.vulnemobil' >> \"$root/.env\" sonra betiği yeniden çalıştır."
  fi
  stop "Derleme tamamlanmadı. $hint
Tam kayıt: $log"
fi
app="$build/Build/Products/Release-iphoneos/VulneMobil.app"
xcrun devicectl device install app --device "$phone" "$app" >"$log" 2>&1 || {
  tail -15 "$log" >&2
  stop "Uygulama telefona yüklenemedi. Telefonun kilidini aç, kabloyu kontrol et ve betiği yeniden çalıştır."
}
echo "✓ VulneMobil telefona kuruldu: $phone_name"
xcrun devicectl device process launch --terminate-existing --device "$phone" "$VM_BUNDLE_ID" >/dev/null 2>&1 ||
  echo "Uygulamayı telefondan aç. Güvenilmeyen Geliştirici derse: Ayarlar > Genel > VPN ve Aygıt Yönetimi, Apple hesabına dokun ve güven."
if [ "$mode" = api ] && [ -z "$EXPO_PUBLIC_API_URL" ]; then
  echo "Bağlanmak için Mac'te VulneMobil menüsünden Deneme > iPhone erişimi'ni aç. Görünen adresi ve kodu telefona yaz. İki cihaz aynı Wi-Fi ağında olsun."
fi
