# The last step of iphone.sh --store, which sources it: archives the prepared project and sends
# it to App Store Connect with the account in Xcode. It only uploads. Review and release
# are started by hand on the website.
log="$HOME/Library/Caches/VulneMobil/store.log"
work="$HOME/Library/Caches/VulneMobil/store"
archive="$work/VulneMobil.xcarchive"
mkdir -p "$work"
rm -rf "$archive" "$work/export"

# Runs a long command with dots. Its output goes to the log.
quietly() {
  local dots status=0
  (while sleep 20; do printf .; done) &
  dots=$!
  "$@" >"$log" 2>&1 || status=$?
  kill "$dots" 2>/dev/null || true
  wait "$dots" 2>/dev/null || true
  echo
  return $status
}
store_failed() {
  grep -E "error:|errSec|Error Domain" "$log" | cut -c1-400 | sort -u | head -15 >&2 || true
  if grep -qiE "No Accounts?|Unable to log in|session has expired" "$log"; then
    echo "Xcode > Settings > Accounts içinde Apple hesabınla yeniden giriş yap." >&2
  elif grep -qi "agreement" "$log"; then
    echo "https://developer.apple.com/account ve https://appstoreconnect.apple.com/business adreslerinde bekleyen sözleşmeyi onayla." >&2
  elif grep -qiE "errSecInternalComponent|User interaction is not allowed" "$log"; then
    echo "macOS imza anahtarına izin vermedi. Sorulunca Mac parolanı yazıp Her Zaman İzin Ver'i seç." >&2
  elif grep -qiE "cannot be registered|not available" "$log"; then
    echo "$VM_BUNDLE_ID bu ekipte kullanılamıyor olabilir. Yukarıdaki satırları Claude'a gönder." >&2
  else
    echo "Yukarıdaki satırları Claude'a gönder." >&2
  fi
  echo "Tam kayıt: $log" >&2
}

echo "4/4 Mağaza sürümü derleniyor. İlk sefer uzun sürer. macOS anahtar için sorarsa Her Zaman İzin Ver'i seç."
quietly xcodebuild -workspace ios/VulneMobil.xcworkspace -scheme VulneMobil -configuration Release \
  -destination generic/platform=iOS -archivePath "$archive" -derivedDataPath "$work/build" -quiet \
  -allowProvisioningUpdates archive || {
  store_failed
  stop "Derleme tamamlanmadı."
}
cat >"$work/options.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$VM_APPLE_TEAM_ID</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
echo "✓ Derlendi. Uygulama kimliği $VM_BUNDLE_ID, yapı $VM_BUILD_NUMBER."
# The upload needs the app's entry on the website, and the entry needs the id that the archive
# step has just registered. So the first run waits here.
mark="$HOME/Library/Caches/VulneMobil/store-uploaded"
if [ "$(cat "$mark" 2>/dev/null)" != "$VM_BUNDLE_ID" ]; then
  echo
  echo "İlk yüklemeden önce App Store Connect'te uygulama kaydı gerekiyor:"
  echo "  https://appstoreconnect.apple.com/apps > + > New App"
  echo "  Platform iOS, ad VulneMobil, ana dil Turkish, Bundle ID $VM_BUNDLE_ID, SKU vulnemobil"
  read -r -p "Kaydı oluşturduysan Enter'a bas. " _ </dev/tty
fi
while true; do
  echo "App Store Connect'e yükleniyor"
  rm -rf "$work/export"
  if quietly xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$work/options.plist" \
    -exportPath "$work/export" -allowProvisioningUpdates; then
    break
  fi
  store_failed
  # The archive is ready, so a corrected account or entry does not cost another build.
  read -r -p "Düzelttiysen Enter'a bas, yükleme yeniden denensin. Çıkmak için Ctrl+C. " _ </dev/tty
done
printf %s "$VM_BUNDLE_ID" >"$mark"
echo "✓ Yüklendi. Apple 5-30 dakika işler, sonra App Store Connect > VulneMobil > TestFlight altında görünür."
echo "Hiçbir şey yayımlanmadı. İnceleme ve yayın o sayfadan elle başlatılır."
