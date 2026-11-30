# SmartAccess en Rocky Linux

## Arquitectura

```mermaid
flowchart LR
  C["ESP32-S3 · 172.16.1.81"]
  V["Victus · Python, YOLO11n, ByteTrack y CUDA"]
  R["Rocky Linux · Express, React y Socket.IO"]
  P["PostgreSQL local · smartaccess_pablo"]
  A["Android y panel web"]
  C -->|JPEG /frame| V
  C -->|Acumulados y telemetría /datos| R
  V -->|API autenticada, eventos y video efímero| R
  A <-->|REST y Socket.IO autenticados| R
  R -->|Socket local o loopback| P
```

Express y el contador HTTP funcionan sin la Victus. El panel indica pérdida de comunicación cuando el procesador deja de consultar la configuración. El nodo publica JPEG en `/frame` y acumulados en `/datos`. El backend guarda RSSI y heap como mediciones distintas de PSRAM.

## Esquema y condición de despliegue

| Local | Original según inventario de Rocky | Mapeo aún por verificar |
|---|---|---|
| edificios, accesos | ubicaciones, accesos | Jerarquía, claves y capacidad |
| dispositivos | dispositivos, configuraciones_dispositivo | Identidad, credenciales y modos |
| eventos_monitoreo | eventos_conteo | Dirección, UUID, fuente y fechas |
| lecturas_sensores | telemetria_dispositivo | Unidades, frecuencia y claves |
| sesiones | sesiones_usuario, intentos_login | Expiración, revocación y políticas |
| roles, permisos, modulos, usuarios | roles, permisos, modulos, usuarios | Claves, permisos y formato de credencial |
| alertas, auditoria, reportes | alertas, auditoria, reportes | Identidades, restricciones y estados |
| Calibración en edificios y auditoría | ajustes_aforo | Referencia y motivo |

La adaptación usa las tablas originales. La migración agrega columnas JSONB en configuraciones_dispositivo y eventos_conteo y conserva las 16 tablas. db:init se mantiene reservado al esquema local. El adaptador Rocky exige que la migración previa esté aplicada.

## SSH, estructura y respaldo

1. Desde la Victus ejecuta `ssh Administrador@172.16.1.203` e introduce la contraseña en la terminal. Comprueba el nombre efectivo con `id -un`. Para automatizar el acceso, autoriza la clave pública dedicada que se generó en `.test-runtime/rocky-smartaccess.pub`.
2. Desde Rocky comprueba `node -v`, `npm -v`, `systemctl is-active postgresql-18.service`, `ss -lnt '( sport = :3001 )'` y `getenforce`. Comprueba la zona con `sudo firewall-cmd --get-zone-of-interface=wlo1`.
3. Exporta solo el esquema para adaptación. El comando pide la contraseña vigente de `pablo`.

   ```bash
   /usr/pgsql-18/bin/pg_dump -h 127.0.0.1 -U pablo -W --schema-only --schema=public -f ~/smartaccess-schema.sql smartaccess_pablo
   ```

4. Antes de migrar, ejecuta `bash deploy/rocky/backup-and-restore.sh` con la cuenta SSH sin sudo. El script guarda el dump completo y su huella, restaura en un clúster independiente con socket privado y deja la lista de tablas restauradas. Revisa la salida de `pg_restore` y ejecuta las pruebas contra esa copia antes de activar cambios en el original. Conserva el dump completo en un lugar con acceso restringido. Comparte únicamente `schema.sql` para adaptar las consultas. [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)

## Instalación después de validar la compatibilidad

1. Ejecuta `npm ci` y `npm run web:build` en la Victus. Con Bash ejecuta `bash deploy/rocky/transfer.sh Administrador@172.16.1.203`. El paquete incluye backend, simulador, frontend compilado y plantillas. Guarda la versión anterior antes de actualizar.
2. En Rocky, usa una cuenta Linux de servicio sin login. Coloca el artefacto en `/opt/smartaccess` con el código propiedad de root y legible por el usuario de servicio. Instala `npm ci --omit=dev --workspace backend --no-audit --no-fund` en ese directorio. El ejecutable Node debe corresponder a `ExecStart` en la unidad. Node 22.18 y posteriores ejecutan la sintaxis TypeScript ligera usada por el backend. [Node.js](https://nodejs.org/download/release/v22.18.0/docs/api/typescript.html)
3. Crea una cuenta PostgreSQL de servicio con los permisos que requieran las consultas validadas. Introduce su contraseña con `\password` desde `psql`, sin incluirla en argumentos o scripts. Usa conexión local, conserva el propietario `pablo` y aplica DDL con una cuenta separada de la cuenta de servicio.
4. Copia `deploy/rocky/backend.env.example` a `/etc/smartaccess/backend.env` con permisos `0600` y dueño root. Introduce la conexión local, el secreto JWT y el mismo secreto de visión que usarás en la Victus. Instala la unidad validada como `/etc/systemd/system/smartaccess.service`. Ejecuta `sudo systemctl daemon-reload` y `sudo systemctl enable --now smartaccess`. Consulta `journalctl -u smartaccess -n 50 --no-pager`.
5. Para la prueba temporal, limita el puerto 3001 a la IP o segmento autorizado utilizando una regla rica en la zona de `wlo1`. Valida primero una regla temporal.

   ```bash
   zone=$(sudo firewall-cmd --get-zone-of-interface=wlo1)
   read -r -p 'IPv4 o CIDR autorizado: ' source
   rule="rule family=ipv4 source address=$source port port=3001 protocol=tcp accept"
   sudo firewall-cmd --zone="$zone" --add-rich-rule="$rule"
   # Después de verificar la conectividad desde el cliente autorizado.
   sudo firewall-cmd --permanent --zone="$zone" --add-rich-rule="$rule"
   ```

6. Para HTTPS, usa `deploy/rocky/nginx.conf.example` como plantilla de proxy inverso con un DNS y certificado válidos. Cambia `BIND_HOST=127.0.0.1` y `SMARTACCESS_TRUST_PROXY_LOOPBACK=1` en el backend, valida con `sudo nginx -t` y conserva SELinux en enforcing. Comprueba la política del proxy y los accesos HTTPS de clientes antes de retirar, si corresponde, únicamente la regla temporal de SmartAccess.

## Arranque de la Victus y Android

Con Rocky validado y activo, fija `SMARTACCESS_VISION_BACKEND` a su URL HTTPS, `SMARTACCESS_VISION_TOKEN` al secreto compartido y `SMARTACCESS_COUNTER_IPS=172.16.1.81`. Solo en la red autorizada de prueba, se permite `http://172.16.1.203:3001` con `SMARTACCESS_VISION_ALLOW_LAB_HTTP=1`. Usa:

```powershell
powershell -ExecutionPolicy Bypass -File vision/install.ps1
powershell -ExecutionPolicy Bypass -File vision/start-worker.ps1
```

Inicia la cámara desde el panel. La configuración inicial usa inferencia de 320 píxeles, confianza 0.50 y objetivo de 8 FPS. La cámara conserva 320 × 240. Tras un corte, la Victus conserva eventos en la cola SQLite y reintenta con el mismo UUID. La cola admite 5000 eventos y mantiene hasta seis días. Un cambio de generación aísla los pendientes de la configuración anterior para evitar atribuirlos a un modo nuevo. El reinicio de procesamiento solicita una nueva generación y espera una nueva conexión. El firmware físico conserva su comportamiento actual.

Android usa `http://172.16.1.203:3001` por defecto en depuración. El APK de depuración admite HTTP en ese host y en el emulador de desarrollo. En producción configura la URL HTTPS. En **Monitoreo** se muestra el estado de la IA y se puede abrir su video con el permiso correspondiente.

## Capturas de la Actividad 3.6

1. Login sin credenciales visibles. 2. Dashboard y origen seleccionado. 3. CLI del simulador con datos de demo. 4. Registros simulados filtrados en PostgreSQL. 5. Estado de cámara y prueba JPEG. 6. Acumulados HTTP. 7. Módulo Visión artificial. 8. Recuadros YOLO. 9. Trayectorias y línea. 10. Entrada y salida de prueba. 11. Historial físico. 12. Filas reales en PostgreSQL. 13. Alertas e incidentes. 14. Usuarios y permisos. 15. Monitoreo en Android. 16. `systemctl status smartaccess` y `systemctl is-active postgresql-18.service` en Rocky.

Usa personas y escenas de prueba autorizadas. Oculta tokens, contraseñas y cadenas de conexión.

## Resultados de esta etapa

- Respaldo local del código `.test-runtime/smartaccess-source-20261130-121610.tar.gz`. El inventario de 126 entradas se leyó correctamente. SHA-256 `0AE425EFCE0A7E372F6453D8E8C7BD70714A44A0A654B474D9F5FFA2DC2622C1`.
- Rocky respondió por SSH y rechazó la clave dedicada. La inspección de PostgreSQL 18.7, el respaldo de datos y el despliegue quedaron pendientes de acceso. Las pruebas locales no validan las 16 tablas originales.
- Desde la Victus se verificaron `GET /datos` con entradas, salidas, heap y RSSI y `GET /frame` con JPEG nativo de 320 × 240. Tres solicitudes JPEG tardaron 61, 112 y 213 ms. La prueba en Edge con la cámara produjo 3.5 FPS de captura, 4.9 FPS de procesamiento en una ventana de medición distinta, 203 ms de latencia y una detección visible. La prueba física de cruces controlados queda pendiente.
- Ocho pruebas Python verificaron trayectorias, seguimiento, recuperación JPEG y persistencia de la cola. En la prueba aislada a 480 px, inferencia y seguimiento en la RTX 3050 alcanzaron 47.87 FPS y 20.19 ms de mediana. El clip sintético dio una entrada y una salida. Estos tiempos no incluyen la red.
- Se compiló React y pasaron seis pruebas de backend en el esquema local PGlite. Las pruebas de la arquitectura distribuida entre la Victus y Rocky quedan pendientes de habilitar el servidor.
- También pasaron las seis pruebas con Node.js 22.23.5 y PGlite, y seis con PostgreSQL 18.6 en un esquema local aislado. La prueba del backend confirmó el registro de heap en bytes.
- Se compiló e instaló el APK de depuración en el emulador API 37. Pasaron la prueba de configuración de la URL y la de inicio de sesión y actualización del aforo por Socket.IO con el servidor de prueba. La conexión desde Android a Rocky aún no se pudo verificar.

### Verificación posterior por SSH

La clave autorizada permitió acceder como `Administrador`. En Rocky se confirmaron Node.js 22.23.4, npm 10.9.9, herramientas `pg_dump` y `pg_restore` 18.7, servicio `postgresql-18.service` activo, puerto 3001 libre, SELinux en enforcing y firewalld activo con `wlo1` en la zona `public`. Se verificaron `/datos` y `/frame` desde Rocky. El paquete quedó preparado en `/home/Administrador/smartaccess-stage.9TsH5udo`, donde se encontraron el frontend compilado y el backend importable tras instalar sus dependencias de producción.

El archivo `~/smartaccess-backup-restore.sh` quedó disponible en Rocky. La autenticación peer como `pablo` fue rechazada y la conexión TCP local pide contraseña. El propietario debe ejecutar el script en su terminal para completar el respaldo y la restauración. La cuenta SSH también requiere contraseña para sudo. Estos pasos no se dieron por completados.

### Validación del candidato en Rocky

Se verificaron las huellas SHA-256 del respaldo `smartaccess-backup-20261130T174155Z`. Una nueva restauración aislada sobre PostgreSQL 18.7 confirmó 16 tablas. En la copia pasaron login bcrypt, revocación, dashboard, historial, reportes, auditoría, lectura de roles, calibración y deduplicación de un evento con UUID. La Victus recibió la configuración autenticada por un túnel SSH y Rocky confirmó fotogramas recientes y contacto del procesador para CAM-PABLO-001. El único evento probado en esa corrida fue sintético.

El instalador revisable es `~/smartaccess-install-tested.sh`. Ejecútalo en Rocky con `sudo bash ~/smartaccess-install-tested.sh`. La regla de prueba permite el puerto 3001 a `172.16.1.82/32`. Para un teléfono físico hace falta autorizar su IPv4 por separado. El APK de depuración ya apunta a Rocky. La recepción de eventos reales en la base original se valida después del arranque oficial con cruces físicos controlados.

Comando de la Victus para iniciar el procesador contra Rocky en la red de prueba:

```powershell
$env:SMARTACCESS_VISION_BACKEND='http://172.16.1.203:3001'
$env:SMARTACCESS_VISION_ALLOW_LAB_HTTP='1'
$env:SMARTACCESS_VISION_HEALTH_PORT='8012'
node --env-file=.env vision/start-worker.mjs
```

El candidato cubre el flujo de visión y el contador HTTP con la estructura original. El ingreso del simulador por API y las mutaciones de catálogos y permisos existen en el modo local y siguen pendientes de portar a Rocky.

### Servicio oficial y ampliación de catálogos

La API de `http://172.16.1.203:3001` respondió desde la Victus. La visión usa el túnel SSH local `127.0.0.1:39003` y el procesador expone su diagnóstico únicamente en `127.0.0.1:8012/salud`. Rocky aceptó el estado de CAM-PABLO-001 y CUDA procesó la fuente oficial. En la muestra registrada se observaron 3.9 FPS de captura, 3.9 FPS de procesamiento y 172 ms de latencia. La escena no contenía personas visibles ni confirmó cruces en ese momento.

Se implementaron y verificaron con el DDL real en PostgreSQL local aislado las altas y ediciones de ubicaciones, accesos, dispositivos y usuarios, los cambios de permisos sin borrar registros y el ingreso idempotente de conteo y telemetría simulados. El simulador requiere una ubicación de demostración, un acceso propio y un token de dispositivo. La ampliación está empaquetada en `.test-runtime/smartaccess-rocky-admin.tar.gz`. En Rocky, el instalador `deploy/rocky/upgrade-admin.sh` aplica un respaldo y restauración de prueba antes de actualizar y conserva el código anterior para reversión. El candidato todavía no está instalado en Rocky.

Para la evidencia de un cruce físico, abre el panel con la cuenta original, selecciona CAM-PABLO-001 y confirma la línea y su sentido. Pide a una persona autorizada que se coloque completamente a un lado de la línea, cruce al otro y espere. Luego pide el regreso. Captura ambos registros del historial y sus filas de `eventos_conteo` con `origen = 'smartaccess_vision'`. No se deben insertar eventos sintéticos en el dispositivo físico de producción.

Para volver a levantar juntos el túnel privado y el procesador desde la raíz en la Victus, ejecuta `npm run vision:rocky` cuando el túnel anterior y el procesador previo estén detenidos.

Cuando se instale la ampliación, registra una ubicación con **Demo**, un acceso en ella y un dispositivo `SA-DEMO-001` con origen simulador. Copia `deploy/rocky/simulator.config.example.json`, sustituye el ID de acceso y define `SMARTACCESS_ROCKY_SIM_TOKEN` en tu entorno privado con el token registrado en el panel. Ejecuta `npm run simulate -- --connected --url http://172.16.1.203:3001 --config RUTA-DE-TU-CONFIGURACION.json --ticks 10`. Los conteos aparecerán con origen simulador.
