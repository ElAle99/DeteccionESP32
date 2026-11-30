# Act. 3.1 · Diseño de PostgreSQL

[Esquema inicial](../database/estructura/001_base.sql) con roles, usuarios, módulos, permisos, edificios, accesos, dispositivos, eventos, alertas, reportes y auditoría. [Migraciones](../database/migraciones/) para lecturas, sesiones y catálogos. [Datos ficticios](../database/registros/) y [consultas de monitoreo](../database/consultas/monitoreo.sql).

Un edificio tiene muchos accesos. Un acceso puede tener varios dispositivos. Un dispositivo genera lecturas crudas y movimientos con un UUID único. Cada movimiento conserva el edificio, acceso, dispositivo y origen de la detección. Usuarios se asocian a roles y los permisos relacionan roles y módulos. Auditoría asocia usuarios con operaciones administrativas y Reportes conserva los filtros y fecha de generación.

La recepción de lecturas autentica el token IoT y valida el formato y el origen. La transacción bloquea el edificio y sus referencias, inserta las lecturas idempotentes, incorpora movimientos y actualiza el aforo y las condiciones de alerta. El historial conserva cantidades detectadas y confirmadas. Las lecturas válidas de presencia o reposo actualizan la salud del dispositivo sin modificar el aforo.

Las fechas de filtrado se interpretan en America/Cancun y PostgreSQL guarda instantes como `timestamptz`. Las consultas parametrizadas validan filtros y rangos. Las alertas activas se identifican por condición única. Las credenciales de usuarios se derivan con scrypt, y PostgreSQL guarda hashes de tokens IoT y sesiones.
