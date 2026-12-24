#!/bin/bash
# Daily backup of the VulneMobil database on the server.
#
#   ./backup.sh --install   copies itself to /usr/local/sbin and starts a daily systemd timer
#   ./backup.sh             makes one backup now, then deletes those older than 7 days
#   ./backup.sh --check     restores the newest backup into a throwaway database and counts it
#
# The live database is only read. Other apps on the server are not touched, and the dump runs
# inside the limits of the database container with the lowest priority.
# Back to a backup: backend/README.md
set -euo pipefail
umask 077
dir=${VM_BACKUP_DIR:-/opt/vulnemobil-backup}
db=vulnemobil-db-1
trial=vulnemobil-backup-check
counts="SELECT (SELECT count(*) FROM cves) || ' CVE, ' || (SELECT count(*) FROM products) || ' products, ' || (SELECT count(*) FROM users) || ' accounts'"

case "${1:-}" in
  --install)
    mkdir -p "$dir"
    install -m 700 "$0" /usr/local/sbin/vulnemobil-backup
    umask 022
    cat >/etc/systemd/system/vulnemobil-backup.service <<'UNIT'
[Unit]
Description=Backup of the VulneMobil database
After=docker.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/vulnemobil-backup
Nice=19
IOSchedulingClass=idle
TimeoutStartSec=30min
UNIT
    cat >/etc/systemd/system/vulnemobil-backup.timer <<'UNIT'
[Unit]
Description=Daily backup of the VulneMobil database

[Timer]
OnCalendar=*-*-* 02:55:00
Persistent=true

[Install]
WantedBy=timers.target
UNIT
    systemctl daemon-reload
    systemctl enable --now vulnemobil-backup.timer
    systemctl list-timers vulnemobil-backup.timer --no-pager
    ;;
  "")
    mkdir -p "$dir"
    free=$(df -Pm "$dir" | awk 'NR==2 {print $4}')
    [ "$free" -ge 5000 ] || { echo "Only $free MB free. No backup made." >&2; exit 1; }
    file=$dir/vm-$(date -u +%Y%m%d-%H%M%S).dump
    trap 'rm -f "$file.part"' EXIT
    docker exec "$db" nice -n 19 pg_dump -U vm -Fc -Z1 vm >"$file.part"
    # The list of contents is readable only when the header and the directory are intact.
    tables=$(docker exec -i "$db" pg_restore -l <"$file.part" | grep -c 'TABLE DATA')
    [ "$tables" -gt 0 ]
    mv "$file.part" "$file"
    # Only after a good backup. At 6.5 days a daily run keeps seven files.
    find "$dir" -maxdepth 1 -name 'vm-*.dump' -mmin +9360 -delete
    echo "$file: $(du -h "$file" | cut -f1), $tables tables, $(find "$dir" -maxdepth 1 -name 'vm-*.dump' | wc -l | tr -d ' ') backups kept"
    ;;
  --check)
    file=$(find "$dir" -maxdepth 1 -name 'vm-*.dump' | sort | tail -1)
    [ -n "$file" ] || { echo "No backup in $dir" >&2; exit 1; }
    trap 'docker rm -fv "$trial" >/dev/null 2>&1 || true' EXIT
    # No network, so nothing reaches the copy. Its data goes away with the container.
    docker run -d --name "$trial" --network none --memory 512m --cpus 0.5 --cpu-shares 64 \
      -e POSTGRES_USER=vm -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 -c fsync=off >/dev/null
    for _ in $(seq 60); do
      # Over TCP, because the first start of the image listens only on the socket.
      docker exec "$trial" pg_isready -q -h 127.0.0.1 -U vm && break
      sleep 1
    done
    docker exec -i "$trial" pg_restore -U vm -d vm --no-owner --exit-on-error <"$file"
    echo "$file"
    echo "  backup: $(docker exec "$trial" psql -U vm -d vm -Atc "$counts")"
    echo "  live:   $(docker exec "$db" psql -U vm -d vm -Atc "$counts")"
    ;;
  *) echo "Usage: backup.sh [--install | --check]" >&2; exit 2 ;;
esac
