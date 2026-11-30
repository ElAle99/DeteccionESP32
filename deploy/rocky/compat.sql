BEGIN;
ALTER TABLE public.configuraciones_dispositivo ADD COLUMN IF NOT EXISTS smartaccess jsonb NOT NULL DEFAULT '{}';
ALTER TABLE public.eventos_conteo ADD COLUMN IF NOT EXISTS smartaccess jsonb;
CREATE INDEX IF NOT EXISTS smartaccess_conteo_fecha ON public.eventos_conteo(ocurrido_en DESC);
INSERT INTO public.modulos(clave,nombre) VALUES ('SA_VISION','Vision artificial') ON CONFLICT(clave) DO NOTHING;
COMMIT;
