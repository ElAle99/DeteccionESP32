# Reporte de pruebas

Fecha de verificación. 18 de noviembre de 2026, America/Cancun.

| Prueba | Resultado |
|---|---|
| Simulador unitario · perfiles de cámara e infrarrojo, coherencia de variables y UUID | Aprobada |
| Simulador unitario · salidas limitadas al aforo registrado | Aprobada |
| API · autenticación, permisos, concurrencia, deduplicación, Socket.IO, alertas, consultas y reportes | Aprobada en PostgreSQL 18 local aislado |
| Simulador conectado · seis ciclos por dispositivo con frecuencias independientes | Almacenamiento confirmado en PostgreSQL |
| APK · aplicación mx.upb.smartaccess, versión 1.0.0, API mínima 26 | Compilación, firma e instalación verificadas |
| Android 17 · formulario, servidor configurable y visibilidad de contraseña | Aprobada |
| Android 17 · sesión, Socket.IO, actualización de aforo de tres personas, monitoreo e historial | Aprobada |
| Android 17 · inicio con modo avión, sesión recordada, aforo Room y reconexión automática | Aprobada |
| Teléfono físico | Conexión preparada y documentada en el manual |

La prueba de integración crea cuentas y tokens aleatorios y usa una base desechable. Puede repetirse con `npm test`. Para usar PostgreSQL externo, asigna `SMARTACCESS_TEST_DATABASE_URL` a una base recién creada para pruebas.

Las pruebas Android están en `android/app/src/androidTest`. La prueba de formulario funciona sin servidor. La prueba de monitoreo toma `smartUrl`, `smartEmail`, `smartPassword` y `smartSensor` como argumentos de instrumentación y requiere una instalación limpia y una base de demostración. Utiliza una lectura autenticada del dispositivo de demostración, comprueba que el valor cambia en Inicio y verifica el movimiento en Historial.

El simulador generó 150 lecturas en total. PostgreSQL almacenó 30 de cada cámara y 90 del dispositivo infrarrojo. La prueba Android usó el emulador API 37 y Espresso 3.7.0 para la inyección de eventos. [Notas de AndroidX Test](https://developer.android.com/jetpack/androidx/releases/test#espresso-3.7.0)

[Lecturas del simulador](../evidencias/lecturas-simulador.jsonl) · [Lecturas almacenadas por dispositivo](../evidencias/postgresql-lecturas.json) · [Inicio de sesión](../evidencias/01-inicio-sesion.png) · [Dashboard](../evidencias/02-dashboard.png) · [Monitoreo](../evidencias/03-monitoreo.png) · [Historial](../evidencias/04-historial.png).

[Aforo sin conexión](../evidencias/05-sin-conexion.png) · [Firma y huella del APK](../evidencias/apk.sha256).

## Integración ESP32-S3

- La regresión de Node pasó en PGlite y en un clúster PostgreSQL 18 desechable. La prueba de dispositivo físico cubrió token ajeno, origen incorrecto, heartbeat sin movimiento, entradas y salidas, UUID repetido, dispositivo desactivado, filtro de historial físico y señal Socket.IO.
- El lanzador Windows se ejecutó sin `.env` y mostró la instrucción de configuración con código de salida 1. La prueba conjunta del lanzador con una base configurada sigue pendiente.
- Arduino CLI estuvo disponible, pero la instalación del núcleo ESP32 quedó incompleta. Pendientes la compilación con el núcleo, la prueba C++ del seguimiento, la carga y comunicación con la placa y la captura de cámara con el pinout verificado.

[Casos de dirección C++](../firmware/tests/) · [Preparación y carga en Arduino IDE](../firmware/esp32-s3/README.md).
