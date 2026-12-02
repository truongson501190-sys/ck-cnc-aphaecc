import { syncDataToSupabase, loadDataFromSupabase, getSupabase } from '@/supabase';
import { listReportRows, upsertReportRows, type SecuredReportKind } from '@/api/reports';
import type { ProductionReport } from '@/types/production';
import type { MaintenanceReport, PostMaintenanceStatus } from '@/types/maintenance';
import type { QcReport } from '@/types/qc';

export const REPORT_CONFIG = {
  production: {
    storageKey: 'productionReports',
    table: 'production_reports',
  },
  maintenance: {
    storageKey: 'maintenanceReports',
    table: 'maintenance_reports',
  },
  qc: {
    storageKey: 'qcReports',
    table: 'qc_reports',
  },
} as const;

export type ReportKind = keyof typeof REPORT_CONFIG;

type ReportByKind = {
  production: ProductionReport;
  maintenance: MaintenanceReport;
  qc: QcReport;
};

function readLocal<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapQcFromDb(row: Record<string, unknown>): QcReport {
  return {
    id: String(row.id),
    ngay: String(row.ngay),
    duAn: String(row.du_an),
    banVeSo: String(row.ban_ve_so),
    chiTietSo: String(row.chi_tiet_so),
    tenChiTiet: String(row.ten_chi_tiet),
    inspectedQuantity: Number(row.inspected_quantity) || 1,
    result: row.result === 'NG' ? 'NG' : 'OK',
    inspector: String(row.inspector || ''),
    notes: String(row.notes || ''),
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

function mapQcToDb(report: QcReport): Record<string, unknown> {
  return {
    id: report.id,
    ngay: report.ngay,
    du_an: report.duAn,
    ban_ve_so: report.banVeSo,
    chi_tiet_so: report.chiTietSo,
    ten_chi_tiet: report.tenChiTiet,
    inspected_quantity: report.inspectedQuantity,
    result: report.result,
    inspector: report.inspector,
    notes: report.notes || null,
    status: 'approved',
  };
}

function mapMaintenanceToDb(report: MaintenanceReport): Record<string, unknown> {
  return {
    id: report.id,
    ngay: report.ngay,
    machine_name: report.machineName,
    equipment_code: report.equipmentCode,
    technician: report.technician,
    job_content: report.jobContent,
    reason: report.reason,
    corrective_action: report.correctiveAction,
    replacement_parts: report.replacementParts,
    completion_time: report.completionTime,
    post_maintenance_status: report.postMaintenanceStatus,
    next_maintenance_schedule: report.nextMaintenanceSchedule || null,
    notes_attachments: report.notesAttachments,
  };
}

function mapMaintenanceFromDb(row: Record<string, unknown>): MaintenanceReport {
  const postMaintenanceStatus: PostMaintenanceStatus =
    row.post_maintenance_status === 'other' ? 'other' : 'normal';

  return {
    id: String(row.id),
    ngay: String(row.ngay),
    machineName: String(row.machine_name),
    equipmentCode: String(row.equipment_code),
    technician: String(row.technician),
    jobContent: String(row.job_content),
    reason: String(row.reason),
    correctiveAction: String(row.corrective_action),
    replacementParts: String(row.replacement_parts),
    completionTime: String(row.completion_time),
    postMaintenanceStatus,
    nextMaintenanceSchedule: String(row.next_maintenance_schedule),
    notesAttachments: String(row.notes_attachments),
    createdAt: String(row.created_at),
  };
}

/** Gộp local + cloud theo id, giữ bản có createdAt mới hơn. */
function mergeById<T extends { id: string; createdAt?: string }>(local: T[], cloud: T[]): T[] {
  const map = new Map<string, T>();
  for (const row of cloud) map.set(row.id, row);
  for (const row of local) {
    const existing = map.get(row.id);
    if (!existing) {
      map.set(row.id, row);
      continue;
    }
    const localTs = new Date(row.createdAt || 0).getTime();
    const cloudTs = new Date(existing.createdAt || 0).getTime();
    map.set(row.id, localTs >= cloudTs ? row : existing);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );
}

/** Đọc localStorage trước, sau đó merge từ Supabase nếu có kết nối. */
export async function loadReports<K extends ReportKind>(kind: K): Promise<ReportByKind[K][]> {
  const { storageKey, table } = REPORT_CONFIG[kind];
  const local = readLocal<ReportByKind[K]>(storageKey);

  if (!navigator.onLine) {
    return local;
  }

  if (kind === 'qc' || kind === 'maintenance') {
    const cloud = await listReportRows(kind as SecuredReportKind);
    if (cloud.length === 0) return local;
    if (kind === 'qc') return cloud.map(mapQcFromDb) as ReportByKind[K][];
    return cloud.map(mapMaintenanceFromDb) as ReportByKind[K][];
  }

  if (!getSupabase()) return local;

  try {
    const cloud = await loadDataFromSupabase(table);
    if (cloud && Array.isArray(cloud) && cloud.length > 0) {
      return mergeById(local, cloud as unknown as ReportByKind[K][]);
    }
  } catch (e) {
    console.warn(`[reportsStorage] Cloud load failed for ${kind}:`, e);
  }

  return local;
}

/** Ghi localStorage và đẩy lên Supabase (best-effort). */
export async function saveReports<K extends ReportKind>(
  kind: K,
  reports: ReportByKind[K][]
): Promise<void> {
  const { table } = REPORT_CONFIG[kind];
  if (!navigator.onLine) return;

  if (kind === 'qc') {
    await upsertReportRows('qc', (reports as unknown as QcReport[]).map(mapQcToDb));
    return;
  }
  if (kind === 'maintenance') {
    await upsertReportRows(
      'maintenance',
      (reports as unknown as MaintenanceReport[]).map(mapMaintenanceToDb)
    );
    return;
  }

  if (!getSupabase()) return;

  try {
    await syncDataToSupabase(table, reports as unknown as Record<string, unknown>[]);
  } catch (e) {
    console.warn(`[reportsStorage] Cloud sync failed for ${kind}:`, e);
  }
}

export async function saveReport<K extends 'maintenance' | 'qc'>(
  kind: K,
  report: ReportByKind[K]
): Promise<void> {
  if (!navigator.onLine) {
    throw new Error('Không có kết nối mạng để lưu báo cáo');
  }
  if (kind === 'qc') {
    await upsertReportRows('qc', [mapQcToDb(report as QcReport)]);
    return;
  }
  await upsertReportRows(
    'maintenance',
    [mapMaintenanceToDb(report as MaintenanceReport)]
  );
}

/** Đồng bộ một báo cáo mới/cập nhật (upsert theo id). */
export async function persistReport<K extends ReportKind>(
  kind: K,
  reports: ReportByKind[K][]
): Promise<void> {
  await saveReports(kind, reports);
}
