import { getSupabase } from '@/supabase';

export interface LedgerRow {
  id: string;
  occurred_at: string;
  posted_at: string;
  warehouse_id: string;
  product_id: string;
  movement_type: string;
  qty_delta: number;
  unit_cost: number | null;
  document_type: string | null;
  document_id: string | null;
  document_line_id: string | null;
  reference: string | null;
  legacy_transaction_id: string | null;
  created_by: string | null;
  user_id: string | null;
  device_info: Record<string, unknown> | null;
  notes: string | null;
  idempotency_key: string | null;
}

export interface MovementFilter {
  warehouseId?: string;
  productId?: string;
  fromDate?: string;
  toDate?: string;
  movementTypes?: string[];
  limit?: number;
}

export interface MovementPageFilter {
  warehouseIds?: string[];
  fromDate?: string;
  toDate?: string;
  movementTypes?: string[];
  page: number;
  pageSize: number;
}

type Result<T> = { ok: true } & T | { ok: false; error: string };

function dateBoundary(date: string, exclusiveEnd: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const boundary = new Date(`${date}T00:00:00`);
  if (Number.isNaN(boundary.getTime())) return null;
  const [year, month, day] = date.split('-').map(Number);
  if (
    boundary.getFullYear() !== year ||
    boundary.getMonth() + 1 !== month ||
    boundary.getDate() !== day
  ) {
    return null;
  }
  if (exclusiveEnd) boundary.setDate(boundary.getDate() + 1);
  return boundary.toISOString();
}

export async function listMovementsPage(filter: MovementPageFilter): Promise<
  Result<{ data: LedgerRow[]; count: number }>
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };
  if (!Number.isInteger(filter.page) || filter.page < 0) {
    return { ok: false, error: 'Invalid page number' };
  }
  if (!Number.isInteger(filter.pageSize) || filter.pageSize < 1 || filter.pageSize > 1000) {
    return { ok: false, error: 'Page size must be between 1 and 1000' };
  }

  const from = filter.fromDate ? dateBoundary(filter.fromDate, false) : undefined;
  const toExclusive = filter.toDate ? dateBoundary(filter.toDate, true) : undefined;
  if (filter.fromDate && !from) return { ok: false, error: 'Invalid start date' };
  if (filter.toDate && !toExclusive) return { ok: false, error: 'Invalid end date' };

  let query = client
    .from('stock_ledger')
    .select(
      'id,occurred_at,posted_at,warehouse_id,product_id,movement_type,qty_delta,unit_cost,document_type,document_id,document_line_id,reference,legacy_transaction_id,created_by,user_id,device_info,notes,idempotency_key',
      { count: 'exact' }
    )
    .order('posted_at', { ascending: false })
    .order('id', { ascending: false });

  const warehouseIds = filter.warehouseIds?.filter(Boolean);
  if (warehouseIds?.length) query = query.in('warehouse_id', warehouseIds);
  if (from) query = query.gte('posted_at', from);
  if (toExclusive) query = query.lt('posted_at', toExclusive);
  if (filter.movementTypes?.length) {
    query = query.in('movement_type', filter.movementTypes);
  }

  const fromIndex = filter.page * filter.pageSize;
  const { data, error, count } = await query.range(
    fromIndex,
    fromIndex + filter.pageSize - 1
  );
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    data: (data ?? []) as LedgerRow[],
    count: count ?? 0,
  };
}

// ============ LIST MOVEMENTS ============
export async function listMovements(filter: MovementFilter = {}): Promise<
  Result<{ data: LedgerRow[] }>
> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  let q = client
    .from('stock_ledger')
    .select('*')
    .order('occurred_at', { ascending: true });

  if (filter.warehouseId) q = q.eq('warehouse_id', filter.warehouseId);
  if (filter.productId)   q = q.eq('product_id', filter.productId);
  if (filter.fromDate)    q = q.gte('occurred_at', filter.fromDate);
  if (filter.toDate)      q = q.lte('occurred_at', filter.toDate);
  if (filter.movementTypes?.length) q = q.in('movement_type', filter.movementTypes);
  if (filter.limit)       q = q.limit(filter.limit);

  const { data, error } = await q;
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data ?? []) as LedgerRow[] };
}

// ============ STOCK CARD (thẻ kho) ============
export async function getStockCard(params: {
  warehouseId: string;
  productId: string;
  fromDate?: string;
  toDate?: string;
}): Promise<Result<{ opening: number; rows: Array<LedgerRow & { running_qty: number }> }>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  const batchSize = 1000;
  let opening = 0;
  if (params.fromDate) {
    let offset = 0;
    while (true) {
      const { data, error } = await client
        .from('stock_ledger')
        .select('qty_delta')
        .eq('warehouse_id', params.warehouseId)
        .eq('product_id', params.productId)
        .lt('occurred_at', params.fromDate)
        .order('occurred_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + batchSize - 1);
      if (error) return { ok: false, error: error.message };
      for (const row of data ?? []) {
        opening += Number(row.qty_delta);
      }
      if (!data || data.length < batchSize) break;
      offset += data.length;
    }
  }

  const rows: LedgerRow[] = [];
  let offset = 0;
  while (true) {
    let query = client
      .from('stock_ledger')
      .select('*')
      .eq('warehouse_id', params.warehouseId)
      .eq('product_id', params.productId)
      .order('occurred_at', { ascending: true })
      .order('id', { ascending: true });
    if (params.fromDate) query = query.gte('occurred_at', params.fromDate);
    if (params.toDate) query = query.lte('occurred_at', params.toDate);

    const { data, error } = await query.range(offset, offset + batchSize - 1);
    if (error) return { ok: false, error: error.message };
    rows.push(...((data ?? []) as LedgerRow[]));
    if (!data || data.length < batchSize) break;
    offset += data.length;
  }

  let running = opening;
  const rowsWithRunning = rows.map(r => {
    running += Number(r.qty_delta);
    return { ...r, running_qty: running };
  });
  return { ok: true, opening, rows: rowsWithRunning };
}

// ============ NXT REPORT ============
export interface NxtRow {
  warehouse_id: string;
  product_id: string;
  opening: number;
  in_qty: number;
  out_qty: number;
  transfer_in: number;
  transfer_out: number;
  adjust: number;
  closing: number;
}

export async function getNxtReport(params: {
  fromDate: string;
  toDate: string;
  warehouseId?: string;
  productId?: string;
}): Promise<Result<{ rows: NxtRow[] }>> {
  const client = getSupabase();
  if (!client) return { ok: false, error: 'Supabase client not available' };

  let q = client.from('stock_ledger').select('*');
  if (params.warehouseId) q = q.eq('warehouse_id', params.warehouseId);
  if (params.productId)   q = q.eq('product_id', params.productId);

  const { data, error } = await q;
  if (error) return { ok: false, error: error.message };

  const from = new Date(params.fromDate).getTime();
  const to = new Date(params.toDate).getTime();
  const map = new Map<string, NxtRow>();

  for (const r of (data ?? []) as LedgerRow[]) {
    const key = `${r.warehouse_id}|${r.product_id}`;
    if (!map.has(key)) {
      map.set(key, {
        warehouse_id: r.warehouse_id,
        product_id: r.product_id,
        opening: 0, in_qty: 0, out_qty: 0,
        transfer_in: 0, transfer_out: 0, adjust: 0, closing: 0,
      });
    }
    const row = map.get(key)!;
    const t = new Date(r.occurred_at).getTime();
    const qty = Number(r.qty_delta);

    if (t < from) {
      row.opening += qty;
    } else if (t <= to) {
      switch (r.movement_type) {
        case 'IN': row.in_qty += qty; break;
        case 'OUT':
        case 'OIL_OUT': row.out_qty += Math.abs(qty); break;
        case 'TRANSFER_IN': row.transfer_in += qty; break;
        case 'TRANSFER_OUT': row.transfer_out += Math.abs(qty); break;
        case 'ADJUSTMENT': row.adjust += qty; break;
      }
    }
    row.closing += qty;
  }

  const rows = Array.from(map.values()).sort(
    (a, b) => a.warehouse_id.localeCompare(b.warehouse_id) ||
              a.product_id.localeCompare(b.product_id)
  );
  return { ok: true, rows };
}