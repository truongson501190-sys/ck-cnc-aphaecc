-- 015_inventory_count.sql
-- Tạo bảng kiểm kê kho – bắt buộc phải có TRƯỚC 014 (audit trigger tham chiếu 2 bảng này).
-- Idempotent: chạy lại an toàn kể cả khi bảng đã tồn tại từ migration khác.

BEGIN;

-- ----------------------------------------------------------------------------
-- 1) inventory_count_sessions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_count_sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','counting','posted','cancelled')),
  started_by   TEXT,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_by TEXT,
  completed_at TIMESTAMPTZ,
  posted_by    TEXT,
  posted_at    TIMESTAMPTZ,
  notes        TEXT,
  metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Backfill cột phòng trường hợp bảng đã tồn tại phiên bản cũ
ALTER TABLE public.inventory_count_sessions
  ADD COLUMN IF NOT EXISTS completed_by TEXT,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS posted_by    TEXT,
  ADD COLUMN IF NOT EXISTS posted_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at   TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_inv_count_sessions_warehouse
  ON public.inventory_count_sessions (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_sessions_status
  ON public.inventory_count_sessions (status);
CREATE INDEX IF NOT EXISTS idx_inv_count_sessions_started
  ON public.inventory_count_sessions (started_at DESC);

-- ----------------------------------------------------------------------------
-- 2) inventory_count_lines
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_count_lines (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  UUID NOT NULL
              REFERENCES public.inventory_count_sessions(id) ON DELETE CASCADE,
  product_id  TEXT NOT NULL,
  system_qty  NUMERIC(18,4) NOT NULL DEFAULT 0,
  counted_qty NUMERIC(18,4),
  variance    NUMERIC(18,4)
              GENERATED ALWAYS AS (COALESCE(counted_qty,0) - system_qty) STORED,
  unit_cost   NUMERIC(18,4) DEFAULT 0,
  note        TEXT,
  counted_by  TEXT,
  counted_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, product_id)
);

ALTER TABLE public.inventory_count_lines
  ADD COLUMN IF NOT EXISTS unit_cost  NUMERIC(18,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS counted_by TEXT,
  ADD COLUMN IF NOT EXISTS counted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_inv_count_lines_session
  ON public.inventory_count_lines (session_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_lines_product
  ON public.inventory_count_lines (product_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_lines_variance
  ON public.inventory_count_lines (session_id) WHERE variance <> 0;

-- ----------------------------------------------------------------------------
-- 3) RLS
-- ----------------------------------------------------------------------------
ALTER TABLE public.inventory_count_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_count_lines    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inv_count_sessions_all ON public.inventory_count_sessions;
CREATE POLICY inv_count_sessions_all ON public.inventory_count_sessions
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS inv_count_lines_all ON public.inventory_count_lines;
CREATE POLICY inv_count_lines_all ON public.inventory_count_lines
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_count_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_count_lines    TO authenticated;

-- ----------------------------------------------------------------------------
-- 4) RPC post_inventory_count → đẩy ADJUSTMENT vào stock_ledger
-- ----------------------------------------------------------------------------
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
  IF v_session.status NOT IN ('draft','counting') THEN
    RAISE EXCEPTION 'session status % cannot be posted', v_session.status;
  END IF;

  FOR v_line IN
    SELECT * FROM public.inventory_count_lines
     WHERE session_id = p_session_id
       AND counted_qty IS NOT NULL
       AND variance <> 0
  LOOP
    v_id := public.post_stock_movement(
      v_session.warehouse_id,
      v_line.product_id,
      'ADJUSTMENT',
      v_line.variance,
      COALESCE(v_line.unit_cost, 0),
      'ADJ',
      p_session_id::TEXT,
      v_line.id::TEXT,
      'inv-count:' || p_session_id::TEXT,
      NULL,
      v_session.posted_by,
      'Inventory count adjustment',
      now(),
      'inv-count:' || p_session_id::TEXT || ':' || v_line.id::TEXT,
      TRUE   -- allow_negative
    );
    v_ids := array_append(v_ids, v_id);
    v_entries := v_entries + 1;
  END LOOP;

  UPDATE public.inventory_count_sessions
     SET status       = 'posted',
         posted_by    = COALESCE(posted_by, v_session.started_by),
         posted_at    = now(),
         completed_by = COALESCE(completed_by, v_session.started_by),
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

REVOKE ALL ON FUNCTION public.post_inventory_count(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.post_inventory_count(UUID) TO authenticated;

COMMIT;
