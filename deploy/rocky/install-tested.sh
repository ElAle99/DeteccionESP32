#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID -eq 0 && ${SUDO_USER:-} == Administrador ]]
home=$(getent passwd "$SUDO_USER" | cut -d: -f6)
stage=$(cat "$home/smartaccess-tested-release")
[[ $(realpath "$stage") == "$home"/smartaccess-candidate.* ]]
[[ -s "$stage/web/dist/index.html" && -d "$stage/node_modules" ]]
backup="$home/smartaccess-backup-20261130T174155Z"
(cd "$backup"; sha256sum -c SHA256SUMS)
[[ $(wc -l < "$backup/restored-tables.txt") -eq 16 ]]
pg=/usr/pgsql-18/bin/psql
systemctl is-active --quiet postgresql-18.service
systemctl is-active --quiet firewalld
! ss -H -lnt 'sport = :3001' | grep -q .
zone=$(firewall-cmd --get-zone-of-interface=wlo1)
[[ "$zone" != 'no zone' && -n "$zone" ]]
token=$(cat "$home/.smartaccess-vision-token")
[[ "$token" =~ ^[0-9a-fA-F]{64,128}$ ]]
[[ ! -e /opt/smartaccess && ! -e /etc/systemd/system/smartaccess.service ]]
runuser -u postgres -- "$pg" -X -v ON_ERROR_STOP=1 -d smartaccess_pablo -Atc  "SELECT CASE WHEN current_database()='smartaccess_pablo' AND (SELECT count(*) FROM pg_tables WHERE schemaname='public')=16 THEN 'ok' ELSE 'invalid' END" | grep -qx ok
prior=$(runuser -u postgres -- "$pg" -X -v ON_ERROR_STOP=1 -d smartaccess_pablo -Atc "
 SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public'
   AND table_name IN ('configuraciones_dispositivo','eventos_conteo') AND column_name='smartaccess')
   || '|' || EXISTS(SELECT 1 FROM public.auditoria WHERE entidad='smartaccess'
      AND operacion='despliegue' AND identificador_registro='CAM-PABLO-001')::text")
case "$prior" in
  '0|false') printf 'Preflight: sin columnas de compatibilidad ni despliegue previo.\n' ;;
  '1|false'|'2|false') printf 'Preflight: compatibilidad parcial o previa, sin activacion auditada.\n' ;;
  *) printf 'Preflight: ya existe una activacion auditada. Revisa el estado antes de volver a instalar.\n' >&2; exit 1 ;;
esac
runuser -u postgres -- "$pg" -X -v ON_ERROR_STOP=1 -d smartaccess_pablo < "$stage/deploy/rocky/compat.sql"
runuser -u postgres -- "$pg" -X -v ON_ERROR_STOP=1 -d smartaccess_pablo <<'SQL'
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='smartaccess_rocky') THEN
  CREATE ROLE smartaccess_rocky LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
END $$;
GRANT CONNECT ON DATABASE smartaccess_pablo TO smartaccess_rocky;
GRANT USAGE ON SCHEMA public TO smartaccess_rocky;
GRANT SELECT ON public.usuarios,public.roles,public.modulos,public.permisos,public.sesiones_usuario,public.ubicaciones,public.accesos,
 public.dispositivos,public.configuraciones_dispositivo,public.eventos_conteo,public.telemetria_dispositivo,public.alertas,public.auditoria
 TO smartaccess_rocky;
GRANT INSERT ON public.sesiones_usuario,public.intentos_login,public.eventos_conteo,public.telemetria_dispositivo,
 public.ajustes_aforo,public.auditoria,public.reportes,public.configuraciones_dispositivo TO smartaccess_rocky;
GRANT UPDATE (revocada) ON public.sesiones_usuario TO smartaccess_rocky;
GRANT UPDATE (ultima_conexion) ON public.dispositivos TO smartaccess_rocky;
GRANT UPDATE (smartaccess,actualizada_en) ON public.configuraciones_dispositivo TO smartaccess_rocky;
GRANT UPDATE (estado,atendida_en,atendida_por) ON public.alertas TO smartaccess_rocky;
GRANT USAGE ON SEQUENCE public.sesiones_usuario_id_seq,public.intentos_login_id_seq,public.eventos_conteo_id_seq,
 public.telemetria_dispositivo_id_seq,public.ajustes_aforo_id_seq,public.auditoria_id_seq,public.reportes_id_seq,
 public.configuraciones_dispositivo_id_seq TO smartaccess_rocky;
INSERT INTO public.configuraciones_dispositivo(dispositivo_id,algoritmo,smartaccess)
SELECT id,'YOLO11n ByteTrack',jsonb_build_object('aforo',null,'config',jsonb_build_object(
 'ip','172.16.1.81','enabled',true,'a',jsonb_build_array(0.15,0.5),'b',jsonb_build_array(0.85,0.5),'reverse',false,
 'confidence',0.5,'fps',8,'size',320,'objects',false,'motion',0.025,'roi',jsonb_build_array(0,0,1,1),'generation',gen_random_uuid()))
FROM public.dispositivos WHERE codigo='CAM-PABLO-001'
ON CONFLICT(dispositivo_id) DO UPDATE SET smartaccess=
 public.configuraciones_dispositivo.smartaccess||excluded.smartaccess||'{"http":null,"contact":null,"runner":null}'::jsonb;
INSERT INTO public.auditoria(codigo_accion,entidad,operacion,identificador_registro,detalle)
VALUES(gen_random_uuid()::text,'smartaccess','despliegue','CAM-PABLO-001',
 '{"accion":"Habilito vision en despliegue. Aforo sin calibrar."}');
COMMIT;
SQL
id smartaccess_rocky >/dev/null 2>&1 || useradd --system --no-create-home --shell /sbin/nologin smartaccess_rocky
runuser -u smartaccess_rocky -- "$pg" -X -w -d smartaccess_pablo -Atc 'SELECT count(*) FROM public.dispositivos'
install -d -m 0755 /opt/smartaccess
cp -a "$stage/backend" "$stage/web" "$stage/node_modules" "$stage/package.json" /opt/smartaccess/
chown -R root:root /opt/smartaccess
chmod -R a+rX /opt/smartaccess
install -d -m 0700 /etc/smartaccess
jwt=$(openssl rand -hex 48)
printf '%s\n' 'DATABASE_URL=postgresql://smartaccess_rocky@localhost/smartaccess_pablo?host=%2Frun%2Fpostgresql'  'BIND_HOST=172.16.1.203' 'PORT=3001' 'SMARTACCESS_COUNTER_IPS=172.16.1.81'  "JWT_SECRET=$jwt" "SMARTACCESS_VISION_TOKEN=$token" > /etc/smartaccess/backend.env
chmod 0600 /etc/smartaccess/backend.env
sed -e 's/^User=smartaccess$/User=smartaccess_rocky/' -e 's/^Group=smartaccess$/Group=smartaccess_rocky/'  "$stage/deploy/rocky/smartaccess.service" > /etc/systemd/system/smartaccess.service
restorecon -RF /opt/smartaccess /etc/smartaccess /etc/systemd/system/smartaccess.service
systemctl daemon-reload
systemctl enable --now smartaccess
for i in {1..20}; do
 curl -fsS http://172.16.1.203:3001/api/salud && break
 sleep 1
done
curl -fsS http://172.16.1.203:3001/api/salud
rule='rule family=ipv4 source address=172.16.1.82/32 port port=3001 protocol=tcp accept'
firewall-cmd --zone="$zone" --add-rich-rule="$rule"
firewall-cmd --permanent --zone="$zone" --add-rich-rule="$rule"
systemctl is-enabled smartaccess
systemctl is-active smartaccess
getenforce
