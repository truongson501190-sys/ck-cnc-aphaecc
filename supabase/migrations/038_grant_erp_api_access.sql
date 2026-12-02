BEGIN;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.employees, public.user_permissions
  TO service_role;

COMMIT;
