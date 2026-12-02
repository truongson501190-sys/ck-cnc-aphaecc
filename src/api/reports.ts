import { requestBackend } from '@/lib/backendApi';

export type SecuredReportKind = 'maintenance' | 'qc';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function listReportRows(
  kind: SecuredReportKind
): Promise<Record<string, unknown>[]> {
  const response = await requestBackend(`/api/reports/${kind}`);
  const result: unknown = await response.json();
  if (!Array.isArray(result) || !result.every(isRecord)) {
    throw new Error('Backend returned invalid report data');
  }
  return result;
}

export async function upsertReportRows<T extends object>(
  kind: SecuredReportKind,
  records: readonly T[]
): Promise<void> {
  if (records.length === 0) return;
  await requestBackend(`/api/reports/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(records),
  });
}

export async function deleteReport(
  kind: SecuredReportKind,
  reportId: string
): Promise<void> {
  await requestBackend(`/api/reports/${kind}/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
  });
}
