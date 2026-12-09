import { requestBackend } from '@/lib/backendApi';
import { getCategories, getOnHand, getProducts } from '@/api/warehouse';

// ============================================================================
// TYPES
// ============================================================================

export interface InventoryCountLineInput {
  productId: string;
  countedQty: number;
  systemQty: number;
}

export interface InventoryCountProductOption {
  id: string;
  name: string;
  sku?: string;
  unit?: string;
  categoryName: string | null;
  systemQty: number;
}

interface InventoryCountCatalogProduct {
  id: string;
  ma_dao: string | null;
  ten_dao: string;
  don_vi: string | null;
}

interface InventoryCountStockBalance {
  product_id: string;
  quantity_on_hand: number;
}

interface InventoryCountCategory {
  id: string;
  maLoai: string;
  tenLoai: string;
  donVi: string;
}

export function mergeInventoryCountProducts(
  catalogProducts: InventoryCountCatalogProduct[],
  stockRows: InventoryCountStockBalance[],
  categories: InventoryCountCategory[] = []
): InventoryCountProductOption[] {
  const representedCatalogIds = new Set<string>();
  const optionsById = new Map<string, InventoryCountProductOption>();

  // Ledger product IDs are text values, so resolve the category by its ID/code/name aliases.
  const findCategory = (
    productId: string,
    catalogProduct?: InventoryCountCatalogProduct
  ) => {
    const productAliases = new Set(
      [productId, catalogProduct?.id, catalogProduct?.ma_dao, catalogProduct?.ten_dao]
        .filter((alias): alias is string => Boolean(alias))
    );
    return categories.find(category =>
      [category.id, category.maLoai, category.tenLoai]
        .some(alias => productAliases.has(alias))
    );
  };

  for (const row of stockRows) {
    const productId = row.product_id;
    const catalogProduct = catalogProducts.find(product =>
      [product.id, product.ma_dao, product.ten_dao].includes(productId)
    );
    const category = findCategory(productId, catalogProduct);
    const categoryName = category?.tenLoai.trim() || null;
    if (catalogProduct) representedCatalogIds.add(catalogProduct.id);

    optionsById.set(productId, {
      id: productId,
      name: catalogProduct?.ten_dao ?? categoryName ?? `Sản phẩm chưa xác định - ${productId}`,
      sku: catalogProduct?.ma_dao ?? category?.maLoai ?? undefined,
      unit: catalogProduct?.don_vi ?? category?.donVi ?? undefined,
      categoryName,
      systemQty: Number(row.quantity_on_hand) || 0,
    });
  }

  for (const product of catalogProducts) {
    if (representedCatalogIds.has(product.id)) continue;
    const id = product.ma_dao || product.ten_dao;
    const category = findCategory(id, product);
    const categoryName = category?.tenLoai.trim() || null;
    if (!optionsById.has(id)) {
      optionsById.set(id, {
        id,
        name: product.ten_dao,
        sku: product.ma_dao ?? undefined,
        unit: product.don_vi ?? undefined,
        categoryName,
        systemQty: 0,
      });
    }
  }

  for (const category of categories) {
    const id = category.maLoai || category.id;
    if (optionsById.has(id)) continue;
    const categoryName = category.tenLoai.trim() || null;
    optionsById.set(id, {
      id,
      name: categoryName ?? `Sản phẩm chưa xác định - ${id}`,
      sku: category.maLoai || undefined,
      unit: category.donVi || undefined,
      categoryName,
      systemQty: 0,
    });
  }

  return Array.from(optionsById.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'vi')
  );
}

export async function getInventoryCountProducts(
  warehouseId: string
): Promise<
  { ok: true; data: InventoryCountProductOption[] } | { ok: false; error: string }
> {
  if (!warehouseId) return { ok: false, error: 'warehouseId required' };

  const [productsResult, stockResult, categoriesResult] = await Promise.all([
    getProducts(),
    getOnHand(warehouseId),
    getCategories(),
  ]);
  if (!productsResult.ok) return productsResult;
  if (!stockResult.ok) return stockResult;
  if (!categoriesResult.ok) return categoriesResult;

  return {
    ok: true,
    data: mergeInventoryCountProducts(
      productsResult.data,
      stockResult.data,
      categoriesResult.data
    ),
  };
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
  offset?: number;
}

export interface ListSessionsPage {
  data: InventoryCountSessionRow[];
  count: number;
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
  if (filter.offset !== undefined) query.set('offset', String(filter.offset));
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

export async function listSessionsPage(
  filter: ListSessionsFilter,
  offset: number,
  limit: number
): Promise<{ ok: true; data: ListSessionsPage } | { ok: false; error: string }> {
  if (!Number.isInteger(offset) || offset < 0) {
    return { ok: false, error: 'Offset must be a non-negative integer' };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return { ok: false, error: 'Page size must be between 1 and 1000' };
  }

  const query = new URLSearchParams();
  if (filter.warehouseId) query.set('warehouseId', filter.warehouseId);
  if (filter.status) query.set('status', filter.status);
  query.set('limit', String(limit));
  query.set('offset', String(offset));
  query.set('paged', 'true');

  try {
    const response = await requestBackend(
      `/api/inventory-count/sessions?${query.toString()}`
    );
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== 'object' ||
      !('data' in result) ||
      !Array.isArray(result.data) ||
      !('count' in result) ||
      typeof result.count !== 'number'
    ) {
      return { ok: false, error: 'Backend returned an invalid paginated inventory count list' };
    }
    return {
      ok: true,
      data: {
        data: result.data as InventoryCountSessionRow[],
        count: result.count,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Inventory count list failed',
    };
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