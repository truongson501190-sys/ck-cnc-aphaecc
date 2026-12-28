import { format } from 'date-fns';
import type {
  ExtendedPlanEntry,
  MachineDowntime,
  ScheduleConflict,
  CalendarDowntime,
} from './types';

export function getProductionPlanImportKey(
  entry: ExtendedPlanEntry
): string {
  const normalized = (value: string) => (value || '').trim().toLowerCase();
  return `${normalized(entry.jobNo)}|${normalized(entry.drawingNo)}|${entry.operationNo ?? 1}`;
}

/**
 * Bỏ tiền tố "Máy " khỏi tên máy để thông báo không bị lặp ("Máy Máy CNC FB160HC"
 * → "Máy CNC FB160HC"). Dùng khi ghép vào câu đã có sẵn chữ "Máy/máy".
 */
export function machineLabel(machine: string): string {
  return (machine || '').replace(/^Máy\s+/i, '');
}

/**
 * Hai khoảng ngày có THỰC SỰ chồng lấn không.
 * - Chạm ngày biên (A.end === B.start) KHÔNG tính là trùng: chuỗi Job nối đuôi nhau trên
 *   cùng máy thường chạm biên do làm tròn ngày công (ceil) hoặc gối đầu nửa ngày.
 * - Ngoại lệ: cả hai đều gói trong đúng 1 ngày và trùng đúng ngày đó → cùng chiếm trọn
 *   1 ngày máy, bất khả thi thực tế → vẫn tính là trùng.
 */
export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd || aStart > aEnd || bStart > bEnd) return false;
  if (aStart === aEnd && bStart === bEnd) return aStart === bStart;
  return aStart < bEnd && aEnd > bStart;
}

export function getScheduleConflicts(entries: ExtendedPlanEntry[]): ScheduleConflict[] {
  const today = getTodayStr();
  const machineKey = (machine: string) => (machine || '').trim().toLowerCase();

  const maxStr = (a: string, b: string): string => (a > b ? a : b);
  const minStr = (a: string, b: string): string => (a < b ? a : b);

  const occupancies = entries
    .filter(
      (entry): entry is ExtendedPlanEntry & { actualStart: string } =>
        entry.status !== 'hold' && Boolean(entry.machine && entry.actualStart)
    )
    .map((entry) => {
      return {
        entry,
        actualStart: entry.actualStart,
        actualEnd: entry.actualFinish || today,
      };
    });

  const conflicts: ScheduleConflict[] = [];
  for (let i = 0; i < occupancies.length; i += 1) {
    const first = occupancies[i];
    for (let j = i + 1; j < occupancies.length; j += 1) {
      const second = occupancies[j];
      if (first.entry.id === second.entry.id) continue;
      if (machineKey(first.entry.machine) !== machineKey(second.entry.machine)) continue;

      let overlap = false;
      let overlapStart = '';
      let overlapEnd = '';

      if (rangesOverlap(first.actualStart, first.actualEnd, second.actualStart, second.actualEnd)) {
        overlap = true;
        overlapStart = maxStr(first.actualStart, second.actualStart);
        overlapEnd = minStr(first.actualEnd, second.actualEnd);
      }

      if (overlap) {
        conflicts.push({
          key: [first.entry.id, second.entry.id].sort().join(':'),
          first: first.entry,
          second: second.entry,
          overlapStart,
          overlapEnd,
        });
      }
    }
  }
  return conflicts;
}

/**
 * Tìm xung đột lịch của MỘT Job so với danh sách còn lại (tiện cho Form cảnh báo real-time và
 * chặn lưu 1 Job). Trả về xung đột đầu tiên liên quan tới `entry`, hoặc undefined.
 */
export function findScheduleConflictFor(
  entry: ExtendedPlanEntry,
  others: ExtendedPlanEntry[]
): ScheduleConflict | undefined {
  const list = [entry, ...others.filter((item) => item.id !== entry.id)];
  return getScheduleConflicts(list).find(
    (conflict) => conflict.first.id === entry.id || conflict.second.id === entry.id
  );
}

export function normalizePlanQuantities<T extends ExtendedPlanEntry>(entry: T): T {
  const rawQty = Number(entry.qty);
  const qty = Number.isFinite(rawQty) ? Math.max(0, rawQty) : 0;
  const rawCompleted = Number(entry.qtyCompleted);
  // SSOT: qtyCompleted là nguồn gốc. Luôn tôn trọng giá trị đã nhập (kẹp trong [0, qty]),
  // KHÔNG ép bằng qty dù status = 'completed' — tránh nuốt tiến độ lẻ (VD: 0.5 -> 1).
  const qtyCompleted = Math.min(
    qty,
    Number.isFinite(rawCompleted) ? Math.max(0, rawCompleted) : 0
  );
  // Progress chỉ đạt 100% khi thực sự hoàn thành hết (qtyCompleted >= qty).
  // Tránh trường hợp 199/200 bị Math.round thành 100% → tự fix các chỗ đọc
  // `progress >= 100` (KPI, filter, màu timeline, isPlanDelayed) mà không phải sửa từng chỗ.
  const progress =
    qty > 0
      ? qtyCompleted >= qty
        ? 100
        : Math.min(99, Math.round((qtyCompleted / qty) * 100))
      : 0;
  return {
    ...entry,
    qty,
    qtyCompleted,
    remaining: Number((qty - qtyCompleted).toFixed(2)),
    progress,
  };
}

export function findDowntimeConflict(
  machine: string,
  startDate: string,
  finishDate: string,
  downtime: MachineDowntime[],
  status?: ExtendedPlanEntry['status']
): MachineDowntime | undefined {
  // Job đang HOLD không chiếm máy → không xét trùng cả lịch dừng máy.
  if (status === 'hold') return undefined;
  const machineKey = (value: string) => (value || '').trim().toLowerCase();
  const targetKey = machineKey(machine);
  return downtime.find(
    (item) =>
      machineKey(item.machine) === targetKey &&
      rangesOverlap(startDate, finishDate, item.startDate, item.endDate)
  );
}

export function isMachineUnavailable(
  machine: string,
  date: string,
  downtime: CalendarDowntime[]
): boolean {
  const key = (v: string) => (v || '').trim().toLowerCase();
  const targetKey = key(machine);
  return downtime.some(
    (item) =>
      key(item.machine) === targetKey &&
      date >= item.startDate &&
      date <= item.endDate
  );
}

export function getTodayStr(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

export function isPlanDelayed(
  plan: ExtendedPlanEntry,
  todayStr: string
): boolean {
  if (
    !plan.finishDate ||
    plan.progress >= 100 ||
    plan.status === 'completed' ||
    plan.status === 'hold'
  ) {
    return false;
  }
  return todayStr > plan.finishDate;
}

export function getRunningPlanStatus(
  plan: ExtendedPlanEntry,
  todayStr: string
): 'completed' | 'hold' | 'running' | 'planned' {
  if (plan.status === 'hold') return 'hold';
  if (plan.status === 'completed' || plan.progress >= 100) return 'completed';
  if (plan.actualStart && plan.actualStart > todayStr) return 'planned';
  if (Number(plan.progress) > 0) return 'running';
  // progress=0 không phải đang chạy, ngay cả khi status DB còn là 'running'.
  return 'planned';
}
