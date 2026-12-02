import { getSupabase } from '@/supabase';
import type { WarehouseTransaction, WarehouseTransactionItem } from '@/types/inventory';
import { resolveProductId, resolveWarehouseId } from './resolveIds';
import type { WarehouseMovementKind } from './types';

const MIGRATION_FLAG = 'erp_stock_ledger_migrated_v1';

type LegacyTx = WarehouseTransaction & {
  itemName?: string;
  itemId?: string;
  toLocation?: string;
  fromLocation?: string;
  operator?: string;
};

function isPostedStatus(status: string | undefined): boolean {
  return status === 'approved' || status === 'completed';
}

function movementKind(type: string): WarehouseMovementKind | null {
  switch (type) {
    case 'import':
      return 'IN';
    case 'export':
      return 'OUT';
    case 'transfer':
      return 'TRANSFER';
    case 'oil_export':
      return 'OIL_OUT';
    default:
      return null;
  }
}

function expandLines(tx: LegacyTx): Array<{
  productId: string;
  quantity: number;
  unitCost: number;
  lineId: string;
}> {
  const lines: Array<{
    productId: string;
    quantity: number;
    unitCost: number;
    lineId: string;
  }> = [];

  if (tx.items && tx.items.length > 0) {
    tx.items.forEach((item: WarehouseTransactionItem, idx) => {
      const productId = resolveProductId(
        item.category_id || item.itemName || ''
      );
      if (!productId) return;
      lines.push({
        productId,
        quantity: Number(item.quantity) || 0,
        unitCost: Number(item.price) || 0,
        lineId: item.id || `${tx.id}-line-${idx}`,
      });
    });
    return lines;
  }

  const productId = resolveProductId(
    tx.category_id || tx.itemId || tx.itemName || ''
  );
  const qty = Number(tx.quantity) || 0;
  if (productId && qty > 0) {
    lines.push({
      productId,
      quantity: qty,
      unitCost: Number(tx.price) || 0,
      lineId: `${tx.id}-line-0`,
    });
  }
  return lines;
}

/** One-time migration: localStorage warehouseTransactions → stock_ledger via RPC */
export async function migrateLegacyTransactionsToLedger(): Promise<{
  migrated: number;
  skipped: number;
}> {
  // Legacy localStorage migration is disabled; ERP data must be entered through Supabase forms.
  return { migrated: 0, skipped: 0 };
}

export function resetLegacyMigrationFlag(): void {
  localStorage.removeItem(MIGRATION_FLAG);
}
