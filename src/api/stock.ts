import { mapTransactionTypeToKind } from '@/core/stock-ledger/postingApi';
import { resolveProductId } from '@/core/stock-ledger/resolveIds';
import type { WarehouseMovementKind } from '@/core/stock-ledger/types';
import type { WarehouseTransaction } from '@/types/inventory';
import type { StockLedgerRow } from '@/core/stock-ledger/types';
import { createDocument, getDocumentById, postDocument } from '@/api/stockDocument';
import {
  getMovements,
  getOnHand,
  getOnHandByProduct,
  getValuation,
  type MovementFilter,
} from '@/core/inventory-engine';

export type StockDocumentInput = WarehouseTransaction & {
  itemName?: string;
  itemId?: string;
  toLocation?: string;
  fromLocation?: string;
  operator?: string;
  warehouseIdIsLedgerKey?: boolean;
};

export async function postStockDocument(
  document: StockDocumentInput
): Promise<
  | { ok: true; documentId: string }
  | { ok: false; documentId: string; error: string; ledgerPosted: boolean }
> {
  const documentId =
    document.id || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const status = document.status || 'approved';
  const shouldPost = status === 'approved' || status === 'completed';

  if (!shouldPost) {
    return {
      ok: false,
      documentId,
      error: `Không ghi sổ vì trạng thái phiếu là "${status}".`,
      ledgerPosted: false,
    };
  }

  const kind = mapTransactionTypeToKind(document.type);
  if (!kind) {
    return {
      ok: false,
      documentId,
      error: `Không hỗ trợ loại phiếu "${document.type}".`,
      ledgerPosted: false,
    };
  }
  const rawItems: NonNullable<StockDocumentInput['items']> = document.items?.length
    ? document.items
    : [{
        id: `${documentId}-line-1`,
        category_id: document.category_id,
        itemId: document.itemId,
        itemName: document.category_id || document.itemId || document.itemName || '',
        quantity: document.quantity ?? 0,
        price: document.price ?? 0,
        unit: document.unit ?? '',
        totalValue: document.totalValue,
      }];
  const lines = rawItems
    .map((item, index) => ({
      lineNo: index + 1,
      productId: resolveProductId(item.category_id || item.itemId || item.itemName || ''),
      quantity: Number(item.quantity) || 0,
      unit: item.unit || undefined,
      unitCost: Number(item.price) || 0,
      totalValue: Number(item.totalValue) || Number(item.quantity) * (Number(item.price) || 0),
    }))
    .filter((line) => line.productId && line.quantity > 0);
  if (lines.length === 0) {
    return {
      ok: false,
      documentId,
      error: 'Phiếu không có dòng hàng hợp lệ để ghi sổ.',
      ledgerPosted: false,
    };
  }

  const typeByKind: Record<WarehouseMovementKind, 'IN' | 'OUT' | 'OIL_OUT' | 'TRANSFER' | null> = {
    IN: 'IN',
    OUT: 'OUT',
    OIL_OUT: 'OIL_OUT',
    TRANSFER: 'TRANSFER',
    ADJUSTMENT: null,
  };
  const documentType = typeByKind[kind];
  if (!documentType) {
    return {
      ok: false,
      documentId,
      error: `Không hỗ trợ ghi phiếu "${document.type}" theo luồng này.`,
      ledgerPosted: false,
    };
  }

  const existing = await getDocumentById(documentId);
  if (!existing.ok) {
    if (!existing.error.toLowerCase().includes('not found')) {
      return { ok: false, documentId, error: existing.error, ledgerPosted: false };
    }

    const created = await createDocument({
      id: documentId,
      documentType,
      referenceNumber: document.referenceNumber || documentId,
      transactionDate: document.transactionDate,
      warehouseId: documentType === 'TRANSFER' ? null : document.warehouse_id,
      fromWarehouseId: document.from_warehouse_id || document.fromLocation,
      toWarehouseId: document.to_warehouse_id || document.toLocation,
      projectId: document.project_id,
      notes: document.notes,
      createdBy: document.created_by || document.operator,
      lines: lines.map((line) => ({
        ...line,
        projectId: document.project_id || undefined,
      })),
    });
    if (!created.ok) {
      return { ok: false, documentId, error: created.error, ledgerPosted: false };
    }
  }

  const posted = await postDocument(documentId, document.created_by || document.operator);
  if (!posted.ok) {
    return { ok: false, documentId, error: posted.error, ledgerPosted: false };
  }
  return { ok: true, documentId };
}

export async function listLedgerMovements(
  filter: MovementFilter = {}
): Promise<StockLedgerRow[]> {
  return getMovements(filter);
}

export async function listOnHandByProduct() {
  return getOnHandByProduct();
}

export async function listOnHand(filters?: { warehouseId?: string; productId?: string }) {
  return getOnHand(filters);
}

export async function getStockValuation(filters?: { warehouseId?: string }) {
  return getValuation(filters);
}

export function movementTypeLabel(type: string): string {
  switch (type) {
    case 'IN':
    case 'TRANSFER_IN':
      return 'Nhập';
    case 'OUT':
      return 'Xuất';
    case 'OIL_OUT':
      return 'Xuất Vật Tư Tiêu Hao';
    case 'TRANSFER_OUT':
      return 'Chuyển (xuất)';
    case 'ADJUSTMENT':
      return 'Điều chỉnh';
    default:
      return type;
  }
}

export function matchesMovementFilter(
  movementType: string,
  filter: string
): boolean {
  if (filter === 'all') return true;
  if (filter === 'import') return movementType === 'IN' || movementType === 'TRANSFER_IN';
  if (filter === 'export') return movementType === 'OUT';
  if (filter === 'oil_export') return movementType === 'OIL_OUT';
  if (filter === 'transfer') {
    return movementType === 'TRANSFER_OUT' || movementType === 'TRANSFER_IN';
  }
  return true;
}

export function ledgerStatsFromMovements(movements: StockLedgerRow[]) {
  return {
    totalLines: movements.length,
    ins: movements.filter(
      (m) => m.movement_type === 'IN' || m.movement_type === 'TRANSFER_IN'
    ).length,
    outs: movements.filter(
      (m) =>
        m.movement_type === 'OUT' ||
        m.movement_type === 'OIL_OUT' ||
        m.movement_type === 'TRANSFER_OUT'
    ).length,
    transfers: movements.filter((m) => m.movement_type.startsWith('TRANSFER')).length,
    oilExports: movements.filter((m) => m.movement_type === 'OIL_OUT').length,
  };
}

export type { WarehouseMovementKind, MovementFilter };