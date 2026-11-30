ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS vision jsonb;
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS vision_aforo int CHECK (vision_aforo>=0);
ALTER TABLE eventos_monitoreo ADD COLUMN IF NOT EXISTS vision jsonb;
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS vision_run uuid;
ALTER TABLE dispositivos ADD COLUMN IF NOT EXISTS vision_contact timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS dispositivos_camara_ip
 ON dispositivos ((COALESCE(CASE WHEN vision->>'enabled'='true' THEN vision->>'ip' END,ip_contador)));
