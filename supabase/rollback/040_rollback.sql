BEGIN;

DROP TRIGGER IF EXISTS stock_ledger_capture_actor_device ON public.stock_ledger;
DROP FUNCTION IF EXISTS public.capture_stock_ledger_actor_and_device();

DROP FUNCTION IF EXISTS public.post_inventory_count(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.post_inventory_count(p_session_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session public.inventory_count_sessions%ROWTYPE;
  v_line    RECORD;
  v_ids     UUID[] := ARRAY[]::UUID[];
  v_id      UUID;
  v_entries INT := 0;
BEGIN
  SELECT * INTO v_session
    FROM public.inventory_count_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'inventory_count_session not found: %', p_session_id
      USING ERRCODE = 'no_data_found';
  END IF;
  IF v_session.status NOT IN ('planned', 'in_progress') THEN
    RAISE EXCEPTION 'session status % cannot be posted', v_session.status;
  END IF;

  FOR v_line IN
    SELECT * FROM public.inventory_count_lines
     WHERE session_id = p_session_id
       AND counted_qty IS NOT NULL
       AND variance_qty <> 0
  LOOP
    v_id := public.post_stock_movement(
      v_session.warehouse_id,
      v_line.product_id,
      'ADJUSTMENT',
      v_line.variance_qty,
      COALESCE(v_line.unit_cost, 0),
      'ADJ',
      p_session_id::TEXT,
      v_line.id::TEXT,
      'inv-count:' || p_session_id::TEXT,
      NULL,
      v_session.created_by,
      'Inventory count adjustment',
      now(),
      'inv-count:' || p_session_id::TEXT || ':' || v_line.id::TEXT,
      TRUE
    );
    v_ids := array_append(v_ids, v_id);
    v_entries := v_entries + 1;
  END LOOP;

  UPDATE public.inventory_count_sessions
     SET status       = 'posted',
         posted_by    = COALESCE(posted_by, v_session.created_by),
         posted_at    = now(),
         completed_by = COALESCE(completed_by, v_session.created_by),
         completed_at = COALESCE(completed_at, now()),
         updated_at   = now()
   WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', p_session_id,
    'ledger_entry_ids', to_jsonb(v_ids),
    'entries_posted', v_entries
  );
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.post_inventory_count(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_inventory_count(UUID) TO service_role;

ALTER TABLE public.stock_ledger
  DROP COLUMN IF EXISTS device_info,
  DROP COLUMN IF EXISTS user_id;

COMMIT;
