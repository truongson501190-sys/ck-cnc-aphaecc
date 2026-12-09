import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Search, Trash2 } from 'lucide-react';
import type { InventoryCountProductOption } from '@/api/inventoryCount';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';

export type WarehouseOption = { id: string; name: string };
export type ProductOption = InventoryCountProductOption;

export type CountFormLine = {
  productId: string;
  countedQty: number | null;
  systemQty: number;
  autoLoaded?: boolean;
};

type CountedFormLine = {
  productId: string;
  countedQty: number;
  systemQty: number;
};

type Props = {
  warehouses: WarehouseOption[];
  loadProductsForWarehouse: (warehouseId: string) => Promise<ProductOption[]>;
  onSubmit: (payload: {
    warehouseId: string;
    notes?: string;
    lines: CountedFormLine[];
  }) => Promise<{ ok: boolean; error?: string }>;
  submitting: boolean;
};

export function InventoryCountForm({
  warehouses,
  loadProductsForWarehouse,
  onSubmit,
  submitting,
}: Props) {
  const [warehouseId, setWarehouseId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<CountFormLine[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadAllStock, setLoadAllStock] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const countInputRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusProductId = useRef<string | null>(null);

  const matchingProducts = useMemo(() => {
    const query = productSearch.trim().toLocaleLowerCase();
    if (!query) return [];
    const selectedIds = new Set(lines.map(line => line.productId));
    return products
      .filter(product =>
        !selectedIds.has(product.id) &&
        `${product.name} ${product.sku ?? ''} ${product.categoryName ?? ''} ${product.id}`
          .toLocaleLowerCase()
          .includes(query)
      )
      .slice(0, 20);
  }, [lines, productSearch, products]);

  const selectedWarehouse = warehouses.find(warehouse => warehouse.id === warehouseId);
  const countedLineCount = lines.filter(line => line.countedQty !== null).length;

  useEffect(() => {
    const productId = pendingFocusProductId.current;
    if (!productId) return;
    countInputRefs.current.get(productId)?.focus();
    pendingFocusProductId.current = null;
  }, [lines]);

  const handleWarehouseChange = async (nextWarehouseId: string) => {
    setWarehouseId(nextWarehouseId);
    setLines([]);
    setProducts([]);
    setProductSearch('');
    setLoadAllStock(false);
    if (!nextWarehouseId) return;

    setLoadingProducts(true);
    try {
      const options = await loadProductsForWarehouse(nextWarehouseId);
      setProducts(options);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không tải được danh sách sản phẩm kiểm kê');
    } finally {
      setLoadingProducts(false);
    }
  };

  const handleLoadAllStockChange = (checked: boolean) => {
    setLoadAllStock(checked);
    if (checked) {
      setLines(current => {
        const selectedIds = new Set(current.map(line => line.productId));
        const stockLines = products
          .filter(product => product.systemQty > 0 && !selectedIds.has(product.id))
          .map(product => ({
            productId: product.id,
            countedQty: null,
            systemQty: product.systemQty,
            autoLoaded: true,
          }));
        return [...current, ...stockLines];
      });
      return;
    }

    setLines(current =>
      current.filter(line => !line.autoLoaded || line.countedQty !== null)
    );
  };

  const addProduct = (product: ProductOption) => {
    pendingFocusProductId.current = product.id;
    setLines(current => [...current, {
      productId: product.id,
      countedQty: null,
      systemQty: product.systemQty,
    }]);
    setProductSearch('');
  };

  const removeRow = (i: number) => setLines(p => p.filter((_, idx) => idx !== i));
  const updateRow = (i: number, patch: Partial<CountFormLine>) =>
    setLines(p => p.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));

  const handleProductSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();

    const query = productSearch.trim().toLocaleLowerCase();
    if (!query) return;
    const selectedIds = new Set(lines.map(line => line.productId));
    const exactMatch = products.find(product =>
      !selectedIds.has(product.id) &&
      (
        product.id.toLocaleLowerCase() === query ||
        product.sku?.toLocaleLowerCase() === query
      )
    );
    const product = exactMatch ?? (matchingProducts.length === 1 ? matchingProducts[0] : null);
    if (product) addProduct(product);
  };

  const handleCountKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const nextLine = lines[index + 1];
    if (nextLine) {
      countInputRefs.current.get(nextLine.productId)?.focus();
      return;
    }
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warehouseId) return alert('Chọn kho kiểm kê');
    const countedLines = lines.filter(line => line.productId && line.countedQty !== null);
    if (countedLines.length === 0) {
      return alert('Vui lòng nhập số đếm cho ít nhất 1 sản phẩm');
    }

    const valid: CountedFormLine[] = [];
    for (const line of countedLines) {
      if (line.countedQty === null) continue;
      if (!Number.isFinite(line.countedQty) || line.countedQty < 0) {
        return alert('Số đếm thực tế phải là số hợp lệ lớn hơn hoặc bằng 0');
      }
      valid.push({
        productId: line.productId,
        countedQty: line.countedQty,
        systemQty: line.systemQty,
      });
    }

    const ids = valid.map(v => v.productId);
    if (new Set(ids).size !== ids.length) return alert('Có sản phẩm bị trùng');

    const res = await onSubmit({ warehouseId, notes, lines: valid });
    if (!res.ok) {
      alert('Lỗi: ' + (res.error ?? 'unknown'));
      return;
    }
    setNotes('');
    await handleWarehouseChange(warehouseId);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-sm"
    >
      <header className="flex flex-col gap-2 border-b bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Tạo phiếu kiểm kê</h2>
          <p className="text-sm text-slate-500">Thêm các mặt hàng cần đếm; chỉ dòng đã nhập số đếm mới được lưu.</p>
        </div>
        <div className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-blue-700">
          Cycle count
        </div>
      </header>

      <div className="space-y-5 p-5">
        {selectedWarehouse && (
          <div
            role="status"
            className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <span aria-hidden="true">⚠️</span>
            <p>
              Đang trong quá trình kiểm kê. Vui lòng không thực hiện xuất/nhập kho cho{' '}
              <strong>{selectedWarehouse.name}</strong> cho đến khi chốt phiếu.
            </p>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="inventory-count-warehouse" className="text-sm font-medium">
              Kho kiểm kê
            </label>
            <select
              id="inventory-count-warehouse"
              value={warehouseId}
              onChange={event => handleWarehouseChange(event.target.value)}
              disabled={loadingProducts || submitting}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="">— Chọn kho —</option>
              {warehouses.map(warehouse => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <label htmlFor="inventory-count-notes" className="text-sm font-medium">
              Ghi chú <span className="font-normal text-slate-500">(không bắt buộc)</span>
            </label>
            <Input
              id="inventory-count-notes"
              value={notes}
              onChange={event => setNotes(event.target.value)}
              placeholder="Nhập ghi chú cho phiên kiểm kê"
              disabled={submitting}
            />
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-lg border p-3">
          <Checkbox
            id="inventory-count-load-all"
            checked={loadAllStock}
            onCheckedChange={checked => handleLoadAllStockChange(checked === true)}
            disabled={!warehouseId || loadingProducts || submitting}
            className="mt-0.5"
          />
          <div className="space-y-1">
            <label
              htmlFor="inventory-count-load-all"
              className="cursor-pointer text-sm font-medium"
            >
              Tải toàn bộ sản phẩm có tồn
            </label>
            <p className="text-xs text-slate-500">
              Dùng cho kiểm kê tổng thể. Khi bỏ chọn, dòng chưa đếm được nạp tự động sẽ được gỡ; dòng đã đếm vẫn được giữ.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="inventory-count-product-search" className="text-sm font-medium">
            Tìm hoặc quét mã sản phẩm
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              ref={searchInputRef}
              id="inventory-count-product-search"
              type="search"
              value={productSearch}
              onChange={event => setProductSearch(event.target.value)}
              onKeyDown={handleProductSearchKeyDown}
              disabled={!warehouseId || loadingProducts || submitting}
              placeholder={loadingProducts ? 'Đang tải danh sách sản phẩm…' : 'Gõ tên, mã hoặc quét mã vạch rồi nhấn Enter'}
              className="pl-9"
              autoComplete="off"
            />
          </div>
          {productSearch.trim() && (
            <div className="max-h-60 overflow-y-auto rounded-lg border bg-white shadow-lg">
              {matchingProducts.length > 0 ? matchingProducts.map(product => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addProduct(product)}
                  disabled={submitting}
                  className="flex w-full items-center justify-between gap-4 border-b px-3 py-2.5 text-left last:border-b-0 hover:bg-slate-50 disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{product.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {product.sku ?? product.id} · Chủng loại: {product.categoryName ?? 'Không xác định'}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">
                    Tồn: {product.systemQty.toLocaleString('vi-VN')}
                  </span>
                </button>
              )) : (
                <p className="p-3 text-sm text-slate-500">Không tìm thấy sản phẩm phù hợp.</p>
              )}
            </div>
          )}
        </div>

        <section className="overflow-hidden rounded-lg border">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-slate-50 px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold">Danh sách đếm</h3>
              <p className="text-xs text-slate-500">
                {lines.length} sản phẩm · {countedLineCount} đã nhập số đếm
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLines(current =>
                current.filter(line => line.countedQty !== null)
              )}
              disabled={!lines.some(line => line.countedQty === null) || submitting}
            >
              <Trash2 aria-hidden="true" />
              Xóa các dòng chưa đếm
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-sm">
              <thead>
                <tr className="border-b bg-white text-left text-xs uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-4 py-3 font-medium">Sản phẩm</th>
                  <th scope="col" className="px-3 py-3 font-medium">Đơn vị tính</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Tồn hệ thống</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Số đếm thực tế</th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">Chênh lệch</th>
                  <th scope="col" className="w-12 px-2 py-3"><span className="sr-only">Xóa</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((line, index) => {
                  const product = products.find(option => option.id === line.productId);
                  const productName = product?.name ?? `Sản phẩm chưa xác định - ${line.productId}`;
                  const variance = line.countedQty === null
                    ? null
                    : line.countedQty - line.systemQty;

                  return (
                    <tr key={line.productId} className="hover:bg-slate-50/70">
                      <td className="max-w-[360px] px-4 py-2.5">
                        <span className="block truncate font-medium" title={productName}>
                          {productName}
                        </span>
                        <span className="block truncate text-xs text-slate-500">
                          {product?.sku ?? line.productId}
                        </span>
                        <span className="block truncate text-xs text-slate-500">
                          Chủng loại: {product?.categoryName ?? 'Không xác định'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                        {product?.unit || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {line.systemQty.toLocaleString('vi-VN')}
                      </td>
                      <td className="px-3 py-2.5">
                        <Input
                          ref={element => {
                            if (element) countInputRefs.current.set(line.productId, element);
                            else countInputRefs.current.delete(line.productId);
                          }}
                          type="number"
                          min={0}
                          step="any"
                          value={line.countedQty ?? ''}
                          onFocus={event => event.currentTarget.select()}
                          onKeyDown={event => handleCountKeyDown(event, index)}
                          onChange={event => updateRow(index, {
                            countedQty: event.target.value === '' ? null : Number(event.target.value),
                          })}
                          aria-label={`Số đếm thực tế: ${productName}`}
                          className="h-9 text-right tabular-nums"
                          disabled={submitting}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {variance === null ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span className={
                            variance > 0 ? 'font-medium text-emerald-700' :
                            variance < 0 ? 'font-medium text-rose-700' :
                            'text-slate-500'
                          }>
                            {variance > 0 ? '+' : ''}{variance.toLocaleString('vi-VN')}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeRow(index)}
                          disabled={submitting}
                          aria-label={`Xóa ${productName} khỏi phiên`}
                          className="h-8 w-8 text-slate-500 hover:text-rose-600"
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {lines.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center">
                      <p className="font-medium text-slate-700">Chưa có sản phẩm trong danh sách</p>
                      <p className="mt-1 text-sm text-slate-500">
                        Tìm hoặc quét mã sản phẩm để bắt đầu kiểm kê từng phần.
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={submitting || loadingProducts || !warehouseId}
          >
            {submitting ? 'Đang lưu…' : `Tạo phiếu kiểm kê${countedLineCount ? ` (${countedLineCount})` : ''}`}
          </Button>
        </div>
      </div>
    </form>
  );
}