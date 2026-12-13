// src/modules/warehouse/pages/ChuyenKho.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WarehouseTransfer } from '@/modules/warehouse/components/WarehouseTransfer';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import HomeButton from '@/components/HomeButton';
import DialogHomeButton from '@/components/DialogHomeButton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Plus, Eye, Download, Truck, UserCheck, Trash2, CheckSquare, Square, CheckCircle, Clock, UserCheck as UserCheckIcon, Edit, Save, XCircle, FileSpreadsheet } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getStockDocumentActionState, listDocumentsPage, deleteDocument, createDocument, postDocument, updateDocument, updateWorkflowStatus, type StockDocumentActionState } from '@/api/stockDocument';
import { WarehouseTransaction } from '@/types/inventory';
import { exportToExcel } from '@/utils/exportToExcel';
import { StockDocumentActions } from '@/modules/warehouse/components/StockDocumentActions';
import { ExcelImportDialog, type ExcelImportRow } from '@/modules/warehouse/components/ExcelImportDialog';

interface TransferRecord {
  id: string;
  soPhieu: string;
  ngayChuyen: string;
  duAn: string;
  khoXuat: string;
  khoNhap: string;
  nguoiThucHien: string;
  nguoiDuyet?: string;
  nguoiXacNhanChuyen?: string;
  nguoiNhan?: string;
  ghiChu?: string;
  lyDoTuChoi?: string;
  status: 'pending' | 'approved' | 'transferred' | 'received' | 'rejected' | 'cancelled';
  actionState: StockDocumentActionState;
  items: Array<{ tenChungLoai: string; soLuong: number; donVi: string; }>;
  createdAt: string;
}

const PAGE_SIZE = 20;

export const ChuyenKho: React.FC = () => {
  const { user, getUserDisplayName } = useAuth();
  const { canEdit } = usePermission();
  const canAddOrEdit = canEdit('chuyen_kho');
  const canDelete = canEdit('chuyen_kho');
  const canEditData = canEdit('chuyen_kho');
  const canApproveWms = user?.role === 'admin'
    || Boolean(user?.permissions.chuyen_kho?.approve);
  const actionUser = getUserDisplayName();
  
  const [open, setOpen] = useState(false);
  const [transfersList, setTransfersList] = useState<TransferRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [selectedTransfer, setSelectedTransfer] = useState<TransferRecord | null>(null);
  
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
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);
  const [receiveDialogOpen, setReceiveDialogOpen] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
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
  const loadTransfers = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    setIsLoading(true);
    try {
      const result = await listDocumentsPage({
        documentType: 'TRANSFER',
        search: searchTerm || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }, (currentPage - 1) * PAGE_SIZE, PAGE_SIZE);
      if (requestId !== loadRequestId.current) return;
      if (!result.ok) throw new Error(result.error);

      const records: TransferRecord[] = [];

      for (const doc of result.data.data) {
        records.push({
          id: doc.id, soPhieu: doc.reference_number, ngayChuyen: doc.transaction_date,
          duAn: doc.project_id || '---', khoXuat: doc.from_warehouse_id || '', khoNhap: doc.to_warehouse_id || '',
          nguoiThucHien: doc.created_by || '', nguoiNhan: doc.received_by || '',
          ghiChu: doc.notes || '',
          status: (doc.workflow_status as TransferRecord['status']) || 'pending',
          actionState: getStockDocumentActionState(doc), createdAt: doc.created_at,
          items: (doc.lines ?? []).map(l => ({ tenChungLoai: l.product_id, soLuong: l.quantity, donVi: l.unit || '' }))
        });
      }
      setTransfersList(records);
      setTotalCount(result.data.count);
      setCurrentPage((page) => Math.min(page, Math.max(1, Math.ceil(result.data.count / PAGE_SIZE))));
      setSelectedIds(new Set()); setIsAllSelected(false);
    } catch (error) {
      if (requestId !== loadRequestId.current) return;
      console.error(error);
      setTransfersList([]);
      setTotalCount(0);
      setCurrentPage(1);
      toast.error(`Lỗi tải dữ liệu chuyển kho: ${error instanceof Error ? error.message : 'Lỗi không xác định'}`);
    } finally {
      if (requestId === loadRequestId.current) setIsLoading(false);
    }
  }, [currentPage, fromDate, searchTerm, toDate]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadTransfers();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadRequestId.current++;
    };
  }, [loadTransfers]);

  const handleSubmitAPI = async (transaction: Omit<WarehouseTransaction, 'id' | 'createdAt'>) => {
    const items = transaction.items?.length
      ? transaction.items.map(item => ({
          productId: item.itemName || item.category_id || '',
          quantity: item.quantity,
          unit: item.unit,
        }))
      : transaction.itemName
        ? [{
            productId: transaction.itemName,
            quantity: transaction.quantity ?? 0,
            unit: transaction.unit ?? '',
          }]
        : [];
    const docInput = {
      documentType: 'TRANSFER' as const, referenceNumber: transaction.referenceNumber, transactionDate: transaction.transactionDate,
      fromWarehouseId: transaction.fromLocation, toWarehouseId: transaction.toLocation,
      notes: transaction.notes, createdBy: transaction.created_by || transaction.operator || actionUser,
      lines: items.map((item, idx) => ({
        lineNo: idx + 1, productId: item.productId, quantity: item.quantity, unit: item.unit, unitCost: 0, totalValue: 0
      })),
    };
    const res = await createDocument(docInput);
    if (!res.ok) throw new Error(res.error);
  };

  const handleSuccess = () => { setOpen(false); void loadTransfers(); toast.success('Phiếu chuyển kho đã tạo và đang chờ duyệt'); };

  // ===== UPDATE STATUS (CÓ VALIDATE KHO & GHI LEDGER) =====
  const updateTransferStatus = async (id: string, newStatus: 'approved' | 'transferred' | 'received' | 'rejected', lyDo?: string): Promise<boolean> => {
    const t = transfersList.find(e => e.id === id);
    if (!t) return false;

    let postedLedgerCount: number | undefined;
    try {
      setIsProcessing(true);

      // 1. Nếu xác nhận chuyển, ghi ledger; RPC sẽ kiểm tra tồn kho.
      if (newStatus === 'transferred') {
        const postRes = await postDocument(t.id);
        if (!postRes.ok) {
          toast.error('Ghi sổ kho thất bại: ' + postRes.error);
          return false;
        }
        postedLedgerCount = postRes.ledgerIds.length;
      }

      if (newStatus !== 'transferred') {
        const statusResult = await updateWorkflowStatus(id, newStatus, actionUser, lyDo);
        if (!statusResult.ok) throw new Error(statusResult.error);
      }

      toast.success(
        postedLedgerCount === undefined
          ? 'Đã chuyển trạng thái thành công'
          : `Đã chuyển kho — ${postedLedgerCount} dòng ledger`
      );
      void loadTransfers();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi cập nhật trạng thái');
      return false;
    }
    finally { setIsProcessing(false); }
  };

  // ===== CÁC HÀM HÀNH ĐỘNG HÀNG LOẠT =====
  const confirmApprove = async () => {
    setIsApproving(true);
    try {
      for (const id of Array.from(selectedIds)) {
        const t = transfersList.find(e => e.id === id);
        if (t && t.status === 'pending') {
          const result = await updateWorkflowStatus(id, 'approved', actionUser);
          if (!result.ok) throw new Error(`Phiếu ${t.soPhieu}: ${result.error}`);
        }
      }
      toast.success(`Đã duyệt thành công các phiếu chọn`);
      setSelectedIds(new Set()); setIsAllSelected(false);
      setApproveDialogOpen(false); void loadTransfers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi duyệt phiếu chuyển kho');
      void loadTransfers();
    } finally { setIsApproving(false); }
  };

  const confirmTransfer = async () => {
    setIsTransferring(true);
    try {
      for (const id of Array.from(selectedIds)) {
        const t = transfersList.find(e => e.id === id);
        if (t && t.status === 'approved') {
          if (!await updateTransferStatus(id, 'transferred')) {
            void loadTransfers();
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
        const t = transfersList.find(e => e.id === id);
        if (t && t.status === 'transferred') {
          const result = await updateWorkflowStatus(id, 'received', actionUser);
          if (!result.ok) throw new Error(`Phiếu ${t.soPhieu}: ${result.error}`);
        }
      }
      toast.success(`Đã xác nhận nhận thành công`);
      setSelectedIds(new Set()); setIsAllSelected(false);
      setReceiveDialogOpen(false); void loadTransfers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi xác nhận nhận hàng');
      void loadTransfers();
    } finally { setIsReceiving(false); }
  };

  const confirmReject = async () => {
    if (!rejectReason.trim()) return;
    setIsRejecting(true);
    try {
      const idsToReject = rejectingId ? [rejectingId] : Array.from(selectedIds);
      for (const id of idsToReject) {
        const t = transfersList.find(e => e.id === id);
        if (t && t.status === 'pending') {
          const result = await updateWorkflowStatus(id, 'rejected', actionUser, rejectReason);
          if (!result.ok) throw new Error(`Phiếu ${t.soPhieu}: ${result.error}`);
        }
      }
      toast.success(rejectingId ? 'Đã từ chối phiếu chuyển kho' : 'Đã từ chối thành công');
      if (!rejectingId) {
        setSelectedIds(new Set()); setIsAllSelected(false);
      }
      setRejectDialogOpen(false); setRejectReason(''); setRejectingId(null); void loadTransfers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi từ chối phiếu chuyển kho');
      void loadTransfers();
    } finally { setIsRejecting(false); }
  };

  // ===== EDIT =====
  const handleSaveEdit = async () => {
    if (!editFormData) return;
    setIsSaving(true);
    try {
      const result = await updateDocument(editFormData.id, {
        transactionDate: editFormData.ngayChuyen,
        projectId: editFormData.duAn,
        fromWarehouseId: editFormData.khoXuat,
        toWarehouseId: editFormData.khoNhap,
        notes: editFormData.ghiChu,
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

      toast.success('Đã cập nhật phiếu chuyển kho'); setEditOpen(false); void loadTransfers();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Lỗi cập nhật phiếu chuyển kho'); } finally { setIsSaving(false); }
  };

  const handleEditItemChange = (index: number, field: string, value: unknown) => {
    const newItems = [...editFormData.items];
    newItems[index][field] = value;
    setEditFormData({ ...editFormData, items: newItems });
  };

  const handleImportExcel = async (rows: ExcelImportRow[]) => {
    setIsProcessing(true);
    try {
      const groupedData = new Map<string, {
        soPhieu: string;
        ngayChuyen: string;
        duAn: string;
        khoXuat: string;
        khoNhap: string;
        nguoiThucHien: string;
        ghiChu: string;
        items: { itemName: string; quantity: number; unit: string }[];
      }>();
      for (const row of rows) {
        const ngayChuyen = row.ngayChuyen || new Date().toISOString().split('T')[0];
        const key = `${row.duAn || 'unknown'}_${ngayChuyen}`;
        let record = groupedData.get(key);
        if (!record) {
          record = {
            soPhieu: `CK${Date.now()}_${groupedData.size}`,
            ngayChuyen,
            duAn: row.duAn || 'Dự án chính',
            khoXuat: row.khoXuat || 'Kho Tổng',
            khoNhap: row.khoNhap || 'Kho CNC',
            nguoiThucHien: row.nguoiThucHien || 'Admin',
            ghiChu: row.ghiChu || '',
            items: [],
          };
          groupedData.set(key, record);
        }
        record.items.push({ itemName: row.tenChungLoai, quantity: row.soLuong, unit: row.donVi });
      }

      const importRecords = Array.from(groupedData.values());
      const failedReferences: string[] = [];
      for (const rec of importRecords) {
        const tx: Omit<WarehouseTransaction, 'id' | 'createdAt'> = {
          type: 'transfer',
          referenceNumber: rec.soPhieu,
          transactionDate: rec.ngayChuyen,
          fromLocation: rec.khoXuat,
          toLocation: rec.khoNhap,
          created_by: rec.nguoiThucHien,
          notes: rec.ghiChu,
          items: rec.items.map((item, index) => ({
            id: `${rec.soPhieu}-${index + 1}`,
            itemName: item.itemName,
            quantity: item.quantity,
            unit: item.unit,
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
      if (successCount > 0) toast.success(`Import thành công ${successCount}/${importRecords.length} phiếu chuyển kho`);
      if (failedReferences.length > 0) toast.error(`Không import được ${failedReferences.length} phiếu: ${failedReferences.join(', ')}`);
      setCurrentPage(1); void loadTransfers();
    } finally {
      setIsProcessing(false);
    }
  };

  // ===== LỌC VÀ XÓA =====
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const currentPageTransfers = transfersList;

  const handleExportExcel = async () => {
    setIsExporting(true);
    setExportProgress({ completed: 0, total: 0 });
    let fetchFailed = false;
    try {
      const count = await exportToExcel({
        filename: `Danh_sach_phieu_chuyen_${new Date().toISOString().slice(0, 10)}.xlsx`,
        sheetName: 'PhieuChuyen',
        dateColumns: ['Ngày giao dịch', 'Ngày tạo'],
        fetchPage: async (offset, limit) => {
          const result = await listDocumentsPage({
            documentType: 'TRANSFER',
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
          'Kho xuất': doc.from_warehouse_id || '',
          'Kho nhập': doc.to_warehouse_id || '',
          'Dự án': doc.project_id || '',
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

  const toggleSelect = (id: string) => { const n = new Set(selectedIds); if (n.has(id)) { n.delete(id); } else { n.add(id); } setSelectedIds(n); setIsAllSelected(n.size === currentPageTransfers.length); };
  const toggleSelectAll = () => { if (isAllSelected) setSelectedIds(new Set()); else setSelectedIds(new Set(currentPageTransfers.map(e => e.id))); setIsAllSelected(!isAllSelected); };

  const deletableSelectedCount = transfersList.filter(
    (transfer) => selectedIds.has(transfer.id) && transfer.actionState === 'draft'
  ).length;

  const handleDeleteSelected = () => {
    const draftIds = transfersList
      .filter((transfer) => selectedIds.has(transfer.id) && transfer.actionState === 'draft')
      .map((transfer) => transfer.id);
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
      toast.success(`Đã xóa ${selectedIds.size} phiếu chuyển kho`);
      setDeleteDialogOpen(false); setSelectedIds(new Set()); void loadTransfers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Lỗi xóa phiếu chuyển kho');
      void loadTransfers();
    } finally { setIsDeleting(false); }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'pending': return <Badge variant="outline" className="bg-yellow-100 text-yellow-800 border-yellow-300 flex items-center gap-1"><Clock className="w-3 h-3" /> Chờ duyệt</Badge>;
      case 'approved': return <Badge variant="outline" className="bg-blue-100 text-blue-800 border-blue-300 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> Đã duyệt</Badge>;
      case 'transferred': return <Badge variant="outline" className="bg-indigo-100 text-indigo-800 border-indigo-300 flex items-center gap-1"><Truck className="w-3 h-3" /> Đã chuyển</Badge>;
      case 'received': return <Badge variant="outline" className="bg-green-100 text-green-800 border-green-300 flex items-center gap-1"><UserCheckIcon className="w-3 h-3" /> Đã nhận</Badge>;
      case 'rejected': return <Badge variant="outline" className="bg-red-100 text-red-800 border-red-300 flex items-center gap-1"><XCircle className="w-3 h-3" /> Từ chối</Badge>;
      case 'cancelled': return <Badge variant="outline" className="bg-gray-100 text-gray-700 border-gray-300">Đã hủy</Badge>;
      default: return <Badge variant="outline" className="bg-gray-100 text-gray-800">Không xác định</Badge>;
    }
  };

  const canApproveTransfer = (t: TransferRecord) => canApproveWms && t.status === 'pending';
  const canConfirmTransfer = (t: TransferRecord) => canApproveWms && t.status === 'approved';
  const canConfirmReceive = (t: TransferRecord) => canApproveWms && t.status === 'transferred';
  const canReject = (t: TransferRecord) => canApproveWms && t.status === 'pending';
  const rejectingTransfer = rejectingId
    ? transfersList.find(transfer => transfer.id === rejectingId)
    : null;

  const hasPendingItems = transfersList.some(t => selectedIds.has(t.id) && t.status === 'pending');
  const hasTransferableItems = transfersList.some(t => selectedIds.has(t.id) && t.status === 'approved');
  const hasReceivableItems = transfersList.some(t => selectedIds.has(t.id) && t.status === 'transferred');

  return (
    <div className="space-y-6 p-4 md:p-6 bg-gray-50 min-h-screen">
      <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Chuyển Kho</h1>
          <p className="text-sm text-gray-500 mt-1">Quản lý phiếu chuyển kho | <strong>{totalCount}</strong> phiếu</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <HomeButton />
          <ExcelImportDialog
            documentType="TRANSFER"
            disabled={!canAddOrEdit}
            onImportSuccess={handleImportExcel}
          />

          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button className="bg-purple-600 hover:bg-purple-700" disabled={!canAddOrEdit}><Plus className="w-4 h-4 mr-2" /> Thêm phiếu chuyển</Button></DialogTrigger>
            <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto bg-white p-0"><WarehouseTransfer onSubmit={handleSubmitAPI} onSuccess={handleSuccess} /></DialogContent>
          </Dialog>

          <Button variant="outline" onClick={() => void handleExportExcel()} disabled={isExporting}>
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            {isExporting
              ? `Đang xuất ${exportProgress.completed.toLocaleString('vi-VN')}/${exportProgress.total.toLocaleString('vi-VN')} dòng...`
              : 'Xuất Excel'}
          </Button>

          {canApproveWms && hasPendingItems && <Button variant="outline" onClick={() => setApproveDialogOpen(true)} className="border-green-500 text-green-600 hover:bg-green-50"><CheckCircle className="w-4 h-4 mr-2" /> Duyệt ({selectedIds.size})</Button>}
          {hasTransferableItems && <Button variant="outline" onClick={() => setTransferDialogOpen(true)} className="border-blue-500 text-blue-600 hover:bg-blue-50"><Truck className="w-4 h-4 mr-2" /> Chuyển ({selectedIds.size})</Button>}
          {hasReceivableItems && <Button variant="outline" onClick={() => setReceiveDialogOpen(true)} className="border-green-500 text-green-600 hover:bg-green-50"><UserCheckIcon className="w-4 h-4 mr-2" /> Nhận ({selectedIds.size})</Button>}
          {canApproveWms && <Button variant="outline" onClick={() => { setRejectReason(''); setRejectDialogOpen(true); }} disabled={selectedIds.size === 0} className="border-red-500 text-red-600 hover:bg-red-50"><XCircle className="w-4 h-4 mr-2" /> Từ chối ({selectedIds.size})</Button>}
          {canDelete && <Button variant="destructive" onClick={handleDeleteSelected} disabled={deletableSelectedCount === 0} className="bg-red-600 hover:bg-red-700"><Trash2 className="w-4 h-4 mr-2" /> Xóa nháp ({deletableSelectedCount})</Button>}
        </div>
      </div>

      <div className="flex flex-wrap gap-4 items-center bg-white p-4 rounded-lg shadow-sm border border-gray-200">
        <div className="flex-1 min-w-[200px]"><Input placeholder="🔍 Tìm kiếm..." value={searchTerm} onChange={e => { setCurrentPage(1); setSearchTerm(e.target.value); }} className="w-full bg-white text-black border-gray-300" /></div>
        <div className="min-w-[160px] space-y-1">
          <Label htmlFor="warehouse-transfer-from-date" className="text-xs text-muted-foreground">Từ ngày</Label>
          <Input id="warehouse-transfer-from-date" type="date" value={fromDate} max={toDate || undefined} onChange={e => { setCurrentPage(1); setFromDate(e.target.value); }} className="w-full bg-white text-black border-gray-300" />
        </div>
        <div className="min-w-[160px] space-y-1">
          <Label htmlFor="warehouse-transfer-to-date" className="text-xs text-muted-foreground">Đến ngày</Label>
          <Input id="warehouse-transfer-to-date" type="date" value={toDate} min={fromDate || undefined} onChange={e => { setCurrentPage(1); setToDate(e.target.value); }} className="w-full bg-white text-black border-gray-300" />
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
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Ngày chuyển</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kho xuất</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Kho nhập</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Người thực hiện</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">Trạng thái</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">Hành động</th>
                <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {currentPageTransfers.map((t) => (
                <tr key={t.id} className="hover:bg-gray-50">
                  <td className="px-4 py-4"><Button variant="ghost" size="sm" onClick={() => toggleSelect(t.id)}>{selectedIds.has(t.id) ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4 text-gray-400" />}</Button></td>
                  <td className="px-6 py-4 text-sm font-medium text-gray-900">{t.soPhieu}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{t.ngayChuyen}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{t.khoXuat}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{t.khoNhap}</td>
                  <td className="px-6 py-4 text-sm text-gray-500">{t.nguoiThucHien}</td>
                  <td className="px-6 py-4 text-center">{getStatusBadge(t.status)}</td>
                  <td className="px-6 py-4 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => { setEditFormData({...t}); setEditOpen(true); }} disabled={!canEditData || t.actionState !== 'draft'} className="text-blue-600"><Edit className="w-4 h-4" /></Button>
                      {canApproveTransfer(t) && <Button size="sm" variant="outline" className="text-green-600 border-green-300" onClick={() => updateTransferStatus(t.id, 'approved')}><CheckCircle className="w-3 h-3 mr-1" /> Duyệt</Button>}
                      {canReject(t) && <Button size="sm" variant="outline" className="text-red-600 border-red-300" onClick={() => { setRejectingId(t.id); setRejectReason(''); setRejectDialogOpen(true); }}><XCircle className="w-3 h-3 mr-1" /> Từ chối</Button>}
                      {canConfirmTransfer(t) && <Button size="sm" variant="outline" className="text-blue-600 border-blue-300" onClick={() => updateTransferStatus(t.id, 'transferred')}><Truck className="w-3 h-3 mr-1" /> Chuyển</Button>}
                      {canConfirmReceive(t) && <Button size="sm" variant="outline" className="text-green-600 border-green-300" onClick={() => updateTransferStatus(t.id, 'received')}><UserCheckIcon className="w-3 h-3 mr-1" /> Nhận</Button>}
                      <StockDocumentActions
                        documentId={t.id}
                        referenceNumber={t.soPhieu}
                        actionState={t.actionState}
                        canDelete={canDelete}
                        onChanged={() => void loadTransfers()}
                        showCancelledBadge={false}
                      />
                    </div>
                  </td>
                  <td className="px-6 py-4 text-center"><Button variant="ghost" size="sm" onClick={() => { setSelectedTransfer(t); setViewOpen(true); }}><Eye className="w-4 h-4" /></Button></td>
                </tr>
              ))}
              {currentPageTransfers.length === 0 && <tr><td colSpan={9} className="px-6 py-10 text-center text-gray-400">{isLoading ? 'Đang tải phiếu chuyển...' : totalCount === 0 && !searchTerm && !fromDate && !toDate ? 'Chưa có phiếu chuyển nào.' : 'Không tìm thấy phiếu chuyển phù hợp với bộ lọc.'}</td></tr>}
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
          <DialogHeader><DialogTitle>✏️ Chỉnh sửa phiếu chuyển: {editFormData?.soPhieu}</DialogTitle></DialogHeader>
          {editFormData && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Ngày chuyển</Label><Input type="date" value={editFormData.ngayChuyen} onChange={e => setEditFormData({...editFormData, ngayChuyen: e.target.value})} className="bg-white border-gray-300" /></div>
                <div><Label>Dự án</Label><Input value={editFormData.duAn} onChange={e => setEditFormData({...editFormData, duAn: e.target.value})} className="bg-white border-gray-300" /></div>
                <div><Label>Kho xuất</Label><Input value={editFormData.khoXuat} onChange={e => setEditFormData({...editFormData, khoXuat: e.target.value})} className="bg-white border-gray-300" /></div>
                <div><Label>Kho nhập</Label><Input value={editFormData.khoNhap} onChange={e => setEditFormData({...editFormData, khoNhap: e.target.value})} className="bg-white border-gray-300" /></div>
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
          <DialogHeader><DialogTitle>📄 Chi tiết phiếu: {selectedTransfer?.soPhieu}</DialogTitle></DialogHeader>
          {selectedTransfer && (
            <div className="space-y-4">
              <p><strong>Kho xuất:</strong> {selectedTransfer.khoXuat}</p>
              <p><strong>Kho nhập:</strong> {selectedTransfer.khoNhap}</p>
              <p><strong>Người thực hiện:</strong> {selectedTransfer.nguoiThucHien}</p>
              <table className="w-full text-sm border">
                <thead className="bg-gray-100"><tr><th className="p-2 border text-left">Tên hàng</th><th className="p-2 border text-right">SL</th><th className="p-2 border text-right">Đơn vị</th></tr></thead>
                <tbody>{selectedTransfer.items.map((i, idx) => <tr key={idx}><td className="p-2 border">{i.tenChungLoai}</td><td className="p-2 border text-right">{i.soLuong}</td><td className="p-2 border text-right">{i.donVi}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CÁC DIALOG XÁC NHẬN HÀNG LOẠT */}
      <Dialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
        <DialogContent className="bg-white text-black">
          <DialogHeader><DialogTitle>Xác nhận duyệt</DialogTitle></DialogHeader>
          <p className="py-4">Bạn có chắc chắn muốn duyệt <strong>{selectedIds.size}</strong> phiếu đã chọn?</p>
          <div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setApproveDialogOpen(false)}>Hủy</Button><Button onClick={confirmApprove} disabled={isApproving} className="bg-green-600 text-white">Xác nhận duyệt</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={transferDialogOpen} onOpenChange={setTransferDialogOpen}>
        <DialogContent className="bg-white text-black">
          <DialogHeader><DialogTitle>Xác nhận chuyển kho</DialogTitle></DialogHeader>
          <p className="py-4">Bạn có chắc chắn muốn chuyển <strong>{selectedIds.size}</strong> phiếu đã chọn? (Hệ thống sẽ kiểm tra tồn kho).</p>
          <div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setTransferDialogOpen(false)}>Hủy</Button><Button onClick={confirmTransfer} disabled={isTransferring} className="bg-blue-600 text-white">Xác nhận chuyển</Button></div>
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
            {rejectingTransfer
              ? <>Bạn có chắc chắn muốn từ chối phiếu <strong>{rejectingTransfer.soPhieu}</strong>?</>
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

export default ChuyenKho;