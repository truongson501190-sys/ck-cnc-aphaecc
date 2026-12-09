// src/modules/reports/InventoryPage.tsx
import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import {
  Package,
  AlertTriangle,
  FileSpreadsheet,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
} from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  getCategories,
  getWarehouses,
  type CategoryRow,
  type WarehouseRow,
} from '@/api/warehouse';
import {
  getInventoryReport,
  type InventoryReportRow,
  type InventorySortDirection,
  type InventorySortField,
  type InventoryStatusFilter,
} from '@/api/inventoryReport';
import HomeButton from '@/components/HomeButton';

const PAGE_SIZE = 50;
const EXPORT_BATCH_SIZE = 1000;
const EMPTY_SUMMARY = { totalQuantity: 0, totalItems: 0, lowStockCount: 0 };

function getStockBarClass(row: InventoryReportRow): string {
  if (row.minimumStock <= 0 || row.currentStock > row.minimumStock) {
    return 'bg-emerald-500';
  }
  if (row.currentStock <= row.minimumStock * 0.5) {
    return 'bg-red-500';
  }
  return 'bg-amber-500';
}

function getStockBarWidth(row: InventoryReportRow): number {
  if (row.minimumStock <= 0) return 100;
  return Math.min(100, Math.max(0, (row.currentStock / row.minimumStock) * 100));
}

function StatusBadge({ status }: { status: InventoryReportRow['status'] }) {
  if (status === 'out_of_stock') {
    return (
      <Badge className="border-red-200 bg-red-50 text-red-700 hover:bg-red-50">
        Hết hàng
      </Badge>
    );
  }
  if (status === 'low_stock') {
    return (
      <Badge className="border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-50">
        <AlertTriangle className="mr-1 h-3 w-3" />
        Sắp hết
      </Badge>
    );
  }
  return (
    <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-50">
      Bình thường
    </Badge>
  );
}

export function InventoryPage() {
  const { user } = useAuth();

  const [inventoryData, setInventoryData] = useState<InventoryReportRow[]>([]);
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [totalCount, setTotalCount] = useState(0);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ loaded: 0, total: 0 });

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<InventoryStatusFilter>('all');
  const [warehouseId, setWarehouseId] = useState('all');
  const [categoryId, setCategoryId] = useState('all');
  const [sortBy, setSortBy] = useState<InventorySortField>('name');
  const [sortDir, setSortDir] = useState<InventorySortDirection>('asc');
  const [refreshKey, setRefreshKey] = useState(0);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  useEffect(() => {
    let active = true;

    void getCategories().then((result) => {
      if (!active) return;
      if (!result.ok) {
        toast.error(`Không tải được danh mục chủng loại: ${result.error}`);
        return;
      }
      setCategories(result.data);
    }).catch((error: unknown) => {
      if (active) {
        toast.error(`Không tải được danh mục chủng loại: ${
          error instanceof Error ? error.message : 'Lỗi không xác định'
        }`);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    void getWarehouses().then((result) => {
      if (!active) return;
      if (!result.ok) {
        toast.error(`Không tải được danh sách kho: ${result.error}`);
        return;
      }
      setWarehouses(result.data);
    }).catch((error: unknown) => {
      if (active) {
        toast.error(`Không tải được danh sách kho: ${
          error instanceof Error ? error.message : 'Lỗi không xác định'
        }`);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;

    const loadReport = async () => {
      setIsLoading(true);
      try {
        const result = await getInventoryReport({
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
          search,
          status: statusFilter,
          warehouseId: warehouseId === 'all' ? null : warehouseId,
          categoryId: categoryId === 'all' ? null : categoryId,
          sortBy,
          sortDir,
        });
        if (!result.ok) throw new Error(result.error);
        if (!active) return;

        setInventoryData(result.data.rows);
        setTotalCount(result.data.totalCount);
        setSummary(result.data.summary);
      } catch (error) {
        if (!active) return;
        setInventoryData([]);
        setTotalCount(0);
        setSummary(EMPTY_SUMMARY);
        toast.error(`Không tải được tồn kho: ${
          error instanceof Error ? error.message : 'Lỗi không xác định'
        }`);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadReport();
    return () => {
      active = false;
    };
  }, [
    page,
    search,
    statusFilter,
    warehouseId,
    categoryId,
    sortBy,
    sortDir,
    refreshKey,
  ]);

  const handleSort = (field: InventorySortField) => {
    setPage(1);
    if (sortBy === field) {
      setSortDir((direction) => direction === 'asc' ? 'desc' : 'asc');
      return;
    }
    setSortBy(field);
    setSortDir('asc');
  };

  const renderSortHeader = (label: string, field: InventorySortField) => {
    const icon = sortBy !== field
      ? <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
      : sortDir === 'asc'
        ? <ChevronUp className="h-3.5 w-3.5" />
        : <ChevronDown className="h-3.5 w-3.5" />;

    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => handleSort(field)}
        className="-ml-2 h-8 gap-1 px-2 text-[10px] font-semibold uppercase text-muted-foreground"
      >
        {label}
        {icon}
      </Button>
    );
  };

  const handleExportExcel = async () => {
    setIsExporting(true);
    setExportProgress({ loaded: 0, total: totalCount });

    try {
      const allRows: InventoryReportRow[] = [];
      let offset = 0;
      let total = totalCount;

      do {
        const result = await getInventoryReport({
          limit: EXPORT_BATCH_SIZE,
          offset,
          search,
          status: statusFilter,
          warehouseId: warehouseId === 'all' ? null : warehouseId,
          categoryId: categoryId === 'all' ? null : categoryId,
          sortBy,
          sortDir,
        });
        if (!result.ok) throw new Error(result.error);

        if (offset === 0) {
          total = result.data.totalCount;
          setExportProgress({ loaded: 0, total });
        }
        if (result.data.rows.length === 0 && offset < total) {
          throw new Error('Dữ liệu báo cáo thay đổi trong khi xuất Excel');
        }

        allRows.push(...result.data.rows);
        offset += result.data.rows.length;
        setExportProgress({ loaded: offset, total });
      } while (offset < total);

      if (allRows.length === 0) {
        toast.error('Không có dữ liệu');
        return;
      }

      const rows = allRows.map((item, index) => ({
        STT: index + 1,
        'Mã loại': item.code,
        'Tên loại': item.name,
        'Đơn vị': item.unit,
        'Nhập': item.importQuantity,
        'Xuất': item.exportQuantity,
        'Tồn Tổng': item.currentStock,
        'Tồn CNC': item.cncStock,
        'Tồn Cơ khí': item.coKhiStock,
        'Tồn tối thiểu': item.minimumStock,
        'Trạng thái': item.status === 'out_of_stock'
          ? 'Hết hàng'
          : item.status === 'low_stock' ? 'Sắp hết' : 'Bình thường',
        'Kiểm kê gần nhất': item.lastCountedAt
          ? new Date(item.lastCountedAt).toLocaleDateString('vi-VN')
          : 'Chưa có dữ liệu',
        'Chênh lệch': item.difference,
      }));

      const worksheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'TonKho');
      XLSX.writeFile(
        workbook,
        `BaoCaoTonKho_${new Date().toISOString().slice(0, 10)}.xlsx`
      );
      toast.success('Xuất Excel thành công');
    } catch (error) {
      toast.error(`Không xuất được Excel: ${
        error instanceof Error ? error.message : 'Lỗi không xác định'
      }`);
    } finally {
      setIsExporting(false);
    }
  };

  if (!user) {
    return <div className="p-8 text-center">Vui lòng đăng nhập</div>;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50 p-4 md:p-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <HomeButton />
            <div>
              <h1 className="text-xl font-bold text-gray-800">Tồn kho</h1>
              <p className="text-xs text-gray-500">
                Tổng hợp từ nhập, xuất, chuyển, tiêu hao, điều chỉnh
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isExporting && (
              <span className="text-xs text-muted-foreground" aria-live="polite">
                Đang xuất {exportProgress.loaded.toLocaleString('vi-VN')}/
                {exportProgress.total.toLocaleString('vi-VN')} dòng...
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportExcel}
              disabled={isExporting}
              className="h-8 text-xs"
            >
              <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
              {isExporting ? 'Đang xuất...' : 'Xuất Excel'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRefreshKey((value) => value + 1)}
              className="h-8 text-xs"
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Làm mới
            </Button>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Mặt hàng có tồn</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-indigo-700">
                {isLoading ? '...' : summary.totalItems.toLocaleString('vi-VN')}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Tổng số lượng tồn</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-emerald-700">
                {isLoading ? '...' : summary.totalQuantity.toLocaleString('vi-VN')}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Cảnh báo tồn thấp</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-amber-700">
                {isLoading ? '...' : summary.lowStockCount.toLocaleString('vi-VN')}
              </p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Package className="h-4 w-4" />
              Danh sách tồn kho
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-4 grid grid-cols-1 gap-2 rounded-lg border bg-card p-3 md:grid-cols-2 xl:grid-cols-4">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Tìm mã hoặc tên sản phẩm..."
                  aria-label="Tìm mã hoặc tên sản phẩm"
                  className="pl-9"
                />
              </div>

              <Select
                value={warehouseId}
                onValueChange={(value) => {
                  setWarehouseId(value);
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Lọc theo kho">
                  <SelectValue placeholder="Tất cả kho" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tất cả kho</SelectItem>
                  {warehouses.map((warehouse) => (
                    <SelectItem key={warehouse.id} value={warehouse.id}>
                      {[warehouse.maKho, warehouse.tenKho].filter(Boolean).join(' — ')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={categoryId}
                onValueChange={(value) => {
                  setCategoryId(value);
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Lọc theo chủng loại">
                  <SelectValue placeholder="Tất cả chủng loại" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tất cả chủng loại</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {[category.maLoai, category.tenLoai].filter(Boolean).join(' — ')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={statusFilter}
                onValueChange={(value) => {
                  setStatusFilter(value as InventoryStatusFilter);
                  setPage(1);
                }}
              >
                <SelectTrigger aria-label="Lọc theo trạng thái">
                  <SelectValue placeholder="Tất cả trạng thái" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tất cả trạng thái</SelectItem>
                  <SelectItem value="low_stock">Sắp hết</SelectItem>
                  <SelectItem value="out_of_stock">Hết hàng</SelectItem>
                  <SelectItem value="normal">Bình thường</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="overflow-x-auto rounded-md border">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-2 py-2 text-left">
                      {renderSortHeader('Mã loại', 'code')}
                    </th>
                    <th className="px-2 py-2 text-left">
                      {renderSortHeader('Tên loại', 'name')}
                    </th>
                    <th className="px-2 py-2 text-left text-[10px] font-semibold uppercase text-muted-foreground">
                      Đơn vị
                    </th>
                    <th className="px-2 py-2 text-right">
                      {renderSortHeader('Nhập', 'import_quantity')}
                    </th>
                    <th className="px-2 py-2 text-right">
                      {renderSortHeader('Xuất', 'export_quantity')}
                    </th>
                    <th className="px-2 py-2 text-right">
                      {renderSortHeader('Tồn Tổng', 'current_stock')}
                    </th>
                    <th className="px-2 py-2 text-right text-[10px] font-semibold uppercase text-muted-foreground">
                      Tồn CNC
                    </th>
                    <th className="px-2 py-2 text-right text-[10px] font-semibold uppercase text-muted-foreground">
                      Tồn Cơ khí
                    </th>
                    <th className="px-2 py-2 text-right text-[10px] font-semibold uppercase text-muted-foreground">
                      Tối thiểu
                    </th>
                    <th className="px-2 py-2 text-center text-[10px] font-semibold uppercase text-muted-foreground">
                      Trạng thái
                    </th>
                    <th className="px-2 py-2 text-center text-[10px] font-semibold uppercase text-muted-foreground">
                      Kiểm kê gần nhất
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    Array.from({ length: 5 }, (_, rowIndex) => (
                      <tr key={`skeleton-${rowIndex}`} className="border-b">
                        {Array.from({ length: 11 }, (_, cellIndex) => (
                          <td key={`skeleton-cell-${cellIndex}`} className="px-2 py-3">
                            <Skeleton className="h-4 w-full max-w-24" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : inventoryData.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="p-8 text-center text-sm text-muted-foreground">
                        Không có dữ liệu phù hợp
                      </td>
                    </tr>
                  ) : (
                    inventoryData.map((item) => (
                      <tr key={item.uniqueId} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="px-2 py-2 text-xs font-medium">{item.code}</td>
                        <td className="px-2 py-2 text-xs">
                          {item.name}
                          {item.isUncatalogued && (
                            <span className="ml-1 text-[10px] text-muted-foreground">
                              (chưa có trong danh mục)
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-xs text-muted-foreground">{item.unit}</td>
                        <td className="px-2 py-2 text-right text-xs text-emerald-700">
                          {item.importQuantity.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-2 py-2 text-right text-xs text-red-700">
                          {item.exportQuantity.toLocaleString('vi-VN')}
                        </td>
                        <td className="min-w-24 px-2 py-2 text-right">
                          <div className="text-xs font-semibold">
                            {item.currentStock.toLocaleString('vi-VN')}
                          </div>
                          {item.minimumStock > 0 && (
                            <div
                              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"
                              title={`Tồn ${item.currentStock} / Tối thiểu ${item.minimumStock}`}
                            >
                              <div
                                className={`h-full rounded-full transition-all ${getStockBarClass(item)}`}
                                style={{ width: `${getStockBarWidth(item)}%` }}
                              />
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right text-xs">
                          {item.cncStock.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-2 py-2 text-right text-xs">
                          {item.coKhiStock.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-2 py-2 text-right text-xs text-muted-foreground">
                          {item.minimumStock.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-2 py-2 text-center">
                          <StatusBadge status={item.status} />
                        </td>
                        <td className="px-2 py-2 text-center text-xs">
                          {item.lastCountedAt ? (
                            <div>
                              <span>
                                {new Date(item.lastCountedAt).toLocaleDateString('vi-VN')}
                              </span>
                              {item.difference !== 0 && (
                                <span className={`ml-1 ${
                                  item.difference > 0 ? 'text-emerald-600' : 'text-red-600'
                                }`}>
                                  ({item.difference > 0 ? '+' : ''}{item.difference})
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">Chưa kiểm kê</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm text-muted-foreground">
                {totalCount.toLocaleString('vi-VN')} kết quả
              </span>
              <div className="flex items-center justify-between gap-2 sm:justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1 || isLoading}
                  onClick={() => setPage((current) => current - 1)}
                >
                  Trang trước
                </Button>
                <span className="min-w-24 text-center text-sm">
                  {page} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages || isLoading}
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

export default InventoryPage;