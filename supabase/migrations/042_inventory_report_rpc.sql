BEGIN;

CREATE INDEX IF NOT EXISTS idx_stock_ledger_report_product_type
  ON public.stock_ledger (product_id, movement_type) INCLUDE (qty_delta);

CREATE INDEX IF NOT EXISTS idx_inventory_count_report_posted
  ON public.inventory_count_sessions (posted_at DESC, id)
  WHERE status = 'posted';

CREATE INDEX IF NOT EXISTS idx_inventory_count_report_lines
  ON public.inventory_count_lines (session_id, product_id);

DROP FUNCTION IF EXISTS public.get_inventory_report(
  INTEGER, INTEGER, TEXT, TEXT, TEXT, UUID, TEXT, TEXT
);

CREATE OR REPLACE FUNCTION public.get_inventory_report(
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0,
  p_search TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'all',
  p_warehouse_id UUID DEFAULT NULL,
  p_category_id UUID DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'name',
  p_sort_dir TEXT DEFAULT 'asc'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 1000);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_search TEXT := NULLIF(BTRIM(p_search), '');
  v_status TEXT := COALESCE(p_status, 'all');
  v_sort_by TEXT := COALESCE(p_sort_by, 'name');
  v_sort_dir TEXT := LOWER(COALESCE(p_sort_dir, 'asc'));
  v_result JSONB;
BEGIN
  IF v_status NOT IN ('all', 'low_stock', 'out_of_stock', 'normal') THEN
    RAISE EXCEPTION 'Invalid inventory status filter: %', v_status;
  END IF;

  IF v_sort_by NOT IN (
    'code', 'name', 'current_stock', 'import_quantity', 'export_quantity'
  ) THEN
    RAISE EXCEPTION 'Invalid inventory sort field: %', v_sort_by;
  END IF;

  IF v_sort_dir NOT IN ('asc', 'desc') THEN
    RAISE EXCEPTION 'Invalid inventory sort direction: %', v_sort_dir;
  END IF;

  WITH raw_aliases AS (
    SELECT t.id::TEXT AS product_key, LOWER(BTRIM(i.value)) AS alias_key
    FROM public.tools t
    CROSS JOIN LATERAL (VALUES (t.id::TEXT), (t.ma_dao), (t.ten_dao)) AS i(value)
    WHERE NULLIF(BTRIM(i.value), '') IS NOT NULL
  ),
  alias_map AS (
    SELECT DISTINCT ON (alias_key) alias_key, product_key
    FROM raw_aliases
    ORDER BY alias_key, product_key
  ),
  category_product_keys AS (
    SELECT DISTINCT
      c.id::TEXT AS category_id,
      COALESCE(a.product_key, LOWER(BTRIM(alias.value))) AS product_key
    FROM public.categories c
    CROSS JOIN LATERAL (
      VALUES (c.id::TEXT), (c.ma_loai), (c.ten_loai)
    ) AS alias(value)
    LEFT JOIN alias_map a ON a.alias_key = LOWER(BTRIM(alias.value))
    WHERE NULLIF(BTRIM(alias.value), '') IS NOT NULL
  ),
  movement_totals AS (
    SELECT
      COALESCE(a.product_key, l.product_id) AS product_key,
      SUM(CASE
        WHEN l.movement_type IN ('IN', 'TRANSFER_IN') THEN l.qty_delta
        WHEN l.movement_type = 'ADJUSTMENT' AND l.qty_delta > 0 THEN l.qty_delta
        ELSE 0
      END) AS import_quantity,
      SUM(CASE
        WHEN l.movement_type IN ('OUT', 'OIL_OUT', 'TRANSFER_OUT')
          THEN ABS(l.qty_delta)
        WHEN l.movement_type = 'ADJUSTMENT' AND l.qty_delta < 0
          THEN ABS(l.qty_delta)
        ELSE 0
      END) AS export_quantity
    FROM public.stock_ledger l
    LEFT JOIN alias_map a ON a.alias_key = LOWER(BTRIM(l.product_id))
    GROUP BY COALESCE(a.product_key, l.product_id)
  ),
  stock_rows AS (
    SELECT
      h.product_id,
      COALESCE(w.warehouse_id, h.warehouse_id) AS resolved_warehouse_id,
      h.quantity_on_hand,
      CASE
        WHEN LOWER(CONCAT_WS(' ', h.warehouse_id, w.ma_kho, w.ten_kho))
             ~ '(^|[^a-z0-9])cnc([^a-z0-9]|$)' THEN 'cnc'
        WHEN LOWER(CONCAT_WS(' ', h.warehouse_id, w.ma_kho, w.ten_kho))
             LIKE '%cơ khí%'
          OR LOWER(CONCAT_WS(' ', h.warehouse_id, w.ma_kho, w.ten_kho))
             LIKE '%co khi%' THEN 'co_khi'
        ELSE NULL
      END AS warehouse_group
    FROM public.v_stock_on_hand h
    LEFT JOIN LATERAL (
      SELECT wh.id::TEXT AS warehouse_id, wh.ma_kho, wh.ten_kho
      FROM public.warehouses wh
      WHERE LOWER(wh.id::TEXT) = LOWER(h.warehouse_id)
         OR LOWER(wh.ma_kho) = LOWER(h.warehouse_id)
         OR LOWER(wh.ten_kho) = LOWER(h.warehouse_id)
      ORDER BY (LOWER(wh.id::TEXT) = LOWER(h.warehouse_id)) DESC
      LIMIT 1
    ) w ON TRUE
  ),
  stock_totals AS (
    SELECT
      COALESCE(a.product_key, s.product_id) AS product_key,
      SUM(s.quantity_on_hand) AS current_stock,
      COALESCE(
        SUM(s.quantity_on_hand) FILTER (WHERE s.warehouse_group = 'cnc'),
        0
      ) AS cnc_stock,
      COALESCE(
        SUM(s.quantity_on_hand) FILTER (WHERE s.warehouse_group = 'co_khi'),
        0
      ) AS co_khi_stock,
      COALESCE(BOOL_OR(s.warehouse_group = 'cnc'), FALSE) AS has_cnc_stock,
      COALESCE(BOOL_OR(s.warehouse_group = 'co_khi'), FALSE) AS has_co_khi_stock,
      COALESCE(
        BOOL_OR(
          p_warehouse_id IS NOT NULL
          AND LOWER(s.resolved_warehouse_id) = LOWER(p_warehouse_id::TEXT)
        ),
        FALSE
      ) AS has_selected_warehouse
    FROM stock_rows s
    LEFT JOIN alias_map a ON a.alias_key = LOWER(BTRIM(s.product_id))
    GROUP BY COALESCE(a.product_key, s.product_id)
  ),
  count_candidates AS (
    SELECT
      COALESCE(a.product_key, l.product_id) AS product_key,
      s.posted_at AS last_counted_at,
      l.counted_qty - l.system_qty AS difference,
      ROW_NUMBER() OVER (
        PARTITION BY COALESCE(a.product_key, l.product_id)
        ORDER BY s.posted_at DESC, s.id DESC
      ) AS row_number
    FROM public.inventory_count_sessions s
    JOIN public.inventory_count_lines l ON l.session_id = s.id
    LEFT JOIN alias_map a ON a.alias_key = LOWER(BTRIM(l.product_id))
    WHERE s.status = 'posted'
      AND s.posted_at IS NOT NULL
      AND l.counted_qty IS NOT NULL
  ),
  latest_count AS (
    SELECT product_key, last_counted_at, difference
    FROM count_candidates
    WHERE row_number = 1
  ),
  product_ids AS (
    SELECT id::TEXT AS product_key FROM public.tools
    UNION SELECT product_key FROM movement_totals
    UNION SELECT product_key FROM stock_totals
    UNION SELECT product_key FROM latest_count
  ),
  report_rows AS (
    SELECT
      p.product_key AS unique_id,
      COALESCE(NULLIF(t.ma_dao, ''), p.product_key) AS code,
      COALESCE(
        NULLIF(t.ten_dao, ''),
        'Sản phẩm chưa xác định - ' || p.product_key
      ) AS name,
      COALESCE(NULLIF(t.don_vi, ''), '—') AS unit,
      COALESCE(t.ton_toi_thieu, 0) AS minimum_stock,
      COALESCE(st.current_stock, 0) AS current_stock,
      COALESCE(st.cnc_stock, 0) AS cnc_stock,
      COALESCE(st.co_khi_stock, 0) AS co_khi_stock,
      COALESCE(mt.import_quantity, 0) AS import_quantity,
      COALESCE(mt.export_quantity, 0) AS export_quantity,
      lc.last_counted_at,
      COALESCE(lc.difference, 0) AS difference,
      t.id IS NULL AS is_uncatalogued,
      COALESCE(st.has_cnc_stock, FALSE) AS has_cnc_stock,
      COALESCE(st.has_co_khi_stock, FALSE) AS has_co_khi_stock,
      COALESCE(st.has_selected_warehouse, FALSE) AS has_selected_warehouse,
      CASE
        WHEN COALESCE(st.current_stock, 0) <= 0 THEN 'out_of_stock'
        WHEN COALESCE(t.ton_toi_thieu, 0) > 0
          AND st.current_stock <= t.ton_toi_thieu THEN 'low_stock'
        ELSE 'normal'
      END AS status
    FROM product_ids p
    LEFT JOIN public.tools t ON t.id::TEXT = p.product_key
    LEFT JOIN stock_totals st ON st.product_key = p.product_key
    LEFT JOIN movement_totals mt ON mt.product_key = p.product_key
    LEFT JOIN latest_count lc ON lc.product_key = p.product_key
  ),
  filtered AS (
    SELECT r.*
    FROM report_rows r
    WHERE (
        v_search IS NULL
        OR CONCAT_WS(' ', r.code, r.name, r.unique_id) ILIKE '%' || v_search || '%'
      )
      AND (v_status = 'all' OR r.status = v_status)
      AND (
        p_warehouse_id IS NULL
        OR r.has_selected_warehouse
      )
      AND (
        p_category_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM category_product_keys cpk
          WHERE cpk.category_id = p_category_id::TEXT
            AND LOWER(cpk.product_key) = LOWER(r.unique_id)
        )
      )
  ),
  page_rows AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN v_sort_by = 'code' AND v_sort_dir = 'asc'
        THEN LOWER(code) END ASC,
      CASE WHEN v_sort_by = 'code' AND v_sort_dir = 'desc'
        THEN LOWER(code) END DESC,
      CASE WHEN v_sort_by = 'name' AND v_sort_dir = 'asc'
        THEN LOWER(name) END ASC,
      CASE WHEN v_sort_by = 'name' AND v_sort_dir = 'desc'
        THEN LOWER(name) END DESC,
      CASE WHEN v_sort_by = 'current_stock' AND v_sort_dir = 'asc'
        THEN current_stock END ASC,
      CASE WHEN v_sort_by = 'current_stock' AND v_sort_dir = 'desc'
        THEN current_stock END DESC,
      CASE WHEN v_sort_by = 'import_quantity' AND v_sort_dir = 'asc'
        THEN import_quantity END ASC,
      CASE WHEN v_sort_by = 'import_quantity' AND v_sort_dir = 'desc'
        THEN import_quantity END DESC,
      CASE WHEN v_sort_by = 'export_quantity' AND v_sort_dir = 'asc'
        THEN export_quantity END ASC,
      CASE WHEN v_sort_by = 'export_quantity' AND v_sort_dir = 'desc'
        THEN export_quantity END DESC,
      LOWER(name),
      unique_id
    LIMIT v_limit
    OFFSET v_offset
  ),
  summary AS (
    SELECT
      COALESCE(SUM(current_stock), 0) AS total_quantity,
      COUNT(*) FILTER (WHERE current_stock > 0) AS total_items,
      COUNT(*) FILTER (WHERE status = 'low_stock') AS low_stock_count,
      COUNT(*) AS total_count
    FROM filtered
  )
  SELECT JSONB_BUILD_OBJECT(
    'data', COALESCE((
      SELECT JSONB_AGG(JSONB_BUILD_OBJECT(
        'unique_id', unique_id,
        'code', code,
        'name', name,
        'unit', unit,
        'minimum_stock', minimum_stock,
        'current_stock', current_stock,
        'cnc_stock', cnc_stock,
        'co_khi_stock', co_khi_stock,
        'import_quantity', import_quantity,
        'export_quantity', export_quantity,
        'is_low_stock', status = 'low_stock',
        'status', status,
        'last_counted_at', last_counted_at,
        'difference', difference,
        'is_uncatalogued', is_uncatalogued
      ) ORDER BY
        CASE WHEN v_sort_by = 'code' AND v_sort_dir = 'asc'
          THEN LOWER(code) END ASC,
        CASE WHEN v_sort_by = 'code' AND v_sort_dir = 'desc'
          THEN LOWER(code) END DESC,
        CASE WHEN v_sort_by = 'name' AND v_sort_dir = 'asc'
          THEN LOWER(name) END ASC,
        CASE WHEN v_sort_by = 'name' AND v_sort_dir = 'desc'
          THEN LOWER(name) END DESC,
        CASE WHEN v_sort_by = 'current_stock' AND v_sort_dir = 'asc'
          THEN current_stock END ASC,
        CASE WHEN v_sort_by = 'current_stock' AND v_sort_dir = 'desc'
          THEN current_stock END DESC,
        CASE WHEN v_sort_by = 'import_quantity' AND v_sort_dir = 'asc'
          THEN import_quantity END ASC,
        CASE WHEN v_sort_by = 'import_quantity' AND v_sort_dir = 'desc'
          THEN import_quantity END DESC,
        CASE WHEN v_sort_by = 'export_quantity' AND v_sort_dir = 'asc'
          THEN export_quantity END ASC,
        CASE WHEN v_sort_by = 'export_quantity' AND v_sort_dir = 'desc'
          THEN export_quantity END DESC,
        LOWER(name),
        unique_id
      )
      FROM page_rows
    ), '[]'::JSONB),
    'total_count', summary.total_count,
    'summary', JSONB_BUILD_OBJECT(
      'total_quantity', summary.total_quantity,
      'total_items', summary.total_items,
      'low_stock_count', summary.low_stock_count
    )
  )
  INTO v_result
  FROM summary;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_inventory_report(
  INTEGER, INTEGER, TEXT, TEXT, UUID, UUID, TEXT, TEXT
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_inventory_report(
  INTEGER, INTEGER, TEXT, TEXT, UUID, UUID, TEXT, TEXT
) TO authenticated, service_role;

COMMIT;
