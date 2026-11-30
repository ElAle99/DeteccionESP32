# ESP32-S3 N16R8 con OV3660 · SmartAccess

## Identificar la placa

Lee el marcado completo del módulo y la serigrafía de ambas caras de la PCB. Anota fabricante, modelo, revisión y referencia de la cinta o módulo OV3660. Solicita al fabricante el esquema de esa revisión y coteja XCLK, PCLK, VSYNC, HREF, SCCB (SDA/SCL), D0–D7, PWDN, RESET, alimentación y orientación del conector. Si la tarjeta llegó sin manual, una foto nítida del frente y reverso y el enlace del vendedor ayudan a identificarla. Consulta al vendedor si la revisión sigue ambigua.

La ficha comercial de KLYCKIT identifica el modelo como **ESP32 S3 N16R8 CAM** y describe una placa con dos puertos USB-C y una cámara OV3660. La publicación consultada no especifica la revisión de la PCB ni el mapa GPIO del conector. Para esta unidad, el dato prioritario es la serigrafía junto al conector de cámara o en el reverso. Si la placa carece de una referencia de revisión, solicita a KLYCKIT el esquema del conector DVP para tu unidad. [Ficha comercial de KLYCKIT](https://www.mercadolibre.com.mx/esp32-s3-wroom-devkitc1-n16r8-wifi-ble-5-cam-usb-c-ov3660/up/MLMU1672935002)

Para un módulo Espressif WROOM-1/1U N16R8, el sufijo describe flash QSPI de 16 MB y PSRAM octal de 8 MB. Varias tarjetas portadoras pueden incorporar ese módulo con conexiones de cámara distintas. El modelo exacto de la PCB de este proyecto sigue pendiente de identificación, así que la cámara está deshabilitada por defecto y el proyecto carece de un mapa GPIO preasignado. [Ficha técnica Espressif](https://www.espressif.com/sites/default/files/documentation/esp32-s3-wroom-1_wroom-1u_datasheet_en.pdf) · [Ejemplos de pinout por placa](https://github.com/espressif/arduino-esp32/blob/master/libraries/ESP32/examples/Camera/CameraWebServer/camera_pins.h)

## Registrar el ESP32

1. Abre SmartAccess con cuenta de administrador. En **Más → Edificios**, registra un edificio de calibración con «Demostrativo» desmarcado. Registra su puerta en **Accesos**. Usa un edificio separado de las pruebas del simulador y del aforo operativo.
2. En **Más → Dispositivos → Registrar**, captura el ID del dispositivo, ID del sensor, puerta, modelo `ESP32-S3 N16R8 + OV3660`, tipo `Cámara`, frecuencia `5000` ms, origen **Sensor físico** y estado **Activo**. Genera un token exclusivo de al menos 24 caracteres en una terminal privada con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Consérvalo en privado. Si lo rotas desde el módulo, actualiza el firmware.
3. Copia `config.example.h` a `config.h` en esta carpeta. Completa Wi‑Fi, URL base, IDs, token y frecuencia. Los IDs deben coincidir exactamente, incluidas mayúsculas. Para laboratorio en LAN, permite HTTP con `ALLOW_LAB_HTTP=true`. Para HTTPS, usa el nombre del servidor y pega la CA de confianza como literal PEM en `SERVER_CA`. La red debe permitir DNS y NTP (UDP 123) o debes indicar un NTP local accesible. El reloj se sincroniza en UTC antes de emitir lecturas.

## Compilar y cargar con Arduino IDE

1. Instala Arduino IDE 2. En Preferencias, agrega el índice de tarjetas `https://espressif.github.io/arduino-esp32/package_esp32_index.json`. En el Gestor de tarjetas, instala **esp32 by Espressif Systems**, rama 3.x.
2. Abre `esp32-s3.ino`. Selecciona el modelo de placa del fabricante si está disponible. Para un ESP32-S3 genérico con variante confirmada WROOM N16R8, usa **ESP32S3 Dev Module**, **Flash Size 16 MB**, **PSRAM OPI PSRAM** y un esquema de particiones que quepa en esa flash. Sigue la configuración de flash y USB del fabricante si tu PCB identifica otra variante. Deja `SMARTACCESS_CAMERA 0` para probar Wi‑Fi primero. [Opciones del menú de placas](https://docs.espressif.com/projects/arduino-esp32/en/latest/guides/tools_menu.html)
3. Conecta un cable USB **de datos**. Selecciona el puerto COM. Si usas el conector USB nativo para monitor serial, habilita **USB CDC On Boot**. Si usas un puente USB-UART, selecciona el puerto del puente. Si falla la entrada al cargador, mantén pulsado **BOOT**, pulsa **RESET/EN**, suelta **BOOT** y vuelve a seleccionar el COM si cambió. Pulsa **Verificar** y luego **Subir**. [USB CDC y carga](https://docs.espressif.com/projects/arduino-esp32/en/latest/tutorials/cdc_dfu_flash.html)
4. Abre Monitor serial a **115200** con fin de línea «Nueva línea». Si el puerto cambia después de cargar, vuelve a seleccionarlo y reinicia el ESP32. Debes ver la IP del ESP32 y respuestas HTTP de la API. Escribe `estado`, `entrada 2` y `salida 1`. El aforo del edificio sube de 0 a 2 y después baja a 1 si el edificio empezó vacío. Comprueba **Inicio**, **Monitoreo**, **Historial** y **Dispositivos**. «Sensor físico» identifica el origen ESP32. Estos comandos generan movimientos de calibración en ese edificio. Deshabilita `ALLOW_SERIAL_TEST` al terminar las pruebas.
5. Para observar la reconexión, desconecta temporalmente el punto de acceso de laboratorio después de sincronizar el reloj. Escribe un movimiento, recupera la red y comprueba que su UUID se confirma una sola vez. La cola de hasta 32 movimientos vive en RAM y conserva UUID y fecha durante los reintentos. Se pierde al reiniciar. Un error persistente mantiene el primer movimiento en cola, con espera progresiva. En modo prueba, `descartar` retira el primer pendiente local sin revertir un movimiento que el servidor ya haya aceptado.

## Cámara y detección bidireccional

Las fotos de la unidad KLYCKIT muestran el conector de cámara, la ranura microSD posterior, los puertos rotulados USB-UART y USB-OTG y la secuencia visible 4, 5, 6, 7, 15, 16, 17, 18, 8 en la hilera izquierda. Coinciden con el diseño documentado de la familia MB0184 y con el pinout de cámara del perfil ESP32-S3-EYE. El [perfil KLYCKIT de diagnóstico](camera_pins.klyckit-candidate.h) aplica ese mapa como inferencia de la inspección visual. La confirmación eléctrica en la unidad está pendiente. [Mapa de Keyestudio MB0184](https://docs.keyestudio.com/projects/MB0184/en/latest/docs/MB0184%20ESP32-S3%20CAM%20Development%20Board.html#pin-out) · [Perfil ESP32-S3-EYE de Espressif](https://github.com/espressif/arduino-esp32/blob/master/libraries/ESP32/examples/Camera/CameraWebServer/camera_pins.h)

Para probar ese perfil, desconecta el USB y confirma la orientación de los contactos de la cinta antes de insertarla y cerrar el seguro del conector. Copia `camera_pins.klyckit-candidate.h` a `camera_pins.h` y pon `SMARTACCESS_CAMERA 1` en tu `config.h`. Para otra revisión con esquema propio, usa `camera_pins.example.h` y completa sus GPIO. Carga el firmware por el conector rotulado **USB-UART** con **USB CDC On Boot: Disabled** para usar ese mismo puerto como monitor principal. Reinicia, abre el monitor a 115200 y busca «Sensor OV3660 identificado». Ejecuta `camara` y confirma que muestra 160 × 120 y un tamaño de fotograma mayor a cero. [Controlador OV3660 de Espressif](https://github.com/espressif/esp32-camera/blob/master/sensors/ov3660.c)

El punto de integración `observeCameraZone` recibe observaciones de una trayectoria. Una secuencia exterior → A → B → exterior genera entrada. El recorrido inverso genera salida. Una trayectoria ambigua, incompleta o con más de 2,5 segundos de duración se descarta. Queda pendiente conectar un detector y rastreador de personas a los fotogramas, validar las zonas en la puerta y calibrar con el hardware real.

## Diagnóstico

| Lectura del monitor | Qué revisar |
|---|---|
| Esperando hora UTC | NTP y acceso de red al servidor configurado |
| HTTP negativo | URL, IP de Windows, puerto, firewall, aislamiento Wi‑Fi o CA HTTPS |
| HTTP 401 | Token exclusivo e ID del dispositivo |
| HTTP 403 | Dispositivo, acceso y edificio activos |
| HTTP 422 | IDs, origen físico del registro y del edificio, y hora UTC |
| HTTP 200 | Lectura aceptada o UUID ya procesado. Mira `accepted`, `duplicates`, `events` y `aforo` |
| Cámara no disponible | Modelo exacto, pinout, PSRAM, cinta y alimentación |
