BEGIN;

UPDATE public.employees
   SET role = 'user'
 WHERE role IS NULL OR btrim(role) = '';

ALTER TABLE public.employees
  ALTER COLUMN role SET DEFAULT 'user',
  ALTER COLUMN role SET NOT NULL;

COMMIT;
