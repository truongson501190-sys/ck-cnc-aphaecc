BEGIN;

ALTER TABLE public.stock_ledger
  ADD COLUMN IF NOT EXISTS user_id TEXT,
  ADD COLUMN IF NOT EXISTS device_info JSONB;

UPDATE public.stock_ledger
   SET user_id = COALESCE(NULLIF(user_id, ''), NULLIF(created_by, ''))
 WHERE user_id IS NULL OR user_id = '';

CREATE OR REPLACE FUNCTION public.capture_stock_ledger_actor_and_device()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_headers JSONB;
  v_authenticated_msnv TEXT;
  v_user_agent TEXT;
  v_origin TEXT;
BEGIN
  v_headers := COALESCE(
    NULLIF(current_setting('request.headers', true), '')::JSONB,
    '{}'::JSONB
  );
  v_authenticated_msnv := NULLIF(auth.jwt() -> 'app_metadata' ->> 'msnv', '');
  NEW.user_id := COALESCE(
    v_authenticated_msnv,
    NULLIF(NEW.user_id, ''),
    NULLIF(NEW.created_by, '')
  );

  IF NEW.user_id IS NULL THEN
    RAISE EXCEPTION 'stock ledger entry requires an authenticated user'
      USING ERRCODE = '42501';
  END IF;

  v_user_agent := COALESCE(
    NULLIF(v_headers ->> 'x-client-user-agent', ''),
    NULLIF(v_headers ->> 'user-agent', '')
  );
  v_origin := COALESCE(
    NULLIF(v_headers ->> 'x-client-origin', ''),
    NULLIF(v_headers ->> 'origin', '')
  );

  IF NEW.device_info IS NULL OR NEW.device_info = '{}'::JSONB THEN
    IF v_user_agent IS NULL THEN
      RAISE EXCEPTION 'stock ledger entry requires device information'
        USING ERRCODE = '22023';
    END IF;

    NEW.device_info := jsonb_build_object(
      'user_agent', v_user_agent,
      'origin', v_origin
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_ledger_capture_actor_device ON public.stock_ledger;
CREATE TRIGGER stock_ledger_capture_actor_device
  BEFORE INSERT ON public.stock_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.capture_stock_ledger_actor_and_device();

COMMENT ON COLUMN public.stock_ledger.user_id IS
  'Authenticated employee MSNV responsible for posting the movement.';
COMMENT ON COLUMN public.stock_ledger.device_info IS
  'Request user-agent and origin captured when the movement is posted.';

DROP FUNCTION IF EXISTS public.post_inventory_count(UUID);

CREATE FUNCTION public.post_inventory_count(
  p_session_id UUID,
  p_posted_by TEXT
)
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
  IF NULLIF(p_posted_by, '') IS NULL THEN
    RAISE EXCEPTION 'posting employee is required'
      USING ERRCODE = '42501';
  END IF;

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
     ORDER BY product_id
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
      p_posted_by,
      'Inventory count adjustment',
      now(),
      'inv-count:' || p_session_id::TEXT || ':' || v_line.id::TEXT,
      FALSE
    );
    v_ids := array_append(v_ids, v_id);
    v_entries := v_entries + 1;
  END LOOP;

  UPDATE public.inventory_count_sessions
     SET status       = 'posted',
         posted_by    = COALESCE(posted_by, p_posted_by),
         posted_at    = now(),
         completed_by = COALESCE(completed_by, p_posted_by),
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

REVOKE ALL PRIVILEGES ON FUNCTION public.post_inventory_count(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_inventory_count(UUID, TEXT) TO service_role;

COMMIT;
