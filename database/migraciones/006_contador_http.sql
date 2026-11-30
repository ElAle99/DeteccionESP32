ALTER TABLE dispositivos
 ADD COLUMN IF NOT EXISTS ip_contador text UNIQUE,
 ADD COLUMN IF NOT EXISTS monitoreo_http boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS revision_contador bigint NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS contador_entradas int,
 ADD COLUMN IF NOT EXISTS contador_salidas int,
 ADD COLUMN IF NOT EXISTS intento_contador timestamptz,
 ADD COLUMN IF NOT EXISTS error_contador boolean NOT NULL DEFAULT false;

ALTER TABLE eventos_monitoreo ALTER COLUMN aforo DROP NOT NULL;
