import { requestBackend } from '@/lib/backendApi';

// ============================================================================
// TYPES
// ============================================================================

export interface InventoryCountLineInput {
  productId: string;
  countedQty: number;
  systemQty: number;
}

export interface CreateSessionInput {
  warehouseId: string;
  notes?: string;
  lines: InventoryCountLineInput[];
}

export interface InventoryCountSessionRow {
  id: string;
  warehouse_id: string;
  status: string;
  counted_at: string | null;
  posted_at: string | null;
  created_by: string | null;
  notes: string | null;
  created_at: string;
}

export interface InventoryCountLineRow {
  id: string;
  session_id: string;
  product_id: string;
  counted_qty: number;
  system_qty: number;
  variance_qty: number | null;
}

export interface ListSessionsFilter {
  warehouseId?: string;
  status?: string;
  limit?: number;
}

// ============================================================================
// API
// ============================================================================

/**
 * Tạo phiếu kiểm kê (session + lines).
 */
export async function createSession(
  input: CreateSessionInput
): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> {
  if (!input.warehouseId) return { ok: false, error: 'warehouseId required' };
  if (!input.lines || input.lines.length === 0) {
    return { ok: false, error: 'at least 1 line required' };
  }

  try {
    const response = await requestBackend('/api/inventory-count/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...input,
        lines: input.lines.map(({ productId, countedQty }) => ({ productId, countedQty })),
      }),
    });
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('sessionId' in result) ||
      typeof result.sessionId !== 'string'
    ) {
      return { ok: false, error: 'Backend returned an invalid inventory count response' };
    }
    return { ok: true, sessionId: result.sessionId };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Inventory count creation failed' };
  }
}

export async function listSessions(
  filter: ListSessionsFilter = {}
): Promise<
  { ok: true; data: InventoryCountSessionRow[] } | { ok: false; error: string }
> {
  const query = new URLSearchParams();
  if (filter.warehouseId) query.set('warehouseId', filter.warehouseId);
  if (filter.status) query.set('status', filter.status);
  if (filter.limit) query.set('limit', String(filter.limit));
  const suffix = query.size ? `?${query.toString()}` : '';
  try {
    const response = await requestBackend(`/api/inventory-count/sessions${suffix}`);
    const data: unknown = await response.json();
    if (!Array.isArray(data)) {
      return { ok: false, error: 'Backend returned an invalid inventory count list' };
    }
    return { ok: true, data: data as InventoryCountSessionRow[] };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Inventory count list failed' };
  }
}

export async function getSessionById(
  id: string
): Promise<
  | { ok: true; session: InventoryCountSessionRow; lines: InventoryCountLineRow[] }
  | { ok: false; error: string }
> {
  try {
    const response = await requestBackend(
      `/api/inventory-count/sessions/${encodeURIComponent(id)}`
    );
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('session' in result) ||
      !('lines' in result) ||
      !Array.isArray(result.lines)
    ) {
      return { ok: false, error: 'Backend returned an invalid inventory count session' };
    }
    return {
      ok: true,
      session: result.session as InventoryCountSessionRow,
      lines: result.lines as InventoryCountLineRow[],
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Inventory count lookup failed' };
  }
}

/**
 * Áp dụng chênh lệch kiểm kê → post ADJUSTMENT cho mỗi line có variance != 0.
 * Dùng RPC trực tiếp (không qua postingApi) để tránh type mismatch.
 */
export async function applyVariance(
  sessionId: string,
  postedBy: string
): Promise<
  { ok: true; adjustedLines: number } | { ok: false; error: string }
> {
  try {
    const response = await requestBackend(
      `/api/inventory-count/sessions/${encodeURIComponent(sessionId)}/apply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postedBy }),
      }
    );
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('adjustedLines' in result) ||
      typeof result.adjustedLines !== 'number'
    ) {
      return { ok: false, error: 'Backend returned an invalid inventory count apply response' };
    }
    return { ok: true, adjustedLines: result.adjustedLines };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Inventory count apply failed' };
  }
}