#!/usr/bin/env bash
set -euo pipefail
umask 077
pgbin=/usr/pgsql-18/bin
out="$HOME/smartaccess-backup-$(date -u +%Y%m%dT%H%M%SZ)"
scratch=$(mktemp -d)
cleanup() {
  "$pgbin/pg_ctl" -D "$scratch/data" -m fast stop >/dev/null 2>&1 || true
  # Keep the isolated cluster so the restore can be inspected without touching the original.
  printf 'Entorno de restauracion: %s\n' "$scratch"
}
trap cleanup EXIT
mkdir "$out"
"$pgbin/pg_dump" -h 127.0.0.1 -U pablo -W --schema-only --schema=public   --file="$out/schema.sql" smartaccess_pablo
"$pgbin/pg_dump" -h 127.0.0.1 -U pablo -W --format=custom   --file="$out/smartaccess_pablo.dump" smartaccess_pablo
"$pgbin/pg_restore" --list "$out/smartaccess_pablo.dump" > "$out/archive.list"
(cd "$out"; sha256sum schema.sql smartaccess_pablo.dump > SHA256SUMS; sha256sum -c SHA256SUMS)
"$pgbin/initdb" -D "$scratch/data" -A trust --no-instructions >/dev/null
"$pgbin/pg_ctl" -D "$scratch/data" -l "$scratch/postgres.log" -o "-c listen_addresses='' -c unix_socket_directories=$scratch" -w start
"$pgbin/createdb" -h "$scratch" smartaccess_restore
"$pgbin/pg_restore" -h "$scratch" --no-owner --no-acl --single-transaction   --dbname=smartaccess_restore "$out/smartaccess_pablo.dump"
"$pgbin/psql" -X -h "$scratch" -d smartaccess_restore -Atc   "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename" > "$out/restored-tables.txt"
printf 'Respaldo y restauracion verificados: %s\n' "$out"
