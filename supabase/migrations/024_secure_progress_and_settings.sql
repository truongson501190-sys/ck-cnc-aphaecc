BEGIN;

ALTER TABLE public.progress_tracking ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS progress_tracking_all ON public.progress_tracking;
DROP POLICY IF EXISTS system_settings_all ON public.system_settings;

REVOKE ALL PRIVILEGES ON TABLE public.progress_tracking FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.system_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.progress_tracking TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.system_settings TO service_role;

COMMIT;
