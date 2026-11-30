
CREATE TABLE IF NOT EXISTS roles (id text PRIMARY KEY, nombre text NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS modulos (id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS permisos (rol_id text REFERENCES roles, modulo_id text REFERENCES modulos, escritura boolean NOT NULL DEFAULT false, PRIMARY KEY(rol_id,modulo_id));
CREATE TABLE IF NOT EXISTS usuarios (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, nombre text NOT NULL, correo text NOT NULL UNIQUE, password_hash text NOT NULL, rol_id text NOT NULL REFERENCES roles, activo boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS edificios (id text PRIMARY KEY, nombre text NOT NULL, descripcion text NOT NULL DEFAULT '', capacidad int NOT NULL CHECK(capacidad>0), aforo int NOT NULL DEFAULT 0 CHECK(aforo>=0), activo boolean NOT NULL DEFAULT true, demostrativo boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS accesos (id text PRIMARY KEY, edificio_id text NOT NULL REFERENCES edificios, nombre text NOT NULL, activo boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS dispositivos (id text PRIMARY KEY, acceso_id text NOT NULL REFERENCES accesos, sensor_id text NOT NULL UNIQUE, nombre text NOT NULL, modelo text NOT NULL, tipo text NOT NULL, intervalo int NOT NULL CHECK(intervalo>0), origen text NOT NULL CHECK(origen IN ('simulador','fisico')), token_hash text NOT NULL, ultima_comunicacion timestamptz, registrado timestamptz NOT NULL DEFAULT now(), activo boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS eventos_monitoreo (event_id uuid PRIMARY KEY, dispositivo_id text NOT NULL REFERENCES dispositivos, acceso_id text NOT NULL REFERENCES accesos, edificio_id text NOT NULL REFERENCES edificios, tipo text NOT NULL CHECK(tipo IN ('entrada','salida')), cantidad int NOT NULL CHECK(cantidad>0), confirmado int NOT NULL CHECK(confirmado>=0 AND confirmado<=cantidad), aforo int NOT NULL CHECK(aforo>=0), fecha timestamptz NOT NULL, origen text NOT NULL CHECK(origen IN ('simulador','fisico')));
CREATE INDEX IF NOT EXISTS eventos_edificio_fecha ON eventos_monitoreo(edificio_id,fecha DESC);
CREATE INDEX IF NOT EXISTS eventos_fecha ON eventos_monitoreo(fecha DESC,event_id);
CREATE INDEX IF NOT EXISTS eventos_dispositivo ON eventos_monitoreo(dispositivo_id,fecha DESC);
CREATE INDEX IF NOT EXISTS eventos_acceso ON eventos_monitoreo(acceso_id,fecha DESC);
CREATE TABLE IF NOT EXISTS alertas (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, clave text NOT NULL, importancia text NOT NULL, mensaje text NOT NULL, fecha timestamptz NOT NULL DEFAULT now(), resuelta timestamptz, atendida timestamptz, atendida_por bigint REFERENCES usuarios);
CREATE UNIQUE INDEX IF NOT EXISTS alertas_condicion ON alertas(clave) WHERE resuelta IS NULL;
CREATE TABLE IF NOT EXISTS reportes (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, usuario_id bigint NOT NULL REFERENCES usuarios, filtros jsonb NOT NULL, formato text NOT NULL, fecha timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS auditoria (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, usuario_id bigint REFERENCES usuarios, accion text NOT NULL, fecha timestamptz NOT NULL DEFAULT now());

