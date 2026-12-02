# SmartAccess · Actividad 3.7

Instala [SmartAccess Usuario](SmartAccess-Usuario-Act3.7.apk) en Android 8.0 o posterior. La APK de pruebas se instala junto a SmartAccess Administración y se conecta al servidor Rocky Linux desde la red local. Inicia sesión con una cuenta existente que tenga permiso de lectura de **Monitoreo**. Selecciona **Datos reales** o **Simulación** y el edificio que deseas consultar. Los totales de entradas y salidas corresponden al resumen del servidor. Si la conexión se pierde, la pantalla conserva la última lectura del origen y edificio seleccionados y muestra su fecha y el estado **Datos no actualizados**.

## Compilación y pruebas

Desde `android`, con JDK y Android SDK instalados:

```powershell
.\gradlew.bat :app:assembleUsuarioDebug :app:assembleAdminDebug
```

Los APK quedan bajo `app/build/outputs/apk/usuario/debug` y `app/build/outputs/apk/admin/debug`. La entrega usa la firma de desarrollo. Para preparar una compilación de distribución, configura la firma y pasa la dirección HTTPS institucional con `-PsmartaccessUserServer=https://servidor`.

Para repetir la prueba de usuario, inicia `node android/test-fixtures/user-monitor.mjs` desde la raíz con las dependencias JavaScript instaladas. Usa un emulador Android y ejecuta:

```powershell
.\gradlew.bat :app:connectedUsuarioDebugAndroidTest -PsmartaccessUserServer=http://10.0.2.2:3002 -Pandroid.testInstrumentationRunnerArguments.class=mx.upb.smartaccess.UserMonitorFlowTest
.\gradlew.bat :app:connectedAdminDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=mx.upb.smartaccess.LoginTest
```

## Resultados

| Prueba | Resultado |
| --- | --- |
| Compilación e instalación en emulador de las dos variantes | Correcta |
| Inicio de sesión, Socket.IO, incrementos de entradas y cambios de ocupación de 5 a 6 y de 6 a 5 | Correctos con fixture |
| Corte, conservación de la lectura, reconexión y recuperación de las actualizaciones | Correctos con fixture |
| Separación de orígenes, identificación visible de la simulación y exclusión de controles administrativos | Correctas con fixture |
| Pantalla de inicio de sesión de la variante administrativa | Prueba instrumentada correcta |
| API Rocky Linux | `GET /api/salud` devolvió `{"estado":"activo"}` |
| Cuenta real, simulador Act. 3.3, cruce con sensor físico y tableta física | Pendientes de validación integral |

El endpoint de Rocky Linux entrega el aforo por edificio como no disponible. La aplicación muestra el aforo únicamente cuando el servicio lo proporciona como válido. La APK de pruebas limita HTTP a las direcciones de pruebas ya autorizadas en Android; la distribución requiere HTTPS.

## Archivos

- `app/build.gradle` y `app/src/usuario/` definen la variante, el lanzador y la pantalla de monitoreo.
- `Data.kt` y `MainActivity.kt` reutilizan autenticación, Socket.IO y caché Android, con selección de origen para la variante de usuario.
- `app/src/androidTestAdmin/` conserva la prueba de monitoreo administrativo. `app/src/androidTestUsuario/` y `test-fixtures/` prueban el flujo de usuario con un servidor local aislado.
- El alcance del commit es `android/`. Se conservaron las ediciones locales preexistentes fuera de ese directorio.
