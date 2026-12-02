BEGIN;

GRANT SELECT ON TABLE public.user_permissions TO service_role;

COMMIT;
