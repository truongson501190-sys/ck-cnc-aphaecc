// src/modules/warehouse/pages/NhapKho.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WarehouseImport } from '@/modules/warehouse/components/WarehouseImport';
import { toast } from 'sonner';
import { getStockDocumentActionState, listDocumentsPage, deleteDocument, createDocument, postDocument, updateDocument, type StockDocumentActionState } from '@/api/stockDocument';
import type { WarehouseTransaction, WarehouseTransactionItem } from '@/types/inventory';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import HomeButton from '@/components/HomeButton';
import DialogHomeButton from '@/components/DialogHomeButton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Plus, Eye, Download, X, Trash2, CheckSquare, Square, FileSpreadsheet, Edit, Save } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { exportToExcel } from '@/utils/exportToExcel';
import { StockDocumentActions } from '@/modules/warehouse/components/StockDocumentActions';
import { ExcelImportDialog, type ExcelImportRow } from '@/modules/warehouse/components/ExcelImportDialog';

// ============================================================
// INTERFACE
// ============================================================
interface ImportRecord {
  id: string;               // document id (UUID/text từ stock_documents)
  soPhieu: string;
  ngayNhap: string;
  khoNhap: string;
  nguoiNhap: string;
  nhaCungCap?: string;
  ghiChu?: string;
  tongTien: number;
  workflow_status: string;
  actionState: StockDocumentActionState;
  items: Array<{
    tenChungLoai: string;
    soLuong: number;
    donVi: string;
    donGia: number;
    thanhTien: number;
  }>;
  createdAt: string;
}

// ============================================================
// CONSTANTS
// ============================================================
const PAGE_SIZE = 20;

const DEFAULT_IMPORT_VALUES = {
  khoNhap: 'Kho Tổng',
  nguoiNhap: 'Admin',
  nhaCungCap: '',
  ghiChu: '',
};

// ============================================================
// MAIN COMPONENT
// ============================================================
export const NhapKho: React.FC = () => {
  const queryClient = useQueryClient();
  const { canEdit } = usePermission();
  const canAdd = canEdit('nhap_kho');
  const canDelete = canEdit('nhap_kho');
  const canEditData = canEdit('nhap_kho');

  // ===== STATE =====
  const [open, setOpen] = useState(false);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [selectedImport, setSelectedImport] = useState<ImportRecord | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isAllSelected, setIsAllSelected] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Filter & Search
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const loadRequestId = useRef(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ completed: 0, total: 0 });

  // Edit state
  const [editOpen, setEditOpen] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [editFormData, setEditFormData] = useState<any>(null);
  const [isSaving, setIsSaving] = useState(false);

  // ===== LOAD DATA (từ DB) =====
  const loadImports = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    setIsLoading(true);
    try {
      const result = await listDocumentsPage({
        documentType: 'IN',
        search: searchTerm || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }, (currentPage - 1) * PAGE_SIZE, PAGE_SIZE);
      if (requestId !== loadRequestId.current) return;
      if (!result.ok) {
        toast.error(`Lỗi tải dữ liệu: ${result.error}`);
        setImports([]);
        setTotalCount(0);
        setCurrentPage(1);
        return;
      }

      // Fetch kèm lines cho từng document (Supabase nested hoặc query riêng)
      const records: ImportRecord[] = [];

      for (const doc of result.data.data) {
        const lines = doc.lines ?? [];

        records.push({
          id: doc.id,
          soPhieu: doc.reference_number,
          ngayNhap: doc.transaction_date,
          khoNhap: doc.warehouse_id || '',
          nguoiNhap: doc.created_by || '',
          nhaCungCap: doc.supplier || '',
          ghiChu: doc.notes || '',
          tongTien: doc.total_value || 0,
          workflow_status: doc.workflow_status || 'pending',
          actionState: getStockDocumentActionState(doc),
          createdAt: doc.created_at,
          items: lines.map((l) => ({
            tenChungLoai: l.product_id,
            soLuong: l.quantity,
            donVi: l.unit || '',
            donGia: l.unit_cost || 0,
            thanhTien: l.total_value || 0,
          })),
        });
      }

      setImports(records);
      setTotalCount(result.data.count);
      setCurrentPage((page) => Math.min(page, Math.max(1, Math.ceil(result.data.count / PAGE_SIZE))));
      setSelectedIds(new Set());
      setIsAllSelected(false);
    } catch (error) {
      if (requestId !== loadRequestId.current) return;
      console.error('Error loading imports:', error);
      setImports([]);
      setTotalCount(0);
      setCurrentPage(1);
      toast.error('Lỗi tải dữ liệu');
    } finally {
      if (requestId === loadRequestId.current) setIsLoading(false);
    }
  }, [currentPage, fromDate, searchTerm, toDate]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadImports();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadRequestId.current++;
    };
  }, [loadImports]);

  // ===== FILTER & PAGINATION =====
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const paginatedImports = imports;
  const deletableSelectedCount = imports.filter(
    (imp) => selectedIds.has(imp.id) && imp.actionState === 'draft'
  ).length;

  // ===== DATE PARSER =====
  const parseDate = (dateStr: string): string => {
    if (!dateStr) return new Date().toISOString().split('T')[0];
    try {
      if (dateStr.includes('/')) {
        const parts = dateStr.split('/');
        if (parts.length === 3) {
          const day = parts[0].padStart(2, '0');
          const month = parts[1].padStart(2, '0');
          const year = parts[2];
          return `${year}-${month}-${day}`;
        }
      }
      const date = new Date(dateStr);
      if (!isNaN(date.getTime())) {
        return date.toISOString().split('T')[0];
      }
      return new Date().toISOString().split('T')[0];
    } catch (error) {
      console.error('Error parsing date:', error);
      return new Date().toISOString().split('T')[0];
    }
  };

  // ===== API HANDLERS =====
  const handleSubmitAPI = async (transaction: Omit<WarehouseTransaction, 'id' | 'createdAt'>) => {
    const r1 = await createDocument({
      documentType: 'IN',
      referenceNumber: transaction.referenceNumber,
      transactionDate: transaction.transactionDate,
      warehouseId: transaction.warehouse_id,
      supplier: transaction.supplier,
      notes: transaction.notes,
      createdBy: transaction.created_by,
      lines: (transaction.items || []).map((it, idx) => ({
        lineNo: idx + 1,
        productId: it.itemName || it.category_id || '',
        quantity: it.quantity,
        unit: it.unit,
        unitCost: it.price || 0,
        totalValue: it.totalValue ?? undefined,
      })),
    });
    if (!r1.ok) throw new Error(r1.error);

    const r2 = await postDocument(r1.documentId);
    if (!r2.ok) throw new Error(r2.error);

    await queryClient.invalidateQueries({ queryKey: ['inventory'] });
  };

  const handleSuccess = () => {
    setOpen(false);
    void loadImports();
    toast.success('Phiếu nhập đã được thêm');
  };

  // ===== EDIT HANDLERS (chỉ metadata) =====
  const handleEdit = (imp: ImportRecord) => {
    setEditFormData({
      id: imp.id,
      soPhieu: imp.soPhieu,
      ngayNhap: imp.ngayNhap,
      khoNhap: imp.khoNhap,
      nguoiNhap: imp.nguoiNhap,
      nhaCungCap: imp.nhaCungCap || '',
      ghiChu: imp.ghiChu || '',
      items: imp.items.map((item) => ({ ...item })),
      tongTien: imp.tongTien,
    });
    setEditOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!editFormData) return;
    setIsSaving(true);
    try {
      const result = await updateDocument(editFormData.id, {
        transactionDate: editFormData.ngayNhap,
        warehouseId: editFormData.khoNhap,
        supplier: editFormData.nhaCungCap || null,
        notes: editFormData.ghiChu || null,
      });
      if (!result.ok) throw new Error(result.error);

      toast.success('Đã cập nhật phiếu nhập');
      setEditOpen(false);
      setEditFormData(null);
      await loadImports();
    } catch (error) {
      console.error('Error updating:', error);
      toast.error('Lỗi cập nhật phiếu nhập');
    } finally {
      setIsSaving(false);
    }
  };

  // ===== PRINT =====
  const handlePrint = () => {
    const printContent = document.getElementById('phieu-nhap-content');
    if (!printContent || !selectedImport) return;

    const originalTitle = document.title;
    document.title = `PhieuNhap_${selectedImport.soPhieu}`;

    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(`
        <html>
          <head>
            <title>${document.title}</title>
            <style>
              body { font-family: Arial, sans-serif; padding: 20px; }
              table { width: 100%; border-collapse: collapse; }
              th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
              th { background-color: #f2f2f2; }
              .text-right { text-align: right; }
              .text-center { text-align: center; }
              .header { text-align: center; margin-bottom: 30px; }
              .info { margin-bottom: 20px; }
              .info p { margin: 4px 0; }
              .total { font-weight: bold; background-color: #f9fafb; }
            </style>
          </head>
          <body>${printContent.innerHTML}</body>
        </html>
      `);
      printWindow.document.close();
      printWindow.print();
      printWindow.close();
    }
    document.title = originalTitle;
  };

  const handleImportExcel = async (rows: ExcelImportRow[]) => {
    setIsProcessing(true);
    try {
      const groupedData = new Map<string, {
        soPhieu: string;
        ngayNhap: string;
        khoNhap: string;
        nguoiNhap: string;
        nhaCungCap: string;
        ghiChu: string;
        items: WarehouseTransactionItem[];
      }>();

      for (const row of rows) {
        const ngayNhap = row.ngayNhap || new Date().toISOString().split('T')[0];
        let record = groupedData.get(ngayNhap);
        if (!record) {
          record = {
            soPhieu: `NK${Date.now()}_${groupedData.size + 1}`,
            ngayNhap,
            khoNhap: row.khoNhap || DEFAULT_IMPORT_VALUES.khoNhap,
            nguoiNhap: row.nguoiNhap || DEFAULT_IMPORT_VALUES.nguoiNhap,
            nhaCungCap: row.nhaCungCap || DEFAULT_IMPORT_VALUES.nhaCungCap,
            ghiChu: row.ghiChu || DEFAULT_IMPORT_VALUES.ghiChu,
            items: [],
          };
          groupedData.set(ngayNhap, record);
        }

        record.items.push({
          id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          category_id: row.tenChungLoai,
          itemId: row.tenChungLoai,
          itemName: row.tenChungLoai,
          quantity: row.soLuong,
          unit: row.donVi || '',
          price: row.donGia,
          totalValue: row.thanhTien,
        });
      }

      let successCount = 0;
      const importRecords = Array.from(groupedData.values());
      const failedReferences: string[] = [];
      for (const record of importRecords) {
        try {
          const tx: Omit<WarehouseTransaction, 'id' | 'createdAt'> = {
            type: 'import',
            referenceNumber: record.soPhieu,
            transactionDate: record.ngayNhap,
            warehouse_id: record.khoNhap,
            supplier: record.nhaCungCap,
            notes: record.ghiChu,
            status: 'approved',
            created_by: record.nguoiNhap,
            operator: record.nguoiNhap,
            items: record.items,
            reason: 'Import Excel',
          };
          await handleSubmitAPI(tx);
          successCount++;
        } catch (error) {
          console.error(`Error importing record ${record.soPhieu}:`, error);
          failedReferences.push(record.soPhieu);
        }
      }

      if (successCount > 0) {
        toast.success(`Import thành công ${successCount}/${importRecords.length} phiếu nhập`);
      }
      if (failedReferences.length > 0) {
        toast.error(`Không import được ${failedReferences.length} phiếu: ${failedReferences.join(', ')}`);
      }

      setCurrentPage(1);
      await loadImports();
    } catch (error) {
      console.error('Error importing Excel:', error);
      toast.error(`Lỗi import dữ liệu: ${error instanceof Error ? error.message : 'Lỗi không xác định'}`);
    } finally {
      setIsProcessing(false);
    }
  };

  // ===== SELECTION HANDLERS =====
  const toggleSelect = (id: string) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
    setIsAllSelected(newSelected.size === paginatedImports.length && paginatedImports.length > 0);
  };

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      const allIds = new Set(paginatedImports.map(imp => imp.id));
      setSelectedIds(allIds);
    }
    setIsAllSelected(!isAllSelected);
  };

  // ===== DELETE HANDLERS =====
  const handleDeleteSelected = () => {
    const draftIds = imports
      .filter((imp) => selectedIds.has(imp.id) && imp.actionState === 'draft')
      .map((imp) => imp.id);
    if (draftIds.length === 0) {
      toast.warning('Chỉ có thể xóa phiếu nháp/chưa ghi sổ.');
      return;
    }
    setSelectedIds(new Set(draftIds));
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    setIsDeleting(true);
    try {
      let okCount = 0;
      const failedIds: string[] = [];
      let firstError: string | null = null;
      for (const id of selectedIds) {
        const result = await deleteDocument(id);
        if (result.ok) okCount++;
        else {
          failedIds.push(id);
          firstError ??= result.error;
        }
      }
      const totalCount = selectedIds.size;
      if (okCount === totalCount) {
        toast.success(`Đã xóa ${okCount}/${totalCount} phiếu nhập`);
      } else {
        if (okCount > 0) toast.success(`Đã xóa ${okCount}/${totalCount} phiếu nhập`);
        toast.error(`Không thể xóa ${failedIds.length}/${totalCount} phiếu nhập. ${firstError}`);
      }
      setDeleteDialogOpen(false);
      setSelectedIds(new Set(failedIds));
      setIsAllSelected(false);
      await loadImports();
    } catch (error) {
      console.error('Error deleting:', error);
      toast.error('Lỗi khi xóa phiếu nhập');
    } finally {
      setIsDeleting(false);
    }
  };

  // ===== EXPORT EXCEL =====
  const handleExportExcel = async () => {
    setIsExporting(true);
    setExportProgress({ completed: 0, total: 0 });
    let fetchFailed = false;
    try {
      const count = await exportToExcel({
        filename: `Danh_sach_phieu_nhap_${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'PhieuNhap',
        dateColumns: ['Ngày nhập', 'Ngày tạo'],
        fetchPage: async (offset, limit) => {
          const result = await listDocumentsPage({
            documentType: 'IN',
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
            search: searchTerm || undefined,
          }, offset, limit);
          if (!result.ok) throw new Error(result.error);
          return { rows: result.data.data, totalCount: result.data.count };
        },
        mapRow: (doc) => ({
          'Mã phiếu': doc.reference_number,
          'Ngày nhập': doc.transaction_date,
          'Ngày tạo': doc.created_at,
          'Người tạo': doc.created_by || '',
          'Kho nhập': doc.warehouse_id || '',
          'Nhà cung cấp': doc.supplier || '',
          'Tổng số lượng': (doc.lines ?? []).reduce((sum, line) => sum + Number(line.quantity || 0), 0),
          'Tổng tiền': Number(doc.total_value) || 0,
          'Trạng thái': doc.workflow_status || doc.status,
          'Ghi chú': doc.notes || '',
        }),
        onProgress: (completed, total) => setExportProgress({ completed, total }),
        onError: () => {
          fetchFailed = true;
          toast.error('Lỗi kết nối khi đang xuất dữ liệu');
        },
      });
      if (count === 0) toast.error('Không có dữ liệu phù hợp với bộ lọc');
      else toast.success(`Đã xuất ${count.toLocaleString('vi-VN')} phiếu`);
    } catch (error) {
      if (!fetchFailed) {
        toast.error(error instanceof Error ? error.message : 'Không thể tạo file Excel');
      }
    } finally {
      setIsExporting(false);
    }
  };

  // ===== PHIẾU NHẬP CONTENT =====
  const PhieuNhapContent = ({ data }: { data: ImportRecord }) => (
    <div id="phieu-nhap-content" className="bg-white p-6 rounded-lg">
      <div className="header">
        <h2 style={{ textAlign: 'center', marginBottom: 20, fontSize: 24 }}>PHIẾU NHẬP KHO</h2>
      </div>
      <div className="info">
        <p><strong>Số phiếu:</strong> {data.soPhieu}</p>
        <p>
          <strong>Trạng thái:</strong>{' '}
          {data.actionState === 'cancelled' ? (
            <span style={{ color: '#b91c1c', fontWeight: 600 }}>Đã hủy</span>
          ) : (
            data.workflow_status
          )}
        </p>
        <p><strong>Ngày nhập:</strong> {data.ngayNhap}</p>
        <p><strong>Kho nhập:</strong> {data.khoNhap}</p>
        <p><strong>Người nhập:</strong> {data.nguoiNhap}</p>
        <p><strong>Nhà cung cấp:</strong> {data.nhaCungCap || '---'}</p>
        <p><strong>Ghi chú:</strong> {data.ghiChu || '---'}</p>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={{ border: '1px solid #ddd', padding: 8 }}>STT</th>
            <th style={{ border: '1px solid #ddd', padding: 8 }}>Tên vật tư</th>
            <th style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>Số lượng</th>
            <th style={{ border: '1px solid #ddd', padding: 8 }}>Đơn vị</th>
            <th style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>Đơn giá (₫)</th>
            <th style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>Thành tiền (₫)</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item, idx) => (
            <tr key={idx}>
              <td style={{ border: '1px solid #ddd', padding: 8 }}>{idx + 1}</td>
              <td style={{ border: '1px solid #ddd', padding: 8 }}>{item.tenChungLoai}</td>
              <td style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>{item.soLuong}</td>
              <td style={{ border: '1px solid #ddd', padding: 8 }}>{item.donVi}</td>
              <td style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>{item.donGia.toLocaleString('vi-VN')}</td>
              <td style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>{item.thanhTien.toLocaleString('vi-VN')}</td>
            </tr>
          ))}
          <tr className="total">
            <td colSpan={5} style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>Tổng cộng:</td>
            <td style={{ border: '1px solid #ddd', padding: 8, textAlign: 'right' }}>{data.tongTien.toLocaleString('vi-VN')} ₫</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  // ============================================================
  // RENDER
  // ============================================================
  return (
    <div className="space-y-6 p-4 md:p-6 bg-gray-50 min-h-screen">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Nhập Kho</h1>
          <p className="text-sm text-gray-500 mt-1">
            Quản lý phiếu nhập kho |             <strong>{totalCount}</strong> phiếu
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <HomeButton />
          <ExcelImportDialog
            documentType="IN"
            disabled={!canAdd}
            onImportSuccess={handleImportExcel}
          />

          {/* Export Excel */}
          <Button
            variant="outline"
            className="border-emerald-500 text-emerald-600 hover:bg-emerald-50"
            onClick={() => void handleExportExcel()}
            disabled={isExporting}
          >
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            {isExporting
              ? `Đang xuất ${exportProgress.completed.toLocaleString('vi-VN')}/${exportProgress.total.toLocaleString('vi-VN')} dòng...`
              : 'Xuất Excel'}
          </Button>

          {/* Add New */}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="bg-green-600 hover:bg-green-700" disabled={!canAdd}>
                <Plus className="w-4 h-4 mr-2" /> Thêm phiếu nhập
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto bg-white p-6">
              <DialogHeader>
                <DialogTitle className="text-xl">Tạo phiếu nhập kho mới</DialogTitle>
              </DialogHeader>
              <WarehouseImport onSubmit={handleSubmitAPI} onSuccess={handleSuccess} />
            </DialogContent>
          </Dialog>

          {/* Delete */}
          {canDelete && (
            <Button
              variant="destructive"
              onClick={handleDeleteSelected}
              disabled={deletableSelectedCount === 0}
              className="bg-red-600 hover:bg-red-700"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Xóa nháp ({deletableSelectedCount})
            </Button>
          )}
        </div>
      </div>

      {/* FILTERS */}
      <div className="flex flex-wrap gap-4 items-center bg-white p-4 rounded-lg shadow-sm border">
        <div className="flex-1 min-w-[200px]">
          <Input
            placeholder="🔍 Tìm kiếm theo số phiếu, kho, người nhập..."
            value={searchTerm}
            onChange={(e) => {
              setCurrentPage(1);
              setSearchTerm(e.target.value);
            }}
            className="w-full"
          />
        </div>
        <div className="min-w-[160px] space-y-1">
          <Label htmlFor="warehouse-import-from-date" className="text-xs text-muted-foreground">Từ ngày</Label>
          <Input
            id="warehouse-import-from-date"
            type="date"
            value={fromDate}
            max={toDate || undefined}
            onChange={(e) => {
              setCurrentPage(1);
              setFromDate(e.target.value);
            }}
            className="w-full"
          />
        </div>
        <div className="min-w-[160px] space-y-1">
          <Label htmlFor="warehouse-import-to-date" className="text-xs text-muted-foreground">Đến ngày</Label>
          <Input
            id="warehouse-import-to-date"
            type="date"
            value={toDate}
            min={fromDate || undefined}
            onChange={(e) => {
              setCurrentPage(1);
              setToDate(e.target.value);
            }}
            className="w-full"
          />
        </div>
        <Button variant="ghost" size="sm" onClick={() => {
          setSearchTerm('');
          setFromDate('');
          setToDate('');
          setCurrentPage(1);
        }} className="text-gray-500">
          <X className="w-4 h-4 mr-1" /> Xóa lọc
        </Button>
        <Badge variant="secondary" className="ml-auto">
          {totalCount} phiếu
        </Badge>
      </div>

      {/* TABLE */}
      <div className="border rounded-lg overflow-hidden shadow-sm bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left w-12">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={toggleSelectAll}
                    className="p-0 h-8 w-8"
                    disabled={paginatedImports.length === 0}
                  >
                    {isAllSelected ? (
                      <CheckSquare className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Square className="w-4 h-4 text-gray-400" />
                    )}
                  </Button>
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Số phiếu</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Ngày nhập</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Kho</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Người nhập</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Nhà cung cấp</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Tổng tiền</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Số món</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Thao tác</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {isLoading ? (
                <tr>
                  <td colSpan={9} className="px-6 py-10 text-center text-gray-400">Đang tải phiếu nhập...</td>
                </tr>
              ) : paginatedImports.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-10 text-center text-gray-400">
                    {totalCount === 0 && !searchTerm && !fromDate && !toDate
                      ? 'Chưa có phiếu nhập nào. Nhấn "Thêm phiếu nhập" để tạo mới hoặc "Import Excel" để nhập từ file.'
                      : 'Không tìm thấy phiếu nhập phù hợp với bộ lọc.'}
                  </td>
                </tr>
              ) : (
                paginatedImports.map((imp) => (
                  <tr key={imp.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-4">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleSelect(imp.id)}
                        className="p-0 h-8 w-8"
                      >
                        {selectedIds.has(imp.id) ? (
                          <CheckSquare className="w-4 h-4 text-blue-600" />
                        ) : (
                          <Square className="w-4 h-4 text-gray-400" />
                        )}
                      </Button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{imp.soPhieu}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{imp.ngayNhap}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{imp.khoNhap}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{imp.nguoiNhap}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{imp.nhaCungCap || '---'}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-right text-green-600 font-semibold">
                      {imp.tongTien.toLocaleString('vi-VN')} ₫
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-center text-sm text-gray-500">
                      <Badge variant="secondary">{imp.items.length}</Badge>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleEdit(imp)}
                          className="text-blue-600 hover:text-blue-800"
                          disabled={!canEditData || imp.actionState !== 'draft'}
                          title="Chỉnh sửa metadata phiếu nhập"
                        >
                          <Edit className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSelectedImport(imp);
                            setViewOpen(true);
                          }}
                          className="text-green-600 hover:text-green-800"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        <StockDocumentActions
                          documentId={imp.id}
                          referenceNumber={imp.soPhieu}
                          actionState={imp.actionState}
                          canDelete={canDelete}
                          onChanged={() => void loadImports()}
                        />
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* PAGINATION */}
        {totalCount > 0 && (
          <div className="px-6 py-3 border-t flex flex-wrap items-center justify-between gap-2 bg-gray-50">
            <span className="text-sm text-gray-500">
              Hiển thị {(currentPage - 1) * PAGE_SIZE + 1} - {Math.min(currentPage * PAGE_SIZE, totalCount)} / {totalCount} phiếu
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage === 1 || isLoading}
                onClick={() => setCurrentPage(p => p - 1)}
              >
                Trước
              </Button>
              <span className="px-3 py-1 text-sm bg-white border rounded-md">
                {currentPage} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage === totalPages || isLoading}
                onClick={() => setCurrentPage(p => p + 1)}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* EDIT DIALOG — chỉ metadata */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto bg-white p-6">
          <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
          <DialogHeader>
            <DialogTitle className="text-xl">✏️ Chỉnh sửa phiếu nhập</DialogTitle>
            <p className="text-sm text-gray-500">
              Sửa metadata phiếu {editFormData?.soPhieu}. <span className="text-red-500 font-medium">Lưu ý: Không thể sửa số lượng / vật tư vì đã ghi sổ kho.</span>
            </p>
          </DialogHeader>

          {editFormData && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label className="text-sm font-medium">Số phiếu</Label>
                  <Input value={editFormData.soPhieu} disabled className="bg-gray-100" />
                </div>
                <div>
                  <Label className="text-sm font-medium">Ngày nhập</Label>
                  <Input
                    type="date"
                    value={editFormData.ngayNhap}
                    onChange={(e) => setEditFormData({ ...editFormData, ngayNhap: e.target.value })}
                  />
                </div>
                <div>
                  <Label className="text-sm font-medium">Kho nhập</Label>
                  <Input
                    value={editFormData.khoNhap}
                    onChange={(e) => setEditFormData({ ...editFormData, khoNhap: e.target.value })}
                  />
                </div>
                <div>
                  <Label className="text-sm font-medium">Người nhập</Label>
                  <Input
                    value={editFormData.nguoiNhap}
                    disabled
                    className="bg-gray-100"
                  />
                </div>
                <div>
                  <Label className="text-sm font-medium">Nhà cung cấp</Label>
                  <Input
                    value={editFormData.nhaCungCap}
                    onChange={(e) => setEditFormData({ ...editFormData, nhaCungCap: e.target.value })}
                  />
                </div>
                <div>
                  <Label className="text-sm font-medium">Ghi chú</Label>
                  <Textarea
                    value={editFormData.ghiChu}
                    onChange={(e) => setEditFormData({ ...editFormData, ghiChu: e.target.value })}
                    rows={2}
                  />
                </div>
              </div>

              {/* Items — chỉ hiển thị read-only */}
              <div>
                <h4 className="font-medium mb-2">Danh sách vật tư (không thể sửa)</h4>
                <div className="border rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-3 py-2 text-left text-xs font-medium">Tên vật tư</th>
                          <th className="px-3 py-2 text-right text-xs font-medium">Số lượng</th>
                          <th className="px-3 py-2 text-left text-xs font-medium">Đơn vị</th>
                          <th className="px-3 py-2 text-right text-xs font-medium">Đơn giá</th>
                          <th className="px-3 py-2 text-right text-xs font-medium">Thành tiền</th>
                        </tr>
                      </thead>
                      <tbody>
                        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                        {editFormData.items.map((item: any, idx: number) => (
                          <tr key={idx} className="border-t">
                            <td className="px-3 py-2">{item.tenChungLoai}</td>
                            <td className="px-3 py-2 text-right">{item.soLuong}</td>
                            <td className="px-3 py-2">{item.donVi}</td>
                            <td className="px-3 py-2 text-right">{item.donGia.toLocaleString('vi-VN')}</td>
                            <td className="px-3 py-2 text-right font-medium">
                              {item.thanhTien.toLocaleString('vi-VN')} ₫
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-gray-50">
                        <tr>
                          <td colSpan={4} className="px-3 py-2 text-right font-bold">Tổng cộng:</td>
                          <td className="px-3 py-2 text-right font-bold text-green-600">
                            {editFormData.tongTien.toLocaleString('vi-VN')} ₫
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t">
                <Button variant="outline" onClick={() => {
                  setEditOpen(false);
                  setEditFormData(null);
                }}>
                  Hủy
                </Button>
                <Button
                  onClick={handleSaveEdit}
                  disabled={isSaving}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {isSaving ? (
                    '⏳ Đang lưu...'
                  ) : (
                    <>
                      <Save className="w-4 h-4 mr-2" /> Lưu thay đổi
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* VIEW DETAIL */}
      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto bg-white p-6">
          <DialogHeader>
            <DialogTitle className="text-xl">📄 Chi tiết phiếu nhập</DialogTitle>
          </DialogHeader>
          {/* eslint-disable-next-line react-hooks/static-components */}
          {selectedImport && <PhieuNhapContent data={selectedImport} />}
          <div className="flex justify-end gap-3 mt-4 pt-4 border-t">
            <Button variant="outline" onClick={() => setViewOpen(false)}>
              Đóng
            </Button>
            <Button onClick={handlePrint} className="bg-blue-600 hover:bg-blue-700 text-white">
              <Download className="w-4 h-4 mr-2" /> In / Lưu PDF
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* DELETE CONFIRM */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="bg-white p-6">
          <DialogHeader>
            <DialogTitle>⚠️ Xác nhận xóa</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p>
              Bạn có chắc chắn muốn xóa <strong>{selectedIds.size}</strong> phiếu nhập đã chọn?
            </p>
            <p className="text-red-500 text-sm mt-2">
              Chỉ xóa được phiếu nháp/chờ duyệt chưa ghi sổ và chưa có phát sinh ledger.
            </p>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)} disabled={isDeleting}>
              Hủy
            </Button>
            <Button
              onClick={confirmDelete}
              disabled={isDeleting}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {isDeleting ? '⏳ Đang xóa...' : '🗑️ Xóa'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default NhapKho;