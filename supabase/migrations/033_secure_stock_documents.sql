BEGIN;

DO $$
DECLARE
  policy_row RECORD;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename IN ('stock_documents', 'stock_document_lines')
  LOOP
    EXECUTE format(
      'DROP POLICY %I ON %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  END LOOP;
END
$$;

ALTER TABLE public.stock_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_document_lines ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.stock_documents
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.stock_document_lines
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.stock_documents TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.stock_document_lines TO service_role;

CREATE OR REPLACE FUNCTION public.create_stock_document(
  p_document JSONB,
  p_lines JSONB
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_document_id TEXT;
  v_line JSONB;
BEGIN
  IF p_document IS NULL OR p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array'
     OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'document and at least one line are required';
  END IF;

  v_document_id := COALESCE(NULLIF(p_document->>'id', ''), gen_random_uuid()::TEXT);

  INSERT INTO public.stock_documents (
    id, document_type, reference_number, status, workflow_status, transaction_date,
    warehouse_id, from_warehouse_id, to_warehouse_id, supplier, project_id,
    metadata, notes, total_value, created_by
  ) VALUES (
    v_document_id,
    p_document->>'document_type',
    p_document->>'reference_number',
    'pending',
    'pending',
    COALESCE(NULLIF(p_document->>'transaction_date', '')::DATE, CURRENT_DATE),
    NULLIF(p_document->>'warehouse_id', ''),
    NULLIF(p_document->>'from_warehouse_id', ''),
    NULLIF(p_document->>'to_warehouse_id', ''),
    NULLIF(p_document->>'supplier', ''),
    NULLIF(p_document->>'project_id', ''),
    COALESCE(p_document->'metadata', '{}'::JSONB),
    NULLIF(p_document->>'notes', ''),
    COALESCE((
      SELECT SUM(COALESCE(NULLIF(item->>'total_value', '')::NUMERIC,
                          (item->>'quantity')::NUMERIC * COALESCE(NULLIF(item->>'unit_cost', '')::NUMERIC, 0)))
      FROM jsonb_array_elements(p_lines) AS lines(item)
    ), 0),
    p_document->>'created_by'
  );

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    INSERT INTO public.stock_document_lines (
      document_id, line_no, product_id, quantity, unit, unit_cost,
      total_value, notes, machine_id, project_id
    ) VALUES (
      v_document_id,
      (v_line->>'line_no')::INTEGER,
      v_line->>'product_id',
      (v_line->>'quantity')::NUMERIC,
      NULLIF(v_line->>'unit', ''),
      COALESCE(NULLIF(v_line->>'unit_cost', '')::NUMERIC, 0),
      COALESCE(NULLIF(v_line->>'total_value', '')::NUMERIC, 0),
      NULLIF(v_line->>'notes', ''),
      NULLIF(v_line->>'machine_id', '')::UUID,
      NULLIF(v_line->>'project_id', '')::UUID
    );
  END LOOP;

  RETURN v_document_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_stock_document(
  p_document_id TEXT,
  p_document JSONB,
  p_lines JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_line JSONB;
BEGIN
  PERFORM 1
    FROM public.stock_documents
   WHERE id = p_document_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stock document not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stock_documents
     WHERE id = p_document_id
       AND (posted_at IS NOT NULL OR COALESCE(workflow_status, status) NOT IN ('draft', 'pending'))
  ) OR EXISTS (
    SELECT 1 FROM public.stock_ledger WHERE document_id = p_document_id
  ) THEN
    RAISE EXCEPTION 'only unposted draft or pending documents can be edited';
  END IF;

  IF p_lines IS NOT NULL AND (
    jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0
  ) THEN
    RAISE EXCEPTION 'at least one document line is required';
  END IF;

  UPDATE public.stock_documents
     SET transaction_date = COALESCE(NULLIF(p_document->>'transaction_date', '')::DATE, transaction_date),
         warehouse_id = CASE WHEN p_document ? 'warehouse_id' THEN NULLIF(p_document->>'warehouse_id', '') ELSE warehouse_id END,
         from_warehouse_id = CASE WHEN p_document ? 'from_warehouse_id' THEN NULLIF(p_document->>'from_warehouse_id', '') ELSE from_warehouse_id END,
         to_warehouse_id = CASE WHEN p_document ? 'to_warehouse_id' THEN NULLIF(p_document->>'to_warehouse_id', '') ELSE to_warehouse_id END,
         supplier = CASE WHEN p_document ? 'supplier' THEN NULLIF(p_document->>'supplier', '') ELSE supplier END,
         project_id = CASE WHEN p_document ? 'project_id' THEN NULLIF(p_document->>'project_id', '') ELSE project_id END,
         notes = CASE WHEN p_document ? 'notes' THEN NULLIF(p_document->>'notes', '') ELSE notes END,
         metadata = CASE WHEN p_document ? 'metadata' THEN p_document->'metadata' ELSE metadata END,
         total_value = CASE WHEN p_lines IS NULL THEN total_value ELSE COALESCE((
           SELECT SUM(COALESCE(NULLIF(item->>'total_value', '')::NUMERIC,
                               (item->>'quantity')::NUMERIC * COALESCE(NULLIF(item->>'unit_cost', '')::NUMERIC, 0)))
             FROM jsonb_array_elements(p_lines) AS lines(item)
         ), 0) END
   WHERE id = p_document_id;

  IF p_lines IS NOT NULL THEN
    DELETE FROM public.stock_document_lines WHERE document_id = p_document_id;
    FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
    LOOP
      INSERT INTO public.stock_document_lines (
        document_id, line_no, product_id, quantity, unit, unit_cost,
        total_value, notes, machine_id, project_id
      ) VALUES (
        p_document_id,
        (v_line->>'line_no')::INTEGER,
        v_line->>'product_id',
        (v_line->>'quantity')::NUMERIC,
        NULLIF(v_line->>'unit', ''),
        COALESCE(NULLIF(v_line->>'unit_cost', '')::NUMERIC, 0),
        COALESCE(NULLIF(v_line->>'total_value', '')::NUMERIC, 0),
        NULLIF(v_line->>'notes', ''),
        NULLIF(v_line->>'machine_id', '')::UUID,
        NULLIF(v_line->>'project_id', '')::UUID
      );
    END LOOP;
  END IF;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_stock_document_workflow(
  p_document_id TEXT,
  p_status TEXT,
  p_actor TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_document RECORD;
BEGIN
  SELECT id, document_type, status, workflow_status, posted_at
    INTO v_document
    FROM public.stock_documents
   WHERE id = p_document_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stock document not found';
  END IF;

  IF p_status NOT IN ('approved', 'transferred', 'received', 'rejected', 'posted') THEN
    RAISE EXCEPTION 'invalid stock document workflow status';
  END IF;

  IF p_status = 'approved' AND COALESCE(v_document.workflow_status, v_document.status) NOT IN ('draft', 'pending') THEN
    RAISE EXCEPTION 'only draft or pending documents can be approved';
  ELSIF p_status = 'rejected' AND COALESCE(v_document.workflow_status, v_document.status) NOT IN ('draft', 'pending', 'approved') THEN
    RAISE EXCEPTION 'document cannot be rejected in its current state';
  ELSIF p_status = 'transferred'
        AND COALESCE(v_document.workflow_status, v_document.status) NOT IN ('draft', 'pending', 'approved') THEN
    RAISE EXCEPTION 'document has already advanced in its workflow';
  ELSIF p_status = 'received'
        AND v_document.document_type = 'IN'
        AND COALESCE(v_document.workflow_status, v_document.status) NOT IN ('draft', 'pending', 'approved') THEN
    RAISE EXCEPTION 'inbound document has already advanced in its workflow';
  ELSIF p_status = 'received'
        AND v_document.document_type <> 'TRANSFER'
        AND v_document.document_type <> 'IN'
        AND COALESCE(v_document.workflow_status, v_document.status) <> 'transferred' THEN
    RAISE EXCEPTION 'document must be transferred before receipt';
  ELSIF p_status = 'received'
        AND COALESCE(v_document.workflow_status, v_document.status) = 'received' THEN
    RAISE EXCEPTION 'document is already received';
  ELSIF p_status = 'transferred'
        AND COALESCE(v_document.workflow_status, v_document.status) = 'transferred' THEN
    RAISE EXCEPTION 'document is already transferred';
  ELSIF p_status = 'posted'
        AND COALESCE(v_document.workflow_status, v_document.status) IN ('transferred', 'received', 'posted') THEN
    RAISE EXCEPTION 'document has already been posted';
  ELSIF p_status IN ('transferred', 'received', 'posted') THEN
    IF NOT EXISTS (SELECT 1 FROM public.stock_ledger WHERE document_id = p_document_id) THEN
      RAISE EXCEPTION 'document cannot advance without stock ledger entries';
    END IF;
    IF p_status = 'received'
       AND v_document.document_type = 'TRANSFER'
       AND COALESCE(v_document.workflow_status, v_document.status) <> 'transferred' THEN
      RAISE EXCEPTION 'transfer must be marked transferred before receipt';
    END IF;
    IF p_status = 'transferred'
       AND v_document.document_type = 'TRANSFER'
       AND COALESCE(v_document.workflow_status, v_document.status) NOT IN ('approved', 'pending') THEN
      RAISE EXCEPTION 'transfer must be approved before posting';
    END IF;
    IF p_status = 'posted' AND v_document.posted_at IS NOT NULL THEN
      RAISE EXCEPTION 'document is already posted';
    END IF;
  END IF;

  UPDATE public.stock_documents
     SET workflow_status = p_status,
         status = CASE WHEN p_status IN ('transferred', 'received', 'posted') THEN 'posted' ELSE p_status END,
         approved_by = CASE WHEN p_status = 'approved' THEN p_actor ELSE approved_by END,
         approved_at = CASE WHEN p_status = 'approved' THEN now() ELSE approved_at END,
         transferred_by = CASE WHEN p_status = 'transferred' THEN p_actor ELSE transferred_by END,
         transferred_at = CASE WHEN p_status = 'transferred' THEN now() ELSE transferred_at END,
         received_by = CASE WHEN p_status = 'received' THEN p_actor ELSE received_by END,
         received_at = CASE WHEN p_status = 'received' THEN now() ELSE received_at END,
         rejected_by = CASE WHEN p_status = 'rejected' THEN p_actor ELSE rejected_by END,
         rejected_at = CASE WHEN p_status = 'rejected' THEN now() ELSE rejected_at END,
         rejected_reason = CASE WHEN p_status = 'rejected' THEN p_reason ELSE rejected_reason END,
         posted_at = CASE
           WHEN p_status IN ('transferred', 'received', 'posted') THEN COALESCE(posted_at, now())
           ELSE posted_at
         END
   WHERE id = p_document_id;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_stock_document(p_document_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_document RECORD;
BEGIN
  SELECT status, workflow_status, posted_at
    INTO v_document
    FROM public.stock_documents
   WHERE id = p_document_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stock document not found';
  END IF;
  IF v_document.posted_at IS NOT NULL
     OR COALESCE(v_document.workflow_status, v_document.status) NOT IN ('draft', 'pending')
     OR EXISTS (SELECT 1 FROM public.stock_ledger WHERE document_id = p_document_id) THEN
    RAISE EXCEPTION 'only unposted draft or pending documents without ledger entries can be deleted';
  END IF;

  DELETE FROM public.stock_documents WHERE id = p_document_id;
  RETURN TRUE;
END;
$$;

REVOKE ALL PRIVILEGES ON FUNCTION public.create_stock_document(JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.update_stock_document(TEXT, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.update_stock_document_workflow(TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.delete_stock_document(TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_stock_document(JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.update_stock_document(TEXT, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.update_stock_document_workflow(TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_stock_document(TEXT) TO service_role;

COMMIT;
