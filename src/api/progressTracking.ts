import { requestBackend } from '@/lib/backendApi';
import type { ProgressUpdateEntry } from '@/types/manufacturing';

interface ProgressRecord {
  id: string;
  order_number: string;
  product_code: string;
  product_name: string;
  machine: string | null;
  operator: string | null;
  progress_percent: number;
  status: ProgressUpdateEntry['status'];
  updated_at: string;
  comment: string | null;
}

export async function loadProgressUpdates(): Promise<ProgressUpdateEntry[]> {
  const response = await requestBackend('/api/progress-tracking');
  const rows = await response.json() as ProgressRecord[];
  if (!Array.isArray(rows)) throw new Error('Backend trả về dữ liệu tiến độ không hợp lệ');

  return rows.map((row) => ({
    id: row.id,
    orderNumber: row.order_number || '',
    productCode: row.product_code || '',
    productName: row.product_name || '',
    machine: row.machine || '',
    operator: row.operator || '',
    progressPercent: Number(row.progress_percent) || 0,
    status: row.status || 'on_track',
    updatedAt: row.updated_at || '',
    comment: row.comment || '',
  }));
}

export async function saveProgressUpdate(entry: ProgressUpdateEntry): Promise<void> {
  await requestBackend(`/api/progress-tracking/${encodeURIComponent(entry.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: entry.id,
      order_number: entry.orderNumber,
      product_code: entry.productCode,
      product_name: entry.productName,
      machine: entry.machine,
      operator: entry.operator,
      progress_percent: entry.progressPercent,
      status: entry.status,
      updated_at: entry.updatedAt,
      comment: entry.comment || null,
      raw_data: entry,
    }),
  });
}

export async function deleteProgressUpdate(id: string): Promise<void> {
  await requestBackend(`/api/progress-tracking/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
