ALTER TABLE edificios ADD COLUMN IF NOT EXISTS aforo_calibrado_en timestamptz;
ALTER TABLE lecturas_sensores ADD COLUMN IF NOT EXISTS edificio_id text REFERENCES edificios;
UPDATE lecturas_sensores l SET edificio_id=a.edificio_id FROM accesos a
WHERE l.acceso_id=a.id AND l.edificio_id IS NULL;
CREATE INDEX IF NOT EXISTS lecturas_canal_reciente ON lecturas_sensores(dispositivo_id,sensor_id,variable,fecha DESC,event_id DESC);
