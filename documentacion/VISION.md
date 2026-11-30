# SmartAccess · Visión artificial

## Fuente de video

El nodo CAM-PABLO-001 publica JPEG en `GET http://172.16.1.81/frame`. Su propia página recarga esa ruta y usa `GET /datos` para el contador anterior. Se verificó HTTP 200 con `Content-Type: image/jpeg`. El puerto 81 de la versión previa rechazó la conexión en la prueba actual. Se conserva el firmware instalado.

El servicio Python permite únicamente IPv4 explícitamente autorizadas en `SMARTACCESS_COUNTER_IPS`, consulta la ruta fija `/frame` y abre una sola consulta en curso por cámara. Cada cámara conserva un fotograma pendiente, que se reemplaza cuando llega otro. Express conserva en RAM el último fotograma anotado y lo entrega con sesión válida y permiso **visión**. Por defecto, la API y FastAPI se enlazan a loopback. El video original de la cámara se mantiene en la red privada del dispositivo. PostgreSQL guarda metadatos de los cruces y ningún fotograma. Los identificadores aleatorios se renuevan al perder el seguimiento o reiniciar el procesador y se usan para asociar cruces durante la sesión.

## Instalación en Windows

1. Usa Python 3.12 de 64 bits, Node.js 24 y PostgreSQL. Inicia tu instancia habitual de PostgreSQL y conserva la conexión de SmartAccess en `.env`.
2. Ejecuta `npm ci` y `powershell -ExecutionPolicy Bypass -File vision/install.ps1`. La opción `-Cpu` instala la distribución de PyTorch para CPU en una instalación nueva. En una instalación CUDA puedes fijar `SMARTACCESS_VISION_DEVICE=cpu` en `.env` para cambiar de dispositivo de inferencia.
3. Define `SMARTACCESS_VISION_TOKEN` con un secreto aleatorio de al menos 32 caracteres. Usa el mismo archivo para Express y Python. Conserva `SMARTACCESS_COUNTER_IPS=172.16.1.81` o agrega por coma otras IPv4 autorizadas.
4. Ejecuta `npm run web:build`. Si tienes un `npm start` anterior en el mismo puerto, detenlo primero.
5. Ejecuta `npm run start:all`. El iniciador aplica las migraciones, inicia Express y después FastAPI en `127.0.0.1:8010`. Usa Ctrl+C para detener ambos procesos. Abre http://127.0.0.1:3001 e inicia sesión.
6. Registra el nodo como dispositivo físico con un acceso en un edificio físico. En **Visión artificial**, selecciona el dispositivo y pulsa **Iniciar IA**. Ubica A y B sobre la imagen o ajusta sus coordenadas normalizadas. Invierte la dirección si una entrada de prueba aparece como salida.

Si solo vas a usar las funciones anteriores, puedes seguir ejecutando `npm start`. La app Android se conecta a Express desde la dirección habitual y muestra los movimientos con etiqueta **Visión artificial**. El aforo mostrado por el módulo de visión corresponde al acceso calibrado.

## Calibración y operación

- La posición seguida es el punto medio de la base del recuadro. Se requieren tres observaciones consecutivas fuera de una banda de confirmación en cada sentido. La línea es un segmento finito y la trayectoria es reciente. Una identidad sin observaciones durante más de dos segundos pierde su referencia.
- Para estimar aforo, guarda una ocupación comprobada junto con el motivo. Cambiar la configuración reinicia el seguimiento. Una interrupción de captura, el reinicio del procesador o una salida incompatible con la referencia convierten el aforo en desconocido hasta volver a calibrar. Los cruces ya confirmados se conservan.
- Al iniciar visión se pausa el contador HTTP para ese dispositivo. Para volver a `GET /datos`, detén la IA y conecta el contador desde su ficha. El histórico separa los eventos de IA del HTTP por los metadatos `vision`, y del simulador por el origen. Los datos antiguos permanecen en las mismas tablas.
- Los FPS de captura se miden por llegadas JPEG y los FPS de procesamiento por fotogramas anotados. La latencia local incluye la solicitud JPEG, la inferencia y la anotación. La utilización de GPU se consulta a NVML. El panel muestra la última imagen conocida durante una interrupción y deja de mostrar detecciones vigentes.

## Dependencias y licencias

| Componente | Versión y licencia |
|---|---|
| Ultralytics y pesos YOLO11n | 8.3.161. Pesos oficiales de la publicación v8.3.0. AGPL-3.0 o licencia Enterprise de Ultralytics. [Licencia del proveedor](https://www.ultralytics.com/license) |
| ByteTrack | Implementación incluida en Ultralytics. El proyecto original usa MIT. [ByteTrack](https://github.com/ifzhang/ByteTrack) |
| PyTorch y torchvision | 2.6.0 y 0.21.0. BSD de tres cláusulas. El perfil GPU usa las ruedas oficiales CUDA 12.4. [Versiones de PyTorch](https://docs.pytorch.org/get-started/previous-versions/#v260) |
| OpenCV y NumPy | 4.11.0.86 y 2.2.6. Apache 2.0 y BSD de tres cláusulas respectivamente. |
| FastAPI, Uvicorn y HTTPX | 0.115.12, 0.34.3 y 0.28.1. MIT, BSD de tres cláusulas y BSD de tres cláusulas respectivamente. |

Los pins del servicio están en `vision/requirements.txt` y las dependencias transitivas de Windows en `vision/constraints-win.txt`. Las ruedas de PyTorch se fijan en `vision/install.ps1`. Consulta la licencia de Ultralytics antes de distribuir SmartAccess con esta integración.

## Pruebas y capturas

- `python -m unittest discover -s vision` prueba seguimiento geométrico con trayectorias sintéticas.
- `npm test` comprueba permisos, exclusión de modos, deduplicación, aforo, persistencia y Socket.IO. Para repetir contra PostgreSQL de servidor usa un esquema exclusivo y la variable `SMARTACCESS_TEST_DATABASE_URL`.
- `vision/.venv/Scripts/python.exe vision/benchmark.py RUTA_IMAGEN` comprueba inferencia de una persona, varias personas, otros objetos, identidades ByteTrack y tiempos de inferencia. Proporciona una imagen de prueba autorizada. Usa `--cpu` para comparar.
- Para las capturas de la Actividad 3.6, usa una prueba autorizada y toma una imagen del panel con la línea virtual y las métricas, otra del historial filtrado por el dispositivo y otra de la bitácora con la calibración. Oculta credenciales y evita incluir imágenes identificables de personas en la entrega si no están autorizadas.

### Resultados de esta implementación

| Verificación | Resultado |
|---|---|
| Python | 7 pruebas aprobadas, incluidas inmovilidad, cruce incompleto, reentrada, dos identidades, inversión de dirección y desconexión/reconexión JPEG controlada. |
| Backend | 6 pruebas aprobadas en PGlite y 6 en PostgreSQL 18.6. Se verificaron exclusión de fuentes, protección de las rutas del procesador, persistencia idempotente, aforo desconocido tras interrupción y notificación Socket.IO. |
| Inferencia y seguimiento sintético | La [imagen de ejemplo de Ultralytics](https://ultralytics.com/images/bus.jpg) produjo 3 personas y un autobús. El recorte produjo 1 persona. Con el recorte animado, YOLO11n y ByteTrack confirmaron 1 entrada y 1 salida tanto en GPU como en CPU. |
| RTX 3050 Laptop GPU | 41.43 FPS en la corrida de inferencia y seguimiento a 480 px, mediana 22.05 ms. CPU en la misma prueba, 20.54 FPS y mediana 43.60 ms. Se excluyeron 6 iteraciones de calentamiento y la prueba no incluye el tiempo de red. |
| Cámara real y Edge | En un esquema de prueba separado, el panel mostró el fotograma procesado con CUDA. La muestra registró 6.9 FPS de captura, 6.8 FPS de procesamiento, 188 ms de latencia local y 2 detecciones de personas. La ruta de fotogramas sin sesión devolvió HTTP 401. |
| Android y arranque | El APK de depuración compiló. Express y FastAPI respondieron en los puertos 3001 y 8010. |

Queda pendiente calibrar el acceso real en la base habitual y validar el sentido con cruces físicos controlados. La app Android quedó compilada y falta ejecutar la verificación en teléfono o emulador.
