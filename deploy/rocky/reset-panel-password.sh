#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $EUID -eq 0 ]] || { printf 'Ejecuta este script con sudo.\n' >&2; exit 1; }
cd /opt/smartaccess/backend
pg=/usr/pgsql-18/bin/psql
account=pablo.mendez.node1@upb.edu.mx
count=$(runuser -u postgres -- "$pg" -X -w -v ON_ERROR_STOP=1 -d smartaccess_pablo -Atc \
 "SELECT count(*) FROM public.usuarios WHERE lower(correo)='$account' AND activo")
[[ "$count" == 1 ]] || { printf 'No hay una cuenta activa unica con ese correo.\n' >&2; exit 1; }
printf 'Cuenta del panel: %s\n' "$account"
read -r -s -p 'Nueva contrasena (al menos 12 caracteres): ' password </dev/tty
printf '\n'
read -r -s -p 'Confirma la contrasena: ' confirm </dev/tty
printf '\n'
[[ "$password" == "$confirm" && ${#password} -ge 12 ]] || { printf 'La contrasena es corta o no coincide.\n' >&2; exit 1; }
hash=$(printf '%s' "$password" | node --input-type=module -e '
 import {readFileSync} from "node:fs";
 import bcrypt from "bcryptjs";
 const password=readFileSync(0,"utf8");
 if(Buffer.byteLength(password,"utf8")>72)throw Error("La contrasena supera los 72 bytes.");
 process.stdout.write(await bcrypt.hash(password,12));
')
unset password confirm
[[ "$hash" =~ ^\$2b\$12\$[./A-Za-z0-9]{53}$ ]]
runuser -u postgres -- "$pg" -X -wq -v ON_ERROR_STOP=1 -d smartaccess_pablo <<SQL
BEGIN;
DO \$reset\$
DECLARE target_id bigint;
BEGIN
 SELECT id INTO STRICT target_id FROM public.usuarios WHERE lower(correo)='$account' AND activo FOR UPDATE;
 UPDATE public.usuarios SET password_hash='$hash' WHERE id=target_id;
 UPDATE public.sesiones_usuario SET revocada=true WHERE usuario_id=target_id AND NOT revocada;
 INSERT INTO public.auditoria(codigo_accion,entidad,operacion,identificador_registro,detalle)
 VALUES(gen_random_uuid()::text,'usuarios','restablecimiento',target_id::text,
        jsonb_build_object('accion','Restablecimiento de contrasena desde terminal de Rocky'));
END
\$reset\$;
COMMIT;
SQL
unset hash
printf 'Contrasena del panel actualizada. Inicia sesion con %s.\n' "$account"
