-- Cada consulta debe devolver cero registros.
SELECT id FROM edificios WHERE aforo < 0 OR capacidad <= 0;
SELECT event_id FROM eventos_monitoreo WHERE confirmado < 0 OR confirmado > cantidad OR aforo < 0;
SELECT event_id FROM lecturas_sensores GROUP BY event_id HAVING count(*) > 1;
SELECT clave FROM alertas WHERE resuelta IS NULL GROUP BY clave HAVING count(*) > 1;
SELECT e.event_id FROM eventos_monitoreo e JOIN edificios b ON b.id=e.edificio_id
WHERE (e.origen='simulador') IS DISTINCT FROM b.demostrativo;
