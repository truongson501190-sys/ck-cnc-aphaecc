import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getStockCard, type LedgerRow } from '@/api/stockLedger';
import { exportToExcel } from '@/utils/exportToExcel';
import HomeButton from '@/components/HomeButton';
import {
  getWarehouses,
  getProducts,
  type ToolRow,
  type WarehouseRow,
} from '@/api/warehouse';

const TYPE_LABEL: Record<string, string> = {
  IN: 'Nhập',
  OUT: 'Xuất',
  OIL_OUT: 'Xuất Vật Tư Tiêu Hao',
  TRANSFER_IN: 'Chuyển đến',
  TRANSFER_OUT: 'Chuyển đi',
  ADJUSTMENT: 'Điều chỉnh',
};

export default function StockCard() {
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [products, setProducts] = useState<ToolRow[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [rows, setRows] = useState<(LedgerRow & { running_qty: number })[]>([]);
  const [opening, setOpening] = useState(0);
  const [loading, setLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ completed: 0, total: 0 });

  useEffect(() => {
    (async () => {
      try {
        const [w, p] = await Promise.all([getWarehouses(), getProducts()]);
        if (w.ok) setWarehouses(w.data);
        else toast.error(w.error);
        if (p.ok) setProducts(p.data);
        else toast.error(p.error);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Không tải được dữ liệu thẻ kho');
      }
    })();
  }, []);

  const load = async () => {
    if (!warehouseId || !productId) {
      toast.error('Chọn kho và sản phẩm');
      return;
    }
    setLoading(true);
    try {
      const res = await getStockCard({ warehouseId, productId, fromDate, toDate });
      if (!res.ok) { toast.error(res.error); return; }
      setRows(res.rows);
      setOpening(res.opening);
    } finally {
      setLoading(false);
    }
  };

  const totalIn = rows.filter(r => r.qty_delta > 0).reduce((s, r) => s + Number(r.qty_delta), 0);
  const totalOut = rows.filter(r => r.qty_delta < 0).reduce((s, r) => s + Math.abs(Number(r.qty_delta)), 0);
  const closing = rows.length > 0 ? rows[rows.length - 1].running_qty : opening;

  const handleExportExcel = async () => {
    if (rows.length === 0) {
      toast.error('Không có dữ liệu để xuất');
      return;
    }

    setIsExporting(true);
    setExportProgress({ completed: 0, total: rows.length });
    try {
      const count = await exportToExcel({
        filename: `The_kho_${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'TheKho',
        dateColumns: ['Ngày'],
        fetchPage: async (offset, limit) => ({
          rows: rows.slice(offset, offset + limit),
          totalCount: rows.length,
        }),
        mapRow: (row) => ({
          'Ngày': row.occurred_at,
          'Loại': TYPE_LABEL[row.movement_type] ?? row.movement_type,
          'Chứng từ': row.reference ?? row.document_id?.slice(0, 8) ?? '',
          'Ghi chú': row.notes || '',
          'Nhập': Number(row.qty_delta) > 0 ? Number(row.qty_delta) : '',
          'Xuất': Number(row.qty_delta) < 0 ? Math.abs(Number(row.qty_delta)) : '',
          'Tồn': row.running_qty,
        }),
        onProgress: (completed, total) => setExportProgress({ completed, total }),
        onError: () => toast.error('Lỗi kết nối khi đang xuất dữ liệu'),
      });
      toast.success(`Đã xuất ${count.toLocaleString('vi-VN')} dòng`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể tạo file Excel');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="p-6 space-y-4">
      <div className="app-page-header flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Thẻ kho</h1>
        <HomeButton />
      </div>

      <div className="border border-slate-200 rounded p-3 grid grid-cols-5 gap-2 bg-white shadow-sm">
        <select value={warehouseId} onChange={e => setWarehouseId(e.target.value)} className="border rounded p-2">
          <option value="">— Kho —</option>
          {warehouses.map(w => <option key={w.id} value={w.tenKho}>{w.tenKho}</option>)}
        </select>
        <select value={productId} onChange={e => setProductId(e.target.value)} className="border rounded p-2">
          <option value="">— Sản phẩm —</option>
          {products.map(p => <option key={p.id} value={p.ten_dao}>{p.ten_dao}</option>)}
        </select>
        <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className="border rounded p-2" placeholder="Từ ngày" />
        <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className="border rounded p-2" placeholder="Đến ngày" />
        <button onClick={load} disabled={loading} className="bg-blue-600 text-white rounded px-3">
          {loading ? 'Đang tải…' : 'Xem'}
        </button>
        <button
          onClick={() => void handleExportExcel()}
          disabled={isExporting || rows.length === 0}
          className="bg-emerald-600 text-white rounded px-3 disabled:opacity-50"
        >
          {isExporting
            ? `Đang xuất ${exportProgress.completed.toLocaleString('vi-VN')}/${exportProgress.total.toLocaleString('vi-VN')} dòng...`
            : 'Xuất Excel'}
        </button>
      </div>

      <div className="flex gap-4 text-sm bg-white rounded-lg px-3 py-2 shadow-sm">
        <span>Tồn đầu: <b>{opening}</b></span>
        <span className="text-green-600">Nhập: <b>+{totalIn}</b></span>
        <span className="text-red-600">Xuất: <b>-{totalOut}</b></span>
        <span>Tồn cuối: <b>{closing}</b></span>
      </div>

      <table className="w-full text-sm border border-slate-200 rounded-lg overflow-hidden shadow-sm">
        <thead className="bg-gray-100">
          <tr>
            <th className="p-2 text-left">Ngày</th>
            <th className="p-2 text-left">Loại</th>
            <th className="p-2 text-left">Chứng từ</th>
            <th className="p-2 text-left">Ghi chú</th>
            <th className="p-2 text-right">Nhập</th>
            <th className="p-2 text-right">Xuất</th>
            <th className="p-2 text-right">Tồn</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={7} className="p-4 text-center text-gray-500">Chưa có giao dịch</td></tr>
          )}
          {rows.map(r => (
            <tr key={r.id} className="border-t">
              <td className="p-2">{new Date(r.occurred_at).toLocaleString('vi-VN')}</td>
              <td className="p-2">{TYPE_LABEL[r.movement_type] ?? r.movement_type}</td>
              <td className="p-2 font-mono text-xs">{r.reference ?? r.document_id?.slice(0, 8) ?? '—'}</td>
              <td className="p-2 text-xs text-gray-600">{r.notes ?? ''}</td>
              <td className="p-2 text-right text-green-600">
                {r.qty_delta > 0 ? `+${r.qty_delta}` : ''}
              </td>
              <td className="p-2 text-right text-red-600">
                {r.qty_delta < 0 ? `${r.qty_delta}` : ''}
              </td>
              <td className="p-2 text-right font-medium">{r.running_qty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}