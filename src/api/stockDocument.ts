import { postStockMovement } from '@/api/stockMovement';
import { requestBackend } from '@/lib/backendApi';

// ============================================================================
// TYPES
// ============================================================================

export type StockDocumentType =
  | 'IN' | 'OUT' | 'TRANSFER' | 'OIL_OUT' | 'ADJUSTMENT' | 'INVENTORY';

export type WorkflowStatus =
  | 'draft' | 'pending' | 'approved' | 'transferred'
  | 'received' | 'rejected' | 'posted' | 'cancelled';

export type StockDocumentActionState = 'draft' | 'posted' | 'cancelled' | null;

export interface StockDocumentLineInput {
  lineNo: number;
  productId: string;          // khớp stock_ledger.product_id (tên/ma_dao)
  quantity: number;
  unit?: string;
  unitCost?: number;
  totalValue?: number;
  notes?: string;
  machineId?: string | null;  // UUID
  projectId?: string | null;  // UUID
}

export interface CreateDocumentInput {
  id?: string;
  documentType: StockDocumentType;
  referenceNumber: string;
  transactionDate?: string;             // YYYY-MM-DD
  warehouseId?: string | null;
  fromWarehouseId?: string | null;
  toWarehouseId?: string | null;
  supplier?: string;
  projectId?: string;
  metadata?: Record<string, unknown>;
  notes?: string;
  createdBy?: string;
  lines: StockDocumentLineInput[];
}

export interface StockDocumentRow {
  id: string;
  document_type: string;
  reference_number: string;
  status: string;
  transaction_date: string;
  warehouse_id: string | null;
  from_warehouse_id: string | null;
  to_warehouse_id: string | null;
  total_value: number | null;
  created_by: string | null;
  notes: string | null;
  created_at: string;
  posted_at: string | null;
  workflow_status: WorkflowStatus | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  approved_by: string | null;
  approved_at: string | null;
  transferred_by: string | null;
  transferred_at: string | null;
  received_by: string | null;
  received_at: string | null;
  rejected_by: string | null;
  rejected_at: string | null;
  rejected_reason: string | null;
  project_id: string | null;
  supplier: string | null;
  metadata: Record<string, unknown>;
  lines?: StockDocumentLineRow[];
}

export interface StockDocumentLineRow {
  id: string;
  document_id: string;
  line_no: number;
  product_id: string;
  quantity: number;
  unit: string | null;
  unit_cost: number | null;
  total_value: number | null;
  notes: string | null;
  machine_id: string | null;
  project_id: string | null;
}

export interface ListDocumentsFilter {
  documentType?: StockDocumentType;
  workflowStatus?: WorkflowStatus;
  warehouseId?: string;
  fromDate?: string;   // YYYY-MM-DD
  toDate?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface ListDocumentsPage {
  data: StockDocumentRow[];
  count: number;
}

export function getStockDocumentActionState(
  document: Pick<StockDocumentRow, 'status' | 'workflow_status' | 'posted_at'>
): StockDocumentActionState {
  const status = document.status.toLowerCase();
  const workflowStatus = document.workflow_status?.toLowerCase() ?? status;

  if (status === 'cancelled' || workflowStatus === 'cancelled') return 'cancelled';
  if (
    status === 'posted' ||
    Boolean(document.posted_at) ||
    ['posted', 'transferred', 'received'].includes(workflowStatus)
  ) {
    return 'posted';
  }
  if (
    !document.posted_at &&
    (
      ['draft', 'pending'].includes(status) ||
      ['draft', 'pending'].includes(workflowStatus)
    )
  ) {
    return 'draft';
  }
  return null;
}

// ============================================================================
// API
// ============================================================================

async function backendJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestBackend(path, init);
  return response.json() as Promise<T>;
}

export async function createDocument(
  input: CreateDocumentInput
): Promise<{ ok: true; documentId: string } | { ok: false; error: string }> {
  if (!input.documentType || !input.referenceNumber) {
    return { ok: false, error: 'documentType + referenceNumber required' };
  }
  if (!input.lines?.length) {
    return { ok: false, error: 'at least 1 line required' };
  }
  try {
    const result = await backendJson<{ documentId: string }>('/api/stock-documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!result.documentId) throw new Error('Backend trả thiếu mã phiếu kho.');
    return { ok: true, documentId: result.documentId };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Tạo phiếu kho thất bại.' };
  }
}

export async function updateDocument(
  documentId: string,
  update: Partial<Omit<CreateDocumentInput, 'id' | 'documentType' | 'referenceNumber' | 'createdBy'>>
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requestBackend(`/api/stock-documents/${encodeURIComponent(documentId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Cập nhật phiếu kho thất bại.' };
  }
}

export async function updateWorkflowStatus(
  documentId: string,
  status: WorkflowStatus,
  _user: string,
  reason?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requestBackend(`/api/stock-documents/${encodeURIComponent(documentId)}/workflow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, reason }),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Cập nhật trạng thái phiếu thất bại.' };
  }
}

export async function cancelDocument(
  documentId: string,
  reason: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!reason.trim()) return { ok: false, error: 'Vui lòng nhập lý do hủy phiếu.' };

  try {
    await requestBackend('/api/cancel-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentId, reason: reason.trim() }),
    });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Hủy phiếu kho thất bại.',
    };
  }
}

export async function listDocuments(
  filter: ListDocumentsFilter = {}
): Promise<{ ok: true; data: StockDocumentRow[] } | { ok: false; error: string }> {
  try {
    const params = buildDocumentListParams(filter);
    const query = params.toString();
    const data = await backendJson<StockDocumentRow[]>(
      `/api/stock-documents${query ? `?${query}` : ''}`
    );
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Tải phiếu kho thất bại.' };
  }
}

export async function listDocumentsPage(
  filter: ListDocumentsFilter,
  offset: number,
  limit: number
): Promise<{ ok: true; data: ListDocumentsPage } | { ok: false; error: string }> {
  if (!Number.isInteger(offset) || offset < 0) {
    return { ok: false, error: 'Offset must be a non-negative integer' };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return { ok: false, error: 'Page size must be between 1 and 1000' };
  }

  try {
    const params = buildDocumentListParams({ ...filter, offset, limit });
    params.set('paged', 'true');
    const result = await backendJson<ListDocumentsPage>(
      `/api/stock-documents?${params.toString()}`
    );
    if (!Array.isArray(result.data) || !Number.isFinite(result.count)) {
      throw new Error('Backend returned an invalid paginated stock document list');
    }
    return { ok: true, data: result };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Tải phiếu kho thất bại.',
    };
  }
}

function buildDocumentListParams(filter: ListDocumentsFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.documentType) params.set('documentType', filter.documentType);
  if (filter.workflowStatus) params.set('workflowStatus', filter.workflowStatus);
  if (filter.warehouseId) params.set('warehouseId', filter.warehouseId);
  if (filter.fromDate) params.set('fromDate', filter.fromDate);
  if (filter.toDate) params.set('toDate', filter.toDate);
  if (filter.search?.trim()) params.set('search', filter.search.trim());
  if (filter.limit) params.set('limit', String(filter.limit));
  if (filter.offset !== undefined) params.set('offset', String(filter.offset));
  return params;
}

export async function getDocumentById(
  id: string
): Promise<
  | { ok: true; document: StockDocumentRow; lines: StockDocumentLineRow[] }
  | { ok: false; error: string }
> {
  try {
    const result = await backendJson<{
      document: StockDocumentRow;
      lines: StockDocumentLineRow[];
    }>(`/api/stock-documents/${encodeURIComponent(id)}`);
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Tải chi tiết phiếu kho thất bại.' };
  }
}

export async function deleteDocument(
  id: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requestBackend(`/api/stock-documents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Xóa phiếu kho thất bại.';
    return {
      ok: false,
      error: message === 'Request conflicts with the current database state'
        ? 'Chỉ xóa được phiếu nháp/chờ duyệt chưa ghi sổ và chưa có phát sinh ledger.'
        : message,
    };
  }
}

// ============================================================================
// POST — ghi ledger (THÊM MỚI)
// ============================================================================

async function postOneLine(args: {
  kind: 'IN' | 'OUT' | 'OIL_OUT' | 'TRANSFER';
  productId: string;
  quantity: number;
  unitCost: number;
  warehouseId?: string | null;
  fromWarehouseId?: string | null;
  toWarehouseId?: string | null;
  documentId: string;
  documentLineId: string;
  notes: string;
}): Promise<{ ok: true; ledgerIds: string[] } | { ok: false; error: string }> {
  const idem = `doc:${args.documentId}:${args.documentLineId}`;
  const input: Parameters<typeof postStockMovement>[0] = {
    kind: args.kind,
    productId: args.productId,
    quantity: args.kind === 'IN' ? args.quantity : Math.abs(args.quantity),
    unitCost: args.unitCost,
    documentId: args.documentId,
    documentLineId: args.documentLineId,
    notes: args.notes,
    legacyTransactionId: idem,
    reference: `DOC-${args.documentId.slice(0, 8)}`,
  };

  if (args.kind === 'IN') {
    if (!args.warehouseId) return { ok: false, error: 'IN requires warehouseId' };
    input.warehouseId = args.warehouseId;
  } else if (args.kind === 'OUT') {
    if (!args.warehouseId) return { ok: false, error: 'OUT requires warehouseId' };
    input.warehouseId = args.warehouseId;
  } else {
    if (!args.fromWarehouseId || !args.toWarehouseId) {
      return { ok: false, error: 'TRANSFER requires from + to warehouse' };
    }
    input.fromWarehouseId = args.fromWarehouseId;
    input.toWarehouseId = args.toWarehouseId;
  }

  let ids: string[];
  try {
    ids = await postStockMovement(input);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Stock movement failed' };
  }

  const expected = args.kind === 'TRANSFER' ? 2 : 1;
  if (ids.length !== expected) {
    return { ok: false, error: `RPC trả ${ids.length} dòng (kỳ vọng ${expected})` };
  }
  return { ok: true, ledgerIds: ids };
}

/**
 * Ghi ledger cho document (IN/OUT/TRANSFER) + chuyển workflow status.
 * Phải gọi SAU createDocument().
 */
export async function postDocument(
  documentId: string,
  createdBy?: string
): Promise<
  | { ok: true; ledgerIds: string[]; linesPosted: number }
  | { ok: false; error: string }
> {
  // Load doc + lines
  const docRes = await getDocumentById(documentId);
  if (!docRes.ok) return { ok: false, error: docRes.error };

  const { document: doc, lines } = docRes;

  if (doc.posted_at) {
    return { ok: false, error: 'Phiếu đã được ghi ledger trước đó' };
  }
  if (doc.workflow_status === 'rejected') {
    return { ok: false, error: 'Phiếu đã bị từ chối' };
  }
  if (doc.document_type === 'ADJUSTMENT' || doc.document_type === 'INVENTORY') {
    return {
      ok: false,
      error: `Dùng API inventoryCount cho document_type=${doc.document_type}`,
    };
  }
  if (!['IN', 'OUT', 'OIL_OUT', 'TRANSFER'].includes(doc.document_type)) {
    return { ok: false, error: `document_type không được hỗ trợ: ${doc.document_type}` };
  }

  const docType = doc.document_type as 'IN' | 'OUT' | 'OIL_OUT' | 'TRANSFER';
  const ledgerIds: string[] = [];
  let linesPosted = 0;

  for (const line of lines) {
    const res = await postOneLine({
      kind: docType,
      productId: line.product_id,
      quantity: Number(line.quantity),
      unitCost: Number(line.unit_cost ?? 0),
      warehouseId: doc.warehouse_id,
      fromWarehouseId: doc.from_warehouse_id,
      toWarehouseId: doc.to_warehouse_id,
      documentId: doc.id,
      documentLineId: line.id,
      notes: `${docType} — ${doc.reference_number} — line ${line.line_no}`,
    });

    if (!res.ok) {
      const progressMessage = linesPosted === 0
        ? 'Không có dòng ledger nào được ghi; không cần rollback.'
        : `Đã ghi ${linesPosted} dòng trước đó — cần rollback thủ công cho doc ${doc.id}.`;
      return {
        ok: false,
        error: `Line ${line.line_no} (${line.product_id}): ${res.error}. ${progressMessage}`,
      };
    }

    ledgerIds.push(...res.ledgerIds);
    linesPosted++;
  }

  // Update workflow
  const statusResult = await updateWorkflowStatus(
    documentId,
    docType === 'IN' ? 'received' : 'transferred',
    createdBy ?? ''
  );
  if (!statusResult.ok) {
    return {
      ok: false,
      error:
        `Đã ghi ${ledgerIds.length} dòng ledger nhưng update doc lỗi: ${statusResult.error}. ` +
        `Cần rollback thủ công cho doc ${doc.id}.`,
    };
  }

  return { ok: true, ledgerIds, linesPosted };
}