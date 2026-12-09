import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import HomeButton from '@/components/HomeButton';
import {
  getCategories,
  getProducts,
  getWarehouses,
  type CategoryRow,
  type ToolRow,
  type WarehouseRow,
} from '@/api/warehouse';
import { listMovementsPage, type LedgerRow } from '@/api/stockLedger';
import { exportToExcel } from '@/utils/exportToExcel';

const PAGE_SIZE = 50;
const ALL = 'all';

const MOVEMENT_FILTERS: Record<string, string[]> = {
  import: ['IN'],
  export: ['OUT'],
  consumable: ['OIL_OUT'],
  transfer: ['TRANSFER_IN', 'TRANSFER_OUT'],
  adjustment: ['ADJUSTMENT'],
};

function movementTypeLabel(type: string): string {
  switch (type) {
    case 'IN':
      return 'Nhập kho';
    case 'OUT':
      return 'Xuất kho';
    case 'OIL_OUT':
      return 'Xuất Vật Tư Tiêu Hao';
    case 'TRANSFER_IN':
      return 'Chuyển kho (nhập)';
    case 'TRANSFER_OUT':
      return 'Chuyển kho (xuất)';
    case 'ADJUSTMENT':
      return 'Điều chỉnh tồn';
    default:
      return type;
  }
}

function lookupKey(value: string | null | undefined): string | null {
  const key = value?.trim().toLocaleLowerCase();
  return key || null;
}

export function TransactionHistory() {
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [products, setProducts] = useState<ToolRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [warehouseId, setWarehouseId] = useState(ALL);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [movementFilter, setMovementFilter] = useState(ALL);
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ completed: 0, total: 0 });

  useEffect(() => {
    let active = true;
    const loadLookups = async () => {
      try {
        const [warehouseResult, productResult, categoryResult] = await Promise.all([
          getWarehouses(),
          getProducts(),
          getCategories(),
        ]);
        if (!active) return;
        if (warehouseResult.ok) setWarehouses(warehouseResult.data);
        else toast.error(`Không tải được danh sách kho: ${warehouseResult.error}`);
        if (productResult.ok) setProducts(productResult.data);
        else toast.error(`Không tải được danh sách sản phẩm: ${productResult.error}`);
        if (categoryResult.ok) setCategories(categoryResult.data);
        else toast.error(`Không tải được danh mục sản phẩm: ${categoryResult.error}`);
      } catch (error) {
        if (active) {
          toast.error(
            `Không tải được danh mục kho/sản phẩm: ${
              error instanceof Error ? error.message : 'Lỗi không xác định'
            }`
          );
        }
      }
    };

    void loadLookups();
    return () => {
      active = false;
    };
  }, []);

  const warehouseLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const warehouse of warehouses) {
      const label = [warehouse.maKho, warehouse.tenKho].filter(Boolean).join(' — ');
      for (const value of [warehouse.id, warehouse.maKho, warehouse.tenKho]) {
        const key = lookupKey(value);
        if (key) labels.set(key, label || value || '');
      }
    }
    return labels;
  }, [warehouses]);

  const productLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const product of products) {
      const label = [product.ma_dao, product.ten_dao].filter(Boolean).join(' — ');
      for (const value of [product.id, product.ma_dao, product.ten_dao]) {
        const key = lookupKey(value);
        if (key) labels.set(key, label || value || '');
      }
    }
    for (const category of categories) {
      const label = [category.maLoai, category.tenLoai].filter(Boolean).join(' — ');
      for (const value of [category.id, category.maLoai, category.tenLoai]) {
        const key = lookupKey(value);
        if (key) labels.set(key, label || value || '');
      }
    }
    return labels;
  }, [categories, products]);

  const loadData = useCallback(async () => {
    if (fromDate && toDate && fromDate > toDate) {
      toast.error('Ngày bắt đầu không được sau ngày kết thúc');
      setRows([]);
      setTotalCount(0);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const selectedWarehouse = warehouses.find((warehouse) => warehouse.id === warehouseId);
      const warehouseIds = warehouseId === ALL
        ? undefined
        : selectedWarehouse
          ? [selectedWarehouse.id, selectedWarehouse.maKho, selectedWarehouse.tenKho].filter(
              (value): value is string => Boolean(value)
            )
          : [warehouseId];
      const result = await listMovementsPage({
        warehouseIds,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        movementTypes: movementFilter === ALL ? undefined : MOVEMENT_FILTERS[movementFilter],
        page,
        pageSize: PAGE_SIZE,
      });
      if (!result.ok) throw new Error(result.error);
      setRows(result.data);
      setTotalCount(result.count);
    } catch (error) {
      setRows([]);
      setTotalCount(0);
      toast.error(
        `Không tải được lịch sử giao dịch: ${
          error instanceof Error ? error.message : 'Lỗi không xác định'
        }`
      );
    } finally {
      setIsLoading(false);
    }
  }, [fromDate, movementFilter, page, toDate, warehouseId, warehouses]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const warehouseName = (id: string) => warehouseLabels.get(lookupKey(id) || '') ?? id;
  const productName = (id: string) => productLabels.get(lookupKey(id) || '') ?? id;

  const exportExcel = async () => {
    if (totalCount === 0) {
      toast.error('Không có dữ liệu để xuất');
      return;
    }
    setIsExporting(true);
    setExportProgress({ completed: 0, total: totalCount });
    let fetchFailed = false;
    try {
      const selectedWarehouse = warehouses.find((warehouse) => warehouse.id === warehouseId);
      const warehouseIds = warehouseId === ALL
        ? undefined
        : selectedWarehouse
          ? [selectedWarehouse.id, selectedWarehouse.maKho, selectedWarehouse.tenKho].filter(
              (value): value is string => Boolean(value)
            )
          : [warehouseId];
      const exported = await exportToExcel<LedgerRow>({
        filename: `LichSuGiaoDich_${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'LichSuGiaoDich',
        dateColumns: ['Thời gian'],
        fetchPage: async (offset, limit) => {
          const result = await listMovementsPage({
            warehouseIds,
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
            movementTypes: movementFilter === ALL ? undefined : MOVEMENT_FILTERS[movementFilter],
            page: Math.floor(offset / limit),
            pageSize: limit,
          });
          if (!result.ok) throw new Error(result.error);
          return { rows: result.data, totalCount: result.count };
        },
        mapRow: (row) => ({
          'Thời gian': row.posted_at,
          'Loại giao dịch': movementTypeLabel(row.movement_type),
          'Mã kho / Tên kho': warehouseName(row.warehouse_id),
          'Sản phẩm': productName(row.product_id),
          'Số lượng thay đổi': Number(row.qty_delta),
          'Người thực hiện': row.user_id || '',
          'Thiết bị': row.device_info ? JSON.stringify(row.device_info) : '',
        }),
        onProgress: (completed, total) => setExportProgress({ completed, total }),
        onError: () => {
          fetchFailed = true;
          toast.error('Lỗi kết nối khi đang xuất dữ liệu');
        },
      });
      if (exported === 0) toast.error('Không có dữ liệu phù hợp với bộ lọc');
      else toast.success(`Đã xuất ${exported.toLocaleString('vi-VN')} dòng`);
    } catch (error) {
      if (!fetchFailed) {
        toast.error(error instanceof Error ? error.message : 'Không thể tạo file Excel');
      }
    } finally {
      setIsExporting(false);
    }
  };

  const updateFilter = (update: () => void) => {
    update();
    setPage(0);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50 p-4 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <HomeButton />
            <div>
              <h1 className="text-2xl font-bold text-gray-800">Lịch sử giao dịch</h1>
              <p className="text-sm text-gray-600">Chi tiết giao dịch từ sổ kho</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void exportExcel()} disabled={isExporting || isLoading}>
              {isExporting
                ? `Đang xuất ${exportProgress.completed.toLocaleString('vi-VN')}/${exportProgress.total.toLocaleString('vi-VN')} dòng...`
                : 'Xuất Excel'}
            </Button>
            <Button variant="outline" onClick={() => void loadData()} disabled={isLoading}>
              Làm mới
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Bộ lọc</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Select
              value={warehouseId}
              onValueChange={(value) => updateFilter(() => setWarehouseId(value))}
            >
              <SelectTrigger className="w-full sm:w-64">
                <SelectValue placeholder="Tất cả kho" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Tất cả kho</SelectItem>
                {warehouses.map((warehouse) => (
                  <SelectItem key={warehouse.id} value={warehouse.id}>
                    {[warehouse.maKho, warehouse.tenKho].filter(Boolean).join(' — ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Từ ngày"
              type="date"
              value={fromDate}
              onChange={(event) => updateFilter(() => setFromDate(event.target.value))}
              className="w-full sm:w-44"
            />
            <Input
              aria-label="Đến ngày"
              type="date"
              value={toDate}
              onChange={(event) => updateFilter(() => setToDate(event.target.value))}
              className="w-full sm:w-44"
            />
            <Select
              value={movementFilter}
              onValueChange={(value) => updateFilter(() => setMovementFilter(value))}
            >
              <SelectTrigger className="w-full sm:w-56">
                <SelectValue placeholder="Tất cả loại giao dịch" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Tất cả loại giao dịch</SelectItem>
                <SelectItem value="import">Nhập kho</SelectItem>
                <SelectItem value="export">Xuất kho</SelectItem>
                <SelectItem value="consumable">Xuất Vật Tư Tiêu Hao</SelectItem>
                <SelectItem value="transfer">Chuyển kho</SelectItem>
                <SelectItem value="adjustment">Điều chỉnh tồn</SelectItem>
              </SelectContent>
            </Select>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Thời gian</TableHead>
                    <TableHead>Loại giao dịch</TableHead>
                    <TableHead>Mã kho / Tên kho</TableHead>
                    <TableHead>Tên sản phẩm</TableHead>
                    <TableHead className="text-right">Số lượng thay đổi</TableHead>
                    <TableHead>Người thực hiện</TableHead>
                    <TableHead>Thiết bị</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-8 text-center text-gray-500">
                        {isLoading ? 'Đang tải…' : 'Không có giao dịch nào'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="whitespace-nowrap">
                          {new Date(row.posted_at).toLocaleString('vi-VN')}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{movementTypeLabel(row.movement_type)}</Badge>
                        </TableCell>
                        <TableCell>{warehouseName(row.warehouse_id)}</TableCell>
                        <TableCell>{productName(row.product_id)}</TableCell>
                        <TableCell className={`text-right font-medium ${
                          Number(row.qty_delta) >= 0 ? 'text-green-700' : 'text-red-700'
                        }`}>
                          {Number(row.qty_delta).toLocaleString('vi-VN')}
                        </TableCell>
                        <TableCell>{row.user_id || '—'}</TableCell>
                        <TableCell className="max-w-64 break-all text-xs">
                          {row.device_info ? JSON.stringify(row.device_info) : '—'}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
              <span className="text-sm text-muted-foreground">
                {totalCount.toLocaleString('vi-VN')} giao dịch · Trang {page + 1}/{pageCount}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={isLoading || page === 0}
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                >
                  Trang trước
                </Button>
                <Button
                  variant="outline"
                  disabled={isLoading || page + 1 >= pageCount}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Trang sau
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
