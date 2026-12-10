BEGIN;

ALTER TABLE public.stock_documents
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.stock_documents
  DROP CONSTRAINT IF EXISTS stock_documents_status_check;
ALTER TABLE public.stock_documents
  ADD CONSTRAINT stock_documents_status_check
  CHECK (status IN (
    'draft', 'pending', 'approved', 'rejected', 'posted',
    'transferred', 'received', 'cancelled'
  ));

ALTER TABLE public.stock_documents
  DROP CONSTRAINT IF EXISTS stock_documents_workflow_status_check;
ALTER TABLE public.stock_documents
  ADD CONSTRAINT stock_documents_workflow_status_check
  CHECK (
    workflow_status IS NULL
    OR workflow_status IN (
      'draft', 'pending', 'approved', 'transferred', 'received',
      'rejected', 'posted', 'cancelled'
    )
  );

CREATE OR REPLACE FUNCTION public.cancel_stock_document(
  p_document_id UUID,
  p_reason TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_document public.stock_documents%ROWTYPE;
  v_entry RECORD;
  v_reverse_type TEXT;
  v_reversed_count INTEGER := 0;
  v_reason TEXT := NULLIF(BTRIM(p_reason), '');
  v_headers JSONB;
  v_actor TEXT;
BEGIN
  v_headers := COALESCE(
    NULLIF(current_setting('request.headers', true), '')::JSONB,
    '{}'::JSONB
  );
  v_actor := NULLIF(v_headers ->> 'x-client-msnv', '');

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'cancellation reason is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'cancellation employee is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT *
    INTO v_document
    FROM public.stock_documents
   WHERE id = p_document_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'stock document not found'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_document.status = 'cancelled'
     OR v_document.workflow_status = 'cancelled' THEN
    RAISE EXCEPTION 'stock document is already cancelled'
      USING ERRCODE = 'unique_violation';
  END IF;

  IF v_document.status <> 'posted' OR v_document.posted_at IS NULL THEN
    RAISE EXCEPTION 'only posted stock documents can be cancelled'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.stock_ledger
     WHERE document_id = p_document_id::TEXT
       AND idempotency_key NOT LIKE
         'stock-document-cancel:' || p_document_id::TEXT || ':%'
  ) THEN
    RAISE EXCEPTION 'posted stock document has no ledger entries'
      USING ERRCODE = 'check_violation';
  END IF;

  FOR v_entry IN
    SELECT *
      FROM public.stock_ledger
     WHERE document_id = p_document_id::TEXT
       AND idempotency_key NOT LIKE
         'stock-document-cancel:' || p_document_id::TEXT || ':%'
     ORDER BY warehouse_id, product_id, id
  LOOP
    v_reverse_type := CASE v_entry.movement_type
      WHEN 'IN' THEN 'OUT'
      WHEN 'OUT' THEN 'IN'
      WHEN 'OIL_OUT' THEN 'IN'
      WHEN 'TRANSFER_OUT' THEN 'TRANSFER_IN'
      WHEN 'TRANSFER_IN' THEN 'TRANSFER_OUT'
      WHEN 'ADJUSTMENT' THEN 'ADJUSTMENT'
      ELSE NULL
    END;

    IF v_reverse_type IS NULL THEN
      RAISE EXCEPTION 'unsupported stock movement type during cancellation'
        USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.stock_ledger (
      occurred_at,
      warehouse_id,
      product_id,
      movement_type,
      qty_delta,
      unit_cost,
      document_type,
      document_id,
      document_line_id,
      reference,
      created_by,
      notes,
      idempotency_key
    ) VALUES (
      now(),
      v_entry.warehouse_id,
      v_entry.product_id,
      v_reverse_type,
      -v_entry.qty_delta,
      v_entry.unit_cost,
      v_entry.document_type,
      p_document_id::TEXT,
      v_entry.document_line_id,
      v_document.reference_number,
      v_actor,
      'Hủy phiếu ' || v_document.reference_number || ': ' || v_reason,
      'stock-document-cancel:' || p_document_id::TEXT || ':' || v_entry.id::TEXT
    );

    v_reversed_count := v_reversed_count + 1;
  END LOOP;

  IF v_reversed_count = 0 THEN
    RAISE EXCEPTION 'posted stock document has no ledger entries'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.stock_documents
     SET status = 'cancelled',
         workflow_status = 'cancelled',
         cancelled_at = now(),
         cancellation_reason = v_reason
   WHERE id = p_document_id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_stock_document(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_stock_document(UUID, TEXT)
  TO service_role;

COMMIT;
