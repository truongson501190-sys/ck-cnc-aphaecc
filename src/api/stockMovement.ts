import { requestBackend } from '@/lib/backendApi';

export type StockMovementKind = 'IN' | 'OUT' | 'OIL_OUT' | 'TRANSFER' | 'ADJUSTMENT';

export interface StockMovementRequest {
  kind: StockMovementKind;
  productId: string;
  quantity: number;
  warehouseId?: string;
  fromWarehouseId?: string;
  toWarehouseId?: string;
  unitCost?: number;
  reference?: string;
  legacyTransactionId?: string;
  documentId?: string;
  documentLineId?: string;
  notes?: string;
  occurredAt?: string;
}

export async function postStockMovement(
  movement: StockMovementRequest
): Promise<string[]> {
  const response = await requestBackend('/api/stock-movements', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(movement),
  });
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== 'object' ||
    !('ledger_entry_ids' in result) ||
    !Array.isArray(result.ledger_entry_ids) ||
    result.ledger_entry_ids.length === 0 ||
    !result.ledger_entry_ids.every((id) => typeof id === 'string')
  ) {
    throw new Error('Backend returned an invalid stock movement response');
  }
  return result.ledger_entry_ids;
}
