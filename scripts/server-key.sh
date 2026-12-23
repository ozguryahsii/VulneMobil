#!/bin/bash
# Gives the Apple key (.p8) to the server in VM_SERVER_URL and updates that server. Run on a Mac.
#   scripts/server-key.sh ~/Downloads/AuthKey_ABCDE12345.p8
# The key goes through SSH only and is never written to this folder. SSH asks for the password.
set -euo pipefail
. "$(dirname "$0")/setup.sh"
file=${1:?Kullanım: scripts/server-key.sh ~/Downloads/AuthKey_XXXXXXXXXX.p8}
[ -f "$file" ] || stop "Dosya bulunamadı: $file"
[[ "$(basename "$file")" =~ ^AuthKey_([A-Z0-9]{10})\.p8$ ]] ||
  stop "Dosya adı Apple'dan indiği gibi kalmalı: AuthKey_XXXXXXXXXX.p8"
key=${BASH_REMATCH[1]}
grep -q "BEGIN PRIVATE KEY" "$file" || stop "Bu dosya bir Apple anahtarı değil."
name=$(setting VM_SERVER_URL)
name=${name#https://}
name=${name%%:*}
[ -n "$name" ] || stop "Sunucu adresi yok. Önce: ./scripts/ios-xcode.sh --phone --server https://sunucu.adresin"
find_team
[ -n "$team" ] && [ "$team_kind" != free ] || stop "Ücretli Apple ekibi bulunamadı. .env dosyasına VM_APPLE_TEAM_ID yaz."
# By address, because this Mac already knows the server's SSH identity under it.
address=$(dig +short "$name" A | grep -E '^[0-9.]+$' | tail -1)
[ -n "$address" ] || stop "$name için adres bulunamadı."
echo "Sunucu: $name ($address). Anahtar: $key. Apple ekibi: $team"
echo "Sunucu parolanı yalnız aşağıdaki SSH sorusuna yaz."
ssh "root@$address" "cd /opt/vulnemobil && git pull --ff-only </dev/null && deploy/install.sh --apple $key $team" <"$file"
