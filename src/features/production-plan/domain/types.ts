import type { ProductionPlanEntry } from '@/types/manufacturing';

export interface CalendarDowntime {
  machine: string;
  startDate: string;
  endDate: string;
  note?: string;
}

export type ExtendedPlanEntry = Omit<ProductionPlanEntry, 'status'> & {
  status: ProductionPlanEntry['status'] | 'hold';
  skipSunday?: boolean;
  skipHolidays?: boolean;
  /** Job đã gắn vào chuỗi máy; mở khóa khi lịch hoặc thứ tự được sửa. */
  tailAttached?: boolean;
};

export interface MachineDowntime extends CalendarDowntime {
  id: string;
  note: string;
}

export interface ScheduleConflict {
  key: string;
  first: ExtendedPlanEntry;
  second: ExtendedPlanEntry;
  /** Khoảng ngày THỰC SỰ chồng lấn (để hiện cảnh báo "trùng ngày ..."). */
  overlapStart: string;
  overlapEnd: string;
}
