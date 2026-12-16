ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS hold_start_date DATE;

COMMENT ON COLUMN public.production_plans.hold_start_date IS
  'Ngày bắt đầu Hold (null = không đang Hold)';
