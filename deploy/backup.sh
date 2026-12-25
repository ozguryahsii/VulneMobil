#!/bin/bash
# Daily backup of what users entered in VulneMobil: accounts, installations, plans, settings, alerts.
# The vulnerability records are left out, because the server downloads them again by itself.
#
#   ./backup.sh --install        copies itself to /usr/local/sbin and starts a daily systemd timer
#   ./backup.sh                  makes one backup now, then deletes those older than 7 days
#   ./backup.sh --check          restores the newest backup into a throwaway database and counts it
#   ./backup.sh --restore FILE   replaces the account data of the live database with the backup
#   ./backup.sh --restore FILE --drop-missing
#                                the same, without entries whose product or CVE no longer exists
#
# Other apps on the server are not touched, and the dump runs inside the limits of the database
# container with the lowest priority. Back to a backup: backend/README.md
set -euo pipefail
umask 077
dir=${VM_BACKUP_DIR:-/opt/vulnemobil-backup}
db=vulnemobil-db-1
apps="vulnemobil-api-1 vulnemobil-worker-1"
trial=vulnemobil-backup-check
# Everything not named here is backed up, so a new table is never missed.
skip="schema_migrations vendors products cves coverage cve_history cve_changes sources kev epss retries releases"

dump() { # file
  local options="" table
  for table in $skip; do options+=" -T public.$table"; done
  trap 'rm -f "$file.part" "$file.sql"' EXIT
  # shellcheck disable=SC2086
  docker exec "$db" nice -n 19 pg_dump -U vm -Fc -a --no-unlogged-table-data $options vm >"$1.part"
  tables "$1.part" | grep -x users >/dev/null
  mv "$1.part" "$1"
}
tables() { docker exec -i "$db" pg_restore -l <"$1" | awk '$4 == "TABLE" && $5 == "DATA" {print $7}'; }
# Writes the SQL that empties the tables of the backup and fills them again. The foreign keys are
# off while it runs, so missing records have to be looked for afterwards. It goes through a file,
# because psql would commit half of it if a pipe broke.
script() { # backup, SQL file
  local names
  names=$(tables "$1" | sed 's/^/public./' | paste -sd, -)
  echo "TRUNCATE $names;" >"$2"
  docker exec -i "$db" pg_restore -a --disable-triggers -f - <"$1" >>"$2"
}
counts() { # container, tables
  local table
  for table in $2; do echo "SELECT '$table ' || count(*) FROM public.$table;"; done |
    docker exec -i "$1" psql -U vm -d vm -qAt -v ON_ERROR_STOP=1
}

case "${1:-}" in
  --install)
    mkdir -p "$dir"
    install -m 700 "$0" /usr/local/sbin/vulnemobil-backup
    umask 022
    cat >/etc/systemd/system/vulnemobil-backup.service <<'UNIT'
[Unit]
Description=Backup of the VulneMobil accounts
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
Description=Daily backup of the VulneMobil accounts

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
    [ "$free" -ge 500 ] || { echo "Only $free MB free. No backup made." >&2; exit 1; }
    file=$dir/accounts-$(date -u +%Y%m%d-%H%M%S).dump
    dump "$file"
    # Only after a good backup. At 6.5 days a daily run keeps seven files. The vm- files are
    # from before 25 December 2026, when a backup held the whole database.
    find "$dir" -maxdepth 1 \( -name 'accounts-*.dump' -o -name 'vm-*.dump' \) -mmin +9360 -delete
    echo "$file: $(du -h "$file" | cut -f1), $(tables "$file" | wc -l | tr -d ' ') tables, $(find "$dir" -maxdepth 1 -name 'accounts-*.dump' | wc -l | tr -d ' ') backups kept"
    ;;
  --check)
    file=$(find "$dir" -maxdepth 1 -name 'accounts-*.dump' | sort | tail -1)
    [ -n "$file" ] || { echo "No backup in $dir" >&2; exit 1; }
    trap 'rm -f "$file.sql"; docker rm -fv "$trial" >/dev/null 2>&1 || true' EXIT
    script "$file" "$file.sql"
    # No network, so nothing reaches the copy. Its data goes away with the container.
    docker run -d --name "$trial" --network none --memory 512m --cpus 0.5 --cpu-shares 64 \
      -e POSTGRES_USER=vm -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 -c fsync=off >/dev/null
    for _ in $(seq 60); do
      # Over TCP, because the first start of the image listens only on the socket.
      docker exec "$trial" pg_isready -q -h 127.0.0.1 -U vm && break
      sleep 1
    done
    docker exec "$db" pg_dump -U vm -s vm | docker exec -i "$trial" psql -U vm -d vm -q -v ON_ERROR_STOP=1 >/dev/null
    docker exec -i "$trial" psql -U vm -d vm -q1 -v ON_ERROR_STOP=1 <"$file.sql" >/dev/null
    names=$(tables "$file")
    echo "$file"
    echo "table, rows in the backup, rows in the live database now"
    paste -d' ' <(counts "$trial" "$names") <(counts "$db" "$names" | cut -d' ' -f2) | sed 's/^/  /'
    ;;
  --restore)
    file=${2:-}
    [ -f "$file" ] || { echo "Usage: backup.sh --restore FILE [--drop-missing]" >&2; exit 2; }
    case "$file" in *accounts-*) ;; *) echo "Not a backup of the accounts: $file" >&2; exit 2 ;; esac
    drop=false
    [ "${3:-}" != --drop-missing ] || drop=true
    old=$file
    file=$dir/accounts-$(date -u +%Y%m%d-%H%M%S)-before-restore.dump
    # shellcheck disable=SC2086
    trap 'rm -f "$file.sql"; docker start $apps >/dev/null' EXIT
    # shellcheck disable=SC2086
    docker stop $apps >/dev/null
    (dump "$file")
    echo "The present state is in $file"
    # One transaction: either all of the backup is there afterwards or nothing has changed.
    script "$old" "$file.sql"
    cat >>"$file.sql" <<SQL
DO \$\$
DECLARE link record; missing bigint; total bigint := 0;
BEGIN
  FOR link IN
    SELECT c.conrelid::regclass AS source, a.attname AS col, c.confrelid::regclass AS target, b.attname AS key
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.confrelid IN ('public.products'::regclass, 'public.cves'::regclass)
      AND c.conrelid NOT IN (SELECT ('public.' || name)::regclass FROM unnest(string_to_array('$skip', ' ')) AS name)
  LOOP
    IF $drop THEN
      EXECUTE format('DELETE FROM %s s WHERE NOT EXISTS (SELECT FROM %s t WHERE t.%I = s.%I)',
        link.source, link.target, link.key, link.col);
      GET DIAGNOSTICS missing = ROW_COUNT;
    ELSE
      EXECUTE format('SELECT count(*) FROM %s s WHERE NOT EXISTS (SELECT FROM %s t WHERE t.%I = s.%I)',
        link.source, link.target, link.key, link.col) INTO missing;
    END IF;
    IF missing > 0 THEN RAISE WARNING '%: % without a record in %', link.source, missing, link.target; END IF;
    total := total + missing;
  END LOOP;
  IF total > 0 AND NOT $drop THEN
    RAISE EXCEPTION 'Nothing restored. Wait until the vulnerability records are loaded, or use --drop-missing.';
  END IF;
END \$\$;
SQL
    docker exec -i "$db" psql -U vm -d vm -q1 -v ON_ERROR_STOP=1 <"$file.sql" >/dev/null
    echo "Restored $old"
    ;;
  *) echo "Usage: backup.sh [--install | --check | --restore FILE [--drop-missing]]" >&2; exit 2 ;;
esac
