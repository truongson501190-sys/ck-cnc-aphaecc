ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS sort_order INT;

COMMENT ON COLUMN public.production_plans.sort_order IS
  'Thứ tự thủ công trong nhóm máy (null = auto-sort theo Act. Start)';
