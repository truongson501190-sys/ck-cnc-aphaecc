ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS operation_no INT DEFAULT 1;
