BEGIN;

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS supabase_auth_id UUID
  REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS employees_supabase_auth_id_key
  ON public.employees (supabase_auth_id)
  WHERE supabase_auth_id IS NOT NULL;

COMMIT;
