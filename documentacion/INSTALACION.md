# Manual de instalación

## Servidor y base de datos

Requisitos. Node.js 24, PostgreSQL local y una cuenta con permisos sobre una base vacía de desarrollo. Desde psql o pgAdmin crea una base llamada `smartaccess`. Copia `.env.example` a `.env` y sustituye los valores con credenciales privadas. Codifica los caracteres reservados de la contraseña incluida en la URL según RFC 3986. La inicialización ejecuta el esquema, las migraciones y los datos ficticios en una transacción. Puedes repetirla con la misma configuración. La cuenta inicial y los dispositivos existentes conservan sus credenciales si repites la inicialización.

```powershell
npm ci
npm run db:init
npm start
```

Comprueba `http://127.0.0.1:3001/api/salud`. Abre otra terminal y ejecuta `npm run simulate -- --connected`. Cada sensor imprime sus lecturas JSON. Para consultar el almacenamiento usa las [consultas SQL](../database/consultas/monitoreo.sql).

## Windows, ESP32 y celular en la misma red

Con la base local ya preparada y PostgreSQL en marcha, ejecuta `iniciar-smartaccess.bat --lan` desde la raíz. El lanzador abre el backend, espera `/api/salud` y abre el simulador en otra ventana. Para limitarlo al equipo, omite `--lan` y conserva `BIND_HOST=127.0.0.1` en `.env`. El lanzador usa la base indicada en `.env`. La inicialización de una base nueva sigue siendo un paso explícito.

Durante esta revisión Windows mostró **10.1.0.24** en su adaptador Wi‑Fi. Confirma con `ipconfig` que tu IPv4 sigue siendo esa y que corresponde a la red del ESP32 y del celular. Con el puerto (por defecto 3001), la URL base de ejemplo es `http://10.1.0.24:3001`. Si `PORT` cambia, alinea también `SMARTACCESS_API` en `.env`, `SERVER_URL` en el ESP32 y la URL en Android. El ESP32 requiere una red Wi‑Fi de 2,4 GHz. Usa una red privada sin aislamiento entre clientes, permite TCP 3001 en el firewall solo para esa red y verifica la ruta de salud desde el navegador del celular antes de iniciar sesión. No publiques ese puerto en el router. Para una instalación fuera de la LAN configura HTTPS con WebSocket en el proxy y una CA de confianza para el ESP32.

| Método y ruta | Uso |
|---|---|
| `GET /api/salud` | Verificar conexión desde Windows, ESP32 o el celular |
| `POST /api/login` | Iniciar sesión en Android |
| `GET /api/dispositivos`, `POST /api/dispositivos` | Consultar y registrar dispositivos con permisos de usuario |
| `PUT /api/dispositivos/:id` | Editar o rotar el token individual |
| `POST /api/sensores/lecturas` | Enviar JSON con `source: "fisico"` y `Authorization: Bearer <token IoT>` |
| `GET /api/dashboard?edificio=<id>` | Consultar aforo con sesión Android |
| `/socket.io/` | Recibir la señal `cambio` para sincronizar el aforo de Android |

En el celular abre **Configurar servidor** en el inicio de sesión y pega la URL base, sin `/api`. Si ya estaba iniciada una sesión con otra URL, ciérrala para volver a la configuración. Para programar la placa y enviar la primera lectura, sigue el [manual del ESP32](../firmware/esp32-s3/README.md).

## Android Studio y APK

Abre la carpeta `android` y elige JDK 21 o 17 para Gradle. Instala Android SDK 36 y las herramientas de compilación. En Windows puedes ejecutar `./gradlew.bat :app:assembleDebug`; en otros sistemas usa `./gradlew :app:assembleDebug`. El APK de desarrollo se escribe en `android/app/build/outputs/apk/debug/app-debug.apk`. La versión 1.0.0 requiere Android 8.0 o posterior. Admite ARM y x86 mediante el mismo APK.

- **Emulador de Android Studio.** Usa `http://10.0.2.2:3001` en «Configurar servidor».
- **Celular físico por USB.** Activa la depuración USB, acepta el equipo y ejecuta `adb reverse tcp:3001 tcp:3001`. Configura `http://127.0.0.1:3001` en la app.
- **Celular físico por Wi‑Fi.** Conecta ambos equipos a la misma red privada y cambia `BIND_HOST` a la IP LAN del equipo servidor. Autoriza el puerto 3001 solo en esa red. Configura en Android la IP y el puerto asignados. Para acceso externo usa un origen HTTPS con WebSocket habilitado en el proxy.

Instala con `adb install -r SmartAccess-v1.0.0.apk` o abre el archivo desde el instalador de Android. El APK de la entrega utiliza firma de depuración para instalación directa. Para distribuirlo con una firma institucional, genera una compilación de lanzamiento desde Android Studio con un almacén de claves institucional.

## Uso

Selecciona el edificio en Inicio o Monitoreo. Los movimientos incluyen el origen, el dispositivo y el número confirmado. En Historial usa «Aplicar filtros» y la paginación. En Reportes selecciona el periodo y formato; después pulsa «Descargar» o «Compartir». En Más puedes crear usuarios y asignar los perfiles Administrador, Operador o Consultor según tus permisos.

Para recibir alertas locales al abrir la aplicación, habilita notificaciones en Más → Configuración. Las alertas persistidas se recuperan del servidor cuando regresa la conexión. La futura integración push puede usar una cola de alertas y un proveedor FCM. La versión actual entrega notificaciones locales durante la supervisión activa.
