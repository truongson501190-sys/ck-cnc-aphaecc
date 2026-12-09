import { getSupabase } from '@/supabase';

export type InventoryStatusFilter =
  | 'all'
  | 'low_stock'
  | 'out_of_stock'
  | 'normal';

export type InventorySortField =
  | 'code'
  | 'name'
  | 'current_stock'
  | 'import_quantity'
  | 'export_quantity';
export type InventorySortDirection = 'asc' | 'desc';

export interface InventoryReportFilters {
  limit: number;
  offset: number;
  search: string;
  status: InventoryStatusFilter;
  warehouseId: string | null;
  categoryId: string | null;
  sortBy: InventorySortField;
  sortDir: InventorySortDirection;
}

export interface InventoryReportRow {
  uniqueId: string;
  code: string;
  name: string;
  unit: string;
  minimumStock: number;
  currentStock: number;
  cncStock: number;
  coKhiStock: number;
  importQuantity: number;
  exportQuantity: number;
  isLowStock: boolean;
  status: 'low_stock' | 'out_of_stock' | 'normal';
  lastCountedAt: string | null;
  difference: number;
  isUncatalogued: boolean;
}

export interface InventoryReportResponse {
  rows: InventoryReportRow[];
  totalCount: number;
  summary: {
    totalQuantity: number;
    totalItems: number;
    lowStockCount: number;
  };
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown): number | null {
  if (
    typeof value !== 'number' &&
    (typeof value !== 'string' || value.trim() === '')
  ) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRow(value: unknown): InventoryReportRow | null {
  if (!isRecord(value)) return null;

  const minimumStock = readNumber(value.minimum_stock);
  const currentStock = readNumber(value.current_stock);
  const cncStock = readNumber(value.cnc_stock);
  const coKhiStock = readNumber(value.co_khi_stock);
  const importQuantity = readNumber(value.import_quantity);
  const exportQuantity = readNumber(value.export_quantity);
  const difference = readNumber(value.difference);
  const status = value.status;

  if (
    typeof value.unique_id !== 'string' ||
    typeof value.code !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.unit !== 'string' ||
    minimumStock === null ||
    currentStock === null ||
    cncStock === null ||
    coKhiStock === null ||
    importQuantity === null ||
    exportQuantity === null ||
    difference === null ||
    typeof value.is_low_stock !== 'boolean' ||
    typeof value.is_uncatalogued !== 'boolean' ||
    (status !== 'low_stock' && status !== 'out_of_stock' && status !== 'normal') ||
    (value.last_counted_at !== null && typeof value.last_counted_at !== 'string')
  ) {
    return null;
  }

  return {
    uniqueId: value.unique_id,
    code: value.code,
    name: value.name,
    unit: value.unit,
    minimumStock,
    currentStock,
    cncStock,
    coKhiStock,
    importQuantity,
    exportQuantity,
    isLowStock: value.is_low_stock,
    status,
    lastCountedAt: value.last_counted_at,
    difference,
    isUncatalogued: value.is_uncatalogued,
  };
}

export async function getInventoryReport(
  filters: InventoryReportFilters
): Promise<Result<InventoryReportResponse>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const { data, error } = await client.rpc('get_inventory_report', {
    p_limit: filters.limit,
    p_offset: filters.offset,
    p_search: filters.search.trim() || null,
    p_status: filters.status,
    p_warehouse_id: filters.warehouseId,
    p_category_id: filters.categoryId,
    p_sort_by: filters.sortBy,
    p_sort_dir: filters.sortDir,
  });

  if (error) return { ok: false, error: error.message };
  if (!isRecord(data) || !Array.isArray(data.data) || !isRecord(data.summary)) {
    return { ok: false, error: 'Phản hồi báo cáo tồn kho không hợp lệ' };
  }

  const rows = data.data.map(parseRow);
  const totalCount = readNumber(data.total_count);
  const totalQuantity = readNumber(data.summary.total_quantity);
  const totalItems = readNumber(data.summary.total_items);
  const lowStockCount = readNumber(data.summary.low_stock_count);

  if (
    rows.some((row) => row === null) ||
    totalCount === null ||
    !Number.isInteger(totalCount) ||
    totalCount < 0 ||
    totalQuantity === null ||
    totalItems === null ||
    lowStockCount === null
  ) {
    return { ok: false, error: 'Dữ liệu báo cáo tồn kho không hợp lệ' };
  }

  return {
    ok: true,
    data: {
      rows: rows.filter((row): row is InventoryReportRow => row !== null),
      totalCount,
      summary: { totalQuantity, totalItems, lowStockCount },
    },
  };
}
