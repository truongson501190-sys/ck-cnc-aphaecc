import { format } from 'date-fns';
import type {
  ExtendedPlanEntry,
  MachineDowntime,
  ScheduleConflict,
  CalendarDowntime,
} from './types';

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
  if (aStart === aEnd && bStart === bEnd) return aStart === bStart;
  return aStart < bEnd && aEnd > bStart;
}

export function getScheduleConflicts(entries: ExtendedPlanEntry[]): ScheduleConflict[] {
  const today = getTodayStr();

  // Ngày Start/Finish là DEADLINE dự án — ĐƯỢC PHÉP trùng nhau.
  // Chỉ xét trùng lịch trên khoảng máy THỰC SỰ chạy: actualStart → (actualFinish || hôm nay).
  // Job chưa có actualStart (chưa chạy) coi như chưa chiếm máy → bỏ qua, không tính trùng.
  // Job đang HOLD KHÔNG chiếm máy → bỏ qua hoàn toàn khi kiểm tra trùng lịch.
  const occupancies = entries
    .filter(
      (entry) =>
        entry.status !== 'hold' &&
        entry.status !== 'completed' &&
        entry.progress < 100 &&
        entry.machine &&
        entry.actualStart
    )
    .map((entry) => ({
      entry,
      start: entry.actualStart as string,
      end: entry.actualFinish || today,
    }))
    .filter((item) => item.start <= item.end);

  const conflicts: ScheduleConflict[] = [];
  for (let i = 0; i < occupancies.length; i += 1) {
    const first = occupancies[i];
    for (let j = i + 1; j < occupancies.length; j += 1) {
      const second = occupancies[j];
      if (
        first.entry.machine === second.entry.machine &&
        rangesOverlap(first.start, first.end, second.start, second.end)
      ) {
        conflicts.push({
          key: [first.entry.id, second.entry.id].sort().join(':'),
          first: first.entry,
          second: second.entry,
          overlapStart: first.start > second.start ? first.start : second.start,
          overlapEnd: first.end < second.end ? first.end : second.end,
        });
      }
    }
  }
  return conflicts;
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
  return downtime.find(
    (item) =>
      item.machine === machine &&
      rangesOverlap(startDate, finishDate, item.startDate, item.endDate)
  );
}

export function isMachineUnavailable(
  machine: string,
  date: string,
  downtime: CalendarDowntime[]
): boolean {
  return downtime.some(
    (item) =>
      item.machine === machine &&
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
