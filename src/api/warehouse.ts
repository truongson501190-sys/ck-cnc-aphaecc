import { getSupabase } from '@/supabase';

// ============================================================================
// TYPES
// ============================================================================

export interface WarehouseRow {
  id: string;
  maKho: string;
  tenKho: string;
  vi_tri: string | null;
  nguoi_phu_trach: string | null;
  status: string | null;
  ghiChu: string | null;
}

export interface ToolRow {
  id: string;
  ma_dao: string | null;
  ten_dao: string;
  don_vi: string | null;
  gia: number | null;
  ton_kho: number | null;
  ton_toi_thieu: number | null;
  vi_tri: string | null;
  status: string | null;
}

export interface CategoryRow {
  id: string;
  maLoai: string;
  tenLoai: string;
  donVi: string;
  gia: number;
  ghiChu: string | null;
  status: string | null;
}

export interface EmployeeRow {
  id: string;
  msnv: string;
  ho_ten: string;
  ghi_chu: string | null;
  status: string | null;
}

export interface OnHandRow {
  warehouse_id: string;
  product_id: string;
  quantity_on_hand: number;
  valuation_amount: number | null;
}

// ============================================================================
// API
// ============================================================================

export async function getWarehouses(): Promise<
  { ok: true; data: WarehouseRow[] } | { ok: false; error: string }
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const { data, error } = await client
    .from('warehouses')
    .select('*')
    .order('maKho');

  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data ?? []) as WarehouseRow[] };
}

export async function getProducts(): Promise<
  { ok: true; data: ToolRow[] } | { ok: false; error: string }
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const { data, error } = await client
    .from('tools')
    .select('*')
    .order('ten_dao');

  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data ?? []) as ToolRow[] };
}

/**
 * Chủng loại danh mục dùng chung cho nhập/xuất/chuyển kho.
 * Hỗ trợ cả schema legacy snake_case và schema live camelCase.
 */
export async function getCategories(): Promise<
  { ok: true; data: CategoryRow[] } | { ok: false; error: string }
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const { data, error } = await client
    .from('categories')
    .select('*')
    .order('tenLoai', { ascending: true });

  if (error) {
    const fallback = await client
      .from('categories')
      .select('*')
      .order('ten_loai', { ascending: true });
    if (fallback.error) return { ok: false, error: fallback.error.message };

    const rows = (fallback.data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row.id),
      maLoai: String(row.ma_loai ?? row.maLoai ?? row.id),
      tenLoai: String(row.ten_loai ?? row.tenLoai ?? ''),
      donVi: String(row.don_vi ?? row.donVi ?? ''),
      gia: Number(row.gia ?? 0),
      ghiChu: row.ghi_chu != null ? String(row.ghi_chu) : row.ghiChu != null ? String(row.ghiChu) : null,
      status: row.status != null ? String(row.status) : null,
    }));
    return { ok: true, data: rows };
  }

  const rows = (data ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id),
    maLoai: String(row.ma_loai ?? row.maLoai ?? row.id),
    tenLoai: String(row.ten_loai ?? row.tenLoai ?? ''),
    donVi: String(row.don_vi ?? row.donVi ?? ''),
    gia: Number(row.gia ?? 0),
    ghiChu: row.ghi_chu != null ? String(row.ghi_chu) : row.ghiChu != null ? String(row.ghiChu) : null,
    status: row.status != null ? String(row.status) : null,
  }));
  return { ok: true, data: rows };
}

export async function getEmployees(): Promise<
  { ok: true; data: EmployeeRow[] } | { ok: false; error: string }
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const { data, error } = await client
    .from('employees')
    .select('id, msnv, ho_ten, ghi_chu, status')
    .order('msnv');
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data ?? []) as EmployeeRow[] };
}

/**
 * Tồn kho hiện tại (từ view v_stock_on_hand).
 */
export async function getOnHand(
  warehouseId?: string,
  productId?: string
): Promise<{ ok: true; data: OnHandRow[] } | { ok: false; error: string }> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  let q = client.from('v_stock_on_hand').select('*');
  if (warehouseId) q = q.eq('warehouse_id', warehouseId);
  if (productId)   q = q.eq('product_id', productId);

  const { data, error } = await q;
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data ?? []) as OnHandRow[] };
}

/**
 * Validate tồn kho đủ không (trước khi xuất/chuyển).
 * @param productId khớp stock_ledger.product_id (tên sản phẩm)
 */
export async function validateStock(
  productId: string,
  warehouseId: string,
  requiredQty: number
): Promise<
  | { ok: true; onHand: number; sufficient: boolean }
  | { ok: false; error: string }
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const { data, error } = await client
    .from('v_stock_on_hand')
    .select('quantity_on_hand')
    .eq('warehouse_id', warehouseId)
    .eq('product_id', productId)
    .maybeSingle();

  if (error) return { ok: false, error: error.message };

  const onHand = (data as { quantity_on_hand: number } | null)?.quantity_on_hand ?? 0;
  return { ok: true, onHand, sufficient: onHand >= requiredQty };
}