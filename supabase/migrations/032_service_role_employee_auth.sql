BEGIN;

GRANT SELECT ON TABLE public.employees TO service_role;

COMMIT;
