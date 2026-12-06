BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_delete_by_employee_1118()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_jwt JSONB := auth.jwt();
BEGIN
  IF TG_TABLE_NAME IN ('employees', 'users', 'user_records')
     AND to_jsonb(OLD) ->> 'msnv' = '1118' THEN
    RAISE EXCEPTION 'The protected administrator account cannot be deleted'
      USING ERRCODE = '42501';
  END IF;

  IF v_jwt ->> 'role' = 'service_role' THEN
    RETURN OLD;
  END IF;

  IF v_jwt IS NULL AND session_user IN ('postgres', 'supabase_admin') THEN
    RETURN OLD;
  END IF;

  IF v_jwt -> 'app_metadata' ->> 'msnv' IS DISTINCT FROM '1118' THEN
    RAISE EXCEPTION 'Only employee 1118 may delete records'
      USING ERRCODE = '42501';
  END IF;

  RETURN OLD;
END;
$$;

DO $$
DECLARE
  v_table RECORD;
BEGIN
  FOR v_table IN
    SELECT namespace.nspname, relation.relname
      FROM pg_class AS relation
      JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
     WHERE namespace.nspname = 'public'
       AND relation.relkind IN ('r', 'p')
       AND NOT relation.relispartition
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS restrict_delete_to_employee_1118 ON %I.%I',
      v_table.nspname,
      v_table.relname
    );
    EXECUTE format(
      'CREATE TRIGGER restrict_delete_to_employee_1118
       BEFORE DELETE ON %I.%I
       FOR EACH ROW EXECUTE FUNCTION public.enforce_delete_by_employee_1118()',
      v_table.nspname,
      v_table.relname
    );
  END LOOP;
END;
$$;

COMMIT;
