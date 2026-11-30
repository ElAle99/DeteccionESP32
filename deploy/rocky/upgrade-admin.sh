#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID -eq 0 && ${SUDO_USER:-} == Administrador ]]
archive=${1:?Uso: sudo bash smartaccess-upgrade-admin.sh /ruta/al-paquete.tar.gz}
[[ -f "$archive" ]]
systemctl is-active --quiet smartaccess
pg=/usr/pgsql-18/bin
service_user=smartaccess_rocky
release=$(mktemp -d /opt/smartaccess-release.XXXXXXXX)
backup=$(mktemp -d /var/backups/smartaccess.XXXXXXXX)
scratch=$(mktemp -d /var/tmp/smartaccess-restore.XXXXXXXX)
chown "$service_user:$service_user" "$scratch"
previous=
restore_running=false
rollback() {
  local code=$?
  if $restore_running; then
    runuser -u "$service_user" -- "$pg/pg_ctl" -D "$scratch/data" -m fast stop >/dev/null 2>&1 || true
  fi
  if (( code != 0 )) && [[ -n "$previous" && -d "$previous" ]]; then
    systemctl stop smartaccess || true
    if [[ -e /opt/smartaccess ]]; then mv -T /opt/smartaccess "$release.failed"; fi
    mv -T "$previous" /opt/smartaccess
    systemctl start smartaccess || true
  fi
  printf 'Respaldo: %s\n' "$backup"
  exit "$code"
}
trap rollback EXIT
tar --no-same-owner -xzf "$archive" -C "$release"
[[ -s "$release/web/dist/index.html" && -s "$release/deploy/rocky/admin.sql" ]]
chmod 0755 "$release"
chmod -R a+rX "$release"
(cd "$release"; npm ci --omit=dev --workspace backend --no-audit --no-fund)
runuser -u postgres -- "$pg/pg_dump" -w -Fc smartaccess_pablo > "$backup/smartaccess_pablo.dump"
(cd "$backup"; sha256sum smartaccess_pablo.dump > SHA256SUMS; sha256sum -c SHA256SUMS)
runuser -u "$service_user" -- "$pg/initdb" -D "$scratch/data" -A trust >/dev/null
runuser -u "$service_user" -- "$pg/pg_ctl" -D "$scratch/data" -l "$scratch/postgres.log" \
  -o "-c listen_addresses='' -c unix_socket_directories=$scratch" -w start >/dev/null
restore_running=true
runuser -u "$service_user" -- "$pg/createdb" -h "$scratch" smartaccess_restore
runuser -u "$service_user" -- "$pg/pg_restore" -h "$scratch" --single-transaction --no-owner --no-acl \
  -d smartaccess_restore < "$backup/smartaccess_pablo.dump"
runuser -u "$service_user" -- "$pg/psql" -h "$scratch" -X -v ON_ERROR_STOP=1 -d smartaccess_restore < "$release/deploy/rocky/admin.sql"
(cd "$release"; runuser -u "$service_user" -- node deploy/rocky/validate-compat.mjs "$scratch" --admin)
runuser -u "$service_user" -- "$pg/pg_ctl" -D "$scratch/data" -m fast -w stop >/dev/null
restore_running=false

runuser -u postgres -- "$pg/psql" -X -v ON_ERROR_STOP=1 -d smartaccess_pablo < "$release/deploy/rocky/admin.sql"
runuser -u postgres -- "$pg/psql" -X -v ON_ERROR_STOP=1 -d smartaccess_pablo <<'SQL'
BEGIN;
GRANT INSERT ON public.ubicaciones,public.accesos,public.dispositivos,public.usuarios,public.permisos TO smartaccess_rocky;
GRANT UPDATE (nombre,descripcion,capacidad_maxima,activa,smartaccess_demo) ON public.ubicaciones TO smartaccess_rocky;
GRANT UPDATE (nombre,ubicacion_id,activo) ON public.accesos TO smartaccess_rocky;
GRANT UPDATE (nombre,modelo,modelo_camera,acceso_id,estado) ON public.dispositivos TO smartaccess_rocky;
GRANT UPDATE (nombre,correo,rol_id,activo,password_hash) ON public.usuarios TO smartaccess_rocky;
GRANT UPDATE (puede_ver,puede_crear,puede_editar) ON public.permisos TO smartaccess_rocky;
GRANT USAGE ON SEQUENCE public.ubicaciones_id_seq,public.accesos_id_seq,public.dispositivos_id_seq,
 public.usuarios_id_seq,public.permisos_id_seq TO smartaccess_rocky;
COMMIT;
SQL
# Keep the previous application release intact for rollback. The database changes are additive.
chown -R root:root "$release"
restorecon -RF "$release"
systemctl stop smartaccess
previous="/opt/smartaccess-previous.$(date -u +%Y%m%dT%H%M%SZ)"
mv -T /opt/smartaccess "$previous"
mv -T "$release" /opt/smartaccess
restorecon -RF /opt/smartaccess
systemctl start smartaccess
for attempt in {1..15}; do curl -fsS --max-time 2 http://172.16.1.203:3001/api/salud && break; sleep 1; done
curl -fsS --max-time 3 http://172.16.1.203:3001/api/salud
systemctl is-enabled smartaccess
systemctl is-active smartaccess
getenforce
previous=
runuser -u "$service_user" -- "$pg/psql" -X -w -d smartaccess_pablo -c "
 SELECT d.codigo, d.ultima_conexion, count(e.id) AS cruces_vision
 FROM public.dispositivos d LEFT JOIN public.eventos_conteo e ON e.dispositivo_id=d.id AND e.origen='smartaccess_vision'
 WHERE d.codigo='CAM-PABLO-001' GROUP BY d.id;"
