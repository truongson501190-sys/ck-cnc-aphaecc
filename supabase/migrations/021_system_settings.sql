CREATE TABLE IF NOT EXISTS public.system_settings (
  id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS system_settings_all ON public.system_settings;
CREATE POLICY system_settings_all ON public.system_settings
  FOR ALL USING (true) WITH CHECK (true);
GRANT ALL ON public.system_settings TO anon, authenticated;
