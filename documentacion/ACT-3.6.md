# Actividad 3.6 · Monitoreo administrativo SmartAccess

## Arquitectura y esquema verificado

React, Vite y Tailwind forman el cliente web. El mismo Express que ya atiende Android sirve el panel compilado. La app web consume rutas REST del servidor y actualiza el panel por señales de Socket.IO. El simulador de la Actividad 3.3 y el ESP32 usan el mismo ingreso HTTP autenticado, con identidades y orígenes registrados por dispositivo.

La consulta de `information_schema.columns` en una copia de la base PostgreSQL local previa a los cambios encontró **13 tablas**. Los SQL de las actividades anteriores incluidos en el proyecto también definen 13. La referencia a 16 queda pendiente de contrastar con la base o el diagrama original de la Universidad. La migración `005_monitoreo_web.sql` usa las tablas existentes, agrega dos columnas y crea un índice. El original local quedó fuera de las pruebas y los ensayos se hicieron en esquemas aislados dentro de una copia.

| Función | Tablas |
|---|---|
| Identidad y acceso | `usuarios`, `roles`, `modulos`, `permisos`, `sesiones` |
| Catálogos | `edificios`, `accesos`, `dispositivos` |
| Monitoreo | `lecturas_sensores`, `eventos_monitoreo`, `alertas` |
| Administración | `reportes`, `auditoria` |

Los timestamps se almacenan como `timestamptz`. Las pantallas y los filtros por día usan `America/Cancun`, zona de Bacalar. Los edificios demostrativos reciben únicamente datos simulados. El selector de origen cambia la vista del panel y las lecturas. El simulador y el hardware pueden operar simultáneamente en sus respectivos edificios.

## Instalación y ejecución

1. Instala Node.js 24 y PostgreSQL. Copia `.env.example` a `.env`. Configura la URL de la base SmartAccess existente, el correo de administración, una contraseña de al menos 12 caracteres y un token de demostración de al menos 24. Para JWT web usa `JWT_SECRET` con al menos 32 bytes aleatorios. Si lo omites en desarrollo, el proceso genera una clave temporal y los JWT de esa ejecución dejan de ser válidos al reiniciar.
2. Ejecuta `npm ci`, `npm run db:init` y `npm run web:build` desde la raíz. La inicialización usa inserciones idempotentes. Si el administrador o los dispositivos demo ya están registrados, conserva sus credenciales existentes o actualízalas mediante el panel.
3. Ejecuta `npm start` y abre http://127.0.0.1:3001. Para desarrollo con recarga usa `npm run web:dev` en otra terminal. Si Express usa otro puerto, define `SMARTACCESS_API` en el entorno del proceso Vite.
4. Ejecuta `npm run simulate -- --connected` en otra terminal. Para una corrida corta usa `npm run simulate -- --connected --ticks 5`.
5. Para una instalación fuera del equipo local, publica Express detrás de un proxy HTTPS que también reenvíe Socket.IO. Conserva el archivo de entorno en el servidor.

El panel solicita JWT HS256 revocables, con expiración de 12 horas y almacenamiento en memoria del navegador. Android sigue recibiendo el token de sesión que ya reconoce. PostgreSQL registra solo el hash de cada token y las contraseñas usan scrypt con una sal aleatoria. Los permisos de la API se resuelven con el rol vigente del usuario.

## Dispositivo físico

1. En el panel registra un edificio físico, un acceso y un dispositivo activo. Configura su identificador de sensor, un intervalo que coincida con `HEARTBEAT_MS` y un token exclusivo.
2. Configura `firmware/esp32-s3/config.h` a partir de su ejemplo. Usa el mismo dispositivo, sensor, acceso y token. Para HTTPS configura la CA que valida el servidor. Consulta la [guía de la placa](../firmware/esp32-s3/README.md).
3. El dispositivo envía un latido con Wi-Fi RSSI, temperatura interna del chip y PSRAM libre si la memoria está presente. Cada muestra tiene un UUID y fecha UTC obtenida por NTP. La cámara actual se usa para diagnóstico y el canal FPS queda sin lectura mientras no exista una captura continua medida. El latido no altera el aforo. Mantén deshabilitados los movimientos de prueba por puerto serie durante operación real.
4. En el dashboard selecciona **Sensores físicos**. Verifica un dispositivo en línea, la fecha de cada muestra y **Sin lectura** donde falte un canal. En mantenimiento, pausar el dispositivo deshabilita temporalmente su ingreso de datos y queda registrado con motivo. El ESP32 conserva los movimientos pendientes en RAM mientras espera reactivación.

## Pruebas y capturas de la entrega

Ejecuta `npm test` para usar PGlite en memoria. Para repetir la integración en PostgreSQL de servidor, define `SMARTACCESS_TEST_DATABASE_URL` con un esquema vacío y exclusivo de pruebas mediante el parámetro de conexión `options=-c search_path=ESQUEMA`. La prueba inicializa ese esquema e inserta datos. Usa `npm run web:build` para comprobar la compilación.

Captura las pantallas con datos del simulador y deja visible la selección de origen y las fechas de Bacalar. Evita que el editor, la terminal o el administrador de contraseñas aparezcan en las imágenes.

1. **Inicio de sesión.** Toma la captura antes de escribir la contraseña.
2. **Dashboard.** Selecciona Edificio A y una cámara simulada. Espera a que se muestren el estado **En vivo**, los dispositivos conectados, el flujo y las métricas. Si el periodo tiene poco movimiento, deja correr el simulador hasta la fase de sobrecupo.
3. **Historial.** Aplica un filtro de edificio, sensor y fecha. Toma una captura de movimientos y otra de telemetría.
4. **Persistencia.** Ejecuta en PostgreSQL la consulta de abajo. Muestra el resultado con el tipo de origen y sin datos de conexión.
5. **Alertas.** Pausa el proceso del simulador más de 16 segundos y vuelve a iniciarlo. Captura los avisos de desconexión y reconexión. Para los avisos de temperatura y RSSI, espera lotes con temperatura de al menos 75 °C y Wi-Fi de −75 dBm o menos.
6. **Reportes.** Aplica filtros y descarga PDF, CSV y JSON. Captura la pantalla de exportación y una vista del PDF.
7. **Administración.** Captura permisos de un rol, una calibración justificada y la bitácora que refleja la operación. Usa el edificio demostrativo para estas pruebas.

```sql
SELECT origen, dispositivo_id, variable, count(*) AS lecturas, max(fecha) AT TIME ZONE 'UTC' AS ultima_utc
FROM lecturas_sensores
GROUP BY origen, dispositivo_id, variable
ORDER BY origen, dispositivo_id, variable;
```

## Resultados de pruebas

| Entorno | Resultado |
|---|---|
| PGlite | 4 pruebas aprobadas. Incluye autenticación Android y JWT, sesión revocada, permisos, duplicados concurrentes, filtros, reportes, alertas, desconexión, reconexión, calibración y mantenimiento. |
| PostgreSQL 18.6 | 4 pruebas aprobadas en un esquema aislado. El CLI del simulador envió muestras persistentes, cambió el aforo del edificio de prueba y disparó la señal de actualización de Socket.IO. |
| Microsoft Edge | Inicio y cierre de sesión, actualización Socket.IO, 78 lecturas persistidas, filtro por sensor, descarga JSON, calibración y diseño sin desbordamiento a 390 px. |
| Vite | Compilación de producción aprobada. Express sirve el resultado bajo la misma URL de la API. |
| Arduino CLI | Compilación aprobada con ESP32 core 3.3.13 y perfil ESP32-S3 de 16 MB con PSRAM OPI. |

## Pendientes y límites verificados

- Validar en una placa física las lecturas de RSSI, temperatura interna y PSRAM. Las pruebas de API enviaron datos de prueba con una identidad IoT física registrada.
- Medir FPS a partir de una captura continua y validar el conteo bidireccional con personas antes de habilitarlo en operación real.
- Implementar un canal de comandos en un firmware compatible y confirmar el reinicio con evidencia de un nuevo arranque. Actualmente la API exige autorización y confirmación, conserva el historial, audita la solicitud y devuelve HTTP 409 cuando no hay un canal compatible.
- Contrastar el esquema de 16 tablas con el modelo original. Con el esquema disponible, los edificios representan los espacios monitoreados, la capacidad se configura por edificio y la identidad de cada sensor se administra junto a su dispositivo.
- Repetir la prueba con el APK en un dispositivo o emulador. La regresión automatizada verificó el inicio de sesión y las rutas de API que usa Android.

## Contador físico CAM-PABLO-001 en la red local

El servidor consulta `http://172.16.1.81/datos` desde la computadora que ejecuta Node.js. El firmware instalado se mantiene. El JSON de este nodo contiene dos enteros acumulados, `entradas` y `salidas`. La tarjeta **Total de pasos** muestra su suma. El panel y el Android actualizado presentan el aforo como **No disponible** para ese edificio. El RSSI se lee de la página HTML cuando está presente. Los demás canales quedan sin lectura.

### Puesta en marcha

1. Conecta la computadora al segmento de red que alcanza el nodo. Comprueba la ruta con `curl.exe http://172.16.1.81/datos`.
2. Configura `.env` con la conexión a PostgreSQL y las variables del [README](../README.md). La lista `SMARTACCESS_COUNTER_IPS=172.16.1.81` autoriza la IP actual. Para una futura IP, inclúyela en la lista separada por comas, reinicia Express y guarda la dirección nueva desde el panel. Las solicitudes del servicio se limitan a HTTP, puerto 80 y las rutas fijas `/datos` y `/`.
3. Desde la raíz ejecuta `npm ci`, `npm run db:init`, `npm run web:build` y `npm start`. La migración `006_contador_http.sql` amplía las tablas existentes y conserva el historial.
4. Abre http://127.0.0.1:3001 e inicia sesión como administrador. Registra un edificio físico y su acceso si aún no existen. En **Dispositivos y sensores**, registra o reutiliza un dispositivo físico con identificadores de dispositivo y de sensor `CAM-PABLO-001`. El catálogo exige un token interno al crear la ficha. Guárdalo como secreto, aunque el nodo HTTP no lo usa.
5. En su ficha abre **Contador HTTP**, ingresa `172.16.1.81`, pulsa **Probar conexión** y luego **Conectar monitoreo**. El panel inicial selecciona automáticamente el origen físico cuando hay monitoreo HTTP operativo y permite consultar el historial del simulador por separado.
6. Abre **Panel general** para ver los acumulados, y **Historial → Movimientos** con origen físico para ver los incrementos. Para Android, compila e instala la app actualizada con Android Studio. Usa la dirección del servidor SmartAccess, no la IP de la cámara. En un celular en la LAN, configura Express con `BIND_HOST=0.0.0.0` y usa la IP de la computadora y su puerto. En el emulador local usa `http://10.0.2.2:3001`.
7. Para regresar a simulación, pulsa **Desconectar monitoreo** para cada contador HTTP activo y ejecuta `npm run simulate -- --connected`. Mientras haya monitoreo físico HTTP activo, Express rechaza los envíos simulados y el CLI se detiene al recibir ese estado.

El primer sondeo sirve de referencia. Una lectura idéntica actualiza la última comunicación. Los incrementos se guardan con UUID, dispositivo, sentido, cantidad y hora UTC del sondeo. Una muestra puede agrupar varios cruces. Una disminución establece una nueva referencia y queda auditada. Tras un fallo de red, se conserva la última referencia y el sondeo reintenta automáticamente. En cambio, después de una pausa administrativa se calibra una referencia nueva al volver a conectar. El nodo no proporciona hora individual ni identificador de reinicio, por lo que un reinicio entre sondeos cuyos valores ya superaron la referencia anterior no es detectable con este contrato.

### Verificación del contador HTTP

- El nodo real respondió HTTP 200 con los acumulados. Se observaron cambios, se verificaron en el historial físico y se consultaron directamente en PostgreSQL 18.6. También se almacenó una muestra real de Wi-Fi en dBm.
- Con respuesta controlada se verificaron incrementos agrupados, lectura repetida, disminución de los acumulados, pérdida de comunicación, recuperación y bloqueo de simulación. El nodo real permaneció encendido durante la verificación.
- Edge verificó la configuración desde el panel, la prueba de conexión, el inicio del monitoreo y la vista del contador físico. La corrida registró dos incrementos reales durante la observación.
- Las cinco pruebas automatizadas pasaron en PGlite y en un esquema aislado de PostgreSQL 18.6. Los ensayos de red y persistencia se hicieron en ese entorno de prueba.
- Android compiló el APK de depuración con `gradlew.bat :app:assembleDebug --offline`. La ejecución del APK queda pendiente porque ADB no tenía un emulador ni un teléfono conectado.

## Despliegue en servidor central

La [guía de Rocky Linux](ROCKY.md) contiene la arquitectura distribuida, el inventario de las 16 tablas informado, el procedimiento de respaldo y las 16 capturas de la actividad. Las pruebas locales usan el esquema de desarrollo hasta validar las consultas contra la copia restaurada del original.
