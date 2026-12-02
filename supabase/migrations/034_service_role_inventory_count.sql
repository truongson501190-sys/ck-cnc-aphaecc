BEGIN;

REVOKE ALL ON TABLE public.inventory_count_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.inventory_count_lines FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.inventory_count_sessions
  TO service_role;
GRANT SELECT, INSERT
  ON TABLE public.inventory_count_lines
  TO service_role;
GRANT SELECT
  ON TABLE public.v_stock_on_hand
  TO service_role;

COMMIT;
