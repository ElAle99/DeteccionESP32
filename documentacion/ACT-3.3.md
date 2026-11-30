# Act. 3.3 · Desarrollo de aplicación de simulador de sensores

El simulador de terminal se ejecuta de forma independiente a Android. El modo local genera y muestra JSON y mantiene un contador de demostración. El modo conectado envía lotes de lecturas a `POST /api/sensores/lecturas` con un token Bearer propio de cada dispositivo.

## Variables y perfiles

| Variable | Unidad | Dominio |
|---|---|---|
| presencia | booleano | 0 o 1 |
| personas_detectadas | personas | 0 a 3 |
| entradas | personas | 0 a 3 |
| salidas | personas | 0 a 3 |
| direccion | codigo | −1 salida, 0 reposo, 1 entrada |
| sensor_a, sensor_b | booleano | 0 o 1, solo perfil infrarrojo |

El perfil `camera` genera resultados de conteo procesados. El perfil `infrared` genera la secuencia 00 → 10 → 11 → 01 → 00 para entrar y recorre el orden inverso para salir. Cada cruce IR cuenta una persona. Los rangos corresponden al modelo de simulación. Los tres dispositivos de muestra trabajan cada 500, 1000 y 2000 ms.

## Configuración y ejecución

```sh
npm run simulate -- --config simulator/config/default.json --json --ticks 10
npm run simulate -- --config simulator/config/default.json --connected
```

El archivo de configuración permite elegir semilla y definir perfiles, frecuencia, personas máximas y variables de entorno del token por dispositivo. En el modo conectado, si no se proporciona `tokenEnv`, se usa `IOT_DEMO_TOKEN` seguido de dos puntos y del sufijo numérico en los tres dispositivos de demostración. El horario de Cancún modula la probabilidad de flujo. La aplicación simula reposo, desconexiones periódicas, reconexiones y rachas de entradas; la capacidad del edificio define cuándo se alcanza una alerta de sobrecupo. Se puede reducir la capacidad de un edificio de demostración desde el módulo Edificios para observar estas alertas antes.

Cada registro lleva `sensor_id`, `device_id`, `access_id`, `event_id` UUID, `variable`, `value`, `unit`, `timestamp` ISO 8601 y `source=simulador`. Los reintentos de red reutilizan exactamente los UUID del lote. Una cola acotada en memoria mantiene los lotes pendientes hasta que vuelve la red. El servidor serializa cambios concurrentes mediante bloqueos y rechaza la duplicación por clave primaria. Las salidas confirmadas se limitan al aforo conocido. Los periodos de desconexión simulada suspenden las lecturas del dispositivo para que el servidor pueda detectar el silencio.
