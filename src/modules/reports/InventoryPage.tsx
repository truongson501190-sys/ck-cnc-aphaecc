// src/modules/reports/InventoryPage.tsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { Package, AlertTriangle, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { getOnHand, getProducts } from '@/api/warehouse';
import { listMovements } from '@/api/stockLedger';
import HomeButton from '@/components/HomeButton';

type InventoryRow = {
  uniqueId: string;
  code: string;
  name: string;
  unit: string;
  minimumStock: number;
  currentStock: number;
  importQuantity: number;
  exportQuantity: number;
  isLowStock: boolean;
  lastCountedAt: string | null;
  difference: number;
  isUncatalogued: boolean;
};

export function InventoryPage() {
  const { user } = useAuth();

  const [inventoryData, setInventoryData] = useState<InventoryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const calculateInventory = useCallback(async () => {
    setIsLoading(true);
    try {
      const [productsResult, onHandResult, movementResult] = await Promise.all([
        getProducts(),
        getOnHand(),
        listMovements(),
      ]);
      if (!productsResult.ok) throw new Error(productsResult.error);
      if (!onHandResult.ok) throw new Error(onHandResult.error);
      if (!movementResult.ok) throw new Error(movementResult.error);

      const productsByName = new Map(
        productsResult.data.map(product => [product.ten_dao, product])
      );
      const onHandByProduct = new Map<string, number>();
      for (const row of onHandResult.data) {
        onHandByProduct.set(
          row.product_id,
          (onHandByProduct.get(row.product_id) ?? 0) + Number(row.quantity_on_hand)
        );
      }

      const movementTotals = new Map<string, { imported: number; exported: number }>();
      for (const movement of movementResult.data) {
        const totals = movementTotals.get(movement.product_id) ?? { imported: 0, exported: 0 };
        const quantity = Number(movement.qty_delta);
        if (movement.movement_type === 'IN' || movement.movement_type === 'TRANSFER_IN') {
          totals.imported += quantity;
        } else if (
          movement.movement_type === 'OUT' ||
          movement.movement_type === 'OIL_OUT' ||
          movement.movement_type === 'TRANSFER_OUT'
        ) {
          totals.exported += Math.abs(quantity);
        } else if (movement.movement_type === 'ADJUSTMENT') {
          if (quantity > 0) totals.imported += quantity;
          else totals.exported += Math.abs(quantity);
        }
        movementTotals.set(movement.product_id, totals);
      }

      const productIds = new Set([
        ...productsByName.keys(),
        ...onHandByProduct.keys(),
      ]);
      const inventory = Array.from(productIds, productId => {
        const product = productsByName.get(productId);
        const currentStock = onHandByProduct.get(productId) ?? 0;
        const totals = movementTotals.get(productId) ?? { imported: 0, exported: 0 };
        const minimumStock = Number(product?.ton_toi_thieu) || 0;
        return {
          uniqueId: productId,
          code: product?.ma_dao || '—',
          name: product?.ten_dao || productId,
          unit: product?.don_vi || '—',
          minimumStock,
          currentStock,
          importQuantity: totals.imported,
          exportQuantity: totals.exported,
          isLowStock: minimumStock > 0 && currentStock <= minimumStock,
          lastCountedAt: null,
          difference: 0,
          isUncatalogued: !product,
        };
      }).sort((a, b) => a.name.localeCompare(b.name, 'vi'));

      setInventoryData(inventory);
    } catch (error) {
      toast.error(
        `Không tải được tồn kho: ${
          error instanceof Error ? error.message : 'Lỗi không xác định'
        }`
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void calculateInventory();
  }, [calculateInventory]);

  const summary = useMemo(() => {
    const totalQuantity = inventoryData.reduce((sum, item) => sum + item.currentStock, 0);
    const lowStockCount = inventoryData.filter(item => item.isLowStock).length;
    const totalItems = inventoryData.filter(item => item.currentStock > 0).length;
    return { totalQuantity, lowStockCount, totalItems };
  }, [inventoryData]);

  const handleExportExcel = () => {
    if (inventoryData.length === 0) {
      toast.error('Không có dữ liệu');
      return;
    }
    const rows = inventoryData.map((item, idx) => ({
      'STT': idx + 1,
      'Mã loại': item.code,
      'Tên loại': item.name,
      'Đơn vị': item.unit,
      'Nhập': item.importQuantity,
      'Xuất': item.exportQuantity,
      'Tồn': item.currentStock,
      'Tồn tối thiểu': item.minimumStock,
      'Trạng thái': item.isLowStock ? 'Sắp hết' : 'Bình thường',
      'Kiểm kê gần nhất': item.lastCountedAt ? new Date(item.lastCountedAt).toLocaleDateString('vi-VN') : 'Chưa có dữ liệu',
      'Chênh lệch': item.difference || 0,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TonKho');
    XLSX.writeFile(wb, `BaoCaoTonKho_${new Date().toISOString().slice(0,10)}.xlsx`);
    toast.success('Xuất Excel thành công');
  };

  if (!user) {
    return <div className="p-8 text-center">Vui lòng đăng nhập</div>;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50 p-4 md:p-8">
      <div className="max-w-7xl mx-auto">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <HomeButton />
            <div>
              <h1 className="text-xl font-bold text-gray-800">Tồn kho</h1>
              <p className="text-xs text-gray-500">Tổng hợp từ nhập, xuất, chuyển, tiêu hao, điều chỉnh</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" onClick={handleExportExcel} className="h-7 text-xs px-2.5">
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5" /> Xuất Excel
            </Button>
            <Button variant="outline" size="sm" onClick={calculateInventory} className="h-7 text-xs px-2.5">
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Tính lại
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <Card>
            <CardHeader><CardTitle className="text-sm">Mặt hàng có tồn</CardTitle></CardHeader>
            <CardContent><p className="text-2xl font-bold text-indigo-700">{isLoading ? '...' : summary.totalItems}</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm">Tổng số lượng tồn</CardTitle></CardHeader>
            <CardContent><p className="text-2xl font-bold text-green-700">{isLoading ? '...' : summary.totalQuantity.toLocaleString('vi-VN')}</p></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm">Cảnh báo tồn thấp</CardTitle></CardHeader>
            <CardContent><p className="text-2xl font-bold text-red-700">{summary.lowStockCount}</p></CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Package className="w-4 h-4" /> Danh sách tồn kho</CardTitle></CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Mã loại</th>
                    <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Tên loại</th>
                    <th className="text-left px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Đơn vị</th>
                    <th className="text-right px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Nhập</th>
                    <th className="text-right px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Xuất</th>
                    <th className="text-right px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Tồn</th>
                    <th className="text-right px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Tối thiểu</th>
                    <th className="text-center px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Trạng thái</th>
                    <th className="text-center px-2 py-1.5 text-[10px] font-medium text-gray-500 uppercase">Kiểm kê gần nhất</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr><td colSpan={9} className="p-6 text-center text-sm">Đang tải...</td></tr>
                  ) : inventoryData.length === 0 ? (
                    <tr><td colSpan={9} className="p-6 text-center text-sm text-gray-500">Chưa có dữ liệu tồn kho</td></tr>
                  ) : (
                    inventoryData.map((item) => (
                      <tr key={item.uniqueId} className="border-b border-gray-100 hover:bg-gray-50">
                        <td className="px-2 py-1.5 text-xs font-medium">{item.code}</td>
                        <td className="px-2 py-1.5 text-xs">
                          {item.name}{item.isUncatalogued ? ' (chưa có trong danh mục)' : ''}
                        </td>
                        <td className="px-2 py-1.5 text-xs text-gray-500">{item.unit}</td>
                        <td className="px-2 py-1.5 text-right text-xs text-green-600">{item.importQuantity}</td>
                        <td className="px-2 py-1.5 text-right text-xs text-red-600">{item.exportQuantity}</td>
                        <td className="px-2 py-1.5 text-right text-xs font-semibold">{item.currentStock}</td>
                        <td className="px-2 py-1.5 text-right text-xs text-gray-500">{item.minimumStock}</td>
                        <td className="px-2 py-1.5 text-center text-xs">
                          {item.isLowStock ? (
                            <span className="text-red-700 flex items-center justify-center gap-0.5 text-[10px]">
                              <AlertTriangle className="w-3 h-3" /> Sắp hết
                            </span>
                          ) : item.currentStock === 0 ? (
                            <span className="text-gray-500 text-[10px]">Hết hàng</span>
                          ) : (
                            <span className="text-green-700 text-[10px]">Bình thường</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-center text-xs">
                          {item.lastCountedAt ? (
                            <div>
                              <span>{new Date(item.lastCountedAt).toLocaleDateString('vi-VN')}</span>
                              {item.difference !== 0 && (
                                <span className={`ml-1 text-[10px] ${item.difference > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                  ({item.difference > 0 ? '+' : ''}{item.difference})
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-gray-400 text-[10px]">Chưa kiểm kê</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default InventoryPage;