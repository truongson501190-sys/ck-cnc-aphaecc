BEGIN;

DO $$
DECLARE
  routine RECORD;
BEGIN
  FOR routine IN
    SELECT p.oid::regprocedure AS signature, p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         'post_stock_movement',
         'post_warehouse_movement',
         'post_warehouse_movement_weighted_average'
       )
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON FUNCTION %s FROM PUBLIC, anon, authenticated',
      routine.signature
    );

    IF routine.proname IN (
      'post_warehouse_movement',
      'post_warehouse_movement_weighted_average'
    ) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION %s TO service_role',
        routine.signature
      );
    END IF;
  END LOOP;
END
$$;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.stock_ledger
  FROM PUBLIC, anon, authenticated;
GRANT INSERT, UPDATE, DELETE
  ON TABLE public.stock_ledger
  TO service_role;

COMMIT;
