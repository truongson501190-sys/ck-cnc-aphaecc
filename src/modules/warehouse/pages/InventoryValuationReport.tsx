import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import HomeButton from '@/components/HomeButton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  getValuationAt,
  getValuationHistory,
  type ValuationHistoryRow,
  type ValuationRow,
} from '@/api/valuation';
import {
  getCategories,
  getProducts,
  getWarehouses,
  type CategoryRow,
  type ToolRow,
  type WarehouseRow,
} from '@/api/warehouse';
import { exportToExcel } from '@/utils/exportToExcel';

type Tab = 'current' | 'history';

function formatNumber(value: number): string {
  return value.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
}

function filterValuationRowsByWarehouse<T extends { warehouse_id: string }>(
  data: T[],
  warehouseId: string,
  warehouses: WarehouseRow[]
): T[] {
  if (warehouseId === 'all') return data;
  const selected = warehouses.find((warehouse) => warehouse.id === warehouseId);
  const aliases = new Set(
    [warehouseId, selected?.id, selected?.maKho, selected?.tenKho]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLocaleLowerCase())
  );
  return data.filter((row) => aliases.has(row.warehouse_id.trim().toLocaleLowerCase()));
}

export default function InventoryValuationReport() {
  const [tab, setTab] = useState<Tab>('current');
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [products, setProducts] = useState<ToolRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [warehouseId, setWarehouseId] = useState('all');
  const [rows, setRows] = useState<ValuationRow[]>([]);
  const [historyRows, setHistoryRows] = useState<ValuationHistoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ completed: 0, total: 0 });

  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const currentDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [monthFrom, setMonthFrom] = useState(currentMonth);
  const [monthTo, setMonthTo] = useState(currentMonth);
  const [asOfDate, setAsOfDate] = useState(currentDate);

  useEffect(() => {
    let active = true;
    const loadWarehouses = async () => {
      try {
        const [result, productResult, categoryResult] = await Promise.all([
          getWarehouses(),
          getProducts(),
          getCategories(),
        ]);
        if (!active) return;
        if (!result.ok) {
          toast.error(`Không tải được danh sách kho: ${result.error}`);
        } else {
          setWarehouses(result.data);
        }
        if (!productResult.ok) {
          toast.error(`Không tải được danh sách sản phẩm: ${productResult.error}`);
        } else {
          setProducts(productResult.data);
        }
        if (!categoryResult.ok) {
          toast.error(`Không tải được danh mục sản phẩm: ${categoryResult.error}`);
        } else {
          setCategories(categoryResult.data);
        }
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

    void loadWarehouses();
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'current') {
        const selectedDate = new Date(`${asOfDate}T00:00:00`);
        if (!asOfDate || Number.isNaN(selectedDate.getTime())) {
          toast.error('Chọn ngày định giá hợp lệ');
          return;
        }
        selectedDate.setHours(23, 59, 59, 999);
        const result = await getValuationAt(selectedDate.toISOString());
        if (!result.ok) {
          toast.error(`Không tải được báo cáo tồn: ${result.error}`);
          return;
        }
        setRows(filterValuationRowsByWarehouse(result.data, warehouseId, warehouses));
        return;
      }

      const result = await getValuationHistory(monthFrom, monthTo);
      if (!result.ok) {
        toast.error(`Không tải được lịch sử định giá: ${result.error}`);
        return;
      }
      setHistoryRows(filterValuationRowsByWarehouse(result.data, warehouseId, warehouses));
    } catch (error) {
      toast.error(
        `Không tải được báo cáo: ${
          error instanceof Error ? error.message : 'Lỗi không xác định'
        }`
      );
    } finally {
      setLoading(false);
    }
  }, [asOfDate, monthFrom, monthTo, tab, warehouseId, warehouses]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalValue = useMemo(
    () => rows.reduce((sum, row) => sum + row.on_hand_value, 0),
    [rows]
  );

  const warehouseName = (id: string) => {
    const key = id.trim().toLocaleLowerCase();
    const warehouse = warehouses.find((candidate) =>
      [candidate.id, candidate.maKho, candidate.tenKho]
        .some((value) => value?.trim().toLocaleLowerCase() === key)
    );
    const label = warehouse
      ? [warehouse.maKho, warehouse.tenKho].filter(Boolean).join(' — ')
      : '';
    return label || id;
  };

  const productName = (id: string) => {
    const key = id.trim().toLocaleLowerCase();
    const product = products.find((candidate) =>
      [candidate.id, candidate.ma_dao, candidate.ten_dao]
        .some((value) => value?.trim().toLocaleLowerCase() === key)
    );
    if (product) return [product.ma_dao, product.ten_dao].filter(Boolean).join(' — ') || id;
    const category = categories.find((candidate) =>
      [candidate.id, candidate.maLoai, candidate.tenLoai]
        .some((value) => value?.trim().toLocaleLowerCase() === key)
    );
    const label = category
      ? [category.maLoai, category.tenLoai].filter(Boolean).join(' — ')
      : '';
    return label || id;
  };

  const exportExcel = async () => {
    const sourceRows = tab === 'current' ? rows : historyRows;
    if (sourceRows.length === 0) {
      toast.error('Không có dữ liệu để xuất');
      return;
    }

    setIsExporting(true);
    setExportProgress({ completed: 0, total: sourceRows.length });
    try {
      const currentTab = tab;
      const count = await exportToExcel<ValuationRow | ValuationHistoryRow>({
        filename: currentTab === 'current'
          ? `gia-tri-ton-${asOfDate}.xlsx`
          : `lich-su-gia-tri-ton-${monthFrom}-${monthTo}.xlsx`,
        sheetName: currentTab === 'current' ? 'GiaTriTon' : 'LichSuGiaTri',
        dateColumns: currentTab === 'current' ? ['Tính đến ngày'] : [],
        fetchPage: async (offset, limit) => ({
          rows: sourceRows.slice(offset, offset + limit),
          totalCount: sourceRows.length,
        }),
        mapRow: (row) => {
          if ('on_hand_qty' in row) {
            const valuation = row;
            return {
              'Tính đến ngày': asOfDate,
              'Mã kho / Tên kho': warehouseName(valuation.warehouse_id),
              'Mã sản phẩm / Tên sản phẩm': productName(valuation.product_id),
              'Tồn kho': valuation.on_hand_qty,
              'Thành tiền': valuation.on_hand_value,
              'Đơn giá vốn bình quân': valuation.avg_unit_cost,
            };
          }

          const history = row;
          return {
            'Tháng': history.month,
            'Kho': warehouseName(history.warehouse_id),
            'Sản phẩm': productName(history.product_id),
            'Tồn cuối kỳ': history.closing_qty,
            'Giá trị cuối kỳ': history.closing_value,
          };
        },
        onProgress: (completed, total) => setExportProgress({ completed, total }),
        onError: () => toast.error('Lỗi kết nối khi đang xuất dữ liệu'),
      });
      if (count === 0) toast.error('Không có dữ liệu phù hợp với bộ lọc');
      else toast.success(`Đã xuất ${count.toLocaleString('vi-VN')} dòng`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể tạo file Excel');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="app-page-header flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Báo cáo giá trị tồn kho</h1>
        <HomeButton />
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList>
          <TabsTrigger value="current">Hiện tại</TabsTrigger>
          <TabsTrigger value="history">Lịch sử theo tháng</TabsTrigger>
        </TabsList>

        <Card className="mt-4">
          <CardContent className="flex flex-wrap items-center gap-3 p-4">
            <Select value={warehouseId} onValueChange={setWarehouseId}>
              <SelectTrigger className="w-full sm:w-64">
                <SelectValue placeholder="Chọn kho" />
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

            <TabsContent value="history" className="m-0 flex flex-wrap gap-3">
              <Input
                type="month"
                aria-label="Tháng bắt đầu"
                value={monthFrom}
                onChange={(event) => setMonthFrom(event.target.value)}
                className="w-full sm:w-44"
              />
              <Input
                type="month"
                aria-label="Tháng kết thúc"
                value={monthTo}
                onChange={(event) => setMonthTo(event.target.value)}
                className="w-full sm:w-44"
              />
            </TabsContent>

            <TabsContent value="current" className="m-0 flex flex-wrap items-center gap-3">
              <Input
                type="date"
                aria-label="Tính đến hết ngày"
                value={asOfDate}
                onChange={(event) => setAsOfDate(event.target.value)}
                className="w-full sm:w-44"
              />
              <span className="text-sm text-muted-foreground">
                Giá trị lấy từ sổ ledger; xuất/chuyển dùng giá bình quân tại thời điểm ghi sổ.
              </span>
            </TabsContent>

            <Button onClick={() => void load()} disabled={loading}>
              {loading ? 'Đang tải…' : 'Làm mới'}
            </Button>
            <Button variant="outline" onClick={() => void exportExcel()} disabled={loading || isExporting}>
              {isExporting
                ? `Đang xuất ${exportProgress.completed.toLocaleString('vi-VN')}/${exportProgress.total.toLocaleString('vi-VN')} dòng...`
                : 'Xuất Excel'}
            </Button>
          </CardContent>
        </Card>

        <TabsContent value="current" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Tổng giá trị tồn: {totalValue.toLocaleString('vi-VN')} ₫
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  ({rows.length} dòng kho × sản phẩm)
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mã kho / Tên kho</TableHead>
                      <TableHead>Sản phẩm</TableHead>
                      <TableHead className="text-right">Tồn kho</TableHead>
                      <TableHead className="text-right">Đơn giá vốn bình quân</TableHead>
                      <TableHead className="text-right">Thành tiền</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-muted-foreground">
                          {loading ? 'Đang tải dữ liệu…' : 'Không có dữ liệu'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      rows.map((row) => (
                        <TableRow key={`${row.warehouse_id}:${row.product_id}`}>
                          <TableCell>{warehouseName(row.warehouse_id)}</TableCell>
                          <TableCell>{productName(row.product_id)}</TableCell>
                          <TableCell className="text-right">{formatNumber(row.on_hand_qty)}</TableCell>
                          <TableCell className="text-right">
                            {formatNumber(row.avg_unit_cost)} ₫
                          </TableCell>
                          <TableCell className="text-right font-medium text-green-700">
                            {formatNumber(row.on_hand_value)} ₫
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history">
          <Card>
            <CardContent className="p-4">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tháng</TableHead>
                      <TableHead>Kho</TableHead>
                      <TableHead>Sản phẩm</TableHead>
                      <TableHead className="text-right">Tồn cuối</TableHead>
                      <TableHead className="text-right">Giá trị cuối kỳ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-muted-foreground">
                          {loading ? 'Đang tải dữ liệu…' : 'Không có dữ liệu'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      historyRows.map((row, index) => (
                        <TableRow key={`${row.month}:${row.warehouse_id}:${row.product_id}:${index}`}>
                          <TableCell>{row.month}</TableCell>
                          <TableCell>{warehouseName(row.warehouse_id)}</TableCell>
                          <TableCell>{productName(row.product_id)}</TableCell>
                          <TableCell className="text-right">{formatNumber(row.closing_qty)}</TableCell>
                          <TableCell className="text-right font-medium text-green-700">
                            {formatNumber(row.closing_value)} ₫
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
