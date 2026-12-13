// src/modules/warehouse/pages/XuatKho.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WarehouseExport } from '@/modules/warehouse/components/WarehouseExport';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import HomeButton from '@/components/HomeButton';
import DialogHomeButton from '@/components/DialogHomeButton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Plus, Eye, Download, Truck, UserCheck, X, Trash2, CheckSquare, Square, CheckCircle, Clock, AlertCircle, UserCheck as UserCheckIcon, XCircle, Edit, Save, FileSpreadsheet } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getStockDocumentActionState, listDocumentsPage, deleteDocument, createDocument, postDocument, updateDocument, updateWorkflowStatus, type StockDocumentActionState } from '@/api/stockDocument';
import { validateStock } from '@/api/warehouse';
import { WarehouseTransaction } from '@/types/inventory';
import { exportToExcel } from '@/utils/exportToExcel';
import { StockDocumentActions } from '@/modules/warehouse/components/StockDocumentActions';
import { ExcelImportDialog, type ExcelImportRow } from '@/modules/warehouse/components/ExcelImportDialog';

interface ExportRecord {
  id: string;
  soPhieu: string;
  ngayXuat: string;
  duAn: string;
  khoXuat: string;
  nguoiXuat: string;
  nguoiNhan: string;
  nguoiDuyet?: string;
  nguoiXacNhanXuat?: string;
  nguoiNhanXacNhan?: string;
  ghiChu?: string;
  lyDoTuChoi?: string;
  tongTien: number;
  status: 'pending' | 'approved' | 'transferred' | 'received' | 'rejected' | 'cancelled';
  actionState: StockDocumentActionState;
  items: Array<{ tenChungLoai: string; soLuong: number; donVi: string; donGia: number; thanhTien: number; jobNo?: string; }>;
  createdAt: string;
}

const PAGE_SIZE = 20;

export const XuatKho: React.FC = () => {
  const { user, getUserDisplayName } = useAuth();
  const { canEdit } = usePermission();
  const canAddOrEdit = canEdit('xuat_kho');
  const canDelete = canEdit('xuat_kho');
  const canEditData = canEdit('xuat_kho');
  const canApproveWms = user?.role === 'admin'
    || Boolean(user?.permissions.xuat_kho?.approve);
  const actionUser = getUserDisplayName();
  
  const [open, setOpen] = useState(false);
  const [exportsList, setExportsList] = useState<ExportRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [selectedExport, setSelectedExport] = useState<ExportRecord | null>(null);
  
  const [isProcessing, setIsProcessing] = useState(false);
  
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isAllSelected, setIsAllSelected] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  
  const [editOpen, setEditOpen] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [editFormData, setEditFormData] = useState<any>(null);
  const [isSaving, setIsSaving] = useState(false);
  
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [receiveDialogOpen, setReceiveDialogOpen] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [isRejecting, setIsRejecting] = useState(false);
  
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const loadRequestId = useRef(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState({ completed: 0, total: 0 });

  // ===== LOAD DATA TỪ SUPABASE =====
  const loadExports = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    setIsLoading(true);
    try {
      const result = await listDocumentsPage({
        documentType: 'OUT',
        search: searchTerm || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }, (currentPage - 1) * PAGE_SIZE, PAGE_SIZE);
      if (requestId !== loadRequestId.current) return;
      if (!result.ok) throw new Error(result.error);

      const records: ExportRecord[] = [];

      for (const doc of result.data.data) {
        let parsedNguoiNhan = '';
        let parsedGhiChu = doc.notes || '';
        if (doc.notes) {
          const match = doc.notes.match(/Người nhận:\s*([^|]+)/);
          if (match) {
            parsedNguoiNhan = match[1].trim();
            parsedGhiChu = doc.notes.replace(/Người nhận:\s*[^|]+\|?/, '').trim();
          }
        }

        records.push({
          id: doc.id, soPhieu: doc.reference_number, ngayXuat: doc.transaction_date,
          duAn: doc.project_id || '---', khoXuat: doc.warehouse_id || '',
          nguoiXuat: doc.created_by || '', nguoiNhan: parsedNguoiNhan,
          ghiChu: parsedGhiChu, tongTien: doc.total_value || 0,
          status: (doc.workflow_status as ExportRecord['status']) || 'pending',
          actionState: getStockDocumentActionState(doc), createdAt: doc.created_at,
          items: (doc.lines ?? []).map(l => ({
            tenChungLoai: l.product_id, soLuong: l.quantity, donVi: l.unit || '', donGia: l.unit_cost || 0, thanhTien: l.total_value || 0
          }))
        });
      }
      setExportsList(records);
      setTotalCount(result.data.count);
      setCurrentPage((page) => Math.min(page, Math.max(1, Math.ceil(result.data.count / PAGE_SIZE))));
      setSelectedIds(new Set()); setIsAllSelected(false);
    } catch (error) {
      if (requestId !== loadRequestId.current) return;
      console.error(error);
      setExportsList([]);
      setTotalCount(0);
      setCurrentPage(1);
      toast.error(`Lỗi tải dữ liệu xuất kho: ${error instanceof Error ? error.message : 'Lỗi không xác định'}`);
    } finally {
      if (requestId === loadRequestId.current) setIsLoading(false);
    }
  }, [currentPage, fromDate, searchTerm, toDate]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadExports();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadRequestId.current++;
    };
  }, [loadExports]);

  const handleSubmitAPI = async (transaction: Omit<WarehouseTransaction, 'id' | 'createdAt'>) => {
    const docInput = {
      documentType: 'OUT' as const, referenceNumber: transaction.referenceNumber, transactionDate: transaction.transactionDate,
      warehouseId: transaction.warehouse_id, projectId: transaction.project_id,
      notes: transaction.notes ? `${transaction.notes} | Người nhận: ${transaction.recipient}` : `Người nhận: ${transaction.recipient}`,
      createdBy: transaction.created_by,
      lines: (transaction.items || []).map((it, idx) => ({
        lineNo: idx + 1, productId: it.itemName || it.category_id || '', quantity: it.quantity, unit: it.unit, unitCost: it.price || 0, totalValue: it.totalValue || 0
      })),
    };
    const res = await createDocument(docInput);
    if (!res.ok) throw new Error(res.error);
  };

  const handleSuccess = () => { setOpen(false); void loadExports(); toast.success('Phiếu xuất đã được thêm'); };

  // ===== UPDATE STATUS (CÓ VALIDATE KHO) =====
  const updateExportStatus = async (id: string, newStatus: 'approved' | 'transferred' | 'received' | 'rejected', lyDo?: string): Promise<boolean> => {
    const exp = exportsList.find(e => e.id === id);
    if (!exp) return false;

    try {
      setIsProcessing(true);

      if (newStatus === 'transferred') {
        for (const item of exp.items) {
          const val = await validateStock(item.tenChungLoai, exp.khoXuat, item.soLuong);
          if (!val.ok) { toast.error(`Lỗi kiểm tra tồn kho: ${val.error}`); return false; }
          if (!val.sufficient) { toast.error(`Kho ${exp.khoXuat} không đủ tồn kho cho ${item.tenChungLoai} (Cần ${item.soLuong}, Còn ${val.onHand})`); return false; }
        }
        const postRes = await postDocument(id);
        if (!postRes.ok) { toast.error(postRes.error); return false; }
      }

      if (newStatus !== 'transferred') {
        const statusResult = await updateWorkflowStatus(id, newStatus, actionUser, lyDo);
        if (!statusResult.ok) throw new Error(statusResult.error);
      }

      toast.success(`Đã chuyển trạng thái thành công`);
      void loadExports();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi cập nhật trạng thái');
      return false;
    }
    finally { setIsProcessing(false); }
  };

  // ===== CÁC HÀM DUYỆT HÀNG LOẠT =====
  const confirmApprove = async () => {
    setIsApproving(true);
    try {
      for (const id of Array.from(selectedIds)) {
        const exp = exportsList.find(e => e.id === id);
        if (exp && exp.status === 'pending') {
          const result = await updateWorkflowStatus(id, 'approved', actionUser);
          if (!result.ok) throw new Error(`Phiếu ${exp.soPhieu}: ${result.error}`);
        }
      }
      toast.success(`Đã duyệt thành công các phiếu chọn`);
      setSelectedIds(new Set()); setIsAllSelected(false);
      setApproveDialogOpen(false); void loadExports();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi duyệt phiếu xuất');
      void loadExports();
    } finally { setIsApproving(false); }
  };

  const confirmTransfer = async () => {
    setIsTransferring(true);
    try {
      for (const id of Array.from(selectedIds)) {
        const exp = exportsList.find(e => e.id === id);
        if (exp && exp.status === 'approved') {
          if (!await updateExportStatus(id, 'transferred')) {
            void loadExports();
            return;
          }
        }
      }
      setSelectedIds(new Set()); setIsAllSelected(false);
      setTransferDialogOpen(false);
    } finally { setIsTransferring(false); }
  };

  const confirmReceive = async () => {
    setIsReceiving(true);
    try {
      for (const id of Array.from(selectedIds)) {
        const exp = exportsList.find(e => e.id === id);
        if (exp && exp.status === 'transferred') {
          const result = await updateWorkflowStatus(id, 'received', actionUser);
          if (!result.ok) throw new Error(`Phiếu ${exp.soPhieu}: ${result.error}`);
        }
      }
      toast.success(`Đã xác nhận nhận thành công`);
      setSelectedIds(new Set()); setIsAllSelected(false);
      setReceiveDialogOpen(false); void loadExports();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi xác nhận nhận hàng');
      void loadExports();
    } finally { setIsReceiving(false); }
  };

  const confirmReject = async () => {
    if (!rejectReason.trim()) return;
    setIsRejecting(true);
    try {
      const idsToReject = rejectingId ? [rejectingId] : Array.from(selectedIds);
      for (const id of idsToReject) {
        const exp = exportsList.find(e => e.id === id);
        if (exp && (exp.status === 'pending' || exp.status === 'approved')) {
          const result = await updateWorkflowStatus(id, 'rejected', actionUser, rejectReason);
          if (!result.ok) throw new Error(`Phiếu ${exp.soPhieu}: ${result.error}`);
        }
      }
      toast.success(rejectingId ? 'Đã từ chối phiếu xuất' : 'Đã từ chối thành công');
      if (!rejectingId) {
        setSelectedIds(new Set()); setIsAllSelected(false);
      }
      setRejectDialogOpen(false); setRejectReason(''); setRejectingId(null); void loadExports();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi từ chối phiếu xuất');
      void loadExports();
    } finally { setIsRejecting(false); }
  };

  // ===== XỬ LÝ EDIT =====
  const handleSaveEdit = async () => {
    if (!editFormData) return;
    setIsSaving(true);
    try {
      const result = await updateDocument(editFormData.id, {
        transactionDate: editFormData.ngayXuat,
        projectId: editFormData.duAn,
        warehouseId: editFormData.khoXuat,
        notes: editFormData.ghiChu
          ? `${editFormData.ghiChu} | Người nhận: ${editFormData.nguoiNhan}`
          : `Người nhận: ${editFormData.nguoiNhan}`,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        lines: editFormData.items.map((item: any, index: number) => ({
          lineNo: index + 1,
          productId: item.tenChungLoai,
          quantity: Number(item.soLuong),
          unit: item.donVi,
          unitCost: 0,
          totalValue: 0,
        })),
      });
      if (!result.ok) throw new Error(result.error);

      toast.success('Đã cập nhật phiếu xuất'); setEditOpen(false); void loadExports();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Lỗi cập nhật phiếu xuất'); } finally { setIsSaving(false); }
  };

  const handleEditItemChange = (index: number, field: string, value: unknown) => {
    const newItems = [...editFormData.items];
    newItems[index][field] = value;
    setEditFormData({ ...editFormData, items: newItems });
  };

  const handleImportExcel = async (rows: ExcelImportRow[]) => {
    setIsProcessing(true);
    try {
      const groupedData = new Map<string, Omit<ExportRecord, 'id' | 'actionState'>>();
      for (const row of rows) {
        const ngayXuat = row.ngayXuat || new Date().toISOString().split('T')[0];
        const key = `${row.jobNo || 'unknown'}_${ngayXuat}`;
        let record = groupedData.get(key);
        if (!record) {
          record = {
            soPhieu: `PX${Date.now()}_${groupedData.size + 1}`,
            ngayXuat,
            duAn: row.jobNo || row.duAn || row.khoXuat || 'Dự án chính',
            khoXuat: row.khoXuat || 'Kho chính',
            nguoiXuat: row.nguoiXuat || 'Admin',
            nguoiNhan: row.nguoiNhan || '',
            ghiChu: row.ghiChu || '',
            tongTien: 0,
            status: 'pending',
            items: [],
            createdAt: new Date().toISOString(),
          };
          groupedData.set(key, record);
        }
        record.items.push({
          tenChungLoai: row.tenChungLoai,
          soLuong: row.soLuong,
          donVi: row.donVi,
          donGia: row.donGia,
          thanhTien: row.thanhTien,
          jobNo: row.jobNo || '',
        });
        record.tongTien += row.thanhTien;
      }

      const importRecords = Array.from(groupedData.values());
      const failedReferences: string[] = [];
      for (const rec of importRecords) {
        const tx: Omit<WarehouseTransaction, 'id' | 'createdAt'> = {
          type: 'export',
          referenceNumber: rec.soPhieu,
          transactionDate: rec.ngayXuat,
          warehouse_id: rec.khoXuat,
          project_id: rec.duAn,
          recipient: rec.nguoiNhan,
          created_by: rec.nguoiXuat,
          notes: rec.ghiChu,
          items: rec.items.map((item, index) => ({
            id: `${rec.soPhieu}-${index + 1}`,
            itemName: item.tenChungLoai,
            quantity: item.soLuong,
            unit: item.donVi,
            price: item.donGia,
            totalValue: item.thanhTien,
          })),
          status: 'pending',
        };
        try {
          await handleSubmitAPI(tx);
        } catch (error) {
          console.error(`Error importing record ${rec.soPhieu}:`, error);
          failedReferences.push(rec.soPhieu);
        }
      }
      
      const successCount = importRecords.length - failedReferences.length;
      if (successCount > 0) toast.success(`Import thành công ${successCount}/${importRecords.length} phiếu xuất`);
      if (failedReferences.length > 0) toast.error(`Không import được ${failedReferences.length} phiếu: ${failedReferences.join(', ')}`);
      setCurrentPage(1);
      void loadExports();
    } finally {
      setIsProcessing(false);
    }
  };

  // ===== LỌC & CHỌN =====
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const currentPageExports = exportsList;

  const handleExportExcel = async () => {
    setIsExporting(true);
    setExportProgress({ completed: 0, total: 0 });
    let fetchFailed = false;
    try {
      const count = await exportToExcel({
        filename: `Danh_sach_phieu_xuat_${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'PhieuXuat',
        dateColumns: ['Ngày giao dịch', 'Ngày tạo'],
        fetchPage: async (offset, limit) => {
          const result = await listDocumentsPage({
            documentType: 'OUT',
            fromDate: fromDate || undefined,
            toDate: toDate || undefined,
            search: searchTerm || undefined,
          }, offset, limit);
          if (!result.ok) throw new Error(result.error);
          return { rows: result.data.data, totalCount: result.data.count };
        },
        mapRow: (doc) => ({
          'Mã phiếu': doc.reference_number,
          'Ngày giao dịch': doc.transaction_date,
          'Ngày tạo': doc.created_at,
          'Người tạo': doc.created_by || '',
          'Kho xuất': doc.warehouse_id || '',
          'Dự án': doc.project_id || '',
          'Người nhận': doc.notes?.match(/Người nhận:\s*([^|]+)/)?.[1]?.trim() || '',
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

  const toggleSelect = (id: string) => { const n = new Set(selectedIds); if (n.has(id)) { n.delete(id); } else { n.add(id); } setSelectedIds(n); setIsAllSelected(n.size === currentPageExports.length); };
  const toggleSelectAll = () => { if (isAllSelected) setSelectedIds(new Set()); else setSelectedIds(new Set(currentPageExports.map(e => e.id))); setIsAllSelected(!isAllSelected); };

  const deletableSelectedCount = exportsList.filter(
    (exp) => selectedIds.has(exp.id) && exp.actionState === 'draft'
  ).length;

  const handleDeleteSelected = () => {
    const draftIds = exportsList
      .filter((exp) => selectedIds.has(exp.id) && exp.actionState === 'draft')
      .map((exp) => exp.id);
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
      for (const id of selectedIds) {
        const result = await deleteDocument(id);
        if (!result.ok) throw new Error(result.error);
      }
      toast.success(`Đã xóa ${selectedIds.size} phiếu xuất`);
      setDeleteDialogOpen(false); setSelectedIds(new Set()); void loadExports();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi xóa phiếu xuất');
      void loadExports();
    } finally { setIsDeleting(false); }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pending': return <Badge variant="outline" className="bg-yellow-100 text-yellow-800 border-yellow-300 flex items-center gap-1"><Clock className="w-3 h-3" /> Chờ duyệt</Badge>;
      case 'approved': return <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-300 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> Đã duyệt</Badge>;
      case 'transferred': return <Badge variant="outline" className="bg-indigo-100 text-indigo-800 border-indigo-300 flex items-center gap-1"><Truck className="w-3 h-3" /> Đã xuất</Badge>;
      case 'received': return <Badge variant="outline" className="bg-green-100 text-green-800 border-green-300 flex items-center gap-1"><UserCheckIcon className="w-3 h-3" /> Đã nhận</Badge>;
      case 'rejected': return <Badge variant="outline" className="bg-red-100 text-red-800 border-red-300 flex items-center gap-1"><XCircle className="w-3 h-3" /> Từ chối</Badge>;
      case 'cancelled': return <Badge variant="outline" className="bg-gray-100 text-gray-700 border-gray-300">Đã hủy</Badge>;
      default: return <Badge variant="outline" className="bg-gray-100 text-gray-800">Không xác định</Badge>;
    }
  };

  const canApprove = (exp: ExportRecord) => canApproveWms && exp.status === 'pending';
  const canConfirmTransfer = (exp: ExportRecord) => canApproveWms && exp.status === 'approved';
  const canConfirmReceive = (exp: ExportRecord) => canApproveWms && exp.status === 'transferred';
  const canReject = (exp: ExportRecord) => canApproveWms && (exp.status === 'pending' || exp.status === 'approved');
  const rejectingExport = rejectingId
    ? exportsList.find(exp => exp.id === rejectingId)
    : null;

  const hasPendingItems = exportsList.some(exp => selectedIds.has(exp.id) && exp.status === 'pending');
  const hasTransferableItems = exportsList.some(exp => selectedIds.has(exp.id) && exp.status === 'transferred');
  const hasApprovedItems = exportsList.some(exp => selectedIds.has(exp.id) && exp.status === 'approved');

  return (
    <div className="space-y-6 p-6 bg-gray-50 min-h-screen">
      <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Xuất Kho</h1>
          <p className="text-sm text-gray-500 mt-1">Quản lý phiếu xuất kho | <strong>{totalCount}</strong> phiếu</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <HomeButton />
          
          <ExcelImportDialog
            documentType="OUT"
            disabled={!canAddOrEdit}
            onImportSuccess={handleImportExcel}
          />

          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button className="bg-orange-600 hover:bg-orange-700" disabled={!canAddOrEdit}><Plus className="w-4 h-4 mr-2" /> Thêm phiếu xuất</Button></DialogTrigger>
            <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto bg-white p-0"><WarehouseExport onSubmit={handleSubmitAPI} onSuccess={handleSuccess} /></DialogContent>
          </Dialog>

          <Button variant="outline" onClick={() => void handleExportExcel()} disabled={isExporting}>
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            {isExporting
              ? `Đang xuất ${exportProgress.completed.toLocaleString('vi-VN')}/${exportProgress.total.toLocaleString('vi-VN')} dòng...`
              : 'Xuất Excel'}
          </Button>

          {canApproveWms && hasPendingItems && <Button variant="outline" onClick={() => setApproveDialogOpen(true)} className="border-green-500 text-green-600 hover:bg-green-50"><CheckCircle className="w-4 h-4 mr-2" /> Duyệt ({selectedIds.size})</Button>}
          {canApproveWms && hasApprovedItems && <Button variant="outline" onClick={() => setTransferDialogOpen(true)} className="border-blue-500 text-blue-600 hover:bg-blue-50"><Truck className="w-4 h-4 mr-2" /> Xác nhận xuất ({selectedIds.size})</Button>}
          {hasTransferableItems && <Button variant="outline" onClick={() => setReceiveDialogOpen(true)} className="border-green-500 text-green-600 hover:bg-green-50"><UserCheckIcon className="w-4 h-4 mr-2" /> Đã nhận ({selectedIds.size})</Button>}
          {canApproveWms && <Button variant="outline" onClick={() => { setRejectReason(''); setRejectDialogOpen(true); }} disabled={selectedIds.size === 0} className="border-red-500 text-red-600 hover:bg-red-50"><XCircle className="w-4 h-4 mr-2" /> Từ chối ({selectedIds.size})</Button>}
          {canDelete && <Button variant="destructive" onClick={handleDeleteSelected} disabled={deletableSelectedCount === 0} className="bg-red-600 hover:bg-red-700"><Trash2 className="w-4 h-4 mr-2" /> Xóa nháp ({deletableSelectedCount})</Button>}
        </div>
      </div>

      <div className="flex flex-wrap gap-4 items-center bg-white p-4 rounded-lg shadow-sm border border-gray-200">
        <div className="flex-1 min-w-[200px]"><Input placeholder="🔍 Tìm kiếm..." value={searchTerm} onChange={e => { setCurrentPage(1); setSearchTerm(e.target.value); }} className="w-full bg-white text-black border-gray-300" /></div>
        <div className="min-w-[160px] space-y-1">
          <Label htmlFor="warehouse-export-from-date" className="text-xs text-muted-foreground">Từ ngày</Label>
          <Input id="warehouse-export-from-date" type="date" value={fromDate} max={toDate || undefined} onChange={e => { setCurrentPage(1); setFromDate(e.target.value); }} className="w-full bg-white text-black border-gray-300" />
        </div>
        <div className="min-w-[160px] space-y-1">
          <Label htmlFor="warehouse-export-to-date" className="text-xs text-muted-foreground">Đến ngày</Label>
          <Input id="warehouse-export-to-date" type="date" value={toDate} min={fromDate || undefined} onChange={e => { setCurrentPage(1); setToDate(e.target.value); }} className="w-full bg-white text-black border-gray-300" />
        </div>
        <Badge variant="secondary" className="ml-auto bg-gray-200 text-black">{totalCount} phiếu</Badge>
      </div>

      <div className="border rounded-lg overflow-hidden shadow-sm bg-white border-gray-200">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left w-12"><Button variant="ghost" size="sm" onClick={toggleSelectAll}>{isAllSelected ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4 text-gray-400" />}</Button></th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Số phiếu</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Ngày xuất</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Dự án</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kho</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Người xuất</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Người nhận</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">Trạng thái</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">Hành động</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {currentPageExports.map((exp) => (
                <tr key={exp.id} className="hover:bg-gray-50">
                  <td className="px-4 py-4"><Button variant="ghost" size="sm" onClick={() => toggleSelect(exp.id)}>{selectedIds.has(exp.id) ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4 text-gray-400" />}</Button></td>
                  <td className="px-6 py-4 text-sm font-medium text-gray-900">{exp.soPhieu}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{exp.ngayXuat}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{exp.duAn}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{exp.khoXuat}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{exp.nguoiXuat}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{exp.nguoiNhan}</td>
                  <td className="px-6 py-4 text-center">{getStatusBadge(exp.status)}</td>
                  <td className="px-6 py-4 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => { setEditFormData({...exp}); setEditOpen(true); }} disabled={!canEditData || exp.actionState !== 'draft'} className="text-blue-600"><Edit className="w-4 h-4" /></Button>
                      {canApprove(exp) && <Button size="sm" variant="outline" className="text-green-600 border-green-300" onClick={() => updateExportStatus(exp.id, 'approved')}><CheckCircle className="w-3 h-3 mr-1" /> Duyệt</Button>}
                      {canConfirmTransfer(exp) && <Button size="sm" variant="outline" className="text-blue-600 border-blue-300" onClick={() => updateExportStatus(exp.id, 'transferred')}><Truck className="w-3 h-3 mr-1" /> Xác nhận xuất</Button>}
                      {canReject(exp) && <Button size="sm" variant="outline" className="text-red-600 border-red-300" onClick={() => { setRejectingId(exp.id); setRejectReason(''); setRejectDialogOpen(true); }}><XCircle className="w-3 h-3 mr-1" /> Từ chối</Button>}
                      {canConfirmReceive(exp) && <Button size="sm" variant="outline" className="text-green-600 border-green-300" onClick={() => updateExportStatus(exp.id, 'received')}><UserCheckIcon className="w-3 h-3 mr-1" /> Đã nhận</Button>}
                      <StockDocumentActions
                        documentId={exp.id}
                        referenceNumber={exp.soPhieu}
                        actionState={exp.actionState}
                        canDelete={canDelete}
                        onChanged={() => void loadExports()}
                        showCancelledBadge={false}
                      />
                    </div>
                  </td>
                  <td className="px-6 py-4 text-center"><Button variant="ghost" size="sm" onClick={() => { setSelectedExport(exp); setViewOpen(true); }}><Eye className="w-4 h-4" /></Button></td>
                </tr>
              ))}
              {currentPageExports.length === 0 && <tr><td colSpan={10} className="px-6 py-10 text-center text-gray-400">{isLoading ? 'Đang tải phiếu xuất...' : totalCount === 0 && !searchTerm && !fromDate && !toDate ? 'Chưa có phiếu xuất nào.' : 'Không tìm thấy phiếu xuất phù hợp với bộ lọc.'}</td></tr>}
            </tbody>
          </table>
        </div>
        {totalCount > 0 && (
          <div className="px-6 py-3 border-t flex flex-wrap items-center justify-between gap-2 bg-gray-50">
            <span className="text-sm text-gray-500">
              Hiển thị {(currentPage - 1) * PAGE_SIZE + 1} - {Math.min(currentPage * PAGE_SIZE, totalCount)} / {totalCount} phiếu
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={currentPage === 1 || isLoading} onClick={() => setCurrentPage(page => page - 1)}>Trước</Button>
              <span className="px-3 py-1 text-sm bg-white border rounded-md">{currentPage} / {totalPages}</span>
              <Button variant="outline" size="sm" disabled={currentPage === totalPages || isLoading} onClick={() => setCurrentPage(page => page + 1)}>Sau</Button>
            </div>
          </div>
        )}
      </div>

      {/* EDIT DIALOG */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-4xl bg-white text-black">
          <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
          <DialogHeader><DialogTitle>✏️ Chỉnh sửa phiếu xuất: {editFormData?.soPhieu}</DialogTitle></DialogHeader>
          {editFormData && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Ngày xuất</Label><Input type="date" value={editFormData.ngayXuat} onChange={e => setEditFormData({...editFormData, ngayXuat: e.target.value})} className="bg-white border-gray-300" /></div>
                <div><Label>Dự án</Label><Input value={editFormData.duAn} onChange={e => setEditFormData({...editFormData, duAn: e.target.value})} className="bg-white border-gray-300" /></div>
                <div><Label>Kho xuất</Label><Input value={editFormData.khoXuat} onChange={e => setEditFormData({...editFormData, khoXuat: e.target.value})} className="bg-white border-gray-300" /></div>
                <div><Label>Người nhận</Label><Input value={editFormData.nguoiNhan} onChange={e => setEditFormData({...editFormData, nguoiNhan: e.target.value})} className="bg-white border-gray-300" /></div>
                <div className="col-span-2"><Label>Ghi chú</Label><Textarea value={editFormData.ghiChu} onChange={e => setEditFormData({...editFormData, ghiChu: e.target.value})} rows={2} className="bg-white border-gray-300" /></div>
              </div>
              <div className="border border-gray-300 p-2 rounded bg-gray-50 max-h-60 overflow-y-auto">
                <p className="text-sm font-semibold mb-2">Danh sách vật tư</p>
                <table className="w-full text-sm">
                  <thead><tr><th className="text-left p-1">Tên</th><th className="text-right p-1">SL</th></tr></thead>
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  <tbody>{editFormData.items.map((i: any, idx: number) => <tr key={idx}><td className="p-1">{i.tenChungLoai}</td><td className="p-1 text-right">{i.soLuong}</td></tr>)}</tbody>
                </table>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setEditOpen(false)}>Hủy</Button>
                <Button onClick={handleSaveEdit} disabled={isSaving} className="bg-blue-600 text-white">Lưu thay đổi</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* VIEW DIALOG */}
      <Dialog open={viewOpen} onOpenChange={setViewOpen}>
        <DialogContent className="max-w-4xl bg-white text-black">
          <DialogHeader><DialogTitle>📄 Chi tiết phiếu: {selectedExport?.soPhieu}</DialogTitle></DialogHeader>
          {selectedExport && (
            <div className="space-y-4">
              <p><strong>Kho xuất:</strong> {selectedExport.khoXuat}</p>
              <p><strong>Người nhận:</strong> {selectedExport.nguoiNhan}</p>
              <table className="w-full text-sm border">
                <thead className="bg-gray-100"><tr><th className="p-2 border text-left">Tên hàng</th><th className="p-2 border text-right">SL</th><th className="p-2 border text-right">Đơn vị</th></tr></thead>
                <tbody>{selectedExport.items.map((i, idx) => <tr key={idx}><td className="p-2 border">{i.tenChungLoai}</td><td className="p-2 border text-right">{i.soLuong}</td><td className="p-2 border text-right">{i.donVi}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CÁC DIALOG XÁC NHẬN HÀNG LOẠT */}
      <Dialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
        <DialogContent className="bg-white text-black">
          <DialogHeader><DialogTitle>Xác nhận duyệt</DialogTitle></DialogHeader>
          <p className="py-4">Bạn có chắc chắn muốn duyệt <strong>{selectedIds.size}</strong> phiếu xuất đã chọn?</p>
          <div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setApproveDialogOpen(false)}>Hủy</Button><Button onClick={confirmApprove} disabled={isApproving} className="bg-green-600 text-white">Xác nhận duyệt</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={transferDialogOpen} onOpenChange={setTransferDialogOpen}>
        <DialogContent className="bg-white text-black">
          <DialogHeader><DialogTitle>Xác nhận xuất</DialogTitle></DialogHeader>
          <p className="py-4">Bạn có chắc chắn muốn xuất kho <strong>{selectedIds.size}</strong> phiếu đã chọn? (Hệ thống sẽ kiểm tra tồn kho).</p>
          <div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setTransferDialogOpen(false)}>Hủy</Button><Button onClick={confirmTransfer} disabled={isTransferring} className="bg-blue-600 text-white">Xác nhận xuất</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={receiveDialogOpen} onOpenChange={setReceiveDialogOpen}>
        <DialogContent className="bg-white text-black">
          <DialogHeader><DialogTitle>Xác nhận đã nhận</DialogTitle></DialogHeader>
          <p className="py-4">Bạn có chắc chắn muốn xác nhận đã nhận <strong>{selectedIds.size}</strong> phiếu đã chọn?</p>
          <div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setReceiveDialogOpen(false)}>Hủy</Button><Button onClick={confirmReceive} disabled={isReceiving} className="bg-green-600 text-white">Xác nhận đã nhận</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectDialogOpen} onOpenChange={(isOpen) => {
        setRejectDialogOpen(isOpen);
        if (!isOpen) {
          setRejectingId(null);
          setRejectReason('');
        }
      }}>
        <DialogContent className="bg-white text-black">
          <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
          <DialogHeader><DialogTitle>Xác nhận từ chối</DialogTitle></DialogHeader>
          <p className="py-2">
            {rejectingExport
              ? <>Bạn có chắc chắn muốn từ chối phiếu <strong>{rejectingExport.soPhieu}</strong>?</>
              : <>Bạn có chắc chắn muốn từ chối <strong>{selectedIds.size}</strong> phiếu đã chọn?</>}
          </p>
          <div className="space-y-4">
             <Textarea placeholder="Nhập lý do từ chối..." value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} className="bg-white border-gray-300" />
          </div>
          <div className="flex justify-end gap-3 mt-4"><Button variant="outline" onClick={() => setRejectDialogOpen(false)}>Hủy</Button><Button onClick={confirmReject} disabled={isRejecting || !rejectReason.trim()} className="bg-red-600 text-white">Xác nhận từ chối</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent className="bg-white text-black">
          <DialogHeader><DialogTitle>Xác nhận xóa</DialogTitle></DialogHeader>
          <p className="py-4">Bạn có chắc chắn muốn xóa <strong>{selectedIds.size}</strong> phiếu đã chọn?</p>
          <div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>Hủy</Button><Button onClick={confirmDelete} disabled={isDeleting} className="bg-red-600 text-white">Xóa</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default XuatKho;