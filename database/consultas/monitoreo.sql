SELECT id, nombre, aforo, capacidad, round(100.0 * aforo / capacidad, 1) AS ocupacion_pct
FROM edificios ORDER BY nombre;

SELECT e.fecha, b.nombre AS edificio, a.nombre AS acceso, e.dispositivo_id, e.tipo, e.cantidad, e.confirmado, e.origen
FROM eventos_monitoreo e
JOIN edificios b ON b.id=e.edificio_id JOIN accesos a ON a.id=e.acceso_id
ORDER BY e.fecha DESC, e.event_id LIMIT 25;

SELECT dispositivo_id, variable, origen, count(*) AS lecturas, max(fecha) AS ultima_lectura
FROM lecturas_sensores GROUP BY 1,2,3 ORDER BY 1,2;
