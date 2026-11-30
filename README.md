# DeteccionESP32 · SmartAccess UPB

Aplicación Android nativa para monitorear el aforo de la Universidad Politécnica de Bacalar. El servidor recibe lecturas de sensores mediante REST, confirma los movimientos en PostgreSQL y avisa a la aplicación por Socket.IO. El simulador se ejecuta desde la terminal con perfiles de cámara ESP32-S3 + OV3660 y doble barrera infrarroja.

| Componente | Ubicación |
|---|---|
| Proyecto Android Studio | [android/](android/) |
| APK instalable | [SmartAccess-v1.0.0.apk](SmartAccess-v1.0.0.apk) · [SHA-256](evidencias/apk.sha256) |
| API Express y Socket.IO | [backend/](backend/) |
| Simulador de sensores | [simulator/](simulator/) |
| Firmware ESP32-S3 / OV3660 | [Proyecto Arduino y guía de carga](firmware/esp32-s3/) |
| Act. 3.1 · PostgreSQL | [database/](database/) |
| Manual y Act. 3.3 | [documentacion/](documentacion/) |
| Pruebas y evidencias | [Reporte de pruebas](documentacion/PRUEBAS.md) · [evidencias/](evidencias/) |

## Arranque local

1. Instala Node.js 24 y PostgreSQL. Crea una base de datos vacía de desarrollo.
2. Copia `.env.example` a `.env` y completa la URL de la base, correo de administrador, contraseña (12 caracteres o más) y token IoT de demostración (24 caracteres o más).
3. Ejecuta `npm ci`, `npm run db:init` y `npm start` desde la raíz.
4. En otra terminal ejecuta `npm run simulate -- --connected`. Para trabajar sin servidor usa `npm run simulate -- --json --ticks 10`.
5. Instala `SmartAccess-v1.0.0.apk` o abre `android/` en Android Studio. Inicia sesión con el correo y contraseña configurados. La URL inicial es `http://10.0.2.2:3001` para el emulador. El [manual](documentacion/INSTALACION.md) explica la conexión desde un equipo físico.

`npm test` usa un PostgreSQL aislado en memoria (PGlite) por defecto. `SMARTACCESS_TEST_DATABASE_URL` permite ejecutar la misma integración contra una base PostgreSQL vacía y exclusiva de pruebas. Las pruebas de Compose viven en `android/app/src/androidTest`.

En Windows, [iniciar-smartaccess.bat](iniciar-smartaccess.bat) arranca el backend y el simulador. Con `--lan`, el backend también escucha en la red privada para el ESP32 y el celular. Consulta la [configuración de red](documentacion/INSTALACION.md#windows-esp32-y-celular-en-la-misma-red).

La sesión recordada se cifra con AES-GCM mediante Android Keystore y se conserva en DataStore. Room guarda las respuestas consultadas y permite leer los últimos datos cuando el servidor queda inaccesible. El servidor y Android aplican los permisos. Los edificios de demostración solo aceptan eventos de origen simulado.

## Panel web · Actividad 3.6

El panel usa la misma API Express, Socket.IO y base PostgreSQL que Android. Consulta la [guía de la Actividad 3.6](documentacion/ACT-3.6.md) para instalar el panel, conectar el simulador y el ESP32-S3, repetir las pruebas y obtener las capturas de entrega.

```powershell
npm ci
npm run db:init
npm run web:build
npm start
```

Abre http://127.0.0.1:3001. En otra terminal, ejecuta `npm run simulate -- --connected`. Para desarrollo del frontend usa `npm run web:dev` con Express en ejecución.

Para integrar la cámara física de la red local, sigue el [procedimiento del nodo CAM-PABLO-001](documentacion/ACT-3.6.md#contador-físico-cam-pablo-001-en-la-red-local).

## SmartAccess · Visión artificial

Consulta la [guía de visión](documentacion/VISION.md) para instalar PyTorch y YOLO11n, iniciar Express y FastAPI, calibrar la línea y repetir las pruebas.

## Rocky Linux y Victus

Consulta la [guía de despliegue en Rocky Linux](documentacion/ROCKY.md) para respaldar la base original, revisar el avance de compatibilidad y ejecutar el procesador desde la Victus.
