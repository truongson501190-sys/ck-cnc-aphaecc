import { getSupabase } from '@/supabase';
import type { ExtendedPlanEntry, MachineDowntime } from '@/features/production-plan/domain/types';

function planToDb(entry: ExtendedPlanEntry) {
  return {
    id: entry.id,
    plan_date: entry.startDate || null,
    machine: entry.machine || null,
    category: entry.project || null,
    part_no: entry.drawingNo || entry.jobNo || null,
    part_name: entry.description || null,
    shift_key: entry.shift || null,
    setup_hours: entry.setupHours || 0,
    planned_qty: Number(entry.qty) || 0,
    actual_qty: Number(entry.qtyCompleted) || 0,
    auto_progress: entry.autoProgress === true,
    status: entry.status || 'planned',
    operation_no: entry.operationNo ?? 1,
    sort_order: entry.sortOrder ?? null,
    hold_start_date: entry.holdStartDate ?? null,
    notes: entry.note || null,
    raw_data: entry,
  };
}

function rowToPlan(row: any): ExtendedPlanEntry | null {
  const raw = row?.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {};
  if (!raw.id && !row.id) return null;

  return {
    ...raw,
    id: raw.id || row.id,
    jobNo: raw.jobNo || row.part_no || '',
    project: raw.project || row.category || '',
    machine: raw.machine || row.machine || '',
    drawingNo: raw.drawingNo || row.part_no || '',
    description: raw.description || row.part_name || '',
    startDate: raw.startDate || row.plan_date || '',
    finishDate: raw.finishDate || '',
    actualStart: raw.actualStart ?? row.actual_start ?? '',
    actualFinish: raw.actualFinish ?? row.actual_finish ?? '',
    manualActualStart: raw.manualActualStart === true,
    manualActualFinish: raw.manualActualFinish === true,
    qty: Number(raw.qty ?? row.planned_qty ?? 0),
    qtyCompleted: Number(raw.qtyCompleted ?? row.actual_qty ?? 0),
    remaining: Number(raw.remaining ?? (Number(raw.qty ?? row.planned_qty ?? 0) - Number(raw.qtyCompleted ?? row.actual_qty ?? 0))),
    hours: Number(raw.hours ?? 0),
    totalHours: Number(raw.totalHours ?? 0),
    setupHours: Number(raw.setupHours ?? row.setup_hours ?? 0),
    shift: raw.shift || row.shift_key || '',
    days: Number(raw.days ?? 0),
    progress: Number(raw.progress ?? 0),
    autoProgress: Boolean(raw.autoProgress ?? row.auto_progress ?? false),
    operationNo: Number(raw.operationNo ?? row.operation_no ?? 1),
    sortOrder: raw.sortOrder ?? row.sort_order ?? null,
    holdStartDate: raw.holdStartDate ?? row.hold_start_date ?? null,
    holdStartAt: raw.holdStartAt ?? null,
    holdReason: raw.holdReason ?? null,
    holdType: raw.holdType ?? null,
    status: raw.status || row.status || 'planned',
    note: raw.note || row.notes || '',
  };
}

export interface ProductionPlanSnapshot {
  entries: ExtendedPlanEntry[];
  revision: number;
}

export async function loadProductionPlans(): Promise<ProductionPlanSnapshot> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase chưa được cấu hình');

  const { data, error } = await client.rpc('load_production_plan_snapshot');
  if (error) throw error;
  const snapshot = data as { revision?: number | string; plans?: any[] } | null;
  if (!snapshot || !Array.isArray(snapshot.plans)) {
    throw new Error('Supabase trả về snapshot kế hoạch không hợp lệ');
  }

  return {
    entries: snapshot.plans
      .map((row: any) => rowToPlan(row))
      .filter((item: ExtendedPlanEntry | null): item is ExtendedPlanEntry => item !== null),
    revision: Number(snapshot.revision) || 0,
  };
}

export async function saveProductionPlans(
  entries: ExtendedPlanEntry[],
  expectedRevision: number,
): Promise<number> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase chưa được cấu hình');

  const payload = entries.map(planToDb);
  const { data, error } = await client.rpc('save_production_plan_snapshot', {
    p_expected_revision: expectedRevision,
    p_entries: payload,
  });
  if (error) throw error;
  const revision = Number(data);
  if (!Number.isFinite(revision)) throw new Error('Supabase trả về revision kế hoạch không hợp lệ');
  return revision;
}

export async function loadMachineDowntime(): Promise<MachineDowntime[]> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase chưa được cấu hình');

  const { data, error } = await client
    .from('machine_downtime')
    .select('*')
    .order('from_date', { ascending: true });
  if (error) throw error;

  return (data || []).map((row: any) => ({
    id: row.id,
    machine: row.machine || '',
    startDate: row.from_date || '',
    endDate: row.to_date || '',
    note: row.reason || '',
  }));
}

export async function saveMachineDowntimeRows(entries: MachineDowntime[]): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase chưa được cấu hình');

  const { data: existing, error: loadError } = await client
    .from('machine_downtime')
    .select('id');
  if (loadError) throw loadError;

  const payload = entries.map((entry) => ({
    id: entry.id,
    machine: entry.machine,
    from_date: entry.startDate,
    to_date: entry.endDate,
    reason: entry.note,
  }));

  if (payload.length > 0) {
    const { error } = await client
      .from('machine_downtime')
      .upsert(payload, { onConflict: 'id', ignoreDuplicates: false });
    if (error) throw error;
  }

  const kept = new Set(entries.map((entry) => entry.id));
  const removed = (existing || []).map((row: any) => row.id).filter((id: string) => !kept.has(id));
  if (removed.length > 0) {
    const { error } = await client
      .from('machine_downtime')
      .delete()
      .in('id', removed);
    if (error) throw error;
  }
}

export interface ProductionPlanHoliday {
  date: string;
  label: string;
}

export async function loadProductionPlanHolidays(): Promise<ProductionPlanHoliday[]> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase chưa được cấu hình');

  const { data, error } = await client
    .from('production_plan_holidays')
    .select('holiday_date, label')
    .order('holiday_date', { ascending: true });
  if (error) throw error;

  return (data || []).map((row: { holiday_date: string; label: string | null }) => ({
    date: row.holiday_date,
    label: row.label || '',
  }));
}

export async function saveProductionPlanHolidays(
  holidays: ProductionPlanHoliday[]
): Promise<void> {
  const client = getSupabase();
  if (!client) throw new Error('Supabase chưa được cấu hình');

  const { data: existing, error: loadError } = await client
    .from('production_plan_holidays')
    .select('holiday_date');
  if (loadError) throw loadError;

  if (holidays.length > 0) {
    const { error } = await client
      .from('production_plan_holidays')
      .upsert(
        holidays.map((holiday) => ({
          holiday_date: holiday.date,
          label: holiday.label,
          updated_at: new Date().toISOString(),
        })),
        { onConflict: 'holiday_date' }
      );
    if (error) throw error;
  }

  const kept = new Set(holidays.map((holiday) => holiday.date));
  const removed = (existing || [])
    .map((row: { holiday_date: string }) => row.holiday_date)
    .filter((date: string) => !kept.has(date));
  if (removed.length > 0) {
    const { error } = await client
      .from('production_plan_holidays')
      .delete()
      .in('holiday_date', removed);
    if (error) throw error;
  }
}
