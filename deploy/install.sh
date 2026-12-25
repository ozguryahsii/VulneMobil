#!/bin/bash
# Installs VulneMobil on a Linux server that it shares with other apps.
#
#   ./install.sh                          only looks and reports, changes nothing
#   ./install.sh --install HOST           installs, for example --install api.example.com
#   ./install.sh --apple KEY TEAM < p8    installed before: updates it and turns on notifications
#                                         with this Apple key. scripts/server-key.sh calls it
#
# What --install does:
#   1. runs the same checks and stops if one fails
#   2. writes deploy/server.env with a random database password, readable by root only
#   3. builds and starts the containers of compose.yaml, with their memory and CPU limits
#   4. if nothing uses port 443, starts Caddy, which gets the HTTPS certificate
# It never installs packages, changes the firewall, or touches other apps or web servers.
# Remove it again, with its data: docker compose --env-file server.env --profile https down -v
set -euo pipefail
cd "$(dirname "$0")"
port=8787
fail=0
ok() { echo "  ✓ $*"; }
bad() { echo "  ✗ $*"; fail=1; }
info() { echo "  · $*"; }
have() { command -v "$1" >/dev/null 2>&1; }
# Replaces a line of server.env or adds it. The values below hold no character special to sed.
put() {
  if grep -q "^$1=" server.env; then sed -i "s|^$1=.*|$1=$2|" server.env; else echo "$1=$2" >>server.env; fi
}
compose() { docker compose --env-file server.env "$@"; }
# Port -> the program that listens on it, empty when the port is free.
holder() { ss -Hltnp "sport = :$1" 2>/dev/null | sed -nE 's/.*users:\(\("([^"]+)".*/\1/p' | sort -u | tr '\n' ' '; }
busy() { [ -n "$(ss -Hltn "sport = :$1")" ]; }

install=
host=
key=
case "${1:-}" in
  "") ;;
  --install)
    install=1
    host=${2:-}
    [[ "$host" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { echo "Kullanım: ./install.sh --install alan.adi.com"; exit 2; }
    ;;
  --apple)
    [[ "${2:-}" =~ ^[A-Z0-9]{10}$ && "${3:-}" =~ ^[A-Z0-9]{10}$ ]] || { echo "Kullanım: ./install.sh --apple ANAHTAR_KIMLIGI EKIP_KIMLIGI < AuthKey.p8"; exit 2; }
    [ -f server.env ] || { echo "Önce --install ile kur."; exit 1; }
    install=1
    host=$(sed -n 's/^VM_HOST=//p' server.env)
    key=$(head -c 2000)
    [[ "$key" == "-----BEGIN PRIVATE KEY-----"*"-----END PRIVATE KEY-----" ]] || { echo "Gelen dosya bir Apple anahtarı (.p8) değil. Hiçbir şey değiştirilmedi."; exit 1; }
    ;;
  *) echo "Kullanım: ./install.sh [--install alan.adi.com]"; exit 2 ;;
esac

echo "Sunucu"
info "$(. /etc/os-release; echo "$PRETTY_NAME"), $(uname -m), $(nproc) çekirdek, yük $(cut -d' ' -f1-3 /proc/loadavg)"
mem=$(awk '/^MemAvailable/ {print int($2/1024)}' /proc/meminfo)
if [ "$mem" -ge 1000 ]; then ok "Boş bellek: $mem MB"; else bad "Boş bellek $mem MB, en az 1000 MB gerekli"; fi
have ss || bad "ss komutu yok (iproute2 paketi)"

echo "Docker"
running=
if ! have docker; then
  bad "Docker kurulu değil"
elif ! docker info >/dev/null 2>&1; then
  bad "Docker çalışmıyor veya bu kullanıcının yetkisi yok"
elif ! docker compose version >/dev/null 2>&1; then
  bad "Docker Compose eklentisi yok"
else
  ok "Docker $(docker version --format '{{.Server.Version}}'), Compose $(docker compose version --short)"
  root=$(docker info --format '{{.DockerRootDir}}')
  disk=$(df -Pm "$root" | awk 'NR==2 {print $4}')
  if [ "$disk" -ge 8000 ]; then ok "Boş disk: $((disk / 1024)) GB"; else bad "Boş disk $disk MB, en az 8000 MB gerekli"; fi
  running=$(docker ps -q --filter label=com.docker.compose.project=vulnemobil)
  echo "Çalışan diğer containerlar"
  docker ps --format '{{.Names}} ({{.Image}}) {{.Ports}}' | grep -v '^vulnemobil-' | sed 's/^/  · /' || info "yok"
fi

echo "Portlar"
web=caddy
if [ -n "$running" ]; then
  ok "VulneMobil zaten kurulu, güncellenecek"
  [ -n "$(docker ps -q --filter name='^vulnemobil-web-1$')" ] || web=
else
  if busy $port; then bad "$port portunu kullanan: $(holder $port)"; else ok "$port boş"; fi
  if busy 443; then web=; info "443 portunu kullanan: $(holder 443)"; else ok "443 boş"; fi
fi
if have ufw; then info "ufw: $(ufw status 2>/dev/null | head -1)"; fi

if [ -n "$host" ]; then
  echo "Alan adı"
  ip=$(getent ahostsv4 "$host" | awk '{print $1; exit}' || true)
  if [ -z "$ip" ]; then
    bad "$host için DNS kaydı yok"
  elif ip -4 -o addr 2>/dev/null | grep -qF " $ip/"; then
    ok "$host bu sunucuyu gösteriyor"
  else
    info "$host şu adresi gösteriyor: $ip. Sunucunun kendi adresi değilse sertifika alınamaz"
  fi
fi

echo
if [ "$fail" = 1 ]; then echo "Eksikler var. Hiçbir şey değiştirilmedi."; exit 1; fi
if [ -z "$install" ]; then echo "Hazır. Hiçbir şey değiştirilmedi."; exit; fi

umask 077
mkdir -p secrets
if [ ! -f server.env ]; then
  sed -e "s|^VM_PUBLIC_ORIGIN=.*|VM_PUBLIC_ORIGIN=https://$host|" \
    -e "s|^VM_HOST=.*|VM_HOST=$host|" \
    -e "s|^VM_DB_PASSWORD=.*|VM_DB_PASSWORD=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')|" \
    server.env.example > server.env
  echo "server.env yazıldı."
elif ! grep -qx "VM_HOST=$host" server.env; then
  echo "server.env başka bir alan adıyla kurulmuş. Değiştirmedim."
  exit 1
fi

if [ -n "$key" ]; then
  # The server runs as user 10001 of the image. Only that user may read the key.
  printf '%s\n' "$key" >secrets/apple.p8.new
  chown 10001 secrets secrets/apple.p8.new
  chmod 400 secrets/apple.p8.new
  mv -f secrets/apple.p8.new secrets/apple.p8
  # The store version and the trial of scripts/iphone.sh.
  put VM_APPLE_AUDIENCES com.vulnemobil.app,com.vulnemobil.deneme
  put VM_APNS_TOPIC com.vulnemobil.app
  for name in APPLE APNS; do
    put VM_${name}_TEAM_ID "$3"
    put VM_${name}_KEY_ID "$2"
    put VM_${name}_KEY_FILE /run/secrets/apple.p8
  done
  put VM_PUSH apns
fi

echo "Derleniyor ve başlatılıyor"
# One image serves three services. Building it once avoids a race between them.
compose build -q migrate
compose ${web:+--profile https} up -d --quiet-pull
for _ in $(seq 60); do
  up=$(compose exec -T api python -c "import urllib.request as u; print(u.urlopen('http://127.0.0.1:8787/healthz', timeout=3).status)" </dev/null 2>/dev/null || true)
  [ "$up" = 200 ] && break
  sleep 2
done
compose ps --format '  {{.Name}}: {{.Status}}'
[ "$up" = 200 ] || { echo "Sunucu yanıt vermiyor. Şunun çıktısını gönder: docker logs vulnemobil-api-1 --tail 50"; exit 1; }
if [ -n "$key" ]; then
  echo "Apple anahtarı deneniyor"
  compose exec -T worker python -m vm.cli check-apple </dev/null || { echo "Anahtar Apple ile doğrulanamadı. Yukarıdaki satırları gönder."; exit 1; }
  echo "✓ Apple anahtarı çalışıyor, bildirimler açık"
fi
echo "✓ VulneMobil çalışıyor, yalnız bu sunucudan erişiliyor: 127.0.0.1:$port"

if [ -z "$web" ]; then
  echo "443 portunu başka bir web sunucusu kullanıyor. Ona dokunmadım. HTTPS ayarını onun üzerinde yapacağız."
  exit
fi
for _ in $(seq 30); do
  if curl -fsS -m 5 "https://$host/healthz" >/dev/null 2>&1; then
    echo "✓ https://$host açık"
    exit
  fi
  sleep 2
done
echo "https://$host henüz yanıt vermiyor. 443 portu dışarıya açık mı? Şunun çıktısını gönder: docker logs vulnemobil-web-1 --tail 30"
exit 1
