ALTER TABLE lecturas_sensores ADD COLUMN IF NOT EXISTS sensor_id text;
UPDATE lecturas_sensores l SET sensor_id=d.sensor_id FROM dispositivos d
WHERE l.dispositivo_id=d.id AND l.sensor_id IS NULL;
ALTER TABLE lecturas_sensores ALTER COLUMN sensor_id SET NOT NULL;
