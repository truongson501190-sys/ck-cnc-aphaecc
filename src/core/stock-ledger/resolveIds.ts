/**
 * QUAN TRỌNG: Throw error thay vì fallback để tránh ghi data rác vào stock_ledger.
 * Nếu user gặp error này → cần load Master Data trước khi nhập/xuất kho.
 */
export function resolveWarehouseId(raw: string | undefined | null): string {
  if (!raw) {
    throw new Error('warehouse_id là bắt buộc. Vui lòng chọn kho trước khi nhập/xuất.');
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    throw new Error('warehouse_id là bắt buộc. Vui lòng chọn kho trước khi nhập/xuất.');
  }

  // Warehouse forms already pass the Supabase warehouse id.
  return trimmed;
}

/**
 * QUAN TRỌNG: Throw error thay vì fallback để tránh ghi data rác vào stock_ledger.
 * Nếu user gặp error này → cần load Master Data trước khi nhập/xuất kho.
 */
export function resolveProductId(raw: string | undefined | null): string {
  if (!raw) {
    throw new Error('product_id là bắt buộc. Vui lòng chọn sản phẩm.');
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    throw new Error('product_id là bắt buộc. Vui lòng chọn sản phẩm.');
  }

  // Product/category forms already pass the Supabase category id or product code.
  return trimmed;
}
