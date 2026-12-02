import { postStockMovement } from '@/api/stockMovement';
import { resolveProductId, resolveWarehouseId } from './resolveIds';
import type { PostWarehouseMovementInput, WarehouseMovementKind } from './types';

export async function postWarehouseMovementToLedger(
  input: PostWarehouseMovementInput
): Promise<boolean> {
  if (input.lines.length === 0) return false;

  let allOk = true;

  for (const line of input.lines) {
    const productId = resolveProductId(line.productId);
    const quantity = input.kind === 'ADJUSTMENT'
      ? line.quantity
      : Math.abs(line.quantity);
    if (!productId || quantity === 0) continue;

    const lineId = line.lineId || productId;
    const movement: Parameters<typeof postStockMovement>[0] = {
      kind: input.kind,
      productId,
      quantity,
      unitCost: line.unitCost ?? 0,
      reference: input.reference,
      legacyTransactionId: `${input.legacyTransactionId}:${lineId}`,
      documentId: input.documentId,
      documentLineId: line.lineId,
      notes: input.notes,
      occurredAt: input.occurredAt || new Date().toISOString(),
    };

    if (input.kind === 'IN') {
      movement.warehouseId = input.warehouseIdIsLedgerKey
        ? input.warehouseId
        : resolveWarehouseId(input.warehouseId || input.toWarehouseId);
    } else if (input.kind === 'OUT' || input.kind === 'OIL_OUT') {
      movement.warehouseId = input.warehouseIdIsLedgerKey
        ? input.warehouseId
        : resolveWarehouseId(input.warehouseId || input.fromWarehouseId);
    } else if (input.kind === 'TRANSFER') {
      movement.fromWarehouseId = resolveWarehouseId(input.fromWarehouseId);
      movement.toWarehouseId = resolveWarehouseId(input.toWarehouseId);
    } else {
      movement.warehouseId = input.warehouseIdIsLedgerKey
        ? input.warehouseId
        : resolveWarehouseId(input.warehouseId || input.toWarehouseId || input.fromWarehouseId);
    }

    try {
      await postStockMovement(movement);
    } catch (error) {
      console.error(
        'Authenticated stock movement failed:',
        error instanceof Error ? error.message : error
      );
      allOk = false;
    }
  }

  return allOk;
}

export function mapTransactionTypeToKind(type: string): WarehouseMovementKind | null {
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