CREATE TABLE IF NOT EXISTS public.production_plan_holidays (
  holiday_date DATE PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.production_plan_holidays ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS production_plan_holidays_all ON public.production_plan_holidays;
CREATE POLICY production_plan_holidays_all ON public.production_plan_holidays
  FOR ALL USING (true) WITH CHECK (true);
GRANT ALL ON public.production_plan_holidays TO anon, authenticated;

COMMENT ON TABLE public.production_plan_holidays IS 'Shared holidays excluded from Production Plan Pro working-day calculations.';
