BEGIN;

-- =============================================================================
-- 045: Ghi sổ phiếu kho ATOMIC (all-or-nothing)
-- =============================================================================
-- Gộp toàn bộ việc ghi sổ 1 phiếu (stock_documents + stock_document_lines)
-- vào 1 function PL/pgSQL. Nếu bất kỳ dòng nào lỗi (VD âm kho), toàn bộ
-- transaction rollback -> không còn cảnh dữ liệu lệch do ghi từng dòng.
--
-- Tái sử dụng hạ tầng có sẵn:
--   - post_warehouse_movement_weighted_average: map IN/OUT/OIL_OUT/TRANSFER,
--     tự áp giá vốn bình quân + idempotency.
--   - post_warehouse_movement / post_stock_movement: idempotency + check âm kho.
--   - Trigger prevent_negative_stock_ledger_entry + capture_stock_ledger_actor_and_device.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.post_stock_document_atomic(p_document_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_document        public.stock_documents%ROWTYPE;
  v_line            RECORD;
  v_headers         JSONB;
  v_actor           TEXT;
  v_result          JSONB;
  v_ids             JSONB := '[]'::JSONB;
  v_lines_posted    INT := 0;
  v_workflow_status TEXT;
BEGIN
  -- Lấy nhân viên thực hiện từ header request (giống cancel_stock_document)
  v_headers := COALESCE(
    NULLIF(current_setting('request.headers', true), '')::JSONB,
    '{}'::JSONB
  );
  v_actor := NULLIF(v_headers ->> 'x-client-msnv', '');

  -- 1) Lock phiếu để tránh 2 request post đồng thời
  SELECT *
    INTO v_document
    FROM public.stock_documents
   WHERE id = p_document_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'stock document not found: %', p_document_id
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Idempotent guard: phiếu đã post thì không ghi sổ lại
  IF v_document.posted_at IS NOT NULL
     OR v_document.status = 'posted'
     OR v_document.workflow_status IN ('received', 'transferred', 'posted') THEN
    RAISE EXCEPTION 'document is already posted: %', p_document_id
      USING ERRCODE = 'unique_violation';
  END IF;

  -- Trạng thái hợp lệ để post
  IF v_document.status IN ('rejected', 'cancelled')
     OR v_document.workflow_status IN ('rejected', 'cancelled') THEN
    RAISE EXCEPTION 'document cannot be posted in its current state: % (status=%, workflow=%)',
      p_document_id, v_document.status, v_document.workflow_status
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_document.document_type NOT IN ('IN', 'OUT', 'OIL_OUT', 'TRANSFER') THEN
    RAISE EXCEPTION 'unsupported document type for posting: %', v_document.document_type
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Bắt buộc x-client-msnv (Edge Function set từ JWT).
  -- KHÔNG fallback created_by: người tạo phiếu ≠ người ghi sổ.
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'posting employee is required (missing x-client-msnv header)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Idempotent guard: phiếu chưa có bút toán ledger nào
  IF EXISTS (
    SELECT 1
      FROM public.stock_ledger
     WHERE document_id = p_document_id
  ) THEN
    RAISE EXCEPTION 'document already has stock ledger entries: %', p_document_id
      USING ERRCODE = 'unique_violation';
  END IF;

  -- 2) Loop từng dòng — nếu lỗi bất kỳ dòng nào, toàn bộ function rollback
  FOR v_line IN
    SELECT *
      FROM public.stock_document_lines
     WHERE document_id = p_document_id
     ORDER BY line_no, id
  LOOP
    v_result := public.post_warehouse_movement_weighted_average(
      p_movement_kind         => v_document.document_type,
      p_product_id            => v_line.product_id,
      p_quantity              => v_line.quantity,
      p_warehouse_id          => v_document.warehouse_id,
      p_from_warehouse_id     => v_document.from_warehouse_id,
      p_to_warehouse_id       => v_document.to_warehouse_id,
      p_unit_cost             => COALESCE(v_line.unit_cost, 0),
      p_reference             => v_document.reference_number,
      p_legacy_transaction_id => p_document_id || ':' || v_line.id::TEXT,
      p_created_by            => v_actor,
      p_notes                 => v_document.document_type || ' — ' ||
                                 v_document.reference_number || ' — line ' ||
                                 v_line.line_no::TEXT,
      p_occurred_at           => now(),
      p_document_id           => p_document_id,
      p_document_line_id      => v_line.id::TEXT
    );

    v_ids := v_ids || COALESCE(v_result -> 'ledger_entry_ids', '[]'::JSONB);
    v_lines_posted := v_lines_posted + 1;
  END LOOP;

  IF v_lines_posted = 0 THEN
    RAISE EXCEPTION 'document has no lines to post: %', p_document_id
      USING ERRCODE = 'check_violation';
  END IF;

  -- 3) Đánh dấu phiếu đã post.
  -- Giữ workflow_status theo document_type như luồng cũ:
  --   IN -> 'received' (chờ xác nhận nhận), còn lại -> 'transferred'.
  v_workflow_status := CASE
    WHEN v_document.document_type = 'IN' THEN 'received'
    ELSE 'transferred'
  END;

  UPDATE public.stock_documents
     SET status          = 'posted',
         workflow_status = v_workflow_status,
         posted_at       = now(),
         received_by     = CASE WHEN v_workflow_status = 'received' THEN v_actor ELSE received_by END,
         received_at     = CASE WHEN v_workflow_status = 'received' THEN now() ELSE received_at END,
         transferred_by  = CASE WHEN v_workflow_status = 'transferred' THEN v_actor ELSE transferred_by END,
         transferred_at  = CASE WHEN v_workflow_status = 'transferred' THEN now() ELSE transferred_at END
   WHERE id = p_document_id;

  RETURN jsonb_build_object(
    'success', true,
    'document_id', p_document_id,
    'lines_posted', v_lines_posted,
    'ledger_entry_ids', v_ids
  );
END;
$$;

-- Chỉ service_role (gọi từ Edge Function erp-api) được thực thi
REVOKE ALL ON FUNCTION public.post_stock_document_atomic(TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_stock_document_atomic(TEXT)
  TO service_role;

COMMIT;
