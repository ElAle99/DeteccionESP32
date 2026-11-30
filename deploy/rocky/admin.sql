BEGIN;
ALTER TABLE public.ubicaciones ADD COLUMN IF NOT EXISTS smartaccess_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.telemetria_dispositivo ADD COLUMN IF NOT EXISTS smartaccess_evento uuid;
CREATE UNIQUE INDEX IF NOT EXISTS smartaccess_telemetria_evento ON public.telemetria_dispositivo(smartaccess_evento);
COMMIT;
