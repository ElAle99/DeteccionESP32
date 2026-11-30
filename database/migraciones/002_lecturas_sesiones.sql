
CREATE TABLE IF NOT EXISTS lecturas_sensores (event_id uuid PRIMARY KEY, dispositivo_id text NOT NULL REFERENCES dispositivos, acceso_id text NOT NULL REFERENCES accesos, variable text NOT NULL, valor int NOT NULL, unidad text NOT NULL, fecha timestamptz NOT NULL, origen text NOT NULL CHECK(origen IN ('simulador','fisico')));
CREATE INDEX IF NOT EXISTS lecturas_dispositivo_fecha ON lecturas_sensores(dispositivo_id,fecha DESC);
CREATE TABLE IF NOT EXISTS sesiones (token_hash text PRIMARY KEY, usuario_id bigint NOT NULL REFERENCES usuarios, vence timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS sesiones_vence ON sesiones(vence);

