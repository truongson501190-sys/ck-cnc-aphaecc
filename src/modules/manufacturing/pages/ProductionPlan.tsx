import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  addDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  isValid,
  parseISO,
  startOfMonth,
} from 'date-fns';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import DialogHomeButton from '@/components/DialogHomeButton';
import { Card, CardContent } from '@/components/ui/card';
import { DateInput } from '@/components/ui/DateInput';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import type { ProductionPlanEntry } from '@/types/manufacturing';

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Cpu,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Link2,
  LayoutList,
  Plus,
  RotateCcw,
  Settings,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  buildLocalId,
} from '@/lib/localStorage';
import {
  loadMachineDowntime,
  loadProductionPlanHolidays,
  loadProductionPlans,
  saveMachineDowntimeRows,
  saveProductionPlanHolidays,
  saveProductionPlans,
} from '@/api/productionPlan';
import type { ProductionPlanHoliday } from '@/api/productionPlan';
import { usePermission } from '@/hooks/usePermission';
import type {
  CalendarDowntime,
  ExtendedPlanEntry,
  MachineDowntime,
} from '@/features/production-plan/domain/types';
import {
  cascadeActualDatesForMachineOrder,
  cascadeActualScheduleDates,
  cascadeAutoProgressActualDates,
  countWorkingDays,
  findPreviousActiveActualFinish,
  getActualDurationCalendarDays,
  getOrderedMachineJobs,
  getTailAttachState,
  isActualChainLinked,
  isWorkingDay,
  mergeActualCascadePreview,
} from '@/features/production-plan/domain/actualSchedule';
import {
  findDowntimeConflict,
  findScheduleConflictFor,
  getScheduleConflicts,
  getTodayStr,
  isMachineUnavailable,
  isPlanDelayed,
  machineLabel,
  normalizePlanQuantities,
  rangesOverlap,
  getProductionPlanImportKey,
} from '@/features/production-plan/domain/planConflict';
import { parseExcelDate, parseExcelNumber } from '@/features/production-plan/utils/excelParser';
import {
  CATEGORY_LABELS as FEATURE_CATEGORY_LABELS,
  MACHINE_CATALOG as FEATURE_MACHINE_CATALOG,
  SHIFT_OPTIONS as FEATURE_SHIFT_OPTIONS,
  SHIFT_TO_RULE as FEATURE_SHIFT_TO_RULE,
  getEffectiveHoursPerDay as featureGetEffectiveHoursPerDay,
  getMachineCategory as featureGetMachineCategory,
  mergeMachineCatalogSources,
  normalizeLookupKey as normalizeMachineKey,
  normalizeMachineName as featureNormalizeMachineName,
  normalizeShiftValue as featureNormalizeShiftValue,
} from '@/features/production-plan/domain/machineCatalog';
import type { MachineMasterItem } from '@/features/production-plan/domain/machineCatalog';
import { useMachineCatalog } from '@/features/production-plan/hooks/useMachineCatalog';
import { useProjectCatalog } from '@/features/production-plan/hooks/useProjectCatalog';
import { SuggestInput } from '@/features/production-plan/components/SuggestInput';
import { MachineCombobox } from '@/features/production-plan/components/MachineCombobox';

// ============================================================================
// A. CALENDAR / CAPACITY MODULE (hợp nhất từ file mới)
// ============================================================================

export type ShiftKey = 'shift1' | 'shift2';

export interface ShiftWorkRule {
  enabled: boolean;
  regularHours: number;
  overtimeHours: number;
}

export interface MachineWeekdayRule {
  enabled: boolean;
  shifts: Record<ShiftKey, ShiftWorkRule>;
}

export interface MachineWeeklyCalendar {
  machine: string;
  weekdays: Record<number, MachineWeekdayRule>; // 0=CN .. 6=T7
  updatedAt: string;
}

export interface MachineCalendarDateOverride {
  date: string;
  machine: string; // '*' = toàn bộ máy
  enabled: boolean;
  note?: string;
  shifts?: Partial<Record<ShiftKey, Partial<ShiftWorkRule>>>;
}

export interface DailyShiftCapacity {
  shift: ShiftKey;
  enabled: boolean;
  regularHours: number;
  overtimeHours: number;
  productionHours: number;
}

export interface DailyMachineCapacity {
  date: string;
  shifts: DailyShiftCapacity[];
  totalHours: number;
  isDowntime: boolean;
  note?: string;
}

const DEFAULT_SHIFT: ShiftWorkRule = {
  enabled: true,
  regularHours: 8,
  overtimeHours: 0,
};

function clampNonNegative(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

/**
 * Giờ sản xuất hiệu dụng của một ca.
 * - 0.5h chuẩn bị đầu ca + báo cáo cuối ca.
 * - Ca ≥ 10h có thêm 0.5h nghỉ trưa.
 * - Có OT thì thêm 0.5h ăn cơm.
 * Kết quả khớp với SHIFT_OPTIONS: 8→7.5, 10→9, 12→11; ×2 ca: 15/18/22.
 */
export function getShiftProductionHours(rule: ShiftWorkRule): number {
  const regular = clampNonNegative(rule.regularHours);
  const overtime = clampNonNegative(rule.overtimeHours);
  if (regular + overtime <= 0) return 0;

  const regularBreak = regular > 8 ? 1.0 : 0.5;
  const overtimeMealBreak = overtime > 0 ? 0.5 : 0;
  return Math.max(0, regular + overtime - regularBreak - overtimeMealBreak);
}

function mergeShiftRule(base: ShiftWorkRule, patch?: Partial<ShiftWorkRule>): ShiftWorkRule {
  return {
    enabled: patch?.enabled ?? base.enabled,
    regularHours: clampNonNegative(patch?.regularHours, base.regularHours),
    overtimeHours: clampNonNegative(patch?.overtimeHours, base.overtimeHours),
  };
}

export function createDefaultMachineCalendar(machine: string): MachineWeeklyCalendar {
  const weekdays = {} as Record<number, MachineWeekdayRule>;
  for (let d = 0; d < 7; d++) {
    weekdays[d] = {
      enabled: d !== 0,
      shifts: {
        shift1: { ...DEFAULT_SHIFT },
        shift2: { ...DEFAULT_SHIFT },
      },
    };
  }
  return { machine, weekdays, updatedAt: new Date().toISOString() };
}

export function getMachineDayCapacity(args: {
  machine: string;
  date: string;
  calendar?: MachineWeeklyCalendar;
  overrides?: MachineCalendarDateOverride[];
  downtime?: CalendarDowntime[];
  holidays?: readonly string[];
}): DailyMachineCapacity {
  const { machine, date, calendar, overrides = [], downtime = [], holidays = [] } = args;

  if (holidays.includes(date)) {
    return {
      date,
      shifts: [],
      totalHours: 0,
      isDowntime: false,
      note: 'Ngày nghỉ lễ',
    };
  }
  const machineKey = (v: string) => (v || '').trim().toLowerCase();
  const targetMachineKey = machineKey(machine);
  const isDowntime = downtime.some(
    (item) =>
      machineKey(item.machine) === targetMachineKey &&
      date >= item.startDate &&
      date <= item.endDate
  );
  if (isDowntime) {
    return {
      date,
      shifts: [],
      totalHours: 0,
      isDowntime: true,
      note: 'Máy đang bảo trì/ngừng máy',
    };
  }

  const parsed = parseISO(date);
  if (!isValid(parsed)) {
    return { date, shifts: [], totalHours: 0, isDowntime: false, note: 'Ngày không hợp lệ' };
  }
  const weekday = parsed.getDay();
  const weeklyRule =
    calendar?.weekdays?.[weekday] ?? createDefaultMachineCalendar(machine).weekdays[weekday];

  const override = overrides.find(
    (item) => item.date === date && (item.machine === machine || item.machine === '*')
  );

  if (override && !override.enabled) {
    return {
      date,
      shifts: [],
      totalHours: 0,
      isDowntime: false,
      note: override.note || 'Ngày nghỉ',
    };
  }

  const shifts: DailyShiftCapacity[] = (['shift1', 'shift2'] as ShiftKey[]).map((key) => {
    const base = weeklyRule.shifts[key] ?? DEFAULT_SHIFT;
    const merged = mergeShiftRule(base, override?.shifts?.[key]);
    const enabled =
      override?.shifts?.[key]?.enabled !== undefined
        ? Boolean(override.shifts[key]?.enabled)
        : Boolean(weeklyRule.enabled && merged.enabled);
    return {
      shift: key,
      enabled,
      regularHours: merged.regularHours,
      overtimeHours: merged.overtimeHours,
      productionHours: enabled ? getShiftProductionHours(merged) : 0,
    };
  });

  return {
    date,
    shifts,
    totalHours: shifts.reduce((sum, s) => sum + s.productionHours, 0),
    isDowntime: false,
    note: override?.note,
  };
}

export function getMachineCapacityInRange(args: {
  machine: string;
  startDate: string;
  endDate: string;
  calendar?: MachineWeeklyCalendar;
  overrides?: MachineCalendarDateOverride[];
  downtime?: CalendarDowntime[];
  holidays?: readonly string[];
}): number {
  const { machine, startDate, endDate, calendar, overrides, downtime, holidays } = args;
  if (!startDate || !endDate || startDate > endDate) return 0;

  let total = 0;
  const cursor = parseISO(startDate);
  const end = parseISO(endDate);
  if (!isValid(cursor) || !isValid(end)) return 0;

  while (cursor <= end) {
    const date = format(cursor, 'yyyy-MM-dd');
    total += getMachineDayCapacity({ machine, date, calendar, overrides, downtime, holidays }).totalHours;
    cursor.setDate(cursor.getDate() + 1);
  }
  return Number(total.toFixed(2));
}

/**
 * Đếm số ngày làm việc thực tế trong khoảng [startDate, endDate].
 * Dùng getMachineDayCapacity để bỏ qua Chủ nhật (theo calendar), ngày nghỉ/override và downtime.
 */
export function countWorkingDaysInRange(args: {
  machine: string;
  startDate: string;
  endDate: string;
  calendar?: MachineWeeklyCalendar;
  overrides?: MachineCalendarDateOverride[];
  downtime?: CalendarDowntime[];
  holidays?: readonly string[];
}): number {
  const { machine, startDate, endDate, calendar, overrides, downtime, holidays } = args;
  if (!startDate || !endDate || startDate > endDate) return 0;

  const cursor = parseISO(startDate);
  const end = parseISO(endDate);
  if (!isValid(cursor) || !isValid(end)) return 0;

  let count = 0;
  while (cursor <= end) {
    const date = format(cursor, 'yyyy-MM-dd');
    if (getMachineDayCapacity({ machine, date, calendar, overrides, downtime, holidays }).totalHours > 0) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export function calculateFinishByMachineCalendar(args: {
  machine: string;
  startDate: string;
  requiredHours: number;
  calendar?: MachineWeeklyCalendar;
  overrides?: MachineCalendarDateOverride[];
  downtime?: CalendarDowntime[];
  holidays?: readonly string[];
  maxDays?: number;
}): { finishDate: string; daysUsed: number; remainingHours: number } {
  const { machine, startDate, calendar, overrides, downtime, holidays, maxDays = 3660 } = args;
  let remainingHours = clampNonNegative(args.requiredHours);

  if (!startDate) {
    return { finishDate: '', daysUsed: 0, remainingHours };
  }

  if (remainingHours <= 0) {
    // Không có giờ cần chạy: vẫn trả về ngày làm việc đầu tiên >= startDate
    // (bỏ qua Chủ nhật / downtime / ngày nghỉ theo override) để finishDate luôn hợp lệ.
    const zeroCursor = parseISO(startDate);
    if (isValid(zeroCursor)) {
      for (let index = 0; index < maxDays; index += 1) {
        const d = format(zeroCursor, 'yyyy-MM-dd');
        if (
          getMachineDayCapacity({ machine, date: d, calendar, overrides, downtime, holidays }).totalHours > 0
        ) {
          return { finishDate: d, daysUsed: 0, remainingHours };
        }
        zeroCursor.setDate(zeroCursor.getDate() + 1);
      }
    }
    return { finishDate: startDate, daysUsed: 0, remainingHours };
  }

  const cursor = parseISO(startDate);
  if (!isValid(cursor)) {
    return { finishDate: '', daysUsed: 0, remainingHours };
  }

  let daysUsed = 0;
  let lastDate = startDate;

  for (let index = 0; index < maxDays; index += 1) {
    const date = format(cursor, 'yyyy-MM-dd');
    const daily = getMachineDayCapacity({ machine, date, calendar, overrides, downtime, holidays });

    if (daily.totalHours > 0) {
      daysUsed += 1;
      lastDate = date;
      for (const shift of daily.shifts) {
        if (!shift.enabled || shift.productionHours <= 0) continue;
        remainingHours -= Math.min(remainingHours, shift.productionHours);
        if (remainingHours <= 0.000001) {
          return { finishDate: date, daysUsed, remainingHours: 0 };
        }
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  // Không đủ quỹ giờ trong maxDays — trả về ngày cuối cùng đã xét.
  return { finishDate: lastDate, daysUsed, remainingHours };
}

// ============================================================================
// B. MASTER DATA: 34 MÁY + 6 CHẾ ĐỘ CA
// ============================================================================

export type MachineCategory = 'large' | 'small' | 'portable' | 'other';

// Danh mục máy đã chuyển lên DB (bảng machines) — nạp qua hook useMachineCatalog.
// FEATURE_MACHINE_CATALOG chỉ còn dùng làm fallback khi DB chưa sẵn sàng.

export interface ShiftOption {
  value: string;
  shortLabel: string;
  label: string;
  effectiveHours: number;
}

export const SHIFT_OPTIONS: ShiftOption[] = [
  { value: '8h/1shift', shortLabel: '8h/1ca (7.5h)', label: '8h/ 1shift (7.5h/ngày)', effectiveHours: 7.5 },
  { value: '8h/2shift', shortLabel: '8h/2ca (15h)', label: '8h/ 2shift (15h/ngày)', effectiveHours: 15 },
  { value: '10h/1shift', shortLabel: '10h/1ca (9h)', label: '10h/ 1shift (9h/ngày)', effectiveHours: 9 },
  { value: '10h/2shift', shortLabel: '10h/2ca (18h)', label: '10h/ 2shift (18h/ngày)', effectiveHours: 18 },
  { value: '12h/1shift', shortLabel: '12h/1ca (11h)', label: '12h/ 1shift (11h/ngày)', effectiveHours: 11 },
  { value: '12h/2shift', shortLabel: '12h/2ca (22h)', label: '12h/ 2shift (22h/ngày)', effectiveHours: 22 },
];

interface ShiftRuleShape {
  regularHours: number;
  shiftsPerDay: 1 | 2;
}

const SHIFT_TO_RULE: Record<string, ShiftRuleShape> = {
  '8h/1shift': { regularHours: 8, shiftsPerDay: 1 },
  '8h/2shift': { regularHours: 8, shiftsPerDay: 2 },
  '10h/1shift': { regularHours: 10, shiftsPerDay: 1 },
  '10h/2shift': { regularHours: 10, shiftsPerDay: 2 },
  '12h/1shift': { regularHours: 12, shiftsPerDay: 1 },
  '12h/2shift': { regularHours: 12, shiftsPerDay: 2 },
};

const CATEGORY_LABELS: Record<MachineCategory, string> = {
  large: 'Máy Lớn',
  small: 'Máy Nhỏ',
  portable: 'Máy Di Động',
  other: 'Máy Khác',
};

// ============================================================================
// C. HELPERS
// ============================================================================

/** Calendar tổng hợp từ shift của job — bridge giữa UI (6 ca) và model calendar. */
function buildShiftCalendar(
  machine: string,
  shiftValue: string,
  skipSunday: boolean
): MachineWeeklyCalendar {
  const rule =
    FEATURE_SHIFT_TO_RULE[featureNormalizeShiftValue(shiftValue)] ??
    FEATURE_SHIFT_TO_RULE['10h/2shift'];
  const weekdays = {} as Record<number, MachineWeekdayRule>;
  for (let d = 0; d < 7; d++) {
    const isSunday = d === 0;
    weekdays[d] = {
      enabled: !(skipSunday && isSunday),
      shifts: {
        shift1: { enabled: true, regularHours: rule.regularHours, overtimeHours: 0 },
        shift2: {
          enabled: rule.shiftsPerDay === 2,
          regularHours: rule.regularHours,
          overtimeHours: 0,
        },
      },
    };
  }
  return { machine, weekdays, updatedAt: new Date().toISOString() };
}

const shiftCalendarCache = new Map<string, MachineWeeklyCalendar>();

function getShiftCalendarCached(
  machine: string,
  shiftValue: string,
  skipSunday: boolean
): MachineWeeklyCalendar {
  const normalizedShift = featureNormalizeShiftValue(shiftValue);
  const key = `${machine}|${normalizedShift}|${skipSunday}`;
  let calendar = shiftCalendarCache.get(key);
  if (!calendar) {
    calendar = buildShiftCalendar(machine, normalizedShift, skipSunday);
    shiftCalendarCache.set(key, calendar);
  }
  return calendar;
}

function findFirstAvailableOnOrAfter(
  dateStr: string,
  machine: string,
  shiftValue: string,
  skipSunday: boolean,
  downtime: CalendarDowntime[],
  holidays: readonly string[] = []
): string {
  if (!dateStr) return dateStr;
  const cursor = parseISO(dateStr);
  if (!isValid(cursor)) return dateStr;
  const calendar = getShiftCalendarCached(machine, shiftValue, skipSunday);
  for (let i = 0; i < 366; i++) {
    const d = format(cursor, 'yyyy-MM-dd');
    if (getMachineDayCapacity({ machine, date: d, calendar, downtime, holidays }).totalHours > 0) {
      return d;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return dateStr;
}

function findFirstAvailableAfter(
  dateStr: string,
  machine: string,
  shiftValue: string,
  skipSunday: boolean,
  downtime: CalendarDowntime[],
  holidays: readonly string[] = []
): string {
  const parsed = parseISO(dateStr);
  if (!isValid(parsed)) return dateStr;
  return findFirstAvailableOnOrAfter(
    format(parsed, 'yyyy-MM-dd'),
    machine,
    shiftValue,
    skipSunday,
    downtime,
    holidays
  );
}

/**
 * Days (số ngày công) = ceil(Total Time / số giờ làm việc hiệu dụng của ca).
 * LUÔN suy dẫn từ totalHours + shift → không bao giờ dùng giá trị cũ/stale trên DB.
 */
function derivePlanDays(totalHours: number, shift: string): number {
  const eff = featureGetEffectiveHoursPerDay(shift || '10h/2shift');
  if (!(eff > 0)) return 0;
  return Math.max(0, Math.ceil((Number(totalHours) || 0) / eff));
}

/**
 * Days HIỂN THỊ = số lẻ 1 chữ số (VD 3.3, 7.8) = totalHours / giờ hiệu dụng ca.
 * CHỈ dùng để HIỂN THỊ trên bảng/dialog. Logic xếp lịch (Act. Finish, cascade, holdDays)
 * vẫn dùng `derivePlanDays` (Math.ceil) để chọn ngày công hợp lệ.
 */
function derivePlanDaysExact(totalHours: number, shift: string): number {
  const eff = featureGetEffectiveHoursPerDay(shift || '10h/2shift');
  if (!(eff > 0)) return 0;
  return Number(((Number(totalHours) || 0) / eff).toFixed(1));
}

/**
 * Trạng thái HIỂN THỊ của một dòng Job (mutually exclusive) — dùng CHUNG cho KPI card,
 * bộ lọc Status và badge/màu nền trên bảng để tổng các card luôn khớp "Tổng Job".
 * Thứ tự ưu tiên: Hoàn thành 100% (nếu không Hold) → Hold (gồm cả Bảo trì/Ngừng máy) →
 * Trễ tiến độ → Đang chạy → Chưa chạy.
 */
export type PlanDisplayStatus =
  | 'hold'
  | 'completed'
  | 'delay'
  | 'running'
  | 'planned';

/**
 * Job có máy đang "Bảo trì / Ngừng máy" không = lịch dừng máy giao với khoảng Actual
 * (Act. Start → Act. Finish). Loại trừ Job đang Hold và Job đã hoàn thành.
 * Nay gộp chung vào nhóm "Tạm dừng / Bảo trì" (Hold) — không còn trạng thái riêng.
 */
function isPlanInMaintenance(
  plan: ExtendedPlanEntry,
  downtime: MachineDowntime[]
): boolean {
  if (plan.status === 'hold') return false;
  if (plan.status === 'completed' || plan.progress >= 100) return false;
  if (!plan.actualStart) return false;
  return Boolean(
    findDowntimeConflict(
      plan.machine,
      plan.actualStart,
      plan.actualFinish || getTodayStr(),
      downtime,
      plan.status
    )
  );
}

export function getPlanDisplayStatus(
  plan: ExtendedPlanEntry,
  todayStr: string,
  downtime: MachineDowntime[]
): PlanDisplayStatus {
  if (plan.status === 'hold') return 'hold';
  if (plan.status === 'completed' || plan.progress >= 100) return 'completed';
  // Bảo trì/Ngừng máy gộp vào Hold.
  if (isPlanInMaintenance(plan, downtime)) return 'hold';
  // Actual Start ở tương lai: đã xếp lịch, chưa bắt đầu chạy.
  if (plan.actualStart && plan.actualStart > todayStr) return 'planned';
  // Progress thực tế là nguồn chính của trạng thái Đang chạy.
  if (isPlanDelayed(plan, todayStr)) return 'delay';
  if (plan.progress > 0) return 'running';
  return 'planned';
}

/**
 * Act. Finish = Act. Start + (Days - 1) ngày làm việc.
 * Tính CẢ ngày Act. Start là ngày 1; bỏ ngày lễ và bỏ Chủ nhật khi skipSunday = true.
 * Days lẻ (VD 2.5) được làm tròn LÊN để đủ ngày công.
 */
function addWorkingDaysFromStart(
  startDate: string,
  days: number,
  skipSunday: boolean,
  machine = '',
  downtime: CalendarDowntime[] = [],
  holidays: readonly string[] = []
): string {
  if (!startDate) return '';
  const parsed = parseISO(startDate);
  if (Number.isNaN(parsed.getTime())) return '';

  const isAvailable = (d: string) =>
    isWorkingDay(d, skipSunday, holidays) &&
    (!machine || !isMachineUnavailable(machine, d, downtime));

  // Chuẩn hóa: nếu startDate rơi vào CN/lễ/downtime → lấy ngày làm việc đầu tiên kế tiếp.
  let startCursor = parsed;
  for (let i = 0; i < 366; i += 1) {
    const d = format(startCursor, 'yyyy-MM-dd');
    if (isAvailable(d)) break;
    startCursor = addDays(startCursor, 1);
  }
  if (!isAvailable(format(startCursor, 'yyyy-MM-dd'))) {
    return '';
  }

  const totalDays = Math.max(1, Math.ceil(Number(days) || 0));
  let cursor = startCursor;
  let remaining = totalDays - 1;
  while (remaining > 0) {
    cursor = addDays(cursor, 1);
    const d = format(cursor, 'yyyy-MM-dd');
    if (!isAvailable(d)) continue;
    remaining -= 1;
  }
  return format(cursor, 'yyyy-MM-dd');
}

function addActualFinishFromWorkdays(
  actualStart: string,
  workdays: number,
  skipSunday: boolean,
  holidays: readonly string[],
  machine = '',
  downtime: readonly { machine: string; startDate: string; endDate: string }[] = []
): string {
  if (!actualStart) return '';
  const start = parseISO(actualStart);
  if (!isValid(start)) return '';
  let remainingDays = Math.max(0, Math.ceil(Number(workdays) || 0));
  if (remainingDays === 0) return actualStart;

  const machineKey = (v: string) => (v || '').trim().toLowerCase();
  const targetKey = machineKey(machine);
  const hasDowntime = Boolean(targetKey && downtime.length > 0);

  const cursor = start;
  for (let index = 0; index < 3660; index += 1) {
    const date = format(cursor, 'yyyy-MM-dd');
    const blockedByDowntime =
      hasDowntime &&
      downtime.some(
        (item) =>
          machineKey(item.machine) === targetKey &&
          date >= item.startDate &&
          date <= item.endDate
      );
    if (!blockedByDowntime && isWorkingDay(date, skipSunday, holidays)) {
      remainingDays -= 1;
      if (remainingDays <= 0) return date >= actualStart ? date : actualStart;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return actualStart;
}

/**
 * Cộng tiếp `count` NGÀY CÔNG kể từ ngày kế tiếp `dateStr` (dateStr + 1).
 * Chỉ đếm ngày máy có capacity > 0 (bỏ Chủ nhật theo calendar + downtime + ngày nghỉ override).
 * count <= 0 → trả nguyên `dateStr`.
 */
function addWorkingDaysAfter(
  dateStr: string,
  count: number,
  machine: string,
  shiftValue: string,
  skipSunday: boolean,
  downtime: CalendarDowntime[],
  holidays: readonly string[] = []
): string {
  if (!dateStr) return dateStr;
  const total = Math.max(0, Math.ceil(Number(count) || 0));
  if (total <= 0) return dateStr;
  const parsed = parseISO(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  const calendar = getShiftCalendarCached(machine, shiftValue, skipSunday);
  let cursor = addDays(parsed, 1);
  let remaining = total;
  for (let i = 0; i < 3660; i += 1) {
    const d = format(cursor, 'yyyy-MM-dd');
    if (getMachineDayCapacity({ machine, date: d, calendar, downtime, holidays }).totalHours > 0) {
      remaining -= 1;
      if (remaining <= 0) return d;
    }
    cursor = addDays(cursor, 1);
  }
  return format(cursor, 'yyyy-MM-dd');
}

/**
 * Số GIỜ theo ca bị mất trong lúc Hold, từ holdStartAt → resumeAt.
 * - Bỏ Chủ nhật theo skipSunday, ngày lễ dùng chung và ngày/ca không làm việc theo machine calendar.
 * - Cùng ngày làm việc → 0h (không cộng thêm 1 ngày công).
 * - holdStartAt > resumeAt → 0h.
 * Trả về { hours, days }: days = hours / giờ-ca (KHÔNG làm tròn lên).
 */
function countHoldWorkingHours(args: {
  machine: string;
  shiftValue: string;
  holdStartAt: string;
  resumeAt: string;
  skipSunday: boolean;
  holidays: readonly string[];
  downtime?: CalendarDowntime[];
}): { hours: number; days: number } {
  const { machine, shiftValue, holdStartAt, resumeAt, skipSunday, holidays, downtime = [] } = args;
  if (!holdStartAt || !resumeAt) return { hours: 0, days: 0 };
  // Model lịch hiện chỉ có capacity theo ngày, không có giờ bắt đầu/kết thúc từng ca.
  const start = parseISO(holdStartAt);
  const resume = parseISO(resumeAt);
  if (!isValid(start) || !isValid(resume) || resume < start) return { hours: 0, days: 0 };
  const startStr = format(start, 'yyyy-MM-dd');
  const endStr = format(resume, 'yyyy-MM-dd');
  // Cùng ngày → 0h (không cộng bù).
  if (startStr === endStr) return { hours: 0, days: 0 };

  const calendar = getShiftCalendarCached(machine, shiftValue, skipSunday);
  // Đếm tổng giờ capacity của các ngày trong (startStr, endStr] — KHÔNG tính ngày bắt đầu Hold
  // (ngày đó máy vẫn chạy bình thường, Hold chỉ có hiệu lực từ ngày kế tiếp).
  const cursor = parseISO(startStr);
  cursor.setDate(cursor.getDate() + 1);
  const end = parseISO(endStr);
  let totalHours = 0;
  while (cursor <= end) {
    const d = format(cursor, 'yyyy-MM-dd');
    if (isWorkingDay(d, skipSunday, holidays)) {
      totalHours += getMachineDayCapacity({ machine, date: d, calendar, holidays, downtime }).totalHours;
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  const shiftHours = featureGetEffectiveHoursPerDay(shiftValue || '10h/2shift');
  const days = shiftHours > 0 ? totalHours / shiftHours : 0;
  return { hours: totalHours, days };
}

function addWorkingHoursAfter(
  dateStr: string,
  hours: number,
  machine: string,
  shiftValue: string,
  skipSunday: boolean,
  downtime: CalendarDowntime[],
  holidays: readonly string[] = []
): string {
  const totalHours = Math.max(0, Number(hours) || 0);
  if (!dateStr || totalHours <= 0) return dateStr;
  const cursor = parseISO(dateStr);
  if (!isValid(cursor)) return dateStr;
  const calendar = getShiftCalendarCached(machine, shiftValue, skipSunday);
  let remainingHours = totalHours;
  cursor.setDate(cursor.getDate() + 1);
  for (let index = 0; index < 3660; index += 1) {
    const date = format(cursor, 'yyyy-MM-dd');
    const capacity = isWorkingDay(date, skipSunday, holidays)
      ? getMachineDayCapacity({ machine, date, calendar, downtime, holidays }).totalHours
      : 0;
    if (capacity > 0) {
      remainingHours -= Math.min(remainingHours, capacity);
      if (remainingHours <= 0.000001) return date;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return format(cursor, 'yyyy-MM-dd');
}

function calculateFinishDateForPlan(args: {
  startDate: string;
  requiredHours: number;
  machine: string;
  shiftValue: string;
  skipSunday: boolean;
  downtime: CalendarDowntime[];
  holidays: readonly string[];
}): { finishDate: string; daysUsed: number } {
  const { startDate, requiredHours, machine, shiftValue, skipSunday, downtime, holidays } = args;
  // Chỉ bỏ qua khi thiếu ngày bắt đầu; requiredHours <= 0 vẫn phải trả về
  // ngày làm việc hợp lệ (đã xử lý trong calculateFinishByMachineCalendar).
  if (!startDate) return { finishDate: '', daysUsed: 0 };
  const calendar = getShiftCalendarCached(machine, shiftValue, skipSunday);
  const r = calculateFinishByMachineCalendar({
    machine,
    startDate,
    requiredHours,
    calendar,
    downtime,
    holidays,
  });
  return { finishDate: r.finishDate, daysUsed: r.daysUsed };
}

/**
 * Tính tiến độ tự động theo thời gian cho một Job (chỉ dùng khi plan.autoProgress = true).
 * - Bỏ qua (giữ nguyên) nếu không bật auto, đang Hold, thiếu ngày bắt đầu hoặc qty <= 0.
 * - totalDays: số ngày làm việc dự kiến (daysUsed từ calculateFinishDateForPlan).
 * - elapsedDays: số ngày làm việc từ actualStart đến hôm nay.
 * - progress = elapsedDays / totalDays; tối đa 99% khi chưa đủ ngày công, chỉ 100% khi
 *   elapsedDays >= totalDays. KHÔNG phụ thuộc finishDate (Finish là trường nhập tay).
 */
function applyAutoProgressToPlan(
  plan: ExtendedPlanEntry,
  opts: {
    todayStr: string;
    skipSunday: boolean;
    skipHolidaysEnabled: boolean;
    configuredHolidays: readonly string[];
    downtime: CalendarDowntime[];
  }
): ExtendedPlanEntry {
  if (!plan.autoProgress || plan.status === 'hold') return plan;

  // Chỉ coi 'completed' là THẬT khi Act. Finish đã tới (<= hôm nay). Act. Finish ở tương lai
  // hoặc trống → status 'completed' chỉ là dữ liệu cũ (do bug Finish < today trước đây đã
  // persist) → PHẢI tính lại theo thời gian, không skip.
  const actualFinishStr = plan.actualFinish || '';
  const isTrulyCompleted =
    plan.status === 'completed' &&
    actualFinishStr !== '' &&
    actualFinishStr <= opts.todayStr;
  if (isTrulyCompleted) return plan;

  const qty = Math.max(0, Number(plan.qty) || 0);
  const start = plan.actualStart;
  if (!start || qty <= 0) return plan;

  const planSkipSunday =
    typeof plan.skipSunday === 'boolean' ? plan.skipSunday : opts.skipSunday;
  const planHolidays =
    (typeof plan.skipHolidays === 'boolean' ? plan.skipHolidays : opts.skipHolidaysEnabled)
      ? opts.configuredHolidays
      : [];
  const calendar = getShiftCalendarCached(plan.machine, plan.shift, planSkipSunday);

  // P0-1(c): totalHours đã bao gồm Setup (Setup + Qty × Time/pc) → KHÔNG cộng thêm setupHours
  // để tránh double-count.
  const requiredHours = Math.max(0, Number(plan.totalHours) || 0);
  // Dùng cùng mốc actualStart cho cả tử số (elapsed) và mẫu số (totalDays).
  const { daysUsed: totalDays } = calculateFinishDateForPlan({
    startDate: start,
    requiredHours,
    machine: plan.machine,
    shiftValue: plan.shift,
    skipSunday: planSkipSunday,
    downtime: opts.downtime,
    holidays: planHolidays,
  });
  if (totalDays <= 0) return plan;

  // elapsedDays tính DUY NHẤT theo khoảng start → hôm nay. KHÔNG dùng finishDate (nhập tay)
  // làm mốc nhảy thẳng 100%: Finish (kế hoạch) nằm trong quá khứ không có nghĩa là Job đã chạy
  // xong — nếu Act. Start mới bắt đầu thì tiến độ phải tính lại từ đầu.
  const elapsedDays =
    opts.todayStr < start
      ? 0
      : countWorkingDaysInRange({
          machine: plan.machine,
          startDate: start,
          endDate: opts.todayStr,
          calendar,
          downtime: opts.downtime,
          holidays: planHolidays,
        });

  // Chỉ đạt 100% khi số ngày công đã trôi qua >= tổng ngày công cần làm.
  const progress =
    elapsedDays >= totalDays
      ? 100
      : Math.max(0, Math.min(99, Math.round((elapsedDays / totalDays) * 100)));
  const qtyCompleted = Number(((qty * progress) / 100).toFixed(2));
  const remaining = Number((qty - qtyCompleted).toFixed(2));
  const status: ExtendedPlanEntry['status'] =
    progress >= 100 ? 'completed' : progress > 0 ? 'running' : 'planned';

  return { ...plan, progress, qtyCompleted, remaining, status };
}

/**
 * WORKAROUND tam thoi: chon ca pho bien nhat cua cac job dang mo tren may
 * de suy ra quy gio/ngay. Day KHONG phai cau hinh that cua may.
 * TODO: thay bang MachineShiftConfig khi co UI cau hinh ca theo may.
 */
function getDominantShift(jobs: ExtendedPlanEntry[]): string {
  const counts: Record<string, number> = {};
  jobs
.filter((j) => j.status !== 'completed' && j.status !== 'hold' && j.progress < 100)
    .forEach((j) => {
      const s = featureNormalizeShiftValue(j.shift);
      counts[s] = (counts[s] || 0) + 1;
    });
  const entries = Object.entries(counts);
  if (entries.length === 0) return '10h/2shift';
  return entries.sort((a, b) => b[1] - a[1])[0][0];
}

// ============================================================================
// D. TYPES NỘI BỘ
// ============================================================================

const emptyFormState: Omit<ExtendedPlanEntry, 'id'> = {
  jobNo: '',
  project: '',
  machine: '',
  operationNo: 1,
  drawingNo: '',
  description: '',
  startDate: '',
  finishDate: '',
  actualStart: '',
  actualFinish: '',
  actualWorkdays: 0,
  manualActualWorkdays: false,
  qty: 1,
  qtyCompleted: 0,
  remaining: 1,
  hours: 0,
  totalHours: 0,
  setupHours: 0,
  shift: '10h/2shift',
  days: 0,
  progress: 0,
  autoProgress: false,
  status: 'planned',
  note: '',
  holdStartDate: null,
  holdStartAt: null,
  holdReason: '',
  holdType: null,
};

// ============================================================================
// E. COMPONENT
// ============================================================================

function InlineNumberInput({
  value,
  onChange,
  onClear,
  disabled,
  className,
  min,
  max,
  step = 'any',
}: {
  value: number;
  onChange: (value: number) => void;
  onClear?: () => void;
  disabled?: boolean;
  className?: string;
  min?: number;
  max?: number;
  step?: number | 'any';
}) {
  const [local, setLocal] = useState(String(value));
  const valueRef = useRef(value);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    valueRef.current = value;
    setLocal(String(value));
  }, [value]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleChange = (next: string) => {
    setLocal(next);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (next.trim() === '') {
      if (onClear) {
        timeoutRef.current = setTimeout(() => {
          onClear();
          setLocal(String(valueRef.current));
        }, 400);
      }
      return;
    }
    timeoutRef.current = setTimeout(() => {
      const numberValue = Number(next);
      if (!Number.isFinite(numberValue)) return;
      if (numberValue !== valueRef.current) {
        onChange(numberValue);
      }
      // P1-2: parent có thể clamp giá trị (VD gõ 150% → 100%). Sau khi parent xử lý,
      // nếu giá trị thực tế khác số vừa gõ (kể cả clamp về đúng giá trị cũ) thì
      // force đồng bộ lại text hiển thị để không giữ số đã gõ.
      timeoutRef.current = setTimeout(() => {
        if (valueRef.current !== numberValue) {
          setLocal(String(valueRef.current));
        }
      }, 0);
    }, 400);
  };

  return (
    <Input
      type="number"
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      value={local}
      onChange={(event) => handleChange(event.target.value)}
      className={className}
    />
  );
}

// ============================================================================
// CỘT HIỂN THỊ CỦA BẢNG CHÍNH (Column visibility — lưu localStorage)
// ============================================================================

export type PlanColumnKey =
  | 'op'
  | 'jobNo'
  | 'machine'
  | 'category'
  | 'project'
  | 'drawingNo'
  | 'description'
  | 'start'
  | 'finish'
  | 'actualStart'
  | 'actualFinish'
  | 'actualWorkdays'
  | 'qty'
  | 'done'
  | 'remaining'
  | 'time'
  | 'total'
  | 'days'
  | 'shift'
  | 'progress';

// Sắp xếp theo nhóm logic (BƯỚC 2): Thông tin chung → Kế hoạch & Thời gian → Thực tế → Tiến độ & Số lượng.
export const PLAN_COLUMN_OPTIONS: { key: PlanColumnKey; label: string }[] = [
  // 1. Thông tin chung
  { key: 'op', label: 'Op (Công đoạn)' },
  { key: 'jobNo', label: 'Job No' },
  { key: 'machine', label: 'Machine' },
  { key: 'category', label: 'Nhóm (Phân loại máy)' },
  { key: 'project', label: 'Project (Dự án)' },
  { key: 'drawingNo', label: 'Drw No (Bản vẽ)' },
  { key: 'description', label: 'Description (Mô tả)' },
  // 2. Kế hoạch & Thời gian
  { key: 'start', label: 'Start' },
  { key: 'finish', label: 'Finish' },
  { key: 'time', label: 'Time (h)' },
  { key: 'total', label: 'Total (h)' },
  { key: 'days', label: 'Days (Số ngày)' },
  // 3. Thực tế
  { key: 'actualStart', label: 'Act. Start' },
  { key: 'actualFinish', label: 'Act. Finish' },
  { key: 'actualWorkdays', label: 'Công ngày (Actual)' },
  // 4. Tiến độ & Số lượng
  { key: 'qty', label: 'Qty (Số lượng)' },
  { key: 'done', label: 'Qty Comp. (Đã hoàn thành)' },
  { key: 'remaining', label: 'Rem. (Số lượng còn lại)' },
  { key: 'shift', label: 'Shift (Ca làm việc)' },
  { key: 'progress', label: '% Complete (Tiến độ)' },
];

type PlanColumnVisibility = Record<PlanColumnKey, boolean>;

const DEFAULT_COLUMN_VISIBILITY: PlanColumnVisibility = {
  op: true,
  jobNo: true,
  machine: true,
  category: false,
  project: true,
  drawingNo: true,
  description: true,
  start: true,
  finish: true,
  actualStart: true,
  actualFinish: true,
  actualWorkdays: true,
  qty: true,
  done: true,
  remaining: true,
  time: true,
  total: true,
  days: true,
  shift: true,
  progress: true,
};

const COLUMN_VISIBILITY_STORAGE_KEY = 'productionPlan.visibleColumns.v7';
const MACHINE_EXPANSION_STORAGE_KEY = 'productionPlan.expandedMachines.v1';

/** Tự động ẩn Job đã hoàn thành quá N ngày (kể từ Act. Finish/Finish) khỏi bảng. */
const COMPLETED_HIDE_AFTER_DAYS = 7;

const SHOW_COMPLETED_STORAGE_KEY = 'productionPlan.showCompleted';
const CALENDAR_SETTINGS_STORAGE_KEY = 'productionPlan.calendarSettings.v1';

function readCalendarSettings(): { skipSunday: boolean; excludeHolidays: boolean } {
  const defaults = { skipSunday: true, excludeHolidays: true };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(CALENDAR_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<typeof defaults>;
    return {
      skipSunday: parsed.skipSunday !== false,
      excludeHolidays: parsed.excludeHolidays !== false,
    };
  } catch {
    return defaults;
  }
}

interface HolidayPeriod {
  dates: string[];
  startDate: string;
  endDate: string;
  label: string;
}

function groupHolidayPeriods(holidays: ProductionPlanHoliday[]): HolidayPeriod[] {
  const periods: HolidayPeriod[] = [];
  for (const holiday of [...holidays].sort((a, b) => a.date.localeCompare(b.date))) {
    const previous = periods[periods.length - 1];
    const nextDate = previous
      ? format(addDays(parseISO(previous.endDate), 1), 'yyyy-MM-dd')
      : '';
    if (previous && previous.label === holiday.label && nextDate === holiday.date) {
      previous.dates.push(holiday.date);
      previous.endDate = holiday.date;
      continue;
    }
    periods.push({
      dates: [holiday.date],
      startDate: holiday.date,
      endDate: holiday.date,
      label: holiday.label,
    });
  }
  return periods;
}


export function ProductionPlan() {
  const navigate = useNavigate();
  const { canEdit } = usePermission();
  const canEditOrDelete = canEdit('ke_hoach_san_xuat');

  // Danh mục máy từ DB (bảng machines) — có thể rỗng khi chưa nạp xong.
  const dbMachineCatalog = useMachineCatalog();

  const [plans, setPlans] = useState<ExtendedPlanEntry[]>([]);
  const [plansLoadError, setPlansLoadError] = useState<string | null>(null);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const planRevisionRef = useRef(0);
  const [machineDowntime, setMachineDowntime] = useState<MachineDowntime[]>([]);
  const [holidays, setHolidays] = useState<ProductionPlanHoliday[]>([]);
  const [holidayDraft, setHolidayDraft] = useState<ProductionPlanHoliday[]>([]);
  const holidayDraftPeriods = useMemo(() => groupHolidayPeriods(holidayDraft), [holidayDraft]);
  const [calendarSettings] = useState(readCalendarSettings);
  const { skipSunday, excludeHolidays } = calendarSettings;
  const configuredHolidayDates = useMemo(() => holidays.map((holiday) => holiday.date), [holidays]);
  const holidayDates = useMemo(
    () => (excludeHolidays ? configuredHolidayDates : []),
    [excludeHolidays, configuredHolidayDates]
  );
  const getJobSkipSunday = (job: { skipSunday?: boolean }) =>
    typeof job.skipSunday === 'boolean' ? job.skipSunday : skipSunday;
  const getJobHolidayDates = (
    job: { skipHolidays?: boolean },
    holidaySource: readonly string[] = configuredHolidayDates
  ) =>
    (typeof job.skipHolidays === 'boolean' ? job.skipHolidays : excludeHolidays)
      ? holidaySource
      : [];
  const [isHolidayDialogOpen, setIsHolidayDialogOpen] = useState(false);
  const [holidayStartDateInput, setHolidayStartDateInput] = useState('');
  const [holidayEndDateInput, setHolidayEndDateInput] = useState('');
  const [holidayLabelInput, setHolidayLabelInput] = useState('');
  const [isSavingHolidays, setIsSavingHolidays] = useState(false);
  const [isSavingDowntime, setIsSavingDowntime] = useState(false);

  // Danh sách máy cho MỌI dropdown/filter:
  // - DB active > names thực tế trong plans khi DB đã sẵn sàng.
  // - Nếu DB rỗng, chỉ dùng fallback hardcode.
  // Merge/dedup bằng normalizeMachineKey để giữ tên canonical của nguồn ưu tiên.
  const machineCatalog = useMemo<MachineMasterItem[]>(() => {
    const fromPlans: MachineMasterItem[] = Array.from(
      new Set(
        plans
          .map((plan) => plan.machine)
          .filter((name): name is string => Boolean(name && name.trim()))
      )
    ).map((name) => ({ name, category: featureGetMachineCategory(name) }));
    if (dbMachineCatalog.length > 0) {
      return mergeMachineCatalogSources([dbMachineCatalog, fromPlans]);
    }
    return mergeMachineCatalogSources([FEATURE_MACHINE_CATALOG, fromPlans]);
  }, [dbMachineCatalog, plans]);

  // Danh mục dự án (màn "Danh sách dự án hiện hành") — bảng `projects` cho combobox Job No / Project.
  const projectCatalog = useProjectCatalog();

  // Map tra cứu 2 chiều Mã Dự Án <-> Tên Dự Án (so khớp exact, trim, không phân biệt hoa/thường).
  const projectNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    projectCatalog.forEach((item) => {
      const key = item.code.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, item.name);
    });
    return map;
  }, [projectCatalog]);

  const projectCodeByName = useMemo(() => {
    const map = new Map<string, string>();
    projectCatalog.forEach((item) => {
      const key = item.name.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, item.code);
    });
    return map;
  }, [projectCatalog]);

  const jobNoOptions = useMemo(
    () => projectCatalog.filter((p) => p.code).map((p) => ({ label: p.code, value: p.code })),
    [projectCatalog]
  );
  const projectOptions = useMemo(
    () => projectCatalog.filter((p) => p.name).map((p) => ({ label: p.name, value: p.name })),
    [projectCatalog]
  );

  // Cờ auto-fill 2 chiều giữa Job No (Mã Dự Án) và Project (Tên Dự Án): true = ô còn lại đang
  // là giá trị hệ thống điền → được phép ghi đè; user sửa tay → false (không ghi đè nữa).
  const jobNoAutoRef = useRef(false);
  const projectAutoRef = useRef(false);

  const handleJobNoChange = (value: string, fromList = false) => {
    jobNoAutoRef.current = false;
    setFormData((prev) => {
      const next = { ...prev, jobNo: value };
      const matchedName = projectNameByCode.get(value.trim().toLowerCase());
      // Chọn từ dropdown → luôn điền Project. Gõ tay khớp EXACT 1 Mã Dự Án → chỉ điền khi
      // Project đang trống hoặc đang là giá trị auto (tránh ghi đè giá trị user đã sửa tay).
      if (matchedName && (fromList || !prev.project.trim() || projectAutoRef.current)) {
        next.project = matchedName;
        projectAutoRef.current = true;
      }
      return next;
    });
  };

  const handleProjectChange = (value: string, fromList = false) => {
    projectAutoRef.current = false;
    setFormData((prev) => {
      const next = { ...prev, project: value };
      const matchedCode = projectCodeByName.get(value.trim().toLowerCase());
      // Job No chỉ được tự điền khi đang trống; nếu là giá trị auto trước đó thì cho phép cập
      // nhật lại (trừ khi user vừa chọn Project từ dropdown và Job No đã có giá trị thật).
      const jobNoWritable = fromList
        ? !prev.jobNo.trim()
        : !prev.jobNo.trim() || jobNoAutoRef.current;
      if (matchedCode && jobNoWritable) {
        next.jobNo = matchedCode;
        jobNoAutoRef.current = true;
      }
      return next;
    });
  };

  const [selectedPlan, setSelectedPlan] = useState<ExtendedPlanEntry | null>(null);
  const [transferSource, setTransferSource] = useState<ExtendedPlanEntry | null>(null);
  const [transferMachine, setTransferMachine] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  // Confirm dialog khi Hold loại "priority" — hỏi dừng job đang chạy hay để chạy xong.
  const [priorityHoldConfirm, setPriorityHoldConfirm] = useState<{
    runningJob: ExtendedPlanEntry | null;
    pendingHoldType: ExtendedPlanEntry['holdType'];
  } | null>(null);
  const pendingPriorityStopRef = useRef<{ jobId: string; holdStartAt: string } | null>(null);
  const [isTransferDialogOpen, setIsTransferDialogOpen] = useState(false);
  const [isDowntimeDialogOpen, setIsDowntimeDialogOpen] = useState(false);
  const [downtimeMachine, setDowntimeMachine] = useState('');
  const [downtimeStartDate, setDowntimeStartDate] = useState('');
  const [downtimeEndDate, setDowntimeEndDate] = useState('');
  const [downtimeNote, setDowntimeNote] = useState('');

  const [isPasteModalOpen, setIsPasteModalOpen] = useState(false);
  const [pasteRawText, setPasteRawText] = useState('');

  const [viewMode, setViewMode] = useState<'table' | 'machine'>('table');

  // Cài đặt cột hiển thị bảng chính (C3) — khôi phục từ localStorage
  const [visibleColumns, setVisibleColumns] = useState<PlanColumnVisibility>(() => {
    if (typeof window === 'undefined') return DEFAULT_COLUMN_VISIBILITY;
    try {
      const raw = localStorage.getItem(COLUMN_VISIBILITY_STORAGE_KEY);
      if (!raw) return DEFAULT_COLUMN_VISIBILITY;
      const parsed = JSON.parse(raw) as Partial<PlanColumnVisibility>;
      return { ...DEFAULT_COLUMN_VISIBILITY, ...parsed };
    } catch {
      return DEFAULT_COLUMN_VISIBILITY;
    }
  });

  // Hiện/Ẩn dải ngày timeline (C2)
  const [showTimeline, setShowTimeline] = useState<boolean>(true);

  // Hiện Job đã hoàn thành (mặc định ẩn các Job hoàn thành quá COMPLETED_HIDE_AFTER_DAYS ngày).
  const [showCompleted, setShowCompleted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(SHOW_COMPLETED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_COMPLETED_STORAGE_KEY, String(showCompleted));
    } catch {
      /* bỏ qua lỗi lưu localStorage */
    }
  }, [showCompleted]);

  useEffect(() => {
    try {
      localStorage.setItem(COLUMN_VISIBILITY_STORAGE_KEY, JSON.stringify(visibleColumns));
    } catch {
      /* bỏ qua lỗi lưu localStorage */
    }
  }, [visibleColumns]);

  const [activeCategoryTab, setActiveCategoryTab] = useState<'all' | MachineCategory>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [machineFilter, setMachineFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedMachines, setExpandedMachines] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(MACHINE_EXPANSION_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, boolean] =>
          typeof entry[1] === 'boolean'
        )
      );
    } catch {
      return {};
    }
  });
  const groupRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  const [viewMonth, setViewMonth] = useState<string>(() => format(new Date(), 'yyyy-MM'));
  const [monthSpan, setMonthSpan] = useState<number>(2);

  const [formData, setFormData] = useState<Omit<ExtendedPlanEntry, 'id'>>(emptyFormState);

  // Act. Finish là trường SUY DẪN (Act. Start + Days). Cờ này = true khi user đã tự gõ
  // Act. Finish trong phiên Edit hiện tại → khoá auto-fill, không ghi đè giá trị tay.
  // Dùng ref (không phải state) để updateFormCalculations đọc được giá trị mới nhất
  // ngay trong cùng một tick khi user xoá trắng ô Act. Finish.
  const actualFinishManualRef = useRef(false);
  const actualStartManualRef = useRef(false);
  const manualActualOverridesRef = useRef<
    Map<string, { actualStart?: string; actualFinish?: string }>
  >(new Map());
  const tailCascadePreviewRef = useRef<
    Map<string, { actualStart: string; actualFinish: string }>
  >(new Map());
  const [tailCascadePending, setTailCascadePending] = useState(false);
  const clearTailCascadePending = () => {
    tailCascadePreviewRef.current.clear();
    setTailCascadePending(false);
  };
  // P0-1: snapshot persisted lúc mở Edit — để restore khi user không sửa derived values.
  const editSeedRef = useRef<{
    persisted: Pick<ExtendedPlanEntry, 'qtyCompleted' | 'progress' | 'remaining' | 'status'>;
  } | null>(null);

  // Act. Start là trường GỢI Ý tự động cho Job MỚI (job cuối của máy + 1 ngày, bỏ CN,
  // ngày lễ và downtime). Cờ này = true khi giá trị đang có là do hệ thống điền → được phép tính lại
  // khi đổi máy. User gõ tay → false (không ghi đè nữa). Xoá trắng → true (cho auto lại).
  const actualStartAutoRef = useRef(false);

  // "Hôm nay" phải TƯƠI: nếu app mở xuyên ngày (qua đêm/tắt máy), giá trị cũ sẽ làm sai mọi
  // phép tính theo ngày (Hold, delay, Act. Finish...). Vẫn giữ dạng state để các useMemo phụ
  // thuộc tự tính lại, nhưng tự refresh theo focus / visibilitychange / mỗi 1 phút.
  const [todayStr, setTodayStr] = useState(() => getTodayStr());
  useEffect(() => {
    const refresh = () =>
      setTodayStr((prev) => {
        const next = getTodayStr();
        return prev === next ? prev : next;
      });
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, []);

  // Load & persist
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [planSnapshot, cloudDowntime] = await Promise.all([
          loadProductionPlans(),
          loadMachineDowntime(),
        ]);
        if (cancelled) return;

        const normalized = planSnapshot.entries.map((item) => ({
          ...normalizePlanQuantities(item),
          machine: featureNormalizeMachineName(item.machine),
          shift: featureNormalizeShiftValue(item.shift || ''),
        }));
        planRevisionRef.current = planSnapshot.revision;
        setPlans(normalized);
        setPlansLoadError(null);
        setPlansLoaded(true);
        setMachineDowntime(cloudDowntime);
        try {
          const cloudHolidays = await loadProductionPlanHolidays();
          if (!cancelled) setHolidays(cloudHolidays);
        } catch (error) {
          if (cancelled) return;
          console.error('Không thể tải lịch nghỉ lễ:', error);
          toast.error(
            error instanceof Error
              ? `Không thể tải lịch nghỉ lễ: ${error.message}`
              : 'Không thể tải lịch nghỉ lễ'
          );
        }
      } catch (error) {
        if (cancelled) return;
        console.error('Không thể tải kế hoạch sản xuất:', error);
        const message =
          error instanceof Error ? error.message : 'Không thể tải kế hoạch sản xuất';
        // Đánh dấu load fail, giữ nguyên plans hiện tại.
        setPlansLoadError(message);
        toast.error(message);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const [isSavingPlans, setIsSavingPlans] = useState(false);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));

  const savePlans = (
    next: ExtendedPlanEntry[],
    options?: { skipConflictCheck?: boolean }
  ): Promise<boolean> => {
    const requestedRevision = planRevisionRef.current;
    const run = async (): Promise<boolean> => {
      if (!canEditOrDelete) {
        toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
        return false;
      }
      // Guard 1: không lưu nếu tải dữ liệu kế hoạch thất bại.
      if (plansLoadError) {
        toast.error(
          'Không tải được dữ liệu kế hoạch từ máy chủ — không thể lưu để tránh ghi đè. Vui lòng tải lại trang.',
          { duration: 8000 }
        );
        return false;
      }
      // Guard 2: chờ load hoàn tất trước khi lưu.
      if (!plansLoaded) {
        toast.error('Kế hoạch chưa tải xong. Vui lòng đợi hoặc tải lại trang trước khi lưu.');
        return false;
      }
      // Guard 3: ngăn snapshot rỗng xóa toàn bộ kế hoạch hiện hữu.
      if (next.length === 0 && plans.length > 0) {
        toast.error(
          `Chặn lưu danh sách rỗng — thao tác này sẽ xoá toàn bộ ${plans.length} kế hoạch. Không thực hiện.`,
          { duration: 8000 }
        );
        console.warn('[savePlans] blocked empty snapshot', {
          requestedRevision,
          currentPlans: plans.length,
        });
        return false;
      }
      if (requestedRevision !== planRevisionRef.current) {
        toast.error('Kế hoạch vừa được lưu thay đổi khác. Vui lòng tải lại trang trước khi lưu tiếp.');
        return false;
      }
      setIsSavingPlans(true);
      try {
        const normalizedNext = next.map((entry) => normalizePlanQuantities(entry));
        // Các thao tác chỉ đổi thứ tự có thể bỏ qua conflict vì không thay đổi trường ngày.
        if (!options?.skipConflictCheck) {
          for (const entry of normalizedNext) {
            const previous = plans.find((plan) => plan.id === entry.id);
            const scheduleChanged =
              !previous ||
              previous.machine !== entry.machine ||
              previous.actualStart !== entry.actualStart ||
              previous.actualFinish !== entry.actualFinish ||
              (previous.status !== entry.status &&
                (previous.status === 'hold' || entry.status === 'hold'));
            if (
              scheduleChanged &&
              entry.status !== 'completed' &&
              // Job đang HOLD không chiếm máy → bỏ qua kiểm tra trùng downtime.
              entry.status !== 'hold' &&
              entry.progress < 100 &&
              entry.actualStart
            ) {
              const actualEnd = entry.actualFinish || getTodayStr();
              const conflict = findDowntimeConflict(
                entry.machine,
                entry.actualStart,
                actualEnd,
                machineDowntime,
                entry.status
              );
              if (conflict) {
                const overlapStart =
                  entry.actualStart > conflict.startDate ? entry.actualStart : conflict.startDate;
                const overlapEnd =
                  actualEnd < conflict.endDate ? actualEnd : conflict.endDate;
                const overlapText =
                  overlapStart === overlapEnd
                    ? `ngày ${formatDateVN(overlapStart)}`
                    : `từ ${formatDateVN(overlapStart)} đến ${formatDateVN(overlapEnd)}`;
                toast.error(
                  `Job ${entry.jobNo} trùng ${overlapText} với lịch ngừng máy ` +
                    `${formatDateVN(conflict.startDate)} đến ${formatDateVN(conflict.endDate)} trên máy ${machineLabel(entry.machine)}`
                );
                return false;
              }
            }
          }
          const changedIds = new Set(
            normalizedNext
              .filter((entry) => {
                const previous = plans.find((plan) => plan.id === entry.id);
                return (
                  !previous ||
                  previous.machine !== entry.machine ||
                  previous.actualStart !== entry.actualStart ||
                  previous.actualFinish !== entry.actualFinish ||
                  previous.status !== entry.status
                );
              })
              .map((entry) => entry.id)
          );
          const introduced = getScheduleConflicts(normalizedNext).find(
            (c) => changedIds.has(c.first.id) || changedIds.has(c.second.id)
          );
          if (introduced) {
            const overlapText =
              introduced.overlapStart === introduced.overlapEnd
                ? `ngày ${formatDateVN(introduced.overlapStart)}`
                : `từ ${formatDateVN(introduced.overlapStart)} đến ${formatDateVN(introduced.overlapEnd)}`;
            toast.error(
              `Job ${introduced.first.jobNo} [ID ${introduced.first.id}, BV ${introduced.first.drawingNo || 'N/A'}] trùng ${overlapText} ` +
                `với Job ${introduced.second.jobNo} [ID ${introduced.second.id}, BV ${introduced.second.drawingNo || 'N/A'}] ` +
                `trên máy ${machineLabel(introduced.first.machine)}. ` +
                `Vui lòng đổi ngày hoặc đổi máy.`
            );
            return false;
          }
        }
        planRevisionRef.current = await saveProductionPlans(
          normalizedNext,
          requestedRevision,
        );
        setPlans(normalizedNext);
        return true;
      } catch (error: any) {
        console.error('Không thể lưu kế hoạch sản xuất:', error);
        // PostgREST có thể trả object thuần (không phải Error instance) → đọc nhiều đường
        // để hiện đúng message/code thật thay vì chuỗi chung chung.
        const detail =
          error?.message ||
          error?.error_description ||
          (typeof error === 'string' ? error : null) ||
          'Không thể lưu kế hoạch sản xuất';
        const code = error?.code ? ` [${error.code}]` : '';
        toast.error(`${detail}${code}`);
        return false;
      } finally {
        setIsSavingPlans(false);
      }
    };
    const chained = saveQueueRef.current.then(run, run);
    saveQueueRef.current = chained.catch(() => false);
    return chained;
  };

  // Downtime CRUD
  const saveMachineDowntime = async () => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền điều độ kế hoạch sản xuất');
      return;
    }
    if (isSavingDowntime) return;
    if (!downtimeMachine || !downtimeStartDate || !downtimeEndDate) {
      toast.error('Vui lòng chọn máy và nhập đầy đủ ngày bắt đầu/kết thúc');
      return;
    }
    if (downtimeStartDate > downtimeEndDate) {
      toast.error('Ngày kết thúc bảo trì không được nhỏ hơn ngày bắt đầu');
      return;
    }
    const machineKey = (v: string) => normalizeMachineKey(v || '');
    const targetKey = machineKey(downtimeMachine);
    const overlap = machineDowntime.find(
      (w) =>
        machineKey(w.machine) === targetKey &&
        rangesOverlap(downtimeStartDate, downtimeEndDate, w.startDate, w.endDate)
    );
    if (overlap) {
      toast.error(
        `Lịch ngừng máy trùng với lịch đã có (${formatDateVN(overlap.startDate)} – ${formatDateVN(overlap.endDate)})`
      );
      return;
    }
    const window: MachineDowntime = {
      id: buildLocalId('downtime'),
      machine: downtimeMachine,
      startDate: downtimeStartDate,
      endDate: downtimeEndDate,
      note: downtimeNote.trim(),
    };
    const next = [...machineDowntime, window];
    setIsSavingDowntime(true);
    try {
      const latestDowntime = await loadMachineDowntime();
      const knownIds = new Set(machineDowntime.map((w) => w.id));
      const serverOnly = latestDowntime.filter((w) => !knownIds.has(w.id));
      if (serverOnly.length > 0) {
        toast.warning(
          `Lịch ngừng máy vừa được người khác cập nhật (${serverOnly.length} mục mới). Vui lòng tải lại trang trước khi lưu.`
        );
        return;
      }
      await saveMachineDowntimeRows(next);
      setMachineDowntime(next);
    } catch (error) {
      console.error('Không thể lưu lịch ngừng máy:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể lưu lịch ngừng máy');
      return;
    } finally {
      setIsSavingDowntime(false);
    }

    const affected = plans.filter(
      (p) =>
        machineKey(p.machine) === targetKey &&
        p.status !== 'hold' &&
        p.status !== 'completed' &&
        p.progress < 100 &&
        p.actualStart &&
        rangesOverlap(
          p.actualStart,
          p.actualFinish || getTodayStr(),
          downtimeStartDate,
          downtimeEndDate
        )
    );
    if (affected.length > 0) {
      toast.warning(
        `Đã ghi lịch ngừng máy; cần rà soát ${affected.length} Job đang nằm trong khoảng này`
      );
    } else {
      toast.success('Đã lưu lịch bảo trì/ngừng máy');
    }
    setIsDowntimeDialogOpen(false);
    setDowntimeNote('');
  };

  const deleteMachineDowntime = async (id: string) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền điều độ kế hoạch sản xuất');
      return;
    }
    // Refetch + chặn nếu server có mục mới từ người khác
    let latest: MachineDowntime[];
    try {
      latest = await loadMachineDowntime();
    } catch {
      toast.error('Không tải được lịch ngừng máy mới nhất');
      return;
    }
    const knownIds = new Set(machineDowntime.map((w) => w.id));
    const serverOnly = latest.filter((w) => !knownIds.has(w.id));
    if (serverOnly.length > 0) {
      toast.warning(
        `Lịch ngừng máy vừa được người khác cập nhật (${serverOnly.length} mục mới). Vui lòng tải lại trước khi xóa.`
      );
      return;
    }
    const next = machineDowntime.filter((w) => w.id !== id);
    try {
      await saveMachineDowntimeRows(next);
      setMachineDowntime(next);
      toast.success('Đã xóa lịch ngừng máy');
    } catch (error) {
      console.error('Không thể xóa lịch ngừng máy:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể xóa lịch ngừng máy');
    }
  };

  const openDowntimeDialog = (machine: string) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền điều độ kế hoạch sản xuất');
      return;
    }
    setDowntimeMachine(machine);
    setDowntimeStartDate(todayStr);
    setDowntimeEndDate(todayStr);
    setDowntimeNote('');
    setIsDowntimeDialogOpen(true);
  };

  // Timeline memo (đã bỏ workingDaysInSpan vì đã chuyển sang calendar-based)
  const { timelineDays, monthGroups } = useMemo(() => {
    const parsed = parseISO(`${viewMonth}-01`);
    const baseDate = isValid(parsed) ? parsed : new Date();
    const start = startOfMonth(baseDate);
    const endMonthDate = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth() + (monthSpan - 1),
      1
    );
    const end = endOfMonth(endMonthDate);
    const days = eachDayOfInterval({ start, end });

    const groups: { key: string; label: string; count: number }[] = [];
    days.forEach((d) => {
      const key = format(d, 'yyyy-MM');
      const last = groups[groups.length - 1];
      if (last && last.key === key) {
        last.count += 1;
      } else {
        groups.push({ key, label: `T${format(d, 'MM/yyyy')}`, count: 1 });
      }
    });
    return { timelineDays: days, monthGroups: groups };
  }, [viewMonth, monthSpan]);

  const shiftMonth = (offset: number) => {
    const [year, month] = viewMonth.split('-').map(Number);
    const next = new Date(year, month - 1 + offset, 1);
    setViewMonth(format(next, 'yyyy-MM'));
  };

  const orderMachineJobsForCascade = (
    source: ExtendedPlanEntry[],
    machine: string
  ): ExtendedPlanEntry[] => getOrderedMachineJobs(source, machine);

  const buildManualActualOverrides = (
    entries: ExtendedPlanEntry[]
  ): Map<string, { actualStart?: string; actualFinish?: string }> => {
    const overrides = new Map<
      string,
      { actualStart?: string; actualFinish?: string }
    >();
    entries.forEach((entry) => {
      const override: { actualStart?: string; actualFinish?: string } = {};
      if (entry.manualActualStart && entry.actualStart) {
        override.actualStart = entry.actualStart;
      }
      if (entry.manualActualFinish && entry.actualFinish) {
        override.actualFinish = entry.actualFinish;
      }
      if (override.actualStart || override.actualFinish) {
        overrides.set(entry.id, override);
      }
    });
    return overrides;
  };

  const recalculateAutoProgressMachine = (
    machine: string,
    orderedJobs: ExtendedPlanEntry[],
    currentPlans: ExtendedPlanEntry[],
    updateSortOrder = false,
    manualOverrides?: Map<string, { actualStart?: string; actualFinish?: string }>
  ): ExtendedPlanEntry[] => {
    const orderedSourceJobs = orderedJobs
      .filter((job) => job.machine === machine)
      .map((job) => currentPlans.find((plan) => plan.id === job.id) ?? job);
    const actualDates = cascadeAutoProgressActualDates(orderedSourceJobs, {
      getInitialStart: (job) =>
        findFirstAvailableOnOrAfter(
          todayStr,
          machine,
          job.shift,
          getJobSkipSunday(job),
          machineDowntime,
          getJobHolidayDates(job)
        ),
      getWorkingDays: (job) =>
        derivePlanDays(Number(job.totalHours) || 0, job.shift),
      findFirstAvailableOnOrAfter: (date, job) =>
        findFirstAvailableOnOrAfter(
          date,
          machine,
          job.shift,
          getJobSkipSunday(job),
          machineDowntime,
          getJobHolidayDates(job)
        ),
      findFirstAvailableAfter: (date, job) =>
        findFirstAvailableAfter(
          date,
          machine,
          job.shift,
          getJobSkipSunday(job),
          machineDowntime,
          getJobHolidayDates(job)
        ),
      startFromFinish: (finish, job, workingDays) => {
        const jobSkipSunday = getJobSkipSunday(job);
        const jobHolidayDates = getJobHolidayDates(job);
        const calendar = getShiftCalendarCached(machine, job.shift, jobSkipSunday);
        let cursor = parseISO(finish);
        let remaining = Math.ceil(workingDays);
        if (remaining <= 0) return finish;
        for (let i = 0; i < 3660; i += 1) {
          const date = format(cursor, 'yyyy-MM-dd');
          if (
            getMachineDayCapacity({
              machine,
              date,
              calendar,
              downtime: machineDowntime,
              holidays: jobHolidayDates,
            })
              .totalHours > 0
          ) {
            remaining -= 1;
            if (remaining <= 0) return date;
          }
          cursor = addDays(cursor, -1);
        }
        return finish;
      },
      finishFromStart: (start, job) =>
        calculateFinishDateForPlan({
          startDate: start,
          requiredHours: Math.max(0, Number(job.totalHours) || 0),
          machine,
          shiftValue: job.shift,
          skipSunday: getJobSkipSunday(job),
          downtime: machineDowntime,
          holidays: getJobHolidayDates(job),
        }).finishDate,
    }, manualOverrides);
    const orderMap = updateSortOrder
      ? new Map(orderedSourceJobs.map((job, index) => [job.id, index + 1]))
      : null;

    return currentPlans.map((plan) => {
      if (plan.machine !== machine) return plan;
      const actual = actualDates.get(plan.id);
      const rank = orderMap?.get(plan.id);
      if (!actual && rank === undefined) return plan;
      const actualStart = actual?.actualStart ?? plan.actualStart;
      const actualFinish = actual?.actualFinish ?? plan.actualFinish;
      return {
        ...plan,
        ...(actual ?? {}),
        ...(!plan.manualActualWorkdays && actualStart && actualFinish
          ? {
              actualWorkdays: countWorkingDays(
                actualStart,
                actualFinish,
                getJobSkipSunday(plan),
                getJobHolidayDates(plan),
                machine,
                machineDowntime
              ),
            }
          : {}),
        ...(rank !== undefined ? { sortOrder: rank } : {}),
      };
    });
  };

  // P0-4: mảng plans đã qua Auto Progress (immutable map) — SSOT chung cho Tab đếm và KPI/bảng.
  const autoPlans = useMemo(() => {
    const autoCtx = {
      todayStr,
      skipSunday,
      skipHolidaysEnabled: excludeHolidays,
      configuredHolidays: configuredHolidayDates,
      downtime: machineDowntime,
    };
    const persistedOverrides = buildManualActualOverrides(plans);
    const autoMachines = new Set(
      plans.filter((plan) => plan.autoProgress && plan.status !== 'hold').map((plan) => plan.machine)
    );
    const scheduledPlans = Array.from(autoMachines).reduce((current, machine) => {
      const ordered = orderMachineJobsForCascade(current, machine);
        return recalculateAutoProgressMachine(
          machine,
          ordered,
          current,
          false,
          new Map([...persistedOverrides, ...manualActualOverridesRef.current])
        );
    }, plans);
    return scheduledPlans.map((plan) => applyAutoProgressToPlan(plan, autoCtx));
  }, [plans, todayStr, skipSunday, excludeHolidays, configuredHolidayDates, machineDowntime]);

  const formAutoSchedule = useMemo(() => {
    if (!formData.autoProgress || formData.status === 'hold' || !formData.machine) {
      return undefined;
    }
    const previewEntry: ExtendedPlanEntry = {
      ...formData,
      id: selectedPlan?.id ?? '__form_auto_progress__',
    };
    const candidate = selectedPlan
      ? plans.map((plan) => (plan.id === selectedPlan.id ? previewEntry : plan))
      : [previewEntry, ...plans];
    const ordered = orderMachineJobsForCascade(candidate, formData.machine);
    return recalculateAutoProgressMachine(
      formData.machine,
      ordered,
      candidate,
      false,
      manualActualOverridesRef.current
    ).find(
      (plan) => plan.id === previewEntry.id
    );
  }, [
    formData,
    selectedPlan,
    plans,
    todayStr,
    skipSunday,
    machineDowntime,
    holidayDates,
  ]);

  const manualActualState = useMemo(() => {
    if (!selectedPlan) return false;
    return (
      actualStartManualRef.current ||
      actualFinishManualRef.current ||
      manualActualOverridesRef.current.has(selectedPlan.id)
    );
  }, [formData.actualStart, formData.actualFinish, formData.autoProgress, selectedPlan]);

  const tailAnchor = useMemo(() => {
    if (!selectedPlan || !formData.machine) return null;
    return findPreviousActiveActualFinish(plans, selectedPlan.id, formData.machine);
  }, [plans, selectedPlan, formData.machine]);

  const actualChainLinked = useMemo(() => {
    if (!selectedPlan || !formData.machine) return false;
    const previewPlan = {
      ...selectedPlan,
      actualStart: formData.actualStart || selectedPlan.actualStart,
      actualFinish: formData.actualFinish || selectedPlan.actualFinish,
    };
    const previewPlans = plans.map((plan) =>
      plan.id === selectedPlan.id ? previewPlan : plan
    );
    return isActualChainLinked(
      previewPlans,
      selectedPlan.id,
      formData.machine,
      getJobSkipSunday(formData),
      (date) => {
        const finishDate = parseISO(date);
        const dayAfterFinish = isValid(finishDate)
          ? format(addDays(finishDate, 1), 'yyyy-MM-dd')
          : date;
        return findFirstAvailableOnOrAfter(
          dayAfterFinish,
          formData.machine,
          formData.shift,
          getJobSkipSunday(formData),
          machineDowntime,
          getJobHolidayDates(formData)
        );
      }
    );
  }, [
    plans,
    selectedPlan,
    formData.machine,
    formData.shift,
    formData.actualStart,
    formData.actualFinish,
    formData.skipSunday,
    formData.skipHolidays,
    skipSunday,
    excludeHolidays,
    machineDowntime,
    configuredHolidayDates,
  ]);

  const tailAttachState = useMemo(
    () =>
      getTailAttachState({
        selectedPlan: Boolean(selectedPlan),
        tailAnchor,
        autoProgress: formData.autoProgress === true,
        manualActualState: manualActualState || !actualChainLinked,
        tailAttached: formData.tailAttached === true || tailCascadePending,
      }),
    [
      selectedPlan,
      tailAnchor,
      formData.autoProgress,
      formData.tailAttached,
      tailCascadePending,
      manualActualState,
      actualChainLinked,
    ]
  );

  const categoryPlans = useMemo(() => {
    if (activeCategoryTab === 'all') return autoPlans;
    return autoPlans.filter((p) => featureGetMachineCategory(p.machine) === activeCategoryTab);
  }, [autoPlans, activeCategoryTab]);

  // Số MÁY (distinct machine) theo từng nhóm phân loại — KHÔNG đếm theo số job.
  // Một máy dù có bao nhiêu job cũng chỉ tính 1; gom trùng theo tên máy đã chuẩn hóa (canonical).
  const categoryCounts = useMemo(() => {
    const allMachines = new Set<string>();
    const perCategory: Record<MachineCategory, Set<string>> = {
      large: new Set<string>(),
      small: new Set<string>(),
      portable: new Set<string>(),
      other: new Set<string>(),
    };
    autoPlans.forEach((p) => {
      const rawName = (p.machine || '').trim();
      if (!rawName) return;
      const canonical = featureNormalizeMachineName(rawName) || rawName;
      const category = featureGetMachineCategory(rawName);
      allMachines.add(canonical);
      perCategory[category].add(canonical);
    });
    return {
      all: allMachines.size,
      large: perCategory.large.size,
      small: perCategory.small.size,
      portable: perCategory.portable.size,
      other: perCategory.other.size,
    };
  }, [autoPlans]);


  const availableMachinesForTab = useMemo(() => {
    if (activeCategoryTab === 'all') return machineCatalog;
    return machineCatalog.filter((m) => m.category === activeCategoryTab);
  }, [activeCategoryTab, machineCatalog]);

  const projectList = useMemo(() => {
    // Gộp Tên Dự Án từ master data + các project đang có trong plans để bộ lọc không bị thiếu.
    const fromPlans = categoryPlans.map((x) => x.project).filter(Boolean);
    const fromCatalog = projectCatalog.map((p) => p.name).filter(Boolean);
    const seen = new Set<string>();
    const result: string[] = [];
    [...fromPlans, ...fromCatalog].forEach((name) => {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(name);
    });
    return result;
  }, [categoryPlans, projectCatalog]);

  const filteredPlans = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    // Job đã hoàn thành quá COMPLETED_HIDE_AFTER_DAYS ngày bị ẩn mặc định (trừ khi bật "Hiện job đã hoàn thành").
    const completedCutoff = format(
      addDays(parseISO(todayStr), -COMPLETED_HIDE_AFTER_DAYS),
      'yyyy-MM-dd'
    );
    // categoryPlans đã được áp Auto Progress (chỉ đọc) — chỉ còn lọc.
    return categoryPlans.filter((plan) => {
      const searchMatch =
        !term ||
        plan.jobNo.toLowerCase().includes(term) ||
        plan.project.toLowerCase().includes(term) ||
        plan.drawingNo.toLowerCase().includes(term) ||
        plan.description.toLowerCase().includes(term) ||
        plan.machine.toLowerCase().includes(term);

      const projectMatch = projectFilter === 'all' || plan.project === projectFilter;
      const machineMatch =
        machineFilter === 'all' ||
        normalizeMachineKey(plan.machine) === normalizeMachineKey(machineFilter);

      // Dùng CHUNG hàm phân loại với KPI card → bộ lọc khớp đúng số trên card.
      const displayStatus = getPlanDisplayStatus(plan, todayStr, machineDowntime);
      const statusMatch = statusFilter === 'all' || displayStatus === statusFilter;

      const isCompleted = plan.status === 'completed' || plan.progress >= 100;
      const completedDate = plan.actualFinish || plan.finishDate || '';
      const hiddenCompleted =
        !showCompleted &&
        isCompleted &&
        completedDate !== '' &&
        completedDate < completedCutoff;

      return searchMatch && projectMatch && machineMatch && statusMatch && !hiddenCompleted;
    });
  }, [
    categoryPlans,
    searchTerm,
    projectFilter,
    machineFilter,
    statusFilter,
    todayStr,
    showCompleted,
    machineDowntime,
  ]);

  const kpiStats = useMemo(() => {
    const total = filteredPlans.length;
    let running = 0;
    let completed = 0;
    let delay = 0;
    let hold = 0;
    let planned = 0;
    let completedHours = 0;

    filteredPlans.forEach((plan) => {
      switch (getPlanDisplayStatus(plan, todayStr, machineDowntime)) {
        case 'hold':
          hold += 1;
          break;
        case 'completed':
          completed += 1;
          completedHours += Number(plan.totalHours) || 0;
          break;
        case 'delay':
          delay += 1;
          break;
        case 'running':
          running += 1;
          break;
        case 'planned':
          planned += 1;
          break;
      }
    });

    const activeMachines = new Set(
      filteredPlans
        .filter((plan) => {
          const ds = getPlanDisplayStatus(plan, todayStr, machineDowntime);
          return ds === 'running' || ds === 'delay';
        })
        .map((plan) => plan.machine)
    ).size;

    return {
      total,
      running,
      completed,
      delay,
      hold,
      planned,
      completedHours: Math.round(completedHours),
      activeMachines,
    };
  }, [filteredPlans, todayStr, machineDowntime]);

  const groupedPlans = useMemo(() => {
    const grouped = new Map<string, ExtendedPlanEntry[]>();
    filteredPlans.forEach((plan) => {
      if (!grouped.has(plan.machine)) grouped.set(plan.machine, []);
      grouped.get(plan.machine)?.push(plan);
    });
    // Dùng chung getOrderedMachineJobs để thứ tự bảng/cascade/anchor không lệch nhau.
    grouped.forEach((jobs, machine) => {
      const ordered = getOrderedMachineJobs([...jobs], machine);
      jobs.splice(0, jobs.length, ...ordered);
    });
    return grouped;
  }, [filteredPlans]);

  useEffect(() => {
    setExpandedMachines((previous) => {
      let changed = false;
      const next = { ...previous };
      groupedPlans.forEach((_, machine) => {
        if (!(machine in next)) {
          next[machine] = true;
          changed = true;
        }
      });
      return changed ? next : previous;
    });
  }, [groupedPlans]);

  useEffect(() => {
    try {
      localStorage.setItem(MACHINE_EXPANSION_STORAGE_KEY, JSON.stringify(expandedMachines));
    } catch {
      /* ignore storage errors */
    }
  }, [expandedMachines]);

  const toggleMachine = (machine: string) => {
    setExpandedMachines((previous) => ({
      ...previous,
      [machine]: !(previous[machine] ?? true),
    }));
  };

  const cascadeActualSchedule = (
    machine: string,
    orderedJobs: ExtendedPlanEntry[],
    currentPlans: ExtendedPlanEntry[] = plans,
    updateSortOrder = true,
    manualOverrides?: Map<string, { actualStart?: string; actualFinish?: string }>,
    scheduleHolidays: readonly string[] = holidayDates,
    scheduleSkipSunday = skipSunday,
    configuredHolidays: readonly string[] = configuredHolidayDates
  ): ExtendedPlanEntry[] => {
    const jobs = orderedJobs.filter((job) => job.machine === machine);
    const activeJobs = jobs.filter((job) => job.status !== 'hold');
    const orderMap = updateSortOrder
      ? new Map(jobs.map((job, index) => [job.id, index + 1]))
      : null;
    const actualDates = cascadeActualScheduleDates(activeJobs, {
      getWorkingDays: (job) =>
        Math.max(
          0,
          derivePlanDays(Number(job.totalHours) || 0, job.shift) ||
            Number(job.days) ||
            0
        ),
      countWorkingDays: (start, finish, job) =>
        countWorkingDays(
          start,
          finish,
          job ? getJobSkipSunday(job) : scheduleSkipSunday,
          job ? getJobHolidayDates(job, configuredHolidays) : scheduleHolidays,
          machine,
          machineDowntime
        ),
      startFromFinish: (finish, job, workingDays) => {
        const jobSkipSunday = getJobSkipSunday(job);
        const jobHolidayDates = getJobHolidayDates(job, configuredHolidays);
        const calendar = getShiftCalendarCached(machine, job.shift, jobSkipSunday);
        let cursor = parseISO(finish);
        let remaining = Math.ceil(workingDays);
        if (remaining <= 0) return finish;
        for (let i = 0; i < 3660; i += 1) {
          const date = format(cursor, 'yyyy-MM-dd');
          if (
            getMachineDayCapacity({
              machine,
              date,
              calendar,
              downtime: machineDowntime,
              holidays: jobHolidayDates,
            })
              .totalHours > 0
          ) {
            remaining -= 1;
            if (remaining <= 0) return date;
          }
          cursor = addDays(cursor, -1);
        }
        return finish;
      },
      findFirstAvailableAfter: (finish, job) => {
        const finishDate = parseISO(finish);
        const dayAfterFinish = isValid(finishDate)
          ? format(addDays(finishDate, 1), 'yyyy-MM-dd')
          : finish;
        return findFirstAvailableOnOrAfter(
          dayAfterFinish,
          machine,
          job.shift,
          getJobSkipSunday(job),
          machineDowntime,
          getJobHolidayDates(job, configuredHolidays)
        );
      },
      finishFromStart: (start, job, duration) =>
        duration.calendarDays !== null
          ? format(addDays(parseISO(start), duration.calendarDays), 'yyyy-MM-dd')
          : addWorkingDaysAfter(
              start,
              duration.workingDays - 1,
              machine,
              job.shift,
              getJobSkipSunday(job),
              machineDowntime,
              getJobHolidayDates(job, configuredHolidays)
            ),
    }, manualOverrides);

    return currentPlans.map((plan) => {
      if (plan.machine !== machine) return plan;
      const rank = orderMap?.get(plan.id);
      const actual = actualDates.get(plan.id);
      if (rank === undefined && !actual) return plan;
      const { actualWorkdays: calculatedWorkdays, ...actualDatesToApply } = actual ?? {};
      return {
        ...plan,
        ...actualDatesToApply,
        ...(!plan.manualActualWorkdays && calculatedWorkdays !== undefined
          ? { actualWorkdays: calculatedWorkdays }
          : {}),
        ...(rank !== undefined ? { sortOrder: rank } : {}),
      };
    });
  };

  /**
   * Cascade Actual dates cho nhóm MANUAL (không autoProgress).
   * Job FIXED/COMPLETED giữ nguyên; job chưa xong nối đuôi sau Act. Finish của job liền trước.
   * Trả về plans đã cập nhật Actual Start/Finish + sortOrder.
   */
  const cascadeActualScheduleWithFixedJobs = (
    machine: string,
    orderedJobs: ExtendedPlanEntry[],
    currentPlans: ExtendedPlanEntry[] = plans,
    updateSortOrder = true,
    manualOverrides?: Map<string, { actualStart?: string; actualFinish?: string }>,
    scheduleHolidays: readonly string[] = holidayDates,
    scheduleSkipSunday = skipSunday,
    configuredHolidays: readonly string[] = configuredHolidayDates
  ): ExtendedPlanEntry[] => {
    const jobs = orderedJobs.filter((job) => job.machine === machine);
    const activeJobs = jobs.filter((job) => job.status !== 'hold');
    const orderMap = updateSortOrder
      ? new Map(jobs.map((job, index) => [job.id, index + 1]))
      : null;
    const actualDates = cascadeActualDatesForMachineOrder(activeJobs, {
      getWorkingDays: (job) =>
        job.manualActualWorkdays
          ? Math.max(0, Math.ceil(Number(job.actualWorkdays) || 0))
          : Math.max(
              0,
              derivePlanDays(Number(job.totalHours) || 0, job.shift) ||
                Number(job.days) ||
                0
            ),
      countWorkingDays: (start, finish, job) =>
        countWorkingDays(
          start,
          finish,
          job ? getJobSkipSunday(job) : scheduleSkipSunday,
          job ? getJobHolidayDates(job, configuredHolidays) : scheduleHolidays,
          machine,
          machineDowntime
        ),
      startFromFinish: (finish, job, workingDays) => {
        const jobSkipSunday = getJobSkipSunday(job);
        const jobHolidayDates = getJobHolidayDates(job, configuredHolidays);
        const calendar = getShiftCalendarCached(machine, job.shift, jobSkipSunday);
        let cursor = parseISO(finish);
        let remaining = Math.ceil(workingDays);
        if (remaining <= 0) return finish;
        for (let i = 0; i < 3660; i += 1) {
          const date = format(cursor, 'yyyy-MM-dd');
          if (
            getMachineDayCapacity({
              machine,
              date,
              calendar,
              downtime: machineDowntime,
              holidays: jobHolidayDates,
            })
              .totalHours > 0
          ) {
            remaining -= 1;
            if (remaining <= 0) return date;
          }
          cursor = addDays(cursor, -1);
        }
        return finish;
      },
      findFirstAvailableAfter: (finish, job) => {
        const finishDate = parseISO(finish);
        const dayAfterFinish = isValid(finishDate)
          ? format(addDays(finishDate, 1), 'yyyy-MM-dd')
          : finish;
        return findFirstAvailableOnOrAfter(
          dayAfterFinish,
          machine,
          job.shift,
          getJobSkipSunday(job),
          machineDowntime,
          getJobHolidayDates(job, configuredHolidays)
        );
      },
      finishFromStart: (start, job, duration) =>
        addWorkingDaysAfter(
          start,
          duration.workingDays - 1,
          machine,
          job.shift,
          getJobSkipSunday(job),
          machineDowntime,
          getJobHolidayDates(job, configuredHolidays)
        ),
    }, manualOverrides);

    return currentPlans.map((plan) => {
      if (plan.machine !== machine) return plan;
      const rank = orderMap?.get(plan.id);
      const actual = actualDates.get(plan.id);
      if (rank === undefined && !actual) return plan;
      const { actualWorkdays: calculatedWorkdays, ...actualDatesToApply } = actual ?? {};
      return {
        ...plan,
        ...actualDatesToApply,
        ...(!plan.manualActualWorkdays && calculatedWorkdays !== undefined
          ? { actualWorkdays: calculatedWorkdays }
          : {}),
        ...(rank !== undefined ? { sortOrder: rank } : {}),
      };
    });
  };

  const addHolidayDraft = () => {
    if (!holidayStartDateInput || !holidayEndDateInput) {
      toast.error('Chọn ngày bắt đầu và kết thúc kỳ nghỉ');
      return;
    }
    if (holidayStartDateInput > holidayEndDateInput) {
      toast.error('Ngày kết thúc không được trước ngày bắt đầu');
      return;
    }
    const existingDates = new Set(holidayDraft.map((holiday) => holiday.date));
    const requestedDates = eachDayOfInterval({
      start: parseISO(holidayStartDateInput),
      end: parseISO(holidayEndDateInput),
    }).map((date) => format(date, 'yyyy-MM-dd'));
    const newHolidays = requestedDates
      .filter((date) => !existingDates.has(date))
      .map((date) => ({ date, label: holidayLabelInput.trim() }));
    if (newHolidays.length === 0) {
      toast.warning('Các ngày trong khoảng này đã có trong lịch nghỉ');
      return;
    }
    setHolidayDraft((previous) =>
      [...previous, ...newHolidays].sort((a, b) => a.date.localeCompare(b.date))
    );
    if (newHolidays.length < requestedDates.length) {
      toast.info(`Đã thêm ${newHolidays.length} ngày; bỏ qua ngày đã có`);
    }
    setHolidayStartDateInput('');
    setHolidayEndDateInput('');
    setHolidayLabelInput('');
  };

  const saveHolidayCalendar = async () => {
    if (!canEditOrDelete || isSavingHolidays) return;
    const nextHolidays = [...holidayDraft]
      .filter((holiday) => /^\d{4}-\d{2}-\d{2}$/.test(holiday.date))
      .sort((a, b) => a.date.localeCompare(b.date));
    setIsSavingHolidays(true);
    try {
      let latestHolidays: ProductionPlanHoliday[];
      try {
        latestHolidays = await loadProductionPlanHolidays();
      } catch {
        toast.error('Không tải được lịch nghỉ mới nhất');
        return;
      }
      const knownDates = new Set(holidays.map((h) => h.date));
      const serverOnly = latestHolidays.filter((h) => !knownDates.has(h.date));
      if (serverOnly.length > 0) {
        toast.warning(
          `Lịch nghỉ vừa được người khác cập nhật (${serverOnly.length} ngày mới). Vui lòng tải lại trước khi lưu.`
        );
        return;
      }
      await saveProductionPlanHolidays(nextHolidays);
      setHolidays(nextHolidays);
      const nextHolidayDates = excludeHolidays
        ? nextHolidays.map((holiday) => holiday.date)
        : [];
      let rescheduledPlans = plans;
      const machines = Array.from(new Set(plans.map((plan) => plan.machine).filter(Boolean)));
      const nextConfiguredHolidayDates = nextHolidays.map((holiday) => holiday.date);
      machines.forEach((machine) => {
        rescheduledPlans = cascadeActualScheduleWithFixedJobs(
          machine,
          getOrderedMachineJobs(rescheduledPlans, machine),
          rescheduledPlans,
          false,
          buildManualActualOverrides(rescheduledPlans),
          nextHolidayDates,
          skipSunday,
          nextConfiguredHolidayDates
        );
      });
      rescheduledPlans = rescheduledPlans.map((plan) =>
        !plan.manualActualWorkdays && plan.actualStart && plan.actualFinish
          ? {
              ...plan,
              actualWorkdays: countWorkingDays(
                plan.actualStart,
                plan.actualFinish,
                getJobSkipSunday(plan),
                getJobHolidayDates(plan, nextConfiguredHolidayDates),
                plan.machine,
                machineDowntime
              ),
            }
          : plan
      );
      const scheduleChanged = rescheduledPlans.some((plan, index) =>
        plan.actualStart !== plans[index]?.actualStart ||
        plan.actualFinish !== plans[index]?.actualFinish ||
        plan.actualWorkdays !== plans[index]?.actualWorkdays
      );
      if (scheduleChanged && !(await savePlans(rescheduledPlans))) {
        toast.warning('Đã lưu lịch nghỉ lễ, nhưng lịch Actual chưa được cập nhật do có xung đột.');
        return;
      }
      setIsHolidayDialogOpen(false);
      toast.success(
        scheduleChanged
          ? 'Đã lưu lịch nghỉ lễ và cập nhật chuỗi Actual'
          : 'Đã lưu lịch nghỉ lễ dùng chung'
      );
    } catch (error) {
      console.error('Không thể lưu lịch nghỉ lễ:', error);
      toast.error(error instanceof Error ? error.message : 'Không thể lưu lịch nghỉ lễ');
    } finally {
      setIsSavingHolidays(false);
    }
  };

  const notifyActualCascadeResult = (
    label: string,
    next: ExtendedPlanEntry[],
    previousConflicts: Set<string>
  ): boolean => {
    const introduced = getScheduleConflicts(next).find((c) => !previousConflicts.has(c.key));
    if (!introduced) return false;
    const overlapText =
      introduced.overlapStart === introduced.overlapEnd
          ? `ngày ${formatDateVN(introduced.overlapStart)}`
          : `từ ${formatDateVN(introduced.overlapStart)} đến ${formatDateVN(introduced.overlapEnd)}`;
    toast.warning(
      `Sau khi ${label}: Job ${introduced.first.jobNo} trùng ${overlapText} với ` +
        `Job ${introduced.second.jobNo} trên máy ${machineLabel(introduced.first.machine)} — ` +
        `vui lòng kiểm tra lại`
    );
    return true;
  };

  const isPlanLocked = (plan: ExtendedPlanEntry): boolean =>
    plan.status === 'completed' ||
    plan.status === 'running' ||
    Number(plan.progress) >= 100 ||
    Number(plan.progress) > 0 ||
    Number(plan.qtyCompleted) > 0 ||
    plan.manualActualStart === true ||
    plan.manualActualFinish === true;

  const isJobLockedForReorder = (plan: ExtendedPlanEntry): boolean => {
    const raw = plans.find((candidate) => candidate.id === plan.id) ?? plan;
    const auto = autoPlans.find((candidate) => candidate.id === plan.id);
    return isPlanLocked(raw) || (auto ? isPlanLocked(auto) : false);
  };

  const clearManualFlagsIfReschedulable = (plan: ExtendedPlanEntry): ExtendedPlanEntry => {
    if (isJobLockedForReorder(plan)) return plan;
    return {
      ...plan,
      manualActualStart: false,
      manualActualFinish: false,
    };
  };

  /** Đẩy ↑/↓ cập nhật thứ tự và cascade riêng ngày chạy thực tế. */
  const applyMachineOrder = async (
    machine: string,
    machineJobs: ExtendedPlanEntry[]
  ): Promise<void> => {
    if (!canEditOrDelete) return;
    const previousConflicts = new Set(getScheduleConflicts(plans).map((c) => c.key));
    const reorderedIds = new Set(machineJobs.map((job) => job.id));
    const autoById = new Map(autoPlans.map((plan) => [plan.id, plan]));
    const cleanedPlans = plans.map((plan) => {
      if (plan.machine !== machine) return plan;

      const auto = autoById.get(plan.id);
      if (auto && isPlanLocked(auto)) {
        return auto;
      }

      return clearManualFlagsIfReschedulable(plan);
    });
    const cleanedById = new Map(cleanedPlans.map((plan) => [plan.id, plan]));
    const beforeById = new Map(cleanedPlans.map((plan) => [plan.id, plan]));
    let visibleIndex = 0;
    const fullMachineOrder = orderMachineJobsForCascade(cleanedPlans, machine)
      .map((job) =>
        reorderedIds.has(job.id)
          ? (cleanedById.get(machineJobs[visibleIndex++].id) ?? job)
          : job
      );

    const baseOverrides = new Map([
      ...buildManualActualOverrides(plans),
      ...manualActualOverridesRef.current,
    ]);
    const filteredOverrides = new Map<
      string,
      { actualStart?: string; actualFinish?: string }
    >();
    for (const [id, value] of baseOverrides.entries()) {
      const target = cleanedPlans.find((plan) => plan.id === id);
      if (!target || isPlanLocked(target)) {
        filteredOverrides.set(id, value);
      } else {
        manualActualOverridesRef.current.delete(id);
      }
    }
    const cascaded = cascadeActualScheduleWithFixedJobs(
      machine,
      fullMachineOrder,
      cleanedPlans,
      true,
      filteredOverrides
    );
    const next = cascaded.map((job) => {
      const before = beforeById.get(job.id);
      const changed =
        !before ||
        before.actualStart !== job.actualStart ||
        before.actualFinish !== job.actualFinish;
      return changed ? { ...job, tailAttached: false } : job;
    });
    if (!(await savePlans(next))) return;
    const hasWarning = notifyActualCascadeResult(
      `đổi thứ tự máy ${machine}`,
      next,
      previousConflicts
    );
    if (!hasWarning) {
      toast.success(`Đã đổi thứ tự và cascade Actual cho máy ${machineLabel(machine)}`);
    }
  };

  /**
   * Xếp thứ tự nhóm máy khi BỎ HOLD: đặt Job vừa bỏ Hold vào ĐÚNG vị trí — NGAY SAU các Job đã
   * CHẠY trong khoảng Hold (có Act. Start <= hôm nay và mốc kết thúc >= mốc Hold), và TRƯỚC các
   * Job còn lại. Nếu không có Job nào chạy trong khoảng Hold → giữ nguyên vị trí cũ của Job.
   * Thứ tự tương đối của các Job khác được giữ: theo sortOrder nếu nhóm đã ghim, ngược lại theo Act. Start.
   */
  const orderMachineJobsForUnhold = (
    list: ExtendedPlanEntry[],
    machine: string,
    holdJobId: string,
    holdStart: string,
    todayIso: string
  ): ExtendedPlanEntry[] => {
    const ordered = getOrderedMachineJobs(list, machine);
    const originalIndex = ordered.findIndex((job) => job.id === holdJobId);
    if (originalIndex < 0) return ordered;

    const holdJob = ordered[originalIndex];
    const others = ordered.filter((job) => job.id !== holdJobId);

    let lastRanIndex = -1;
    if (holdStart) {
      others.forEach((job, idx) => {
        const end = job.actualFinish || (job.actualStart ? todayIso : '');
        const ranDuringHold =
          !!job.actualStart && !!end && end >= holdStart && job.actualStart <= todayIso;
        if (ranDuringHold) lastRanIndex = idx;
      });
    }
    const insertAt = lastRanIndex >= 0 ? lastRanIndex + 1 : Math.min(originalIndex, others.length);
    others.splice(insertAt, 0, holdJob);
    return others;
  };

  const handleMoveUp = async (plan: ExtendedPlanEntry) => {
    if (isJobLockedForReorder(plan)) {
      toast.warning('Job đã hoàn thành/đã chạy — không thể đổi thứ tự.');
      return;
    }
    const group = groupedPlans.get(plan.machine) ?? [];
    const index = group.findIndex((p) => p.id === plan.id);
    if (index <= 0) return;
    const ordered = [...group];
    [ordered[index - 1], ordered[index]] = [ordered[index], ordered[index - 1]];
    await applyMachineOrder(plan.machine, ordered);
  };

  const handleMoveDown = async (plan: ExtendedPlanEntry) => {
    if (isJobLockedForReorder(plan)) {
      toast.warning('Job đã hoàn thành/đã chạy — không thể đổi thứ tự.');
      return;
    }
    const group = groupedPlans.get(plan.machine) ?? [];
    const index = group.findIndex((p) => p.id === plan.id);
    if (index < 0 || index >= group.length - 1) return;
    const ordered = [...group];
    [ordered[index], ordered[index + 1]] = [ordered[index + 1], ordered[index]];
    await applyMachineOrder(plan.machine, ordered);
  };

  const handleResetSortOrder = async (machine: string) => {
    if (!canEditOrDelete) return;
    const ordered = getOrderedMachineJobs(plans, machine);
    const cleared = plans.map((plan) =>
      plan.machine === machine ? { ...plan, sortOrder: null } : plan
    );
    const previousConflicts = new Set(getScheduleConflicts(plans).map((c) => c.key));
    const next = cascadeActualSchedule(
      machine,
      ordered,
      cleared,
      false,
      new Map([...buildManualActualOverrides(cleared), ...manualActualOverridesRef.current])
    );
    if (!(await savePlans(next))) return;
    const hasWarning = notifyActualCascadeResult(`xếp lại máy ${machine}`, next, previousConflicts);
    if (!hasWarning) {
      toast.success(`Đã xếp lại chuỗi Actual Start/Finish cho máy ${machineLabel(machine)}`);
    }
  };

  /**
   * Khi thêm dòng MỚI (Job mới / Op mới khi chuyển máy / import Excel) vào một nhóm máy đang ở
   * chế độ THỦ CÔNG (TOÀN BỘ dòng cũ đã có sortOrder > 0), gán luôn sortOrder = (max + 1) cho
   * dòng mới để nhóm giữ nguyên trạng thái thủ công, KHÔNG bị "trộn" (trộn sẽ khiến cả nhóm tự
   * sắp lại theo Act. Start và mất thứ tự đã đẩy tay). Nhóm auto (chưa ghim) → để null cho auto.
   */
  const assignSortOrderForNewEntries = (
    currentPlans: ExtendedPlanEntry[],
    newEntries: ExtendedPlanEntry[]
  ): ExtendedPlanEntry[] => {
    const isManual = (value: ExtendedPlanEntry['sortOrder']) =>
      typeof value === 'number' && value > 0;
    const manualStats = new Map<string, { total: number; manual: number }>();
    const maxRank = new Map<string, number>();
    currentPlans.forEach((plan) => {
      const stat = manualStats.get(plan.machine) ?? { total: 0, manual: 0 };
      stat.total += 1;
      if (isManual(plan.sortOrder)) {
        stat.manual += 1;
        maxRank.set(
          plan.machine,
          Math.max(maxRank.get(plan.machine) ?? 0, plan.sortOrder as number)
        );
      }
      manualStats.set(plan.machine, stat);
    });
    return newEntries.map((entry) => {
      const stat = manualStats.get(entry.machine);
      const groupFullyManual = !!stat && stat.total > 0 && stat.manual === stat.total;
      if (!groupFullyManual) {
        if (stat) manualStats.set(entry.machine, { total: stat.total + 1, manual: stat.manual });
        return { ...entry, sortOrder: null };
      }
      const rank = (maxRank.get(entry.machine) ?? 0) + 1;
      maxRank.set(entry.machine, rank);
      manualStats.set(entry.machine, {
        total: (stat?.total ?? 0) + 1,
        manual: (stat?.manual ?? 0) + 1,
      });
      return { ...entry, sortOrder: rank };
    });
  };

  // Fix: prune selectedIds khi filter thay đổi
  useEffect(() => {
    setSelectedIds((prev) =>
      prev.filter((id) => filteredPlans.some((p) => p.id === id))
    );
  }, [filteredPlans]);

  // Xếp lại chuỗi chạy thực tế; Plan Start/Finish không tham gia tính ngày.
  const cascadeScheduleForMachine = async (targetMachine: string) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền điều độ kế hoạch sản xuất');
      return;
    }
    const machineJobs = plans.filter((plan) => plan.machine === targetMachine);
    const activeJobs = machineJobs.filter((job) => job.status !== 'hold');
    if (activeJobs.length === 0) {
      toast.info(
        `Máy ${machineLabel(targetMachine)} không có Job nào đang chiếm máy để xếp lại.`
      );
      return;
    }

    const ordered = getOrderedMachineJobs(plans, targetMachine);
    const previousConflicts = new Set(getScheduleConflicts(plans).map((c) => c.key));
    const next = cascadeActualSchedule(
      targetMachine,
      ordered,
      plans,
      false,
      new Map([...buildManualActualOverrides(plans), ...manualActualOverridesRef.current])
    );
    if (!(await savePlans(next))) return;
    const hasWarning = notifyActualCascadeResult(
      `xếp chuỗi máy ${targetMachine}`,
      next,
      previousConflicts
    );
    if (!hasWarning) {
      toast.success(
        `Đã xếp chuỗi Actual Start/Finish cho ${activeJobs.length} Job trên máy ${machineLabel(targetMachine)}`
      );
    }
  };

  // Excel parser
  const parsedExcelRows = useMemo(() => {
    if (!pasteRawText.trim()) return [];
    const lines = pasteRawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    return lines
      .map((line) => {
        const cols = line.split('\t');
        if (
          cols[0]?.toLowerCase().includes('job') ||
          cols[1]?.toLowerCase().includes('job')
        ) {
          return null;
        }
        const jobNo = (cols[0] || '').trim();
        const project = (cols[1] || '').trim();
        const machine = featureNormalizeMachineName(cols[2] || '');
        const drawingNo = (cols[3] || '').trim();
        const description = (cols[4] || '').trim();
        const startDate = parseExcelDate(cols[5]);
        const finishDate = parseExcelDate(cols[6]);
        const qty = parseExcelNumber(cols[7], 1);
        const hours = parseExcelNumber(cols[8], 0);
        const shift = featureNormalizeShiftValue(cols[9] || '10h/2shift');
        const autoProgressFlag = (cols[10] || '').trim();
        const autoProgress =
          autoProgressFlag === ''
            ? true
            : /^(1|true|yes|y|on)$/i.test(autoProgressFlag);
        const rawOperation = parseExcelNumber(cols[11], 1);
        const operationNo = Math.max(1, Math.trunc(rawOperation || 1));

        const totalHours = Number((qty * hours).toFixed(1));
        const days = derivePlanDays(totalHours, shift);

        if (!jobNo && !machine) return null;

        const entry: ExtendedPlanEntry = {
          id: buildLocalId('plan'),
          jobNo: jobNo || 'NEW-JOB',
          project,
          machine: machine || 'MÁY PHAY DOOSAN',
          drawingNo,
          description,
          startDate,
          finishDate,
          actualStart: '',
          actualFinish: '',
          qty,
          qtyCompleted: 0,
          remaining: qty,
          hours,
          totalHours,
          setupHours: 0,
          shift,
          days,
          progress: 0,
          autoProgress,
          operationNo,
          status: 'planned',
          note: 'Imported from Excel',
        };
        return entry;
      })
      .filter((x): x is ExtendedPlanEntry => x !== null);
  }, [pasteRawText, skipSunday, machineDowntime]);

  const IMPORTABLE_FIELDS = [
    'project', 'machine', 'drawingNo', 'description',
    'startDate', 'finishDate', 'qty', 'hours', 'totalHours',
    'shift', 'days', 'autoProgress', 'operationNo',
  ] as const;

  function mergeImportedRow(
    existing: ExtendedPlanEntry,
    row: ExtendedPlanEntry
  ): ExtendedPlanEntry {
    const merged: ExtendedPlanEntry = { ...existing };
    for (const key of IMPORTABLE_FIELDS) {
      const v = (row as any)[key];
      if (v !== undefined) (merged as any)[key] = v;
    }
    // Recalc totalHours từ setupHours + qty × hours (giữ setup cũ, không bị parser xoá)
    const mergedSetup = Number(merged.setupHours) || 0;
    const mergedQty = Number(merged.qty) || 0;
    const mergedHours = Number(merged.hours) || 0;
    merged.totalHours = Number((mergedSetup + mergedQty * mergedHours).toFixed(1));
    return normalizePlanQuantities(merged);
  }

  const handleConfirmExcelImport = async () => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
      return;
    }
    if (parsedExcelRows.length === 0) {
      toast.error('Không đọc được dòng dữ liệu hợp lệ nào từ Excel');
      return;
    }
    const existingByKey = new Map(
      plans.map((plan) => [
        getProductionPlanImportKey(plan),
        plan,
      ])
    );
    const duplicates: string[] = [];
    const importedRows: ExtendedPlanEntry[] = [];
    parsedExcelRows.forEach((row) => {
      const key = getProductionPlanImportKey(row);
      const existing = existingByKey.get(key);
      if (existing) {
        duplicates.push(`${row.jobNo}${row.drawingNo ? ` / ${row.drawingNo}` : ''}`);
        const updated = { ...mergeImportedRow(existing, row), id: existing.id };
        const existingImportIndex = importedRows.findIndex((item) => item.id === existing.id);
        if (existingImportIndex >= 0) importedRows[existingImportIndex] = updated;
        else importedRows.push(updated);
        existingByKey.set(key, updated);
      } else {
        importedRows.push(row);
        existingByKey.set(key, row);
      }
    });
    if (duplicates.length > 0) {
      toast.info(`Đã cập nhật ${duplicates.length} dòng trùng Job No + Drawing No + Operation.`);
    }
    // B3: Cảnh báo nếu file import chưa điền cột 12 (Operation No) — mặc định Op 1.
    const jobsWithMultipleOps = new Set(
      plans
        .filter((p) => (p.operationNo ?? 1) > 1)
        .map((p) => (p.jobNo || '').trim().toLowerCase())
    );
    const importedJobNos = new Set(
      parsedExcelRows.map((r) => (r.jobNo || '').trim().toLowerCase())
    );
    const affectedJobNos = Array.from(jobsWithMultipleOps).filter((jn) => importedJobNos.has(jn));
    const allRowsDefaultOp = parsedExcelRows.every((r) => (r.operationNo ?? 1) === 1);
    if (affectedJobNos.length > 0 && allRowsDefaultOp) {
      toast.warning(
        `File chưa có cột Operation No (hoặc = 1) nên mặc định Op 1. Có ${affectedJobNos.length} Job đã có Op > 1 trong kế hoạch: ${affectedJobNos.slice(0, 3).join(', ')}${affectedJobNos.length > 3 ? '...' : ''}. Thêm cột 12 Operation No nếu cần cập nhật Op > 1.`
      );
    }
    const zeroTimeCount = importedRows.filter(
      (row) => (Number(row.totalHours) || 0) <= 0
    ).length;
    if (zeroTimeCount > 0) {
      toast.warning(
        `${zeroTimeCount} Job có Total Time = 0h; cần kiểm tra giờ máy và tránh mặc định Actual 1 ngày.`
      );
    }
    let next = [
      ...assignSortOrderForNewEntries(
        plans,
        importedRows.filter((row) => !plans.some((plan) => plan.id === row.id))
      ),
      ...plans.map((plan) => {
        const updated = importedRows.find((row) => row.id === plan.id);
        return updated ?? plan;
      }),
    ];
    const affectedAutoMachines = new Set(
      parsedExcelRows
        .filter((entry) => next.some((plan) => plan.machine === entry.machine && plan.autoProgress))
        .map((entry) => entry.machine)
    );
    affectedAutoMachines.forEach((machine) => {
      next = recalculateAutoProgressMachine(
        machine,
        orderMachineJobsForCascade(next, machine),
        next,
        false,
        new Map([...buildManualActualOverrides(next), ...manualActualOverridesRef.current])
      );
    });
    if (!(await savePlans(next))) return;
    toast.success(`Đã nhập thành công ${parsedExcelRows.length} Job từ Excel`);
    setPasteRawText('');
    setIsPasteModalOpen(false);
  };

  // Inline update (dùng calendar)
  const handleInlineUpdate = async (id: string, patch: Partial<ExtendedPlanEntry>) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
      return;
    }
    if ('actualWorkdays' in patch || patch.manualActualWorkdays === false) {
      const currentPlan = plans.find((plan) => plan.id === id);
      if (!currentPlan) return;
      const displayPlan = autoPlans.find((plan) => plan.id === id) ?? currentPlan;
      const isFixed =
        displayPlan.status === 'completed' ||
        displayPlan.progress >= 100 ||
        Number(displayPlan.qtyCompleted) > 0;
      if ('actualWorkdays' in patch && isFixed) {
        toast.warning('Job đã chạy/hoàn thành hoặc nhập Actual thủ công; không thể dời ngày.');
        return;
      }

      const updated = { ...currentPlan };
      if (patch.manualActualWorkdays === false) {
        updated.manualActualWorkdays = false;
        updated.tailAttached = false;
        updated.actualWorkdays = countWorkingDays(
          updated.actualStart || '',
          updated.actualFinish || '',
          getJobSkipSunday(updated),
          getJobHolidayDates(updated),
          updated.machine,
          machineDowntime
        );
        const next = plans.map((plan) => (plan.id === id ? updated : plan));
        if (await savePlans(next)) {
          toast.success('Đã chuyển Công ngày về tự tính');
        }
        return;
      }

      if (!updated.actualStart) {
        toast.error('Chưa có ngày Act. Start — không thể nhập Công ngày (Actual).');
        return;
      }
      const requestedWorkdays = Math.max(0, Number(patch.actualWorkdays) || 0);
      const actualFinish = addActualFinishFromWorkdays(
        updated.actualStart,
        requestedWorkdays,
        getJobSkipSunday(updated),
        getJobHolidayDates(updated),
        updated.machine,
        machineDowntime
      );
      if (!actualFinish || actualFinish < updated.actualStart) {
        toast.error('Không thể tính Act. Finish từ Công ngày đã nhập.');
        return;
      }
      updated.actualFinish = actualFinish;
      updated.actualWorkdays = requestedWorkdays;
      updated.manualActualWorkdays = true;
      updated.manualActualFinish = false;
      updated.tailAttached = false;
      const manualOverride = manualActualOverridesRef.current.get(id);
      if (manualOverride) {
        const nextOverride = { ...manualOverride };
        delete nextOverride.actualFinish;
        if (nextOverride.actualStart) manualActualOverridesRef.current.set(id, nextOverride);
        else manualActualOverridesRef.current.delete(id);
      }
      const candidate = plans.map((plan) => (plan.id === id ? updated : plan));
      const ordered = getOrderedMachineJobs(candidate, updated.machine);
      const targetIndex = ordered.findIndex((plan) => plan.id === id);
      if (targetIndex < 0) {
        toast.error('Không tìm thấy Job trong thứ tự máy để cascade Actual.');
        return;
      }
      const cascadeJobs = ordered.slice(targetIndex).map((plan) =>
        plan.id !== id && plan.manualActualFinish
          ? { ...plan, manualActualStart: true }
          : plan
      );
      const overrides = buildManualActualOverrides(candidate);
      overrides.set(id, {
        actualStart: updated.actualStart,
        actualFinish: updated.actualFinish,
      });
      const next = cascadeActualScheduleWithFixedJobs(
        updated.machine,
        cascadeJobs,
        candidate,
        false,
        overrides
      );
      if (await savePlans(next)) {
        toast.success('Đã cập nhật Công ngày, Act. Finish và cascade các Job phía sau');
      }
      return;
    }

    const next = plans.map((plan) => {
      if (plan.id !== id) return plan;
      const updated = { ...plan, ...patch };
      if (
        'actualStart' in patch ||
        'actualFinish' in patch ||
        'machine' in patch ||
        'shift' in patch ||
        'manualActualStart' in patch ||
        'manualActualFinish' in patch
      ) {
        updated.tailAttached = false;
      }

      if ('shift' in patch) {
        // Finish là trường NHẬP TAY → chỉ tính lại Days, không auto-calc Finish.
        updated.days = derivePlanDays(updated.totalHours, updated.shift);
      }

      if ('qtyCompleted' in patch || 'qty' in patch) {
        const normalized = normalizePlanQuantities(updated);
        Object.assign(updated, normalized);
        if (updated.status !== 'hold') {
          // Dùng qtyCompleted >= qty thay vì progress >= 100: progress bị Math.round
          // nên 199/200 = 100% nhưng thực tế vẫn còn 1 cái → không được coi là completed.
          updated.status =
            updated.qtyCompleted >= updated.qty && updated.qty > 0
              ? 'completed'
            : updated.progress > 0 &&
              (!updated.actualStart || updated.actualStart <= getTodayStr())
              ? 'running'
              : 'planned';
        }
      }

      // KHÔNG persist tiến độ ảo theo thời gian xuống DB: số % đó do useMemo `autoPlans`
      // tính lại ngay trên bảng ở mỗi lần render. Lưu vào DB sẽ khiến dữ liệu bị "kẹt"
      // (VD dòng 100% do bug cũ) và lần sau guard lại skip, không tự sửa được nữa.
      return updated;
    });
    const autoMachines = new Set(
      next
        .filter((plan) => plan.autoProgress && plan.status !== 'hold')
        .map((plan) => plan.machine)
    );
    let scheduledNext = next;
    autoMachines.forEach((machine) => {
      scheduledNext = recalculateAutoProgressMachine(
        machine,
        orderMachineJobsForCascade(scheduledNext, machine),
        scheduledNext,
        false,
        new Map([
          ...buildManualActualOverrides(scheduledNext),
          ...manualActualOverridesRef.current,
        ])
      );
    });
    await savePlans(scheduledNext);
  };

  // Conflict warnings trong Dialog
  const formConflicts = useMemo(() => {
    // Job đang HOLD không chiếm máy → không có cảnh báo trùng lịch/downtime.
    if (formData.status === 'hold') {
      return { schedule: null, downtime: null };
    }
    const scheduleFieldsChanged =
      !selectedPlan ||
      selectedPlan.machine !== formData.machine ||
      (selectedPlan.actualStart || '') !== (formData.actualStart || '') ||
      (selectedPlan.actualFinish || '') !== (formData.actualFinish || '');
    if (!scheduleFieldsChanged) return { schedule: null, downtime: null };

    // Downtime: máy đang ngừng — xét theo khoảng Actual đang chiếm máy.
    const downtime =
      formData.machine && formData.actualStart
        ? findDowntimeConflict(
            formData.machine,
            formData.actualStart,
            formData.actualFinish || getTodayStr(),
            machineDowntime,
            formData.status
          )
        : null;

    // Schedule: dùng CHUNG bộ kiểm tra với lúc lưu (getScheduleConflicts), kể cả Job cố định.
    // Job sửa đang ở trạng thái cố định (completed/100%) → bản thân không cần cảnh báo.
    if (
      !formData.machine ||
      formData.status === 'completed' ||
      formData.progress >= 100
    ) {
      return { schedule: null, downtime };
    }
    const selfEntry = { ...formData, id: '__form__' } as ExtendedPlanEntry;
    const conflict = findScheduleConflictFor(
      selfEntry,
      autoPlans.filter((p) => p.id !== selectedPlan?.id)
    );
    const other = conflict
      ? conflict.first.id === selfEntry.id
        ? conflict.second
        : conflict.first
      : null;
    return {
      schedule: conflict && other
        ? { job: other, overlapStart: conflict.overlapStart, overlapEnd: conflict.overlapEnd }
        : null,
      downtime,
    };
  }, [
    formData.machine,
    formData.startDate,
    formData.finishDate,
    formData.actualStart,
    formData.actualFinish,
    formData.status,
    formData.progress,
    autoPlans,
    selectedPlan,
    machineDowntime,
  ]);

  const updateFormCalculations = (patch: Partial<Omit<ExtendedPlanEntry, 'id'>>) => {
    const dateOrMachineChanged =
      'startDate' in patch ||
      'finishDate' in patch ||
      'actualStart' in patch ||
      'actualFinish' in patch ||
      'actualWorkdays' in patch ||
      'manualActualWorkdays' in patch ||
      'machine' in patch ||
      'shift' in patch ||
      'manualActualStart' in patch ||
      'manualActualFinish' in patch ||
      'skipSunday' in patch ||
      'skipHolidays' in patch;
    if (dateOrMachineChanged && tailCascadePending) clearTailCascadePending();

    const isEditingWorkdays =
      'actualWorkdays' in patch || 'manualActualWorkdays' in patch;
    if (isEditingWorkdays) {
      const actualStart = (patch.actualStart ?? formData.actualStart ?? '').trim();
      if (!actualStart) {
        toast.error('Chưa có ngày Act. Start — không thể nhập Công ngày (Actual).');
        return;
      }
    }
    // Suy dẫn các trường tính toán (qty/qtyCompleted/remaining/totalHours/days/progress).
    // Ngoài ra có 2 ngoại lệ ĐƯỢC PHÉP đụng vào ngày thực tế, có điều kiện cờ rõ ràng:
    //   - actualStart: gợi ý cho Job MỚI khi chọn/đổi máy (actualStartAutoRef).
    //   - actualFinish: suy dẫn từ Act. Start + Days (actualFinishManualRef).
    setFormData((prev) => {
      const next = { ...prev, ...patch };
      if (dateOrMachineChanged) next.tailAttached = false;
      const nextSkipSunday = getJobSkipSunday(next);
      const nextHolidayDates = getJobHolidayDates(next);
      const calendarSettingsChanged = 'skipSunday' in patch || 'skipHolidays' in patch;

      // Hold: BẬT Hold → ghi mốc bắt đầu = hôm nay (nếu chưa có). KHÔNG xoá mốc khi bỏ Hold ở
      // đây — giữ lại để handleSaveSubmit còn đọc được mốc mà tính holdDays. Mốc chỉ được
      // chốt/xoá DUY NHẤT ở handleSaveSubmit (sau khi đã tính holdDays + cộng Act. Finish).
      // Dùng getTodayStr() TƯƠI: mốc này là nguồn cho phép đếm cộng bù về sau nên phải đúng ngày.
      if (next.status === 'hold' && !next.holdStartDate) {
        next.holdStartDate = getTodayStr();
        next.holdStartAt = new Date().toISOString();
      }
      // Khi bật Hold mà chưa chọn holdType → mặc định 'other'.
      if (next.status === 'hold' && !next.holdType) {
        next.holdType = 'other';
      }

      // Q1=B / Q3=A: CHỈ với Job MỚI (chưa có selectedPlan) — chọn/đổi máy → gợi ý Act. Start
      // = ngày kết thúc job cuối của máy + 1 (bỏ CN, ngày lễ + downtime). Chỉ điền khi Act. Start đang
      // trống hoặc đang là giá trị auto; giữ nguyên nếu user đã gõ tay. Khi Edit job đã có thì
      // KHÔNG đụng tới Act. Start.
      if ('machine' in patch && next.machine && !selectedPlan) {
        const shouldFill = !next.actualStart || actualStartAutoRef.current;
        if (shouldFill) {
          const suggested = suggestActualStartForMachine(
            next.machine,
            getJobSkipSunday(next),
            getJobHolidayDates(next)
          );
          if (suggested) {
            next.actualStart = suggested;
            actualStartAutoRef.current = true;
          }
        }
      }
      // Job MỚI: đổi máy có thể vừa auto-điền Act. Start → phải tính lại Act. Finish theo Act. Start
      // mới. Job đang Edit (selectedPlan) thì KHÔNG đụng Act. Finish dù đổi máy (đúng Q3=A).
      const machineAutoFilledStart =
        'machine' in patch &&
        !selectedPlan &&
        Boolean(next.actualStart) &&
        next.actualStart !== prev.actualStart;
      const rawQty = Number(next.qty);
      const qty = Number.isFinite(rawQty) ? Math.max(0, rawQty) : 0;
      const rawCompleted = Number(next.qtyCompleted);
      const qtyCompleted = Math.min(
        qty,
        Number.isFinite(rawCompleted) ? Math.max(0, rawCompleted) : 0
      );
      // SSOT: progress luôn được suy ra từ qtyCompleted, không nhận input trực tiếp.
      const progress = qty > 0 ? Math.round((qtyCompleted / qty) * 100) : 0;
      const hoursPerUnit = Math.max(0, Number(next.hours) || 0);
      const setupHours = Math.max(0, Number(next.setupHours) || 0);
      const remaining = Number((qty - qtyCompleted).toFixed(2));

      // P0-1: Total Time = Setup + (Qty × Time/pc).
      let totalHours = Number(next.totalHours) || 0;
      if ('qty' in patch || 'hours' in patch || 'setupHours' in patch) {
        totalHours = Number((setupHours + qty * hoursPerUnit).toFixed(1));
      }

      // Days LUÔN được suy dẫn từ Total Time / số giờ hiệu dụng của ca (không lấy giá trị
      // đang lưu) → tránh Days cũ/stale làm Act. Finish tính sai số ngày.
      const days = derivePlanDays(totalHours, next.shift || '10h/2shift');

      // Finish (kế hoạch) là trường NHẬP TAY 100% → không auto-calc.
      // Act. Finish là trường SUY DẪN = Act. Start + TỔNG Days của công đoạn (KHÔNG phải phần
      // còn lại). Tự tính lại mỗi khi Act. Start/Days đổi, hoặc khi ô Act. Finish bị xoá trắng;
      // ghi đè cả giá trị auto cũ. CHỈ giữ nguyên khi user đã tự gõ Act. Finish (manual).
      const actualFinishTriggered =
        'actualStart' in patch ||
        calendarSettingsChanged ||
        machineAutoFilledStart ||
        (!selectedPlan &&
          ('qty' in patch ||
            'hours' in patch ||
            'setupHours' in patch ||
            'shift' in patch)) ||
        ('actualFinish' in patch && !next.actualFinish);
      let actualFinish = next.actualFinish;
      if (calendarSettingsChanged && next.actualStart && next.manualActualWorkdays === true) {
        actualFinish = addActualFinishFromWorkdays(
          next.actualStart,
          Number(next.actualWorkdays) || 0,
          nextSkipSunday,
          nextHolidayDates,
          next.machine,
          machineDowntime
        );
        next.manualActualFinish = false;
      } else if (
        actualFinishTriggered &&
        next.actualStart &&
        !actualFinishManualRef.current
      ) {
        actualFinish = addWorkingDaysFromStart(
          next.actualStart,
          days,
          nextSkipSunday,
          next.machine,
          machineDowntime,
          nextHolidayDates
        );
      }

      const actualWorkdays =
        next.manualActualWorkdays === true
          ? Number(next.actualWorkdays) || 0
          : countWorkingDays(
              next.actualStart || '',
              actualFinish || '',
              nextSkipSunday,
              nextHolidayDates,
              next.machine,
              machineDowntime
            );

      return {
        ...next,
        tailAttached:
          next.tailAttached === true &&
          next.actualStart === prev.actualStart &&
          actualFinish === prev.actualFinish &&
          next.machine === prev.machine &&
          next.shift === prev.shift,
        qty,
        qtyCompleted,
        remaining,
        totalHours,
        days,
        actualFinish,
        actualWorkdays,
        progress,
      };
    });
  };

  const csvEscape = (value: unknown): string => {
    let s = String(value ?? '');

    // Chống formula injection khi mở bằng Excel/LibreOffice.
    if (/^[=+\-@]/.test(s)) s = `'${s}`;

    // RFC 4180: bọc ngoặc kép nếu chứa dấu phẩy, nháy kép hoặc xuống dòng.
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const exportToExcelCSV = () => {
    const headers = [
      'Job No', 'Op', 'Nhóm Máy', 'Machine', 'Project', 'Drawing No', 'Description',
      'Start', 'Finish', 'Actual Start', 'Actual Finish', 'Qty', 'Qty Complete',
      'Remaining', 'Time/pc (h)', 'Total Time (h)', 'Shift', 'Progress (%)',
      'Tự động', 'Status', 'Note',
    ];
    const rows = filteredPlans.map((p) => [
      p.jobNo,
      p.operationNo ?? 1,
      FEATURE_CATEGORY_LABELS[featureGetMachineCategory(p.machine)],
      p.machine,
      p.project,
      p.drawingNo,
      p.description,
      formatDateVN(p.startDate),
      formatDateVN(p.finishDate),
      formatDateVN(p.actualStart),
      formatDateVN(p.actualFinish),
      p.qty,
      p.qtyCompleted,
      p.remaining,
      p.hours,
      p.totalHours,
      p.shift,
      p.progress,
      p.autoProgress ? 'Yes' : 'No',
      getPlanDisplayStatus(p, todayStr, machineDowntime),
      p.note,
    ].map(csvEscape));
    const csv =
      '\uFEFFsep=,\r\n' +
      [headers.map(csvEscape).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Production_Plan_${viewMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Đã xuất file báo cáo Excel (.csv)');
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds(checked ? filteredPlans.map((p) => p.id) : []);
  };

  const deleteSelected = async () => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền xóa kế hoạch sản xuất');
      return;
    }
    if (selectedIds.length === 0) {
      toast.error('Chưa chọn dòng nào');
      return;
    }
    const toDelete = plans.filter((p) => selectedIds.includes(p.id));
    const blocked = toDelete.filter((p) =>
      plans.some(
        (other) =>
          other.jobNo === p.jobNo &&
          (other.operationNo || 1) > (p.operationNo || 1) &&
          !selectedIds.includes(other.id)
      )
    );
    if (blocked.length > 0) {
      toast.error(
        `Không xóa được ${blocked.length} Op: còn Op sau cùng Job nằm ngoài danh sách xóa`
      );
      return;
    }
    if (!confirm(`Xóa ${selectedIds.length} Job đã chọn?`)) return;
    if (!(await savePlans(plans.filter((x) => !selectedIds.includes(x.id))))) return;
    setSelectedIds([]);
    toast.success('Đã xóa dữ liệu');
  };

  // BƯỚC 3: Gợi ý Act. Start cho Job mới dựa trên lịch sử Actual của máy.
  // - Quét các Job cùng máy, lấy ngày kết thúc Actual lớn nhất.
  // - Cộng thêm 1 ngày sau Actual Finish, bỏ qua ngày lễ, Chủ Nhật theo tùy chọn và downtime.
  // - KHÔNG lùi về quá khứ: nếu ngày gợi ý < hôm nay (job cuối của máy đã xong từ lâu) thì
  //   lấy ngày làm việc hợp lệ đầu tiên >= hôm nay.
  // - Đây CHỈ là gợi ý mặc định — người dùng vẫn sửa lại được bình thường.
  const suggestActualStartForMachine = (
    machine: string,
    skipSundayForJob = skipSunday,
    holidayDatesForJob: readonly string[] = holidayDates
  ): string => {
    if (!machine) return '';
    const latestEnd = plans
      .filter((p) => p.machine === machine && p.status !== 'hold')
      .reduce((max, p) => {
        const end = p.actualFinish || (p.actualStart ? todayStr : '');
        return end > max ? end : max;
      }, '');
    if (!latestEnd) {
      return findFirstAvailableOnOrAfter(
        todayStr,
        machine,
        '10h/2shift',
        skipSundayForJob,
        machineDowntime,
        holidayDatesForJob
      );
    }
    // Bắt đầu đếm từ latestEnd + 1 (ngày kế tiếp) — không quay lại chính ngày Act. Finish Job trước.
    let cursor = addDays(parseISO(latestEnd), 1);
    let candidate = '';
    for (let i = 0; i < 90; i += 1) {
      const dateStr = format(cursor, 'yyyy-MM-dd');
      const isWorking = isWorkingDay(dateStr, skipSundayForJob, holidayDatesForJob);
      const isBlocked = isMachineUnavailable(machine, dateStr, machineDowntime);
      if (isWorking && !isBlocked) {
        candidate = dateStr;
        break;
      }
      cursor = addDays(cursor, 1);
    }
    if (!candidate) {
      return findFirstAvailableOnOrAfter(
        todayStr,
        machine,
        '10h/2shift',
        skipSundayForJob,
        machineDowntime,
        holidayDatesForJob
      );
    }
    if (candidate < todayStr) {
      return findFirstAvailableOnOrAfter(
        todayStr,
        machine,
        '10h/2shift',
        skipSundayForJob,
        machineDowntime,
        holidayDatesForJob
      );
    }
    return candidate;
  };

  const openNewDialog = (presetMachine?: string) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
      return;
    }
    setSelectedPlan(null);
    editSeedRef.current = null;
    pendingPriorityStopRef.current = null;
    actualFinishManualRef.current = false;
    actualStartManualRef.current = false;
    manualActualOverridesRef.current.clear();
    tailCascadePreviewRef.current.clear();
    setTailCascadePending(false);
    const defaultMachine =
      presetMachine ||
      (activeCategoryTab !== 'all'
        ? machineCatalog.find((m) => m.category === activeCategoryTab)?.name || ''
        : '');
    // Nếu form đã có sẵn Act. Start do hệ thống gợi ý → coi là auto để còn tính lại khi user
    // đổi máy. Trống thì để false (chọn máy lần đầu sẽ tự điền).
    const defaultStart = defaultMachine ? suggestActualStartForMachine(defaultMachine) : '';
    actualStartAutoRef.current = Boolean(defaultStart);
    // Job mới: chưa có auto-fill Job No / Project.
    jobNoAutoRef.current = false;
    projectAutoRef.current = false;
    setFormData({
      ...emptyFormState,
      machine: defaultMachine,
      actualStart: defaultStart,
    });
    setIsDialogOpen(true);
  };

  const handleEdit = (plan: ExtendedPlanEntry) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
      return;
    }
    const persisted = plans.find((p) => p.id === plan.id) ?? plan;
    editSeedRef.current = {
      persisted: {
        qtyCompleted: Number(persisted.qtyCompleted) || 0,
        progress: Number(persisted.progress) || 0,
        remaining: Number(persisted.remaining) || 0,
        status: persisted.status,
      },
    };
    setSelectedPlan(plan);
    pendingPriorityStopRef.current = null;
    actualFinishManualRef.current = false;
    actualStartManualRef.current = false;
    manualActualOverridesRef.current.clear();
    tailCascadePreviewRef.current.clear();
    setTailCascadePending(false);
    if (plan.manualActualStart || plan.manualActualFinish) {
      manualActualOverridesRef.current.set(plan.id, {
        ...(plan.manualActualStart ? { actualStart: plan.actualStart } : {}),
        ...(plan.manualActualFinish ? { actualFinish: plan.actualFinish } : {}),
      });
      actualStartManualRef.current = plan.manualActualStart === true;
      actualFinishManualRef.current = plan.manualActualFinish === true;
    }
    // Q3=A: Edit job đã có → Act. Start là dữ liệu thật, KHÔNG auto-fill khi đổi máy.
    actualStartAutoRef.current = false;
    // Job đang sửa: Job No / Project là dữ liệu thật → không coi là auto.
    jobNoAutoRef.current = false;
    projectAutoRef.current = false;
    const normalizedShift = featureNormalizeShiftValue(plan.shift);
    setFormData({
      ...plan,
      // Giữ NGUYÊN tên máy gốc — KHÔNG normalize lại để tránh đổi tên làm tách dữ liệu cũ.
      // Chỉ đổi khi user chủ động chọn máy mới trong dropdown Machine.
      machine: plan.machine,
      shift: normalizedShift,
      // Days là trường suy dẫn → luôn làm mới khi mở form để không hiển thị số cũ/stale.
      days: derivePlanDays(plan.totalHours, normalizedShift),
      actualWorkdays:
        plan.manualActualWorkdays === true
          ? Number(plan.actualWorkdays) || 0
          : countWorkingDays(
              plan.actualStart || '',
              plan.actualFinish || '',
              getJobSkipSunday(plan),
              getJobHolidayDates(plan),
              plan.machine,
              machineDowntime
            ),
    });
    setIsDialogOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền xóa kế hoạch sản xuất');
      return;
    }
    const target = plans.find((p) => p.id === id);
    if (target) {
      const hasLaterOp = plans.some(
        (p) =>
          p.jobNo === target.jobNo &&
          (p.operationNo || 1) > (target.operationNo || 1)
      );
      if (hasLaterOp) {
        toast.error(
          `Không xóa được Op ${target.operationNo || 1}: ` +
            `còn Op sau trong cùng Job ${target.jobNo}`
        );
        return;
      }
    }
    if (!confirm('Xóa Job này?')) return;
    if (!(await savePlans(plans.filter((x) => x.id !== id)))) return;
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    toast.success('Đã xóa Job');
  };

  const getNextOperation = (source: ExtendedPlanEntry) => {
    const operationNo = Math.max(1, Math.trunc(Number(source.operationNo) || 1));
    return plans.find(
      (plan) =>
        plan.jobNo === source.jobNo &&
        (Math.max(1, Math.trunc(Number(plan.operationNo) || 1)) === operationNo + 1)
    );
  };

  const getTransferQuantity = (source: ExtendedPlanEntry) => {
    const nextOperation = getNextOperation(source);
    const completed = Math.min(
      Math.max(0, Number(source.qty) || 0),
      Math.max(0, Number(source.qtyCompleted) || 0)
    );
    const alreadyTransferred = Math.max(0, Number(nextOperation?.qty) || 0);
    return {
      nextOperation,
      quantity: Number(Math.max(0, completed - alreadyTransferred).toFixed(2)),
    };
  };

  const openTransferDialog = (source: ExtendedPlanEntry) => {
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
      return;
    }
    const { nextOperation, quantity } = getTransferQuantity(source);
    if (quantity <= 0) {
      toast.error('Không có sản lượng mới để chuyển sang công đoạn tiếp theo');
      return;
    }
    setTransferSource(source);
    setTransferMachine(nextOperation?.machine || '');
    setIsTransferDialogOpen(true);
  };

  const handleTransfer = async () => {
    if (!canEditOrDelete || !transferSource || isTransferring) return;

    const source = autoPlans.find((plan) => plan.id === transferSource.id);
    if (!source) {
      toast.error('Không tìm thấy công đoạn nguồn');
      return;
    }
    const { nextOperation, quantity } = getTransferQuantity(source);
    if (quantity <= 0) {
      toast.error('Không có sản lượng mới để chuyển sang công đoạn tiếp theo');
      return;
    }
    if (!nextOperation && !transferMachine) {
      toast.error('Vui lòng chọn máy cho công đoạn mới');
      return;
    }

    const targetQty = Number(
      ((Number(nextOperation?.qty) || 0) + quantity).toFixed(2)
    );
    let candidate: ExtendedPlanEntry[];
    if (nextOperation) {
      const setupHours = Math.max(0, Number(nextOperation.setupHours) || 0);
      const hours = Math.max(0, Number(nextOperation.hours) || 0);
      const totalHours = Number((setupHours + targetQty * hours).toFixed(1));
      const days = derivePlanDays(totalHours, nextOperation.shift || '10h/2shift');

      // (b) Chuẩn hóa lại qty/remaining/progress theo qty + totalHours mới.
      // Finish là trường NHẬP TAY → giữ nguyên giá trị của nextOperation.
      const normalized = normalizePlanQuantities({
        ...nextOperation,
        qty: targetQty,
        totalHours,
        days,
      });

      // (c) qty tăng làm progress tụt < 100 → không được giữ trạng thái 'completed'.
      if (normalized.status !== 'hold') {
        normalized.status =
          normalized.qtyCompleted >= normalized.qty && normalized.qty > 0
            ? 'completed'
            : normalized.progress > 0 &&
              (!normalized.actualStart || normalized.actualStart <= getTodayStr())
            ? 'running'
            : 'planned';
      }

      candidate = plans.map((plan) =>
        plan.id === nextOperation.id ? normalized : plan
      );
    } else {
      const operationNo = Math.max(1, Math.trunc(Number(source.operationNo) || 1));
      // Op mới mặc định Start = Finish = ngày mai để có mốc hợp lệ trên timeline;
      // người dùng vẫn chỉnh lại qua Edit.
      const tomorrow = format(addDays(parseISO(todayStr), 1), 'yyyy-MM-dd');
      const newOperation = normalizePlanQuantities({
        ...source,
        id: buildLocalId('plan'),
        operationNo: operationNo + 1,
        machine: transferMachine,
        startDate: tomorrow,
        finishDate: tomorrow,
        actualStart: '',
        actualFinish: '',
        qty: quantity,
        qtyCompleted: 0,
        remaining: quantity,
        hours: 0,
        totalHours: 0,
        setupHours: 0,
        days: 0,
        progress: 0,
        autoProgress: false,
        status: 'planned',
        note: '',
      });
      candidate = [...assignSortOrderForNewEntries(plans, [newOperation]), ...plans];
    }

    setIsTransferring(true);
    try {
      if (!(await savePlans(candidate))) return;
      toast.success(
        `Đã chuyển ${formatNumber(quantity)} sản phẩm từ Op ${source.operationNo ?? 1} ` +
          `sang Op ${(source.operationNo ?? 1) + 1}`
      );
      setIsTransferDialogOpen(false);
      setTransferSource(null);
      setTransferMachine('');
    } finally {
      setIsTransferring(false);
    }
  };

  const handleTailAfterPrevious = () => {
    if (!selectedPlan || !tailAnchor) return;
    const anchorFinish = tailAnchor.actualFinish;
    if (!anchorFinish) return;
    const jobId = selectedPlan.id;
    const currentStart = formData.actualStart;
    const currentFinish = formData.actualFinish;
    const durationDays =
      getActualDurationCalendarDays(currentStart || '', currentFinish || '') ??
      Math.max(
        0,
        derivePlanDays(Number(formData.totalHours) || 0, formData.shift) - 1
      );
    const newStart = findFirstAvailableOnOrAfter(
      anchorFinish,
      formData.machine,
      formData.shift,
      getJobSkipSunday(formData),
      machineDowntime,
      getJobHolidayDates(formData)
    );
    const newFinish =
      durationDays <= 0
        ? newStart
        : calculateFinishDateForPlan({
            startDate: newStart,
            requiredHours: Math.max(0, Number(formData.totalHours) || 0),
            machine: formData.machine,
            shiftValue: formData.shift,
            skipSunday: getJobSkipSunday(formData),
            downtime: machineDowntime,
            holidays: getJobHolidayDates(formData),
          }).finishDate || newStart;

    manualActualOverridesRef.current.delete(jobId);
    actualStartManualRef.current = false;
    actualFinishManualRef.current = false;
    actualStartAutoRef.current = false;
    setTailCascadePending(true);

    const previewEntry: ExtendedPlanEntry = {
      ...formData,
      id: selectedPlan.id,
      actualStart: newStart,
      actualFinish: newFinish,
      manualActualStart: false,
      manualActualFinish: false,
      tailAttached: true,
      status: formData.status,
    };
    const previewCandidate = plans.map((plan) =>
      plan.id === selectedPlan.id ? previewEntry : plan
    );
    const ordered = orderMachineJobsForCascade(previewCandidate, formData.machine);
    const previewCascadeResult = cascadeActualSchedule(
      formData.machine,
      ordered,
      previewCandidate,
      false,
      new Map([...buildManualActualOverrides(previewCandidate), ...manualActualOverridesRef.current])
    );
    const previewCascade = previewCascadeResult.find((plan) => plan.id === selectedPlan.id);
    tailCascadePreviewRef.current.clear();
    previewCascadeResult
      .filter((plan) => plan.machine === formData.machine)
      .forEach((plan) => {
        if (plan.actualStart && plan.actualFinish) {
          tailCascadePreviewRef.current.set(plan.id, {
            actualStart: plan.actualStart,
            actualFinish: plan.actualFinish,
          });
        }
      });

    setFormData((prev) => ({
      ...prev,
      actualStart: previewCascade?.actualStart || newStart,
      actualFinish: previewCascade?.actualFinish || newFinish,
      manualActualStart: false,
      manualActualFinish: false,
      tailAttached: true,
    }));
    toast.success('Đã gắn chuỗi trong preview — bấm Lưu để ghi dữ liệu');
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditOrDelete) {
      toast.error('Bạn không có quyền chỉnh sửa kế hoạch sản xuất');
      return;
    }
    if (!formData.jobNo.trim() || !formData.machine) {
      toast.error('Vui lòng nhập Job No và chọn Máy gia công');
      return;
    }
    if (formData.startDate && formData.finishDate && formData.startDate > formData.finishDate) {
      toast.error('Ngày kết thúc (Finish) không được nhỏ hơn ngày bắt đầu (Start)');
      return;
    }
    if (formData.actualStart && formData.actualFinish && formData.actualStart > formData.actualFinish) {
      toast.error('Act. Start không được lớn hơn Act. Finish');
      return;
    }

    // KHÔNG persist tiến độ ảo của auto-progress xuống DB. Số % theo thời gian do useMemo
    // `autoPlans` tính lại trên bảng ở mỗi render; DB chỉ lưu qty/progress THỰC (user nhập
    // hoặc giá trị đang hiển thị lúc mở form). Nếu lưu số ảo, dòng sẽ bị "kẹt" và guard
    // isTrulyCompleted/progress sau này không tự sửa được.
    const formQty = Number(formData.qty) || 0;
    const formDone = Number(formData.qtyCompleted) || 0;
    const computedStatus: ExtendedPlanEntry['status'] =
      formData.status === 'hold'
        ? 'hold'
        : formQty > 0 && formDone >= formQty
        ? 'completed'
        : formData.progress > 0 &&
          (!formData.actualStart || formData.actualStart <= getTodayStr())
        ? 'running'
        : 'planned';

    // KHÔNG ép qtyCompleted = qty khi user nhập Act. Finish: Act. Finish giờ là trường
    // suy dẫn tự động (Act. Start + Days) nên không còn là tín hiệu "đã xong".
    // Finish là trường NHẬP TAY → không auto-calc ở đây.
    // Giữ NGUYÊN chuỗi machine nếu user KHÔNG đổi máy trong dropdown khi Edit — không
    // normalize/remap lại (tránh âm thầm đổi tên máy cũ / tách nhóm). Chỉ nhận giá trị mới
    // khi user chủ động chọn SelectItem khác (khi đó formData.machine != plan.machine gốc).
    const machineValue =
      selectedPlan && formData.machine === selectedPlan.machine
        ? selectedPlan.machine
        : formData.machine;

    // ---- BỎ Hold → cộng bù thời gian Hold vào Act. Finish ----
    // Kích hoạt khi Job TRƯỚC ĐÓ đang hold (selectedPlan.status === 'hold') và giờ chuyển sang
    // trạng thái khác. Thời gian Hold = số GIỜ theo ca trong lúc hold (bỏ CN + ngày lễ
    // + downtime). holdDays = holdHours / giờ-ca (KHÔNG làm tròn lên). Cùng ngày → 0h.
    // Lấy "hôm nay" TƯƠI ngay tại thời điểm Lưu — không dùng state (có thể cũ nếu app mở qua đêm).
    const saveTodayStr = getTodayStr();
    const saveResumeIso = new Date().toISOString();
    let holdAdjustedFinish = formData.actualFinish;
    let holdAdjustedNote = formData.note;
    let holdAdjustedStartDate: string | null = formData.holdStartDate ?? null;
    let holdAdjustedStartAt: string | null = formData.holdStartAt ?? null;
    const unHold = selectedPlan?.status === 'hold' && formData.status !== 'hold';
    // Đọc mốc Hold: ưu tiên selectedPlan (giá trị gốc trong DB), fallback formData.
    // Khai báo ở ngoài để dùng lại cho bước cascade nối đuôi phía sau.
    const unHoldHoldStart = selectedPlan?.holdStartDate || formData.holdStartDate || '';
    const unHoldHoldStartAt =
      selectedPlan?.holdStartAt || formData.holdStartAt || unHoldHoldStart || '';
    const unHoldHoldType = selectedPlan?.holdType || formData.holdType || null;
    if (unHold) {
      const holdStart = unHoldHoldStart;
      const holdStartAt = unHoldHoldStartAt;
      if (!holdStart && !holdStartAt) {
        toast.warning(
          'Job đang Hold nhưng thiếu mốc bắt đầu Hold (holdStartAt/holdStartDate trống) — không cộng bù.'
        );
      } else {
        const { hours: holdHours, days: holdDays } = countHoldWorkingHours({
          machine: machineValue,
          shiftValue: formData.shift,
          holdStartAt: holdStartAt || holdStart,
          resumeAt: saveResumeIso,
          skipSunday: getJobSkipSunday(formData),
          holidays: getJobHolidayDates(formData),
          downtime: machineDowntime,
        });
        if (holdHours > 0 || holdDays > 0) {
          // Ưu tiên Act. Finish hiện tại; trống → Act. Start + Days; trống cả hai → hôm nay.
          const baseFinish =
            formData.actualFinish ||
            (formData.actualStart
              ? addWorkingDaysFromStart(
                  formData.actualStart,
                  formData.days,
                  getJobSkipSunday(formData),
                  machineValue,
                  machineDowntime,
                  getJobHolidayDates(formData)
                )
              : '') ||
            saveTodayStr;
          if (holdHours > 0) {
            holdAdjustedFinish = addWorkingHoursAfter(
              baseFinish,
              holdHours,
              machineValue,
              formData.shift,
              getJobSkipSunday(formData),
              machineDowntime,
              getJobHolidayDates(formData)
            );
          }
        } else {
          toast.info('Bỏ Hold: không có giờ nào bị mất (cùng ngày) — không cộng bù.');
        }
        // Ghi log lên Note khi BỎ Hold (kể cả +0h). Kèm loại + lý do Hold để lưu vết.
        const holdReasonText = (formData.holdReason || '').trim();
        const holdTypeLabel =
          unHoldHoldType === 'priority'
            ? 'Ưu tiên job khác'
            : unHoldHoldType === 'maintenance'
            ? 'Bảo trì / Ngừng máy'
            : unHoldHoldType === 'other'
            ? 'Lý do khác'
            : 'Không phân loại';
        holdAdjustedNote = `${formData.note || ''} | [Hold ${formatDateVN(
          holdStart
        )} → ${formatDateVN(saveTodayStr)}: +${holdHours}h (~${holdDays.toFixed(1)} ngày)][${
          holdTypeLabel
        }]${holdReasonText ? ` [Lý do: ${holdReasonText}]` : ''}`;
      }
    }

    // Đây là nơi DUY NHẤT chốt mốc Hold:
    //   - Job đang Hold → giữ mốc (nếu trống thì lấy hôm nay + ISO datetime).
    //   - Job KHÔNG Hold (bỏ Hold, hoặc chưa từng Hold) → xoá mốc + holdType.
    if (formData.status === 'hold') {
      if (!holdAdjustedStartDate) holdAdjustedStartDate = saveTodayStr;
      if (!holdAdjustedStartAt) holdAdjustedStartAt = new Date().toISOString();
    } else {
      holdAdjustedStartDate = null;
      holdAdjustedStartAt = null;
    }

    const persistedSnap = editSeedRef.current?.persisted ?? null;
    const persistedPlan = selectedPlan
      ? plans.find((p) => p.id === selectedPlan.id) ?? null
      : null;
    const wasAutoProgress = persistedPlan?.autoProgress === true;
    const isAutoProgressNow = formData.autoProgress === true;
    const keepPersistedDerived =
      wasAutoProgress &&
      isAutoProgressNow &&
      formData.status !== 'hold' &&
      persistedPlan?.status !== 'hold' &&
      persistedSnap !== null;
    const derivedOverride: Partial<ExtendedPlanEntry> = keepPersistedDerived
      ? {
          qtyCompleted: persistedSnap!.qtyCompleted,
          progress: persistedSnap!.progress,
          remaining: persistedSnap!.remaining,
          status: persistedSnap!.status,
        }
      : { status: computedStatus };
    const entry = normalizePlanQuantities({
      ...formData,
      tailAttached: tailCascadePending ? true : formData.tailAttached === true,
      ...derivedOverride,
      machine: machineValue,
      actualFinish: holdAdjustedFinish,
      actualWorkdays:
        formData.manualActualWorkdays === true
          ? Number(formData.actualWorkdays) || 0
          : countWorkingDays(
              formData.actualStart || '',
              holdAdjustedFinish || '',
              getJobSkipSunday(formData),
              getJobHolidayDates(formData),
              machineValue,
              machineDowntime
            ),
      manualActualWorkdays: formData.manualActualWorkdays === true,
      note: holdAdjustedNote,
      holdStartDate: holdAdjustedStartDate,
      holdStartAt: holdAdjustedStartAt,
      holdType: formData.status === 'hold' ? (formData.holdType || 'other') : null,
      manualActualStart:
        actualStartManualRef.current || formData.manualActualStart === true,
      manualActualFinish:
        actualFinishManualRef.current || formData.manualActualFinish === true,
      id: selectedPlan?.id ?? buildLocalId('plan'),
    });
    if ((Number(entry.totalHours) || 0) <= 0) {
      toast.warning(
        `Job ${entry.jobNo}: Total Time = 0h. Kiểm tra Qty/Time/pc; không nên mặc định Actual 1 ngày.`
      );
    }
    const duplicateSameOperation = plans.filter(
      (plan) =>
        plan.id !== entry.id &&
        plan.jobNo.trim().toLowerCase() === entry.jobNo.trim().toLowerCase() &&
        (plan.operationNo ?? 1) === (entry.operationNo ?? 1)
    );
    if (duplicateSameOperation.length > 0) {
      toast.warning(
        `Job ${entry.jobNo} trùng Job No + Operation ${entry.operationNo ?? 1} với ${duplicateSameOperation.length} dòng khác; kiểm tra Drawing No/máy.`
      );
    }
    if (actualStartManualRef.current || actualFinishManualRef.current) {
      const override =
        manualActualOverridesRef.current.get(entry.id) || {};
      if (actualStartManualRef.current) override.actualStart = entry.actualStart;
      if (actualFinishManualRef.current) override.actualFinish = entry.actualFinish;
      manualActualOverridesRef.current.set(entry.id, override);
    }
    if (unHold && entry.actualFinish) {
      const holdOverride =
        manualActualOverridesRef.current.get(entry.id) || {};
      holdOverride.actualFinish = entry.actualFinish;
      manualActualOverridesRef.current.set(entry.id, holdOverride);
    }
    const candidate = selectedPlan
      ? plans.map((p) => (p.id === selectedPlan.id ? entry : p))
      : [...assignSortOrderForNewEntries(plans, [entry]), ...plans];

    // Saving a Hold only changes the selected job and any explicitly stopped priority job.
    // Do not cascade or rewrite other jobs' Actual dates during Hold activation/editing.
    if (formData.status === 'hold') {
      const priorityStop = pendingPriorityStopRef.current;
      if (priorityStop && !candidate.some((plan) => plan.id === priorityStop.jobId)) {
        toast.error('Không tìm thấy Job đang chạy đã chọn để dừng.');
        return;
      }
      const holdCandidate = priorityStop
        ? candidate.map((plan) =>
            plan.id === priorityStop.jobId
              ? {
                  ...plan,
                  status: 'hold' as const,
                  holdStartDate: format(parseISO(priorityStop.holdStartAt), 'yyyy-MM-dd'),
                  holdStartAt: priorityStop.holdStartAt,
                  holdType: 'priority' as const,
                }
              : plan
          )
        : candidate;
      if (!(await savePlans(holdCandidate))) return;
      pendingPriorityStopRef.current = null;
      tailCascadePreviewRef.current.clear();
      setTailCascadePending(false);
      toast.success('Đã lưu trạng thái Hold mà không thay đổi Actual dates của Job khác');
      setIsDialogOpen(false);
      return;
    }

    const candidateWithTailPreview =
      tailCascadePreviewRef.current.size > 0
        ? mergeActualCascadePreview(candidate, tailCascadePreviewRef.current)
        : candidate;
    let machineBalancedCandidate = candidateWithTailPreview;
    if (selectedPlan && selectedPlan.machine !== machineValue) {
      const oldOrdered = orderMachineJobsForCascade(candidate, selectedPlan.machine);
      machineBalancedCandidate = cascadeActualSchedule(
        selectedPlan.machine,
        oldOrdered,
        machineBalancedCandidate,
        false,
        manualActualOverridesRef.current
      );
      const destinationOrdered = orderMachineJobsForCascade(
        machineBalancedCandidate,
        machineValue
      );
      machineBalancedCandidate = cascadeActualSchedule(
        machineValue,
        destinationOrdered,
        machineBalancedCandidate,
        false,
        manualActualOverridesRef.current
      );
    }
    const hasAutoProgressOnMachine = (list: ExtendedPlanEntry[]) =>
      list.some(
        (plan) =>
          plan.machine === machineValue &&
          plan.status !== 'hold' &&
          plan.autoProgress
      );

    // ---- BỎ HOLD → cascade lại lịch CẢ NHÓM MÁY để các Job phía sau nối đuôi ----
    // Job vừa bỏ Hold đã có Act. Finish mới (cộng bù thời gian Hold). Đặt nó về ĐÚNG vị trí —
    // NGAY SAU các Job đã chạy trong khoảng Hold (VD Job chạy thay đã completed) — rồi cascade
    // lại ngày cả nhóm: Job phía sau tự dời nối đuôi, Job `completed` giữ nguyên ngày.
    // Kiểm tra conflict bình thường trước khi lưu cả lô.
    if (unHold) {
      const previousConflicts = new Set(getScheduleConflicts(plans).map((c) => c.key));
      const ordered = orderMachineJobsForUnhold(
        machineBalancedCandidate,
        machineValue,
        entry.id,
        unHoldHoldStart,
        saveTodayStr
      );
      const next = cascadeActualScheduleWithFixedJobs(
        machineValue,
        ordered,
        machineBalancedCandidate,
        true,
        manualActualOverridesRef.current
      );
      if (!(await savePlans(next))) return;
      pendingPriorityStopRef.current = null;
      tailCascadePreviewRef.current.clear();
      const hasWarning = notifyActualCascadeResult(
        `bỏ Hold Job ${entry.jobNo}`,
        next,
        previousConflicts
      );
      if (!hasWarning) {
        toast.success('Đã bỏ Hold và dời lịch các Job phía sau');
      }
      setIsDialogOpen(false);
      return;
    }

    const autoProgressToggled = selectedPlan
      ? selectedPlan.autoProgress !== entry.autoProgress
      : entry.autoProgress === true;
    const autoProgressRecalculated =
      hasAutoProgressOnMachine(machineBalancedCandidate) || autoProgressToggled;
    const manualActualChanged =
      !selectedPlan ||
      (selectedPlan.actualStart || '') !== entry.actualStart ||
      (selectedPlan.actualFinish || '') !== entry.actualFinish;
    let scheduledCandidate = machineBalancedCandidate;
    if (autoProgressRecalculated) {
      scheduledCandidate = recalculateAutoProgressMachine(
        machineValue,
        orderMachineJobsForCascade(machineBalancedCandidate, machineValue),
        machineBalancedCandidate,
        false,
        manualActualOverridesRef.current
      );
    } else if (manualActualChanged) {
      scheduledCandidate = cascadeActualSchedule(
        machineValue,
        orderMachineJobsForCascade(machineBalancedCandidate, machineValue),
        machineBalancedCandidate,
        true,
        manualActualOverridesRef.current
      );
    }

    // Chỉ bỏ qua conflict khi không đổi Lịch/Máy, không đổi Hold và không chạy lại chuỗi
    // autoProgress; thay đổi đầu vào autoProgress có thể làm dời Actual của nhiều Job.
    const scheduleTouched =
      !selectedPlan ||
      selectedPlan.machine !== entry.machine ||
      (selectedPlan.actualStart || '') !== (entry.actualStart || '') ||
      (selectedPlan.actualFinish || '') !== (entry.actualFinish || '') ||
      autoProgressRecalculated;
    if (scheduleTouched) {
      const conflict = getScheduleConflicts(scheduledCandidate).find(
        (c) => c.first.id === entry.id || c.second.id === entry.id
      );
      if (conflict) {
        const changedEntry = [conflict.first, conflict.second].find((item) => {
          const before = plans.find((plan) => plan.id === item.id);
          const after = scheduledCandidate.find((plan) => plan.id === item.id);
          return (
            !before ||
            before.actualStart !== after?.actualStart ||
            before.actualFinish !== after?.actualFinish
          );
        });
        const changedPlan =
          scheduledCandidate.find((plan) => plan.id === changedEntry?.id) ?? entry;
        const other = conflict.first.id === changedPlan.id ? conflict.second : conflict.first;
        const overlapText =
          conflict.overlapStart === conflict.overlapEnd
            ? `ngày ${formatDateVN(conflict.overlapStart)}`
            : `từ ${formatDateVN(conflict.overlapStart)} đến ${formatDateVN(conflict.overlapEnd)}`;
        toast.error(
          `Job ${changedPlan.jobNo} [ID ${changedPlan.id}, BV ${changedPlan.drawingNo || 'N/A'}] trùng ${overlapText} ` +
            `với Job ${other.jobNo} [ID ${other.id}, BV ${other.drawingNo || 'N/A'}] ` +
            `trên máy ${machineLabel(changedPlan.machine)}. ` +
            `Vui lòng đổi ngày hoặc đổi máy.`
        );
        return;
      }
    }
    if (!(await savePlans(scheduledCandidate, { skipConflictCheck: !scheduleTouched }))) return;
    pendingPriorityStopRef.current = null;
    tailCascadePreviewRef.current.clear();
    setTailCascadePending(false);
    toast.success(selectedPlan ? 'Đã cập nhật kế hoạch' : 'Đã thêm Job mới');
    setIsDialogOpen(false);
  };

  const spanStartStr = format(timelineDays[0], 'yyyy-MM-dd');
  const spanEndStr = format(timelineDays[timelineDays.length - 1], 'yyyy-MM-dd');

  const headerChecked =
    filteredPlans.length > 0 && filteredPlans.every((p) => selectedIds.includes(p.id));

  // Tính colSpan ĐỘNG cho từng nhóm cột + tổng số cột (C1/C2 — co giãn khi ẩn/hiện)
  const leaderColSpan =
    1 + // ☑ (checkbox luôn hiển thị)
    (visibleColumns.op ? 1 : 0) +
    (visibleColumns.jobNo ? 1 : 0) +
    (visibleColumns.machine ? 1 : 0) +
    (visibleColumns.category ? 1 : 0) +
    (visibleColumns.project ? 1 : 0) +
    (visibleColumns.drawingNo ? 1 : 0) +
    (visibleColumns.description ? 1 : 0);
  const planGroupColSpan = (visibleColumns.start ? 1 : 0) + (visibleColumns.finish ? 1 : 0);
  const actualGroupColSpan =
    (visibleColumns.actualStart ? 1 : 0) +
    (visibleColumns.actualFinish ? 1 : 0) +
    (visibleColumns.actualWorkdays ? 1 : 0);
  const qtyGroupColSpan =
    (visibleColumns.qty ? 1 : 0) +
    (visibleColumns.done ? 1 : 0) +
    (visibleColumns.remaining ? 1 : 0);
  const timeGroupColSpan =
    (visibleColumns.time ? 1 : 0) + (visibleColumns.total ? 1 : 0) + (visibleColumns.days ? 1 : 0);

  // Bấm vào Header nhóm để bật/tắt toàn bộ cột con (BƯỚC 2)
  const toggleGroup = (keys: PlanColumnKey[]) => {
    setVisibleColumns((prev) => {
      const allOn = keys.every((k) => prev[k]);
      const next = { ...prev };
      keys.forEach((k) => {
        next[k] = !allOn;
      });
      return next;
    });
  };

  // Hiển thị ngày dạng DD/MM/YYYY (nhận cả ISO yyyy-MM-dd)
  const formatDateVN = (dateStr?: string) => {
    if (!dateStr) return '';
    const d = parseISO(dateStr);
    return isValid(d) ? format(d, 'dd/MM/yyyy') : dateStr;
  };
  // Số GIỜ làm việc đã trôi qua trong lúc Hold (CHỈ ĐỂ HIỂN THỊ trong dialog).
  // Theo countHoldWorkingHours: bỏ CN + ngày lễ + ngoài giờ ca. Cùng ngày → 0h.
  const formHoldHours =
    formData.status === 'hold' && formData.holdStartDate
      ? countHoldWorkingHours({
          machine: formData.machine,
          shiftValue: formData.shift,
          holdStartAt: formData.holdStartAt || formData.holdStartDate,
          resumeAt: new Date().toISOString(),
          skipSunday: getJobSkipSunday(formData),
          holidays: getJobHolidayDates(formData),
          downtime: machineDowntime,
        })
      : { hours: 0, days: 0 };
  // Hiển thị số gọn: bỏ phần thập phân thừa (.00), giữ tối đa 2 chữ số khi có phần lẻ.
  const formatNumber = (val?: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return '0';
    return Number.isInteger(n) ? n.toString() : n.toFixed(2);
  };
  const fixedVisibleCount =
    leaderColSpan +
    planGroupColSpan +
    actualGroupColSpan +
    qtyGroupColSpan +
    timeGroupColSpan +
    (visibleColumns.shift ? 1 : 0) +
    (visibleColumns.progress ? 1 : 0) +
    1; // Action
  const totalColSpan = fixedVisibleCount + (showTimeline ? timelineDays.length : 0);

  const allColumnsVisible = (Object.keys(visibleColumns) as PlanColumnKey[]).every(
    (k) => visibleColumns[k]
  );

  return (
    // Layout full-height trong vùng <main> (main là flex-1 trong h-screen): cột flex cao 100%,
    // khối bảng co giãn chiếm hết phần còn lại → thanh cuộn ngang native của bảng nằm sát đáy vùng nhìn.
    <div className="flex h-full min-h-0 flex-col bg-slate-100 px-3 py-2">
      {plansLoadError && (
        <div className="mx-4 mt-2 flex items-center gap-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span className="font-semibold">⚠️ Không tải được dữ liệu kế hoạch:</span>
          <span className="truncate">{plansLoadError}</span>
          <button
            type="button"
            className="ml-auto rounded border border-red-400 px-2 py-1 text-xs font-medium hover:bg-red-100"
            onClick={() => window.location.reload()}
          >
            Tải lại trang
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        {/* KHỐI TRÊN (Header + Tabs + KPI + Filter): nén gọn để nhường chỗ cho bảng, tự cuộn nếu quá cao. */}
        <div className="flex max-h-[32vh] shrink-0 flex-col gap-1.5 overflow-y-auto pr-1">
        {/* HEADER */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/')}>
              <ArrowLeft className="w-4 h-4 mr-1.5" /> Back
            </Button>
            <div>
              <h1 className="text-lg font-bold leading-tight text-slate-900">Production Plan Pro</h1>
              <p className="text-[10px] leading-tight text-slate-500">
                Điều độ kế hoạch sản xuất, Tải công suất & Xếp lịch tự động ({machineCatalog.length} thiết bị)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border bg-white p-1">
              <Button
                type="button"
                size="sm"
                variant={viewMode === 'table' ? 'default' : 'ghost'}
                onClick={() => setViewMode('table')}
              >
                <LayoutList className="w-4 h-4 mr-1.5" /> Theo Job
              </Button>
              <Button
                type="button"
                size="sm"
                variant={viewMode === 'machine' ? 'default' : 'ghost'}
                onClick={() => setViewMode('machine')}
              >
                <Cpu className="w-4 h-4 mr-1.5" /> Theo Máy ({machineCatalog.length})
              </Button>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setHolidayDraft(holidays.map((holiday) => ({ ...holiday })));
                setHolidayStartDateInput('');
                setHolidayEndDateInput('');
                setHolidayLabelInput('');
                setIsHolidayDialogOpen(true);
              }}
            >
              <CalendarDays className="w-4 h-4 mr-1.5" />
              Lịch ngày lễ ({holidays.length} ngày)
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsPasteModalOpen(true)}
              disabled={!canEditOrDelete}
            >
              <ClipboardPaste className="w-4 h-4 mr-1.5" /> Dán từ Excel
            </Button>
            <Button variant="outline" size="sm" onClick={exportToExcelCSV}>
              <Download className="w-4 h-4 mr-1.5" /> Xuất Excel
            </Button>
            {viewMode === 'table' && (
              <Button
                variant="destructive"
                size="sm"
                onClick={deleteSelected}
                disabled={!canEditOrDelete || selectedIds.length === 0}
              >
                <Trash2 className="w-4 h-4 mr-1.5" /> Delete{' '}
                {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
              </Button>
            )}
            <Button size="sm" onClick={() => openNewDialog()} disabled={!canEditOrDelete}>
              <Plus className="w-4 h-4 mr-1.5" /> Add Job
            </Button>
          </div>
        </div>

        {/* TABS */}
        <Tabs
          value={activeCategoryTab}
          onValueChange={(val) => {
            setActiveCategoryTab(val as 'all' | MachineCategory);
            setMachineFilter('all');
            setSelectedIds([]);
          }}
        >
          <TabsList className="bg-white border h-8 p-0.5">
            <TabsTrigger value="all" className="px-3 text-xs" title="Số máy thuộc nhóm">Tất cả ({categoryCounts.all} máy)</TabsTrigger>
            <TabsTrigger value="large" className="px-3 text-xs" title="Số máy thuộc nhóm">Máy Lớn ({categoryCounts.large} máy)</TabsTrigger>
            <TabsTrigger value="small" className="px-3 text-xs" title="Số máy thuộc nhóm">Máy Nhỏ ({categoryCounts.small} máy)</TabsTrigger>
            <TabsTrigger value="portable" className="px-3 text-xs" title="Số máy thuộc nhóm">Máy Di Động ({categoryCounts.portable} máy)</TabsTrigger>
            <TabsTrigger value="other" className="px-3 text-xs" title="Số máy thuộc nhóm">Máy Khác ({categoryCounts.other} máy)</TabsTrigger>
          </TabsList>
        </Tabs>

        {/* KPI CARDS */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-1.5">
          <Card><CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
            <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Tổng Op/Dòng</span>
            <span className="shrink-0 text-lg font-bold text-slate-900">{kpiStats.total}</span>
          </CardContent></Card>
          <Card><CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
            <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Đang chạy</span>
            <span className="shrink-0 text-lg font-bold text-blue-600">{kpiStats.running}</span>
          </CardContent></Card>
          <Card><CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
            <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Hoàn thành</span>
            <span className="shrink-0 text-lg font-bold text-green-600">{kpiStats.completed}</span>
          </CardContent></Card>
          <Card><CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
            <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Trễ tiến độ</span>
            <span className="shrink-0 text-lg font-bold text-red-600">{kpiStats.delay}</span>
          </CardContent></Card>
          <Card title="Job đang tạm dừng (Hold) hoặc máy đang bảo trì/ngừng trong khoảng Kế hoạch (Start → Finish)">
            <CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
              <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Tạm dừng / Bảo trì</span>
              <span className="shrink-0 text-lg font-bold text-purple-600">{kpiStats.hold}</span>
            </CardContent>
          </Card>
          <Card title="Job chưa bắt đầu chạy (chưa có tiến độ) — thuộc kế hoạch">
            <CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
              <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Chưa chạy</span>
              <span className="shrink-0 text-lg font-bold text-slate-500">{kpiStats.planned}</span>
            </CardContent>
          </Card>
          <Card title="Tổng giờ máy chạy (hoàn thành) = tổng giờ thực tế (Time h) của các Job đã đạt 100% tiến độ (đã chạy xong). KHÔNG phải tổng giờ kế hoạch. (X/Y) = số máy đang có việc / tổng số máy.">
            <CardContent className="flex items-center justify-between gap-2 px-2.5 py-2">
              <span className="min-w-0 truncate text-[11px] font-medium text-slate-500">Giờ đã hoàn thành · Máy đang có việc</span>
              <span className="shrink-0 text-base font-bold text-slate-800">
                {kpiStats.completedHours}h{' '}
                <span className="text-[10px] font-normal text-slate-500">
                  ({kpiStats.activeMachines}/{availableMachinesForTab.length})
                </span>
              </span>
            </CardContent>
          </Card>
        </div>

        {/* FILTER BAR */}
        <Card>
          <CardContent className="px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                className="h-8 w-full text-xs md:w-[160px]"
                placeholder="Tìm Job No, Dự án, Bản vẽ..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
              <Select value={projectFilter} onValueChange={setProjectFilter}>
                <SelectTrigger className="h-8 w-[120px] text-xs">
                  <SelectValue placeholder="All Project" className="truncate" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Project</SelectItem>
                  {projectList.map((x) => (
                    <SelectItem key={x} value={x}>{x}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={machineFilter} onValueChange={setMachineFilter}>
                <SelectTrigger className="h-8 w-[150px] text-xs">
                  <SelectValue placeholder="All Machine" className="truncate" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    All Machine ({availableMachinesForTab.length})
                  </SelectItem>
                  {availableMachinesForTab.map((m) => (
                    <SelectItem key={m.name} value={m.name}>{m.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-8 w-[110px] text-xs">
                  <SelectValue className="truncate" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="planned">Planned</SelectItem>
                  <SelectItem value="running">Running</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="delay">Delay</SelectItem>
                  <SelectItem value="hold">Tạm dừng / Bảo trì</SelectItem>
                </SelectContent>
              </Select>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 px-2 text-xs" title="Cài đặt cột">
                    <Settings className="w-3.5 h-3.5 mr-1" /> Cài đặt cột
                  </Button>
                </PopoverTrigger>
                  <PopoverContent align="end" className="w-72">
                    <div className="text-sm font-semibold mb-3">Hiển thị cột</div>
                    <div className="space-y-2.5">
                      {PLAN_COLUMN_OPTIONS.map((opt) => (
                        <label
                          key={opt.key}
                          className="flex items-center gap-2 text-sm cursor-pointer select-none"
                        >
                          <Checkbox
                            checked={visibleColumns[opt.key]}
                            onCheckedChange={(checked) =>
                              setVisibleColumns((prev) => ({ ...prev, [opt.key]: checked === true }))
                            }
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-2 text-xs"
                  title={allColumnsVisible ? 'Ẩn tất cả cột' : 'Hiện tất cả cột'}
                  onClick={() =>
                    setVisibleColumns(() => {
                      const next = {} as PlanColumnVisibility;
                      (Object.keys(DEFAULT_COLUMN_VISIBILITY) as PlanColumnKey[]).forEach((k) => {
                        next[k] = !allColumnsVisible;
                      });
                      return next;
                    })
                  }
                >
                  {allColumnsVisible ? (
                    <EyeOff className="w-3.5 h-3.5 mr-1" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 mr-1" />
                  )}
                  {allColumnsVisible ? 'Ẩn tất cả cột' : 'Hiện tất cả cột'}
                </Button>
                <Button
                  type="button"
                  variant={showTimeline ? 'default' : 'outline'}
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  onClick={() => setShowTimeline((v) => !v)}
                  title="Hiện/Ẩn dải ngày (timeline)"
                >
                  {showTimeline ? (
                    <Eye className="w-4 h-4 mr-1" />
                  ) : (
                    <EyeOff className="w-4 h-4 mr-1" />
                  )}
                  Dải ngày
                </Button>
                <label className="flex shrink-0 items-center gap-1.5 text-xs cursor-pointer select-none">
                  <Checkbox
                    checked={showCompleted}
                    onCheckedChange={(checked) => setShowCompleted(checked === true)}
                  />
                  <span className="whitespace-nowrap">Hiện đã xong</span>
                </label>
                <Select value={String(monthSpan)} onValueChange={(v) => setMonthSpan(Number(v))}>
                  <SelectTrigger className="h-8 w-[88px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1 Tháng</SelectItem>
                    <SelectItem value="2">2 Tháng</SelectItem>
                    <SelectItem value="3">3 Tháng</SelectItem>
                    <SelectItem value="6">6 Tháng</SelectItem>
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" size="icon" className="h-8 w-8" onClick={() => shiftMonth(-1)}>
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <Input
                  type="month"
                  value={viewMonth}
                  onChange={(e) => e.target.value && setViewMonth(e.target.value)}
                  className="h-8 w-[160px] text-xs"
                />
                <Button type="button" variant="outline" size="icon" className="h-8 w-8" onClick={() => shiftMonth(1)}>
                  <ChevronRight className="w-4 h-4" />
                </Button>
            </div>
          </CardContent>
        </Card>
        </div>
        {/* HẾT KHỐI TRÊN (Header + Tabs + KPI + Filter) */}

        {/* ================= TABLE VIEW ================= */}
        {viewMode === 'table' ? (
          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <CardContent className="min-h-0 flex-1 overflow-auto p-0">
              <Table
                className="min-w-full text-[12px] leading-tight [&_th]:h-auto [&_th]:px-1.5 [&_th]:py-1 [&_td]:px-1.5 [&_td]:py-1"
                containerClassName="overflow-visible"
              >
                <TableHeader className="sticky top-0 bg-white z-50 shadow-sm">
                  <TableRow className="bg-slate-50">
                    <TableHead
                      colSpan={leaderColSpan}
                      className="text-[11px] font-semibold text-slate-600 uppercase px-2 py-1 whitespace-nowrap"
                    >
                      Kế hoạch chi tiết
                    </TableHead>
                    {planGroupColSpan > 0 && (
                      <TableHead
                        colSpan={planGroupColSpan}
                        onClick={() => toggleGroup(['start', 'finish'])}
                        title="Bấm để ẩn/hiện nhóm Kế hoạch"
                        className="text-center text-[11px] font-semibold text-slate-700 bg-amber-50/60 border-l py-1 cursor-pointer hover:bg-amber-100 select-none"
                      >
                        Kế hoạch
                      </TableHead>
                    )}
                    {actualGroupColSpan > 0 && (
                      <TableHead
                        colSpan={actualGroupColSpan}
                        onClick={() =>
                          toggleGroup(['actualStart', 'actualFinish', 'actualWorkdays'])
                        }
                        title="Bấm để ẩn/hiện nhóm Thực tế"
                        className="text-center text-[11px] font-semibold text-slate-700 bg-emerald-50/60 border-l py-1 cursor-pointer hover:bg-emerald-100 select-none"
                      >
                        Thực tế
                      </TableHead>
                    )}
                    {qtyGroupColSpan > 0 && (
                      <TableHead
                        colSpan={qtyGroupColSpan}
                        onClick={() => toggleGroup(['qty', 'done', 'remaining'])}
                        title="Bấm để ẩn/hiện nhóm Số lượng"
                        className="text-center text-[11px] font-semibold text-slate-700 bg-sky-50/60 border-l py-1 cursor-pointer hover:bg-sky-100 select-none"
                      >
                        Số lượng
                      </TableHead>
                    )}
                    {timeGroupColSpan > 0 && (
                      <TableHead
                        colSpan={timeGroupColSpan}
                        onClick={() => toggleGroup(['time', 'total', 'days'])}
                        title="Bấm để ẩn/hiện nhóm Thời gian"
                        className="text-center text-[11px] font-semibold text-slate-700 bg-violet-50/60 border-l py-1 cursor-pointer hover:bg-violet-100 select-none"
                      >
                        Thời gian (h)
                      </TableHead>
                    )}
                    {visibleColumns.shift && (
                      <TableHead className="text-center text-[11px] font-semibold text-slate-700 border-l py-1 whitespace-nowrap">
                        Shift (Ca)
                      </TableHead>
                    )}
                    {visibleColumns.progress && (
                      <TableHead className="text-center text-[11px] font-semibold text-slate-700 border-l py-1 whitespace-nowrap">
                        % Complete
                      </TableHead>
                    )}
                    {showTimeline &&
                      monthGroups.map((mg) => (
                        <TableHead
                          key={mg.key}
                          colSpan={mg.count}
                          className="text-center text-[11px] font-bold text-slate-700 bg-slate-100 border-l py-1 whitespace-nowrap"
                        >
                          {mg.label}
                        </TableHead>
                      ))}
                    <TableHead />
                  </TableRow>
                  <TableRow>
                    <TableHead className="sticky left-0 bg-white z-30 w-10 text-center">
                      <input
                        type="checkbox"
                        className="w-4 h-4 cursor-pointer align-middle"
                        checked={headerChecked}
                        onChange={(e) => toggleSelectAll(e.target.checked)}
                      />
                    </TableHead>
                    {visibleColumns.op && (
                      <TableHead className="bg-white w-[34px] min-w-[34px] whitespace-nowrap px-1 py-1 text-[11.5px] text-center">
                        Op
                      </TableHead>
                    )}
                    {visibleColumns.jobNo && (
                      <TableHead className="bg-white w-[150px] min-w-[150px] max-w-[150px] whitespace-nowrap px-1.5 py-1 text-[11.5px]">
                        Job No
                      </TableHead>
                    )}
                    {visibleColumns.machine && (
                      <TableHead className="bg-white w-[108px] min-w-[108px] max-w-[108px] border-r whitespace-nowrap px-1.5 py-1 text-[11.5px]">
                        Machine
                      </TableHead>
                    )}
                    {visibleColumns.category && (
                      <TableHead className="w-[70px] min-w-[70px] whitespace-nowrap px-1.5 py-1 text-[11.5px]">
                        Nhóm
                      </TableHead>
                    )}
                    {visibleColumns.project && (
                      <TableHead className="w-[120px] min-w-[120px] whitespace-nowrap px-1.5 py-1 text-[11.5px]">
                        Project
                      </TableHead>
                    )}
                    {visibleColumns.drawingNo && (
                      <TableHead className="w-[190px] min-w-[190px] whitespace-nowrap px-1.5 py-1 text-[11.5px]">
                        Drw No
                      </TableHead>
                    )}
                    {visibleColumns.description && (
                      <TableHead className="w-[270px] min-w-[270px] max-w-[270px] whitespace-nowrap px-1.5 py-1 text-[11.5px]">
                        Description
                      </TableHead>
                    )}
                    {visibleColumns.start && (
                      <TableHead className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">Start</TableHead>
                    )}
                    {visibleColumns.finish && (
                      <TableHead className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">Finish</TableHead>
                    )}
                    {visibleColumns.actualStart && (
                      <TableHead className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">Act. Start</TableHead>
                    )}
                    {visibleColumns.actualFinish && (
                      <TableHead className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">Act. Finish</TableHead>
                    )}
                    {visibleColumns.actualWorkdays && (
                      <TableHead
                        className="w-[68px] min-w-[68px] text-center whitespace-nowrap px-1 py-1 text-[11px]"
                        title="Số ngày làm việc từ Act. Start đến Act. Finish; loại trừ Chủ nhật theo tùy chọn và ngày nghỉ lễ."
                      >
                        Công ngày
                      </TableHead>
                    )}
                    {visibleColumns.qty && (
                      <TableHead className="text-center w-[52px] min-w-[52px] whitespace-nowrap px-1 py-1 text-[11.5px]">Qty</TableHead>
                    )}
                    {visibleColumns.done && (
                      <TableHead className="text-center w-[54px] min-w-[54px] whitespace-nowrap px-1 py-1 text-[11.5px]">
                        Qty Comp.
                      </TableHead>
                    )}
                    {visibleColumns.remaining && (
                      <TableHead className="text-center w-[52px] min-w-[52px] whitespace-nowrap px-1 py-1 text-[11.5px]">Rem.</TableHead>
                    )}
                    {visibleColumns.time && (
                      <TableHead className="text-center w-[52px] min-w-[52px] whitespace-nowrap px-1 py-1 text-[11.5px]">Time(h)</TableHead>
                    )}
                    {visibleColumns.total && (
                      <TableHead className="text-center w-[52px] min-w-[52px] whitespace-nowrap px-1 py-1 text-[11.5px]">Total(h)</TableHead>
                    )}
                    {visibleColumns.days && (
                      <TableHead
                        className="text-center w-[52px] min-w-[52px] whitespace-nowrap px-1 py-1 text-[11.5px]"
                        title="Số ngày công thực tế = Total(h) ÷ giờ/ca. Xếp lịch làm tròn lên ngày công kế tiếp."
                      >
                        Days
                      </TableHead>
                    )}
                    {visibleColumns.shift && (
                      <TableHead className="w-[112px] min-w-[112px] text-center whitespace-nowrap px-1 py-1 text-[11.5px]">Shift</TableHead>
                    )}
                    {visibleColumns.progress && (
                      <TableHead className="bg-white w-[80px] min-w-[80px] text-center border-r whitespace-nowrap px-1 py-1 text-[11.5px]">
                        % Complete
                      </TableHead>
                    )}
                    {showTimeline &&
                      timelineDays.map((day) => {
                        const dayStr = format(day, 'yyyy-MM-dd');
                        const isToday = dayStr === todayStr;
                        const isSunday = day.getDay() === 0;
                        const holiday = excludeHolidays
                          ? holidays.find((item) => item.date === dayStr)
                          : undefined;
                        return (
                          <TableHead
                            key={dayStr}
                            title={holiday ? `Nghỉ lễ${holiday.label ? `: ${holiday.label}` : ''}` : undefined}
                            className={`text-center min-w-[20px] !px-0 text-[10px] ${
                              isToday
                                ? 'bg-red-100 text-red-700 font-bold border-x border-red-400'
                                : holiday
                                ? 'bg-amber-100 text-amber-800'
                                : isSunday && skipSunday
                                ? 'bg-slate-100 text-slate-400'
                                : ''
                            }`}
                          >
                            <div className="w-[20px] shrink-0 mx-auto">{format(day, 'dd')}</div>
                          </TableHead>
                        );
                      })}
                    <TableHead className="sticky right-0 z-30 bg-white w-[100px] min-w-[100px] text-center border-l whitespace-nowrap pl-1 pr-1.5 py-1 text-[11.5px] shadow-[-4px_0_6px_rgba(0,0,0,0.06)]">
                      Action
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredPlans.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={totalColSpan}
                        className="text-center py-10 text-slate-500"
                      >
                        Không có dữ liệu phù hợp với bộ lọc hiện tại.
                      </TableCell>
                    </TableRow>
                  ) : (
                    Array.from(groupedPlans.entries()).flatMap(([machine, jobs]) => {
                      const expanded = expandedMachines[machine] ?? true;
                      const category = featureGetMachineCategory(machine);
                      const machineHeader = (
                        <TableRow
                          key={`machine-${machine}`}
                          ref={(el) => {
                            groupRefs.current[machine] = el;
                          }}
                          style={{ scrollMarginTop: '96px' }}
                          className="bg-slate-100"
                        >
                          {/* Ô 1 — Cột Checkbox (sticky mép trái) */}
                          <TableCell className="sticky left-0 z-20 bg-slate-100 w-10 border-b" />
                          {/* Ô 2 — Tên máy + Badge + số job (sticky; span qua Op + Job No + Machine để khớp độ rộng) */}
                          <TableCell
                            colSpan={
                              (visibleColumns.op ? 1 : 0) +
                              (visibleColumns.jobNo ? 1 : 0) +
                              1
                            }
                            className={`sticky ${
                              visibleColumns.op ? 'left-10' : 'left-0'
                            } z-20 bg-slate-100 min-w-[206px] border-b whitespace-nowrap px-2 py-1`}
                          >
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const willCollapse = expandedMachines[machine] ?? true;
                                  toggleMachine(machine);
                                  if (willCollapse) {
                                    requestAnimationFrame(() => {
                                      groupRefs.current[machine]?.scrollIntoView({
                                        behavior: 'smooth',
                                        block: 'start',
                                      });
                                    });
                                  }
                                }}
                                className="flex flex-1 items-center gap-2 whitespace-nowrap text-left"
                                aria-expanded={expanded}
                              >
                                {expanded ? (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                                )}
                                <span className="text-sm font-semibold text-slate-800">{machine}</span>
                                <Badge
                                  variant="outline"
                                  className={`text-[11px] px-1.5 py-0 ${
                                    category === 'large'
                                      ? 'border-amber-500 text-amber-700 bg-amber-50'
                                      : category === 'portable'
                                      ? 'border-purple-500 text-purple-700 bg-purple-50'
                                      : category === 'other'
                                      ? 'border-slate-400 text-slate-600 bg-slate-50'
                                      : 'border-sky-500 text-sky-700 bg-sky-50'
                                  }`}
                                >
                                  {FEATURE_CATEGORY_LABELS[category]}
                                </Badge>
                                <span className="text-[11px] font-medium text-slate-500">
                                  {jobs.length} Job
                                </span>
                              </button>
                              {canEditOrDelete && jobs.some((job) => typeof job.sortOrder === 'number' && job.sortOrder > 0) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 w-6 p-0 shrink-0 text-slate-500 hover:text-slate-800"
                                  title="Xoá thứ tự thủ công, xếp lại theo Act. Start"
                                  aria-label={`Xếp lại máy ${machineLabel(machine)} theo Act. Start`}
                                  onClick={() => handleResetSortOrder(machine)}
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                          {/* Ô 3 — Phần còn lại (không sticky, trôi theo bảng) */}
                          <TableCell
                            colSpan={
                              totalColSpan -
                              1 -
                              (visibleColumns.op ? 1 : 0) -
                              (visibleColumns.jobNo ? 1 : 0) -
                              1
                            }
                            className="bg-slate-100/50 border-b"
                          />
                        </TableRow>
                      );

                      if (!expanded) return [machineHeader];

                      const machineRows = jobs.map((plan, rowIndex) => {
                      const { quantity: transferableQty } = getTransferQuantity(plan);
                      const displayStatus = getPlanDisplayStatus(plan, todayStr, machineDowntime);
                      const delayed = displayStatus === 'delay';
                      const isHold = plan.status === 'hold';
                      // "Bảo trì / Ngừng máy" (máy ngừng trong khoảng Kế hoạch) nay gộp vào nhóm Hold.
                      const isMaintenance = isPlanInMaintenance(plan, machineDowntime);
                      const inHoldGroup = isHold || isMaintenance;
                      // Số GIỜ làm việc đã trôi qua trong lúc Hold (tính đến hôm nay, chỉ hiển thị dự kiến).
                      const holdHoursLost =
                        isHold && plan.holdStartDate
                          ? countHoldWorkingHours({
                              machine: plan.machine,
                              shiftValue: plan.shift,
                              holdStartAt: plan.holdStartAt || plan.holdStartDate,
                              resumeAt: new Date().toISOString(),
                              skipSunday: getJobSkipSunday(plan),
                              holidays: getJobHolidayDates(plan),
                              downtime: machineDowntime,
                            })
                          : { hours: 0, days: 0 };
                      const category = featureGetMachineCategory(plan.machine);
                      const isRunningActual = displayStatus === 'running';
                      const isFutureScheduled =
                        plan.progress === 0 &&
                        !!plan.actualStart &&
                        plan.actualStart > todayStr &&
                        plan.status !== 'completed' &&
                        plan.status !== 'hold';
                      // Ưu tiên màu nền: Hold (gồm cả Bảo trì/Ngừng máy) > Trễ (hồng đỏ nhạt) > thường.
                      const rowBg = inHoldGroup
                        ? 'bg-purple-50'
                        : delayed
                        ? 'bg-red-50'
                        : 'bg-white';
                      const actualEndRef =
                        plan.actualFinish || (plan.actualStart ? todayStr : '');
                      return (
                        <TableRow
                          key={plan.id}
                          className={`text-xs ${
                            inHoldGroup
                              ? 'text-purple-700 bg-purple-50/30'
                              : delayed
                              ? 'text-red-600 font-medium bg-red-50/30'
                              : ''
                          }`}
                        >
                          <TableCell className={`sticky left-0 z-30 text-center w-10 ${rowBg}`}>
                            <input
                              type="checkbox"
                              className="w-4 h-4 cursor-pointer align-middle"
                              checked={selectedIds.includes(plan.id)}
                              onChange={() => toggleSelect(plan.id)}
                            />
                          </TableCell>
                          {visibleColumns.op && (
                            <TableCell
                              className={`w-[34px] min-w-[34px] whitespace-nowrap px-1 py-1 text-center font-semibold text-slate-600 ${rowBg}`}
                            >
                              {plan.operationNo ?? 1}
                            </TableCell>
                          )}
                          {visibleColumns.jobNo && (
                            <TableCell
                              className={`w-[150px] min-w-[150px] max-w-[150px] whitespace-nowrap px-1.5 py-1 ${rowBg}`}
                            >
                              <div className="flex items-center gap-1.5 whitespace-nowrap overflow-hidden" title={plan.jobNo}>
                                <span className="truncate font-semibold max-w-[72px]">{plan.jobNo}</span>
                                {isHold && (
                                  <Badge
                                    className="shrink-0 rounded-full border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700"
                                    title={
                                      plan.holdStartDate
                                        ? `Hold từ ${formatDateVN(plan.holdStartDate)}${
                                            holdHoursLost.hours > 0
                                              ? `, đã mất ${holdHoursLost.hours}h (~${holdHoursLost.days.toFixed(1)} ngày) (tính đến hôm nay, bỏ CN + ngày lễ)`
                                              : ''
                                          }`
                                        : 'Đang Hold'
                                    }
                                  >
                                    {plan.holdStartDate
                                      ? plan.holdType === 'priority'
                                        ? 'HOLD · Ưu tiên'
                                        : plan.holdType === 'maintenance'
                                        ? 'HOLD · Bảo trì'
                                        : 'HOLD · Khác'
                                      : 'HOLD'}
                                    {plan.holdStartDate && (
                                      <> · {holdHoursLost.hours}h (~{holdHoursLost.days.toFixed(1)} ngày)</>
                                    )}
                                  </Badge>
                                )}
                                {isRunningActual && (
                                  <Badge className="shrink-0 rounded-full border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                                    ĐANG CHẠY
                                  </Badge>
                                )}
                                {isFutureScheduled && (
                                  <span className="shrink-0 text-[10px] font-normal text-slate-400">
                                    ĐÃ XẾP LỊCH
                                  </span>
                                )}
                                {delayed && !isHold && (
                                  <Badge className="shrink-0 rounded-full border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-600">
                                  Trễ
                                  </Badge>
                                )}
                                {plan.status === 'completed' && (
                                  <Badge className="shrink-0 rounded-full border border-green-200 bg-green-50 px-1.5 py-0.5 text-[10px] font-medium text-green-700">
                                  Hoàn thành
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                          )}
                          {visibleColumns.machine && (
                            <TableCell
                              className={`border-r font-medium w-[108px] min-w-[108px] max-w-[108px] whitespace-nowrap overflow-hidden px-1.5 py-1 ${rowBg}`}
                              title={plan.machine}
                            >
                              <span className="truncate">{plan.machine}</span>
                            </TableCell>
                          )}
                          {visibleColumns.category && (
                            <TableCell className="text-center whitespace-nowrap px-1.5 py-1">
                              <Badge
                                variant="outline"
                                className={`text-[10px] px-1.5 py-0 ${
                                  category === 'large'
                                    ? 'border-amber-500 text-amber-700 bg-amber-50'
                                    : category === 'portable'
                                    ? 'border-purple-500 text-purple-700 bg-purple-50'
                                    : category === 'other'
                                    ? 'border-slate-400 text-slate-600 bg-slate-50'
                                    : 'border-sky-500 text-sky-700 bg-sky-50'
                                }`}
                              >
                                {FEATURE_CATEGORY_LABELS[category]}
                              </Badge>
                            </TableCell>
                          )}
                          {visibleColumns.project && (
                            <TableCell
                              className="truncate w-[120px] min-w-[120px] max-w-[120px] whitespace-nowrap px-1.5 py-1"
                              title={plan.project}
                            >
                              {plan.project}
                            </TableCell>
                          )}
                          {visibleColumns.drawingNo && (
                            <TableCell
                              className="truncate w-[170px] min-w-[170px] max-w-[170px] whitespace-nowrap px-1.5 py-1"
                              title={plan.drawingNo}
                            >
                              {plan.drawingNo}
                            </TableCell>
                          )}
                          {visibleColumns.description && (
                            <TableCell
                              className="truncate w-[220px] min-w-[220px] max-w-[220px] whitespace-nowrap px-1.5 py-1"
                              title={plan.description}
                            >
                              {plan.description}
                            </TableCell>
                          )}
                          {visibleColumns.start && (
                            <TableCell className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">
                              {formatDateVN(plan.startDate)}
                            </TableCell>
                          )}
                          {visibleColumns.finish && (
                            <TableCell className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">
                              {formatDateVN(plan.finishDate)}
                            </TableCell>
                          )}
                          {visibleColumns.actualStart && (
                            <TableCell className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">
                              {formatDateVN(plan.actualStart)}
                            </TableCell>
                          )}
                          {visibleColumns.actualFinish && (
                            <TableCell className="w-[80px] min-w-[80px] text-center whitespace-nowrap px-1 py-1 text-[11px]">
                              {formatDateVN(plan.actualFinish)}
                            </TableCell>
                          )}
                          {visibleColumns.actualWorkdays && (
                            <TableCell className="w-[68px] min-w-[68px] text-center whitespace-nowrap px-1 py-1">
                              <div className="flex items-center justify-center gap-0.5">
                                <InlineNumberInput
                                  value={
                                    plan.manualActualWorkdays
                                      ? Number(plan.actualWorkdays) || 0
                                      : countWorkingDays(
                                          plan.actualStart || '',
                                          plan.actualFinish || '',
                                          getJobSkipSunday(plan),
                                          getJobHolidayDates(plan),
                                          plan.machine,
                                          machineDowntime
                                        )
                                  }
                                  disabled={
                                    !canEditOrDelete ||
                                    plan.status === 'completed' ||
                                    plan.progress >= 100 ||
                                    Number(plan.qtyCompleted) > 0
                                  }
                                  step="any"
                                  min={0}
                                  onChange={(value) =>
                                    handleInlineUpdate(plan.id, {
                                      actualWorkdays: value,
                                      manualActualWorkdays: true,
                                    })
                                  }
                                  onClear={() =>
                                    handleInlineUpdate(plan.id, {
                                      manualActualWorkdays: false,
                                    })
                                  }
                                  className="h-5 w-[54px] text-[11px] px-1 py-[2px] text-center"
                                />
                                {plan.manualActualWorkdays && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-5 w-5 p-0 text-[9px]"
                                    title="Tự tính Công ngày từ Act. Start–Finish"
                                    aria-label={`Tự tính Công ngày Job ${plan.jobNo}`}
                                    disabled={
                                      !canEditOrDelete ||
                                      plan.status === 'completed' ||
                                      plan.progress >= 100 ||
                                      Number(plan.qtyCompleted) > 0
                                    }
                                    onClick={() =>
                                      handleInlineUpdate(plan.id, {
                                        manualActualWorkdays: false,
                                      })
                                    }
                                  >
                                    ↺
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          )}
                          {visibleColumns.qty && (
                            <TableCell className="text-center whitespace-nowrap px-1 py-1 w-[52px] min-w-[52px]">
                              {formatNumber(plan.qty)}
                            </TableCell>
                          )}
                          {visibleColumns.done && (
                            <TableCell className="text-center whitespace-nowrap px-1 py-1 w-[54px] min-w-[54px]">
                              <InlineNumberInput
                                value={plan.qtyCompleted}
                                disabled={!canEditOrDelete || plan.autoProgress === true}
                                onChange={(value) =>
                                  handleInlineUpdate(plan.id, { qtyCompleted: value })
                                }
                                className="h-5 w-[54px] text-[11.5px] px-1 py-[2px] text-center [appearance:textfield] [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                            </TableCell>
                          )}
                          {visibleColumns.remaining && (
                            <TableCell className="text-center whitespace-nowrap px-1 py-1 w-[52px] min-w-[52px]">
                              {formatNumber(plan.remaining)}
                            </TableCell>
                          )}
                          {visibleColumns.time && (
                            <TableCell className="text-center whitespace-nowrap px-1 py-1 w-[52px] min-w-[52px]">
                              {(Number(plan.hours) || 0) <= 0 &&
                              (Number(plan.setupHours) || 0) <= 0 ? (
                                <span
                                  className="text-amber-600 font-semibold"
                                  title="Chưa có thời gian gia công (Time/pc và Setup = 0)"
                                >
                                  0h
                                </span>
                              ) : (
                                plan.hours
                              )}
                            </TableCell>
                          )}
                          {visibleColumns.total && (
                            <TableCell className="text-center whitespace-nowrap px-1 py-1 w-[52px] min-w-[52px]">
                              {(Number(plan.totalHours) || 0) <= 0 ? (
                                <span
                                  className="inline-flex items-center gap-0.5 text-amber-600 font-semibold"
                                  title="Chưa có thời gian gia công (Total Time = 0)"
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  0h
                                </span>
                              ) : (
                                plan.totalHours
                              )}
                            </TableCell>
                          )}
                          {visibleColumns.days && (
                            <TableCell className="text-center whitespace-nowrap px-1 py-1 w-[52px] min-w-[52px]">
                              {derivePlanDaysExact(plan.totalHours, plan.shift)}
                            </TableCell>
                          )}
                          {visibleColumns.shift && (
                            <TableCell className="text-center whitespace-nowrap px-1.5 py-1">
                              <Select
                                disabled={!canEditOrDelete}
                                value={featureNormalizeShiftValue(plan.shift)}
                                onValueChange={(val) => handleInlineUpdate(plan.id, { shift: val })}
                              >
                                <SelectTrigger className="h-6 w-[112px] text-[11px] px-1.5 [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:opacity-60">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {FEATURE_SHIFT_OPTIONS.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>
                                      {opt.shortLabel}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                          )}
                          {visibleColumns.progress && (
                            <TableCell className={`border-r whitespace-nowrap px-1 py-1 w-[80px] min-w-[80px] ${rowBg}`}>
                              <div className="w-full max-w-[70px] mx-auto">
                                <div className="w-full bg-slate-200 rounded overflow-hidden">
                                  <div
                                    className="h-[5px] rounded transition-all"
                                    style={{
                                      width: `${Math.min(100, Math.max(0, plan.progress))}%`,
                                      backgroundColor: inHoldGroup
                                        ? '#9333ea'
                                        : plan.progress >= 100
                                        ? '#22c55e'
                                        : delayed
                                        ? '#ef4444'
                                        : plan.progress >= 50
                                        ? '#3b82f6'
                                        : '#f59e0b',
                                    }}
                                  />
                                </div>
                                <div className="text-center text-[11px] leading-none mt-0.5 text-slate-600">
                                  {Math.min(100, Math.max(0, plan.progress))}%
                                </div>
                              </div>
                            </TableCell>
                          )}
                          {showTimeline && timelineDays.map((day) => {
                            const dayStr = format(day, 'yyyy-MM-dd');
                            const isToday = dayStr === todayStr;
                            const isPlanActive =
                              Boolean(plan.startDate) &&
                              Boolean(plan.finishDate) &&
                              dayStr >= plan.startDate &&
                              dayStr <= plan.finishDate;
                            const isActualActive =
                              Boolean(plan.actualStart) &&
                              Boolean(actualEndRef) &&
                              dayStr >= (plan.actualStart || '') &&
                              dayStr <= actualEndRef;
                            return (
                              <TableCell
                                key={dayStr}
                                title={`${plan.jobNo} | Plan: ${formatDateVN(plan.startDate)} → ${formatDateVN(plan.finishDate)}${
                                  plan.actualStart ? ` | Actual: ${formatDateVN(plan.actualStart)}` : ''
                                }`}
                                className={`!p-0 border-r border-slate-100 ${
                                  isToday ? 'border-l-2 border-l-red-500 bg-red-50/30' : ''
                                }`}
                              >
                                <div className="relative flex w-[20px] shrink-0 flex-col justify-center gap-0.5 h-6 px-0.5 mx-auto">
                                  {/* Thanh Kế hoạch (Plan): xanh dương nhạt, xám khi đã xong */}
                                  <div
                                    className={`h-2 w-full rounded-sm ${
                                      isPlanActive
                                        ? inHoldGroup
                                          ? 'bg-purple-200'
                                          : plan.progress >= 100
                                          ? 'bg-slate-300'
                                          : 'bg-blue-200'
                                        : 'bg-transparent'
                                    }`}
                                  />
                                  {/* Thanh Thực tế (Actual): xanh lá, đỏ nhạt khi trễ tiến độ */}
                                  <div
                                    className={`h-2 w-full rounded-sm ${
                                      isActualActive
                                        ? delayed
                                          ? 'bg-red-400'
                                          : inHoldGroup
                                          ? 'bg-purple-400'
                                          : 'bg-emerald-500'
                                        : 'bg-transparent'
                                    }`}
                                  />
                                </div>
                              </TableCell>
                            );
                          })}
                          <TableCell className={`sticky right-0 z-30 border-l whitespace-nowrap pl-1 pr-1.5 py-1 w-[100px] min-w-[100px] shadow-[-4px_0_6px_rgba(0,0,0,0.06)] ${rowBg}`}>
                            <div className="flex justify-center items-center gap-1">
                              {canEditOrDelete && (
                                <>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-4 w-4 p-0 text-slate-700 opacity-80 hover:opacity-100 [&_svg]:!size-3.5"
                                    title={
                                      isJobLockedForReorder(plan)
                                        ? 'Job đã hoàn thành — không thể đổi thứ tự'
                                        : 'Đẩy lên'
                                    }
                                    aria-label={`Đẩy Job ${plan.jobNo} lên`}
                                    onClick={() => handleMoveUp(plan)}
                                    disabled={
                                      rowIndex === 0 || isJobLockedForReorder(plan)
                                    }
                                  >
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-4 w-4 p-0 text-slate-700 opacity-80 hover:opacity-100 [&_svg]:!size-3.5"
                                    title={
                                      isJobLockedForReorder(plan)
                                        ? 'Job đã hoàn thành — không thể đổi thứ tự'
                                        : 'Đẩy xuống'
                                    }
                                    aria-label={`Đẩy Job ${plan.jobNo} xuống`}
                                    onClick={() => handleMoveDown(plan)}
                                    disabled={
                                      rowIndex === jobs.length - 1 || isJobLockedForReorder(plan)
                                    }
                                  >
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </Button>
                                </>
                              )}
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-4 w-4 p-0 text-slate-700 [&_svg]:!size-3.5"
                                title="Chuyển sản lượng sang công đoạn tiếp theo"
                                aria-label={`Chuyển Job ${plan.jobNo} sang công đoạn tiếp theo`}
                                onClick={() => openTransferDialog(plan)}
                                disabled={!canEditOrDelete || transferableQty <= 0}
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-4 w-4 p-0 text-slate-700 [&_svg]:!size-3.5"
                                onClick={() => handleEdit(plan)}
                                disabled={!canEditOrDelete}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-4 w-4 p-0 text-red-700 hover:bg-red-50 hover:text-red-800 [&_svg]:!size-3.5"
                                onClick={() => handleDelete(plan.id)}
                                disabled={!canEditOrDelete}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                      });
                      return [machineHeader, ...machineRows];
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        ) : (
          /* ================= MACHINE VIEW ================= */
          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <CardContent className="min-h-0 flex-1 overflow-auto p-0">
              <Table className="min-w-full" containerClassName="overflow-visible">
                <TableHeader className="sticky top-0 bg-white z-20 shadow-sm">
                  <TableRow className="bg-slate-50">
                    <TableHead colSpan={4} className="text-xs font-bold text-slate-700">
                      DANH SÁCH THIẾT BỊ ({availableMachinesForTab.length} MÁY) & TẢI CÔNG SUẤT
                    </TableHead>
                    {monthGroups.map((mg) => (
                      <TableHead
                        key={mg.key}
                        colSpan={mg.count}
                        className="text-center font-bold text-slate-800 bg-blue-50/70 border-l"
                      >
                        {mg.label}
                      </TableHead>
                    ))}
                  </TableRow>
                  <TableRow>
                    <TableHead className="sticky left-0 bg-white z-30 min-w-[235px]">
                      Tên Máy (Giao việc / Xếp nối đuôi)
                    </TableHead>
                    <TableHead className="min-w-[95px]">Nhóm</TableHead>
                    <TableHead className="min-w-[115px]">Tải công suất</TableHead>
                    <TableHead className="min-w-[115px] border-r">Trạng thái</TableHead>
                    {showTimeline && timelineDays.map((day) => {
                      const dayStr = format(day, 'yyyy-MM-dd');
                      const isToday = dayStr === todayStr;
                      const isSunday = day.getDay() === 0;
                      const holiday = excludeHolidays
                        ? holidays.find((item) => item.date === dayStr)
                        : undefined;
                      return (
                        <TableHead
                          key={dayStr}
                          title={holiday ? `Nghỉ lễ${holiday.label ? `: ${holiday.label}` : ''}` : undefined}
                          className={`text-center min-w-[34px] px-0.5 text-xs ${
                            isToday
                              ? 'bg-red-100 text-red-700 font-bold border-x border-red-400'
                              : holiday
                              ? 'bg-amber-100 text-amber-800'
                              : isSunday && skipSunday
                              ? 'bg-slate-100 text-slate-400'
                              : ''
                          }`}
                        >
                          {format(day, 'dd')}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {availableMachinesForTab
                    .filter(
                      (m) =>
                        machineFilter === 'all' ||
                        normalizeMachineKey(m.name) === normalizeMachineKey(machineFilter)
                    )
                    .map((machine) => {
                      const machineJobs = autoPlans.filter(
                        (p) =>
                          normalizeMachineKey(p.machine) === normalizeMachineKey(machine.name)
                      );
                      const openJobs = machineJobs.filter(
                        (p) =>
                          p.progress < 100 &&
                          p.status !== 'completed' &&
                          p.status !== 'hold' &&
                          !isPlanInMaintenance(p, machineDowntime)
                      );
                      const activeJob =
                        openJobs.find(
                          (j) => getPlanDisplayStatus(j, todayStr, machineDowntime) === 'running'
                        ) || openJobs[0];

                      const scheduledHoursInSpan = machineJobs
                        .filter((j) => j.status !== 'hold')
                        .reduce((sum, j) => {
                          if (!j.startDate || !j.finishDate) return sum;
                          const jobStart = parseISO(j.startDate);
                          const jobFinish = parseISO(j.finishDate);
                          const spanStart = parseISO(spanStartStr);
                          const spanEnd = parseISO(spanEndStr);
                          if (!isValid(jobStart) || !isValid(jobFinish)) return sum;
                          if (jobFinish < spanStart || jobStart > spanEnd) return sum;
                          const totalDays =
                            Math.round((jobFinish.getTime() - jobStart.getTime()) / 86400000) + 1;
                          const ovStart = jobStart > spanStart ? jobStart : spanStart;
                          const ovEnd = jobFinish < spanEnd ? jobFinish : spanEnd;
                          const ovDays =
                            Math.max(
                              0,
                              Math.round((ovEnd.getTime() - ovStart.getTime()) / 86400000) + 1
                            );
                          const hours = Number(j.totalHours) || 0;
                          return sum + (hours * ovDays) / Math.max(1, totalDays);
                        }, 0);

                      // Fix: capacity theo calendar thay vì hard-code *18
                      const dominantShift = getDominantShift(machineJobs);
                      const machineCalendar = getShiftCalendarCached(
                        machine.name,
                        dominantShift,
                        skipSunday
                      );
                      const capacityHours = getMachineCapacityInRange({
                        machine: machine.name,
                        startDate: spanStartStr,
                        endDate: spanEndStr,
                        calendar: machineCalendar,
                        downtime: machineDowntime,
                        holidays: holidayDates,
                      });
                      const loadPct =
                        capacityHours > 0
                          ? Math.round((scheduledHoursInSpan / capacityHours) * 100)
                          : scheduledHoursInSpan > 0
                          ? 100
                          : 0;

                      const downtimeInSpan = machineDowntime.filter(
                        (w) =>
                          normalizeMachineKey(w.machine) === normalizeMachineKey(machine.name) &&
                          w.startDate <= spanEndStr &&
                          w.endDate >= spanStartStr
                      );

                      return (
                        <TableRow key={machine.name} className="hover:bg-slate-50/70">
                          <TableCell className="sticky left-0 bg-white z-10 font-medium">
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate max-w-[165px]" title={machine.name}>
                                {machine.name}
                              </span>
                              {canEditOrDelete && (
                                <div className="flex items-center shrink-0">
                                  {machineJobs.length >= 2 &&
                                    openJobs.some((j) => j.status !== 'hold') && (
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-6 w-6 text-amber-600 hover:bg-amber-50"
                                      title="Xếp lịch nối đuôi tự động cho máy này"
                                      onClick={() => cascadeScheduleForMachine(machine.name)}
                                    >
                                      <Link2 className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-6 w-6 text-red-500 hover:bg-red-50"
                                    title={`Lịch bảo trì/ngừng máy cho ${machine.name}`}
                                    onClick={() => openDowntimeDialog(machine.name)}
                                  >
                                    <CalendarDays className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-6 w-6 text-slate-400 hover:text-blue-600"
                                    title={`Giao việc cho ${machine.name}`}
                                    onClick={() => openNewDialog(machine.name)}
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </Button>
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {FEATURE_CATEGORY_LABELS[machine.category]}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="w-[95px]">
                              <div className="flex justify-between text-[10px] mb-0.5">
                                <span title={`Quỹ giờ khả dụng: ${capacityHours}h (${dominantShift})`}>
                                  {Math.round(scheduledHoursInSpan)}h / {capacityHours}h
                                </span>
                                <span
                                  className={
                                    loadPct > 100 ? 'text-red-600 font-bold' : 'text-slate-600'
                                  }
                                >
                                  {loadPct}%
                                </span>
                              </div>
                              <div className="w-full bg-slate-200 h-1.5 rounded overflow-hidden">
                                <div
                                  className="h-full"
                                  style={{
                                    width: `${Math.min(100, loadPct)}%`,
                                    backgroundColor:
                                      loadPct > 100
                                        ? '#ef4444'
                                        : loadPct >= 75
                                        ? '#f59e0b'
                                        : '#22c55e',
                                  }}
                                />
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="border-r">
              {activeJob ? (
                (() => {
                  const activeStatus = getPlanDisplayStatus(activeJob, todayStr, machineDowntime);
                  if (activeStatus === 'running') {
                    return (
                      <Badge className="bg-blue-600 text-white text-xs">
                        {activeJob.jobNo} ({activeJob.progress}%)
                      </Badge>
                    );
                  }
                  return (
                    <Badge variant="secondary" className="text-slate-700 text-xs">
                      {activeJob.jobNo} (Kế hoạch)
                    </Badge>
                  );
                })()
                            ) : downtimeInSpan.length > 0 ? (
                              <Badge className="bg-red-600 text-white text-xs">
                                Bảo trì ({downtimeInSpan.length})
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="text-slate-500 text-xs">
                                Trống lịch
                              </Badge>
                            )}
                          </TableCell>
                          {showTimeline && timelineDays.map((day) => {
                            const dayStr = format(day, 'yyyy-MM-dd');
                            const isToday = dayStr === todayStr;
                            const jobsOnDay = machineJobs.filter(
                              (j) =>
                                j.startDate &&
                                j.finishDate &&
                                dayStr >= j.startDate &&
                                dayStr <= j.finishDate
                            );
                            const jobOnDay = jobsOnDay[0];
                            const hasOverlap = jobsOnDay.length > 1;
                            const isDowntime = isMachineUnavailable(
                              machine.name,
                              dayStr,
                              machineDowntime
                            );
                            const isStart = jobOnDay?.startDate === dayStr;
const delayed = jobOnDay ? getPlanDisplayStatus(jobOnDay, todayStr, machineDowntime) === 'delay' : false;
                            const downtimeNote = machineDowntime.find(
                              (w) =>
                                normalizeMachineKey(w.machine) === normalizeMachineKey(machine.name) &&
                                dayStr >= w.startDate &&
                                dayStr <= w.endDate
                            )?.note;
                            return (
                              <TableCell
                                key={dayStr}
                                onClick={() => jobOnDay && handleEdit(jobOnDay)}
                                title={[
                                  jobsOnDay.length > 0
                                    ? jobsOnDay
                                        .map((j) => `${j.jobNo} (${j.progress}%)`)
                                        .join(' + TRÙNG LỊCH: ')
                                    : `${machine.name}: Trống ngày ${dayStr}`,
                                  isDowntime
                                    ? `BẢO TRÌ/NGỪNG MÁY${downtimeNote ? `: ${downtimeNote}` : ''}`
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' | ')}
                                className={`p-0 border-r border-slate-100 ${
                                  jobOnDay ? 'cursor-pointer' : ''
                                } ${isToday ? 'border-l-2 border-l-red-500 bg-red-50/30' : ''}`}
                              >
                                {jobOnDay ? (
                                  <div
                                    className={`h-6 flex items-center text-[10px] font-bold text-white px-1 overflow-hidden whitespace-nowrap ${
                                      isDowntime
                                        ? 'bg-red-700 ring-2 ring-red-900'
                                        : hasOverlap
                                        ? 'bg-amber-600 ring-1 ring-red-500'
                                        : jobOnDay.status === 'hold'
                                        ? 'bg-purple-600'
                                        : delayed
                                        ? 'bg-red-500'
                                        : jobOnDay.progress >= 100
                                        ? 'bg-green-600'
                                        : 'bg-blue-600'
                                    }`}
                                  >
                                    {isStart ? jobOnDay.jobNo : ''}
                                  </div>
                                ) : (
                                  <div
                                    className={`h-6 flex items-center justify-center text-[9px] font-semibold ${
                                      isDowntime ? 'bg-red-100 text-red-700' : ''
                                    }`}
                                  >
                                    {isDowntime ? 'BT' : ''}
                                  </div>
                                )}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {/* LEGEND */}
        <div className="flex shrink-0 flex-wrap items-center gap-4 text-xs text-slate-600 px-1">
          <span className="font-semibold">Chú thích:</span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-blue-500 inline-block" /> Đang chạy
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-green-500 inline-block" /> Hoàn thành 100%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-red-500 inline-block" /> Trễ tiến độ
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-purple-500 inline-block" /> Tạm dừng / Bảo trì
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-sm bg-blue-200 inline-block" /> Kế hoạch (Plan)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-2 rounded-sm bg-emerald-500 inline-block" /> Thực tế (Actual)
          </span>
        </div>

        {/* SHARED HOLIDAY CALENDAR */}
        <Dialog open={isHolidayDialogOpen} onOpenChange={setIsHolidayDialogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Lịch ngày nghỉ dùng chung</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-slate-600">
                Lịch lễ riêng với quy tắc Chủ nhật. Chọn cùng một ngày cho kỳ nghỉ một ngày,
                hoặc chọn ngày bắt đầu và kết thúc để thêm cả khoảng nghỉ.
              </p>
              <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_1.5fr_auto]">
                <div>
                  <Label htmlFor="holiday-start-date">Từ ngày</Label>
                  <DateInput
                    id="holiday-start-date"
                    value={holidayStartDateInput}
                    onChange={setHolidayStartDateInput}
                  />
                </div>
                <div>
                  <Label htmlFor="holiday-end-date">Đến ngày</Label>
                  <DateInput
                    id="holiday-end-date"
                    value={holidayEndDateInput}
                    onChange={setHolidayEndDateInput}
                  />
                </div>
                <div>
                  <Label htmlFor="holiday-label">Tên / ghi chú</Label>
                  <Input
                    id="holiday-label"
                    value={holidayLabelInput}
                    onChange={(event) => setHolidayLabelInput(event.target.value)}
                    placeholder="Ví dụ: Nghỉ lễ"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={addHolidayDraft}
                  disabled={!canEditOrDelete}
                >
                  Thêm khoảng
                </Button>
              </div>
              <div className="max-h-64 space-y-1 overflow-y-auto rounded border p-2">
                {holidayDraft.length === 0 ? (
                  <p className="py-3 text-center text-sm text-slate-500">
                    Chưa cấu hình ngày nghỉ lễ.
                  </p>
                ) : (
                  holidayDraftPeriods.map((period) => (
                    <div
                      key={`${period.startDate}:${period.endDate}:${period.label}`}
                      className="flex items-center justify-between gap-3 rounded px-2 py-1 text-sm hover:bg-slate-50"
                    >
                      <span>
                        <strong>
                          {formatDateVN(period.startDate)}
                          {period.endDate !== period.startDate
                            ? ` – ${formatDateVN(period.endDate)}`
                            : ''}
                        </strong>
                        {` · ${period.dates.length} ngày`}
                        {period.label ? ` · ${period.label}` : ''}
                      </span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-red-600"
                        disabled={!canEditOrDelete}
                        aria-label={`Xóa kỳ nghỉ bắt đầu ${period.startDate}`}
                        onClick={() =>
                          setHolidayDraft((previous) =>
                            previous.filter((item) => !period.dates.includes(item.date))
                          )
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsHolidayDialogOpen(false)}
                >
                  Hủy
                </Button>
                <Button
                  type="button"
                  onClick={saveHolidayCalendar}
                  disabled={!canEditOrDelete || isSavingHolidays}
                >
                  {isSavingHolidays ? 'Đang lưu...' : 'Lưu lịch nghỉ'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* PASTE DIALOG */}
        <Dialog open={isPasteModalOpen} onOpenChange={setIsPasteModalOpen}>
          <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
            <DialogHeader>
              <DialogTitle>Dán dữ liệu kế hoạch từ Excel</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <p className="text-slate-600">
                Copy các dòng từ file Excel theo thứ tự cột:{' '}
                <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">
                  Job No | Project | Machine | Drw No | Description | Start | Finish | Qty | Time(h) | Shift | AutoProgress (optional) | Operation No (optional)
                </code>{' '}
                rồi dán (`Ctrl + V`) vào ô dưới đây. Cột AutoProgress nhận TRUE/1 để bật, FALSE/0 để tắt; để trống sẽ mặc định Bật. Cột Operation No (cột 12) tuỳ chọn; để trống mặc định Op 1.
              </p>
              <Textarea
                rows={6}
                placeholder={`Ví dụ:\nAL-5560\tSeaconics\tFB160HC\t2209901\tBase Frame\t2026-11-25\t2026-11-30\t1\t90\t10h/2shift`}
                value={pasteRawText}
                onChange={(e) => setPasteRawText(e.target.value)}
                className="font-mono text-xs"
              />
              {parsedExcelRows.length > 0 && (
                <div className="border rounded-md overflow-auto max-h-60">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50 text-xs">
                        <TableHead>Job No</TableHead>
                        <TableHead>Máy nhận diện</TableHead>
                        <TableHead>Start → Finish</TableHead>
                        <TableHead>Qty × Time</TableHead>
                        <TableHead>Shift (Days)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="text-xs">
                      {parsedExcelRows.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-semibold">{row.jobNo}</TableCell>
                          <TableCell>{row.machine}</TableCell>
                          <TableCell>
                            {formatDateVN(row.startDate) || '—'} → {formatDateVN(row.finishDate) || '—'}
                          </TableCell>
                          <TableCell>
                            {row.qty} × {row.hours}h = {row.totalHours}h
                          </TableCell>
                          <TableCell>
                            {row.shift} ({row.days} ngày)
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsPasteModalOpen(false)}
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  onClick={handleConfirmExcelImport}
                  disabled={!canEditOrDelete || parsedExcelRows.length === 0}
                >
                  Nhập {parsedExcelRows.length} Job vào kế hoạch
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* DOWNTIME DIALOG */}
        <Dialog open={isDowntimeDialogOpen} onOpenChange={setIsDowntimeDialogOpen}>
          <DialogContent className="max-w-xl">
            <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
            <DialogHeader>
              <DialogTitle>Lịch bảo trì/ngừng máy: {downtimeMachine}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Khoảng ngày ngừng máy sẽ chặn lịch Job mới và giảm quỹ công suất. Job hiện có
                trong khoảng này sẽ được giữ lại để quản đốc rà soát.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Ngày bắt đầu</Label>
                  <DateInput
                    value={downtimeStartDate}
                    onChange={(value) => setDowntimeStartDate(value)}
                  />
                </div>
                <div>
                  <Label>Ngày kết thúc</Label>
                  <DateInput
                    value={downtimeEndDate}
                    onChange={(value) => setDowntimeEndDate(value)}
                  />
                </div>
              </div>
              <div>
                <Label>Ghi chú</Label>
                <Textarea
                  value={downtimeNote}
                  onChange={(e) => setDowntimeNote(e.target.value)}
                  placeholder="Ví dụ: bảo trì định kỳ, chờ linh kiện..."
                />
              </div>
              <div className="space-y-2">
                <Label>Lịch đã đăng ký</Label>
                {machineDowntime
                  .filter((w) => normalizeMachineKey(w.machine) === normalizeMachineKey(downtimeMachine))
                  .sort((a, b) => a.startDate.localeCompare(b.startDate))
                  .map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between gap-3 rounded border p-2 text-sm"
                    >
                      <span>
                        {formatDateVN(w.startDate)} → {formatDateVN(w.endDate)}
                        {w.note ? ` — ${w.note}` : ''}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => deleteMachineDowntime(w.id)}
                      >
                        Xóa
                      </Button>
                    </div>
                  ))}
                {machineDowntime.every((w) => normalizeMachineKey(w.machine) !== normalizeMachineKey(downtimeMachine)) && (
                  <p className="text-sm text-slate-500">Chưa có lịch bảo trì/ngừng máy.</p>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsDowntimeDialogOpen(false)}
                >
                  Đóng
                </Button>
                <Button
                  type="button"
                  disabled={!canEditOrDelete || isSavingDowntime}
                  onClick={saveMachineDowntime}
                >
                  {isSavingDowntime ? 'Đang lưu...' : 'Lưu lịch ngừng máy'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* PRIORITY HOLD CONFIRM — hỏi dừng job đang chạy hay để chạy xong */}
        <Dialog
          open={priorityHoldConfirm !== null}
          onOpenChange={(open) => {
            if (!open) setPriorityHoldConfirm(null);
          }}
        >
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Hold loại "Ưu tiên job khác"</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-slate-600">
              {priorityHoldConfirm?.runningJob
                ? `Job ${priorityHoldConfirm.runningJob.jobNo} đang chạy trên máy ${
                    machineLabel(priorityHoldConfirm.runningJob.machine)
                  }. Bạn muốn dừng job đó ngay hay để chạy xong rồi mới Hold job này?`
                : 'Không có job đang chạy trên máy này.'}
            </p>
            <div className="flex justify-end gap-2 pt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  // "Để chạy xong" → vẫn Hold job này, không dừng job đang chạy.
                  pendingPriorityStopRef.current = null;
                  if (priorityHoldConfirm) {
                    updateFormCalculations({ holdType: priorityHoldConfirm.pendingHoldType });
                  }
                  setPriorityHoldConfirm(null);
                }}
              >
                Để chạy xong
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={() => {
                  // Persist the stop with the selected Hold job when the form is saved.
                  if (priorityHoldConfirm?.runningJob) {
                    pendingPriorityStopRef.current = {
                      jobId: priorityHoldConfirm.runningJob.id,
                      holdStartAt: new Date().toISOString(),
                    };
                  }
                  if (priorityHoldConfirm) {
                    updateFormCalculations({ holdType: priorityHoldConfirm.pendingHoldType });
                  }
                  setPriorityHoldConfirm(null);
                }}
              >
                Dừng ngay
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* TRANSFER TO NEXT OPERATION */}
        <Dialog
          open={isTransferDialogOpen}
          onOpenChange={(open) => {
            setIsTransferDialogOpen(open);
            if (!open) {
              setTransferSource(null);
              setTransferMachine('');
            }
          }}
        >
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                Chuyển máy gia công{transferSource ? `: ${transferSource.jobNo}` : ''}
              </DialogTitle>
            </DialogHeader>
            {transferSource && (
              <div className="space-y-4">
                <div className="rounded-md border bg-slate-50 p-3 text-sm">
                  <div>
                    Công đoạn nguồn: <strong>Op {transferSource.operationNo ?? 1}</strong>
                    {' · '}Máy: <strong>{transferSource.machine}</strong>
                  </div>
                  <div className="mt-1">
                    Sản lượng đã hoàn thành: <strong>{formatNumber(transferSource.qtyCompleted)}</strong>
                    {' · '}Số lượng chuyển lần này:{' '}
                    <strong className="text-blue-700">
                      {formatNumber(getTransferQuantity(transferSource).quantity)}
                    </strong>
                  </div>
                  {getNextOperation(transferSource) && (
                    <div className="mt-1 text-slate-600">
                      Op {(transferSource.operationNo ?? 1) + 1} hiện có:{' '}
                      {formatNumber(getNextOperation(transferSource)?.qty)} sản phẩm
                    </div>
                  )}
                </div>

                <div>
                  <Label>Máy cho Op {(transferSource.operationNo ?? 1) + 1} *</Label>
                  <MachineCombobox
                    value={transferMachine}
                    onChange={setTransferMachine}
                    // Loại trừ máy hiện tại của Op nguồn khỏi danh sách chọn.
                    machines={machineCatalog.filter((m) => m.name !== transferSource.machine)}
                    // Op N+1 đã tồn tại → khóa máy (chỉ hiển thị máy hiện tại, không cho đổi).
                    disabled={Boolean(getNextOperation(transferSource))}
                    placeholder="Chọn máy gia công..."
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Op mới sẽ được tạo với Time và Total Time bằng 0. Mở Edit để nhập thời gian gia công.
                    {getNextOperation(transferSource)
                      ? ' Máy của Op hiện có được giữ nguyên.'
                      : ''}
                  </p>
                </div>

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsTransferDialogOpen(false)}
                  >
                    Hủy
                  </Button>
                  <Button
                    type="button"
                    onClick={handleTransfer}
                    disabled={
                      !canEditOrDelete ||
                      isTransferring ||
                      getTransferQuantity(transferSource).quantity <= 0 ||
                      (!getNextOperation(transferSource) && !transferMachine)
                    }
                  >
                    {isTransferring ? 'Đang lưu...' : 'Chuyển sản lượng'}
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* ADD/EDIT DIALOG */}
        <Dialog
          open={isDialogOpen}
          onOpenChange={(open) => {
            setIsDialogOpen(open);
            if (!open) pendingPriorityStopRef.current = null;
          }}
        >
          <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
            <div className="mb-3 flex justify-end"><DialogHomeButton /></div>
            <DialogHeader>
              <DialogTitle>
                {selectedPlan ? `Edit Job: ${selectedPlan.jobNo}` : 'Add New Job'}
              </DialogTitle>
            </DialogHeader>

            {formConflicts.schedule && (
              <div className="flex items-center gap-2 p-3 rounded-md bg-red-50 border border-red-300 text-red-800 text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                <span>
                  Job {formData.jobNo} trùng{' '}
                  {formConflicts.schedule.overlapStart === formConflicts.schedule.overlapEnd
                    ? `ngày ${formatDateVN(formConflicts.schedule.overlapStart)}`
                    : `từ ${formatDateVN(formConflicts.schedule.overlapStart)} đến ${formatDateVN(formConflicts.schedule.overlapEnd)}`}{' '}
                  với Job <strong>{formConflicts.schedule.job.jobNo}</strong> trên máy{' '}
                  <strong>{machineLabel(formConflicts.schedule.job.machine)}</strong> — hãy đổi ngày
                  hoặc đổi máy.
                </span>
              </div>
            )}

            {formConflicts.downtime && (
              <div className="flex items-center gap-2 p-3 rounded-md bg-amber-50 border border-amber-300 text-amber-800 text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  Máy <strong>{machineLabel(formConflicts.downtime.machine)}</strong> đang ngừng từ{' '}
                  {formatDateVN(formConflicts.downtime.startDate)} → {formatDateVN(formConflicts.downtime.endDate)}
                  {formConflicts.downtime.note ? ` (${formConflicts.downtime.note})` : ''} — không thể lưu.
                </span>
              </div>
            )}

            <form onSubmit={handleSaveSubmit} className="space-y-5">
              {/* ① Thông tin chung */}
              <fieldset className="rounded-lg border border-slate-200 p-4">
                <legend className="px-2 text-sm font-semibold text-slate-700">
                  ① Thông tin chung
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <Label>Job No *</Label>
                    <SuggestInput
                      required
                      value={formData.jobNo}
                      onValueChange={handleJobNoChange}
                      options={jobNoOptions}
                      placeholder="Chọn hoặc nhập Mã Dự Án..."
                    />
                  </div>
                  <div>
                    <Label>Project</Label>
                    <SuggestInput
                      value={formData.project}
                      onValueChange={handleProjectChange}
                      options={projectOptions}
                      placeholder="Chọn hoặc nhập Tên Dự Án..."
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Machine (Phân nhóm thiết bị) *</Label>
                    <MachineCombobox
                      required
                      value={formData.machine}
                      // Việc gợi ý Act. Start do updateFormCalculations tự lo (chỉ với Job
                      // mới, khi Act. Start trống hoặc đang là auto).
                      onChange={(val) => updateFormCalculations({ machine: val })}
                      machines={machineCatalog}
                      placeholder="Chọn hoặc nhập tên máy..."
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Drawing No</Label>
                    <Input
                      title={formData.drawingNo}
                      value={formData.drawingNo}
                      onChange={(e) => setFormData({ ...formData, drawingNo: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Description</Label>
                    <Input
                      title={formData.description}
                      value={formData.description}
                      onChange={(e) =>
                        setFormData({ ...formData, description: e.target.value })
                      }
                    />
                  </div>
                  <div className="md:col-span-2 flex flex-wrap items-center gap-3 pt-5">
                    <div className="flex items-center gap-2 shrink-0">
                      <Checkbox
                        id="plan-hold"
                        checked={formData.status === 'hold'}
                        onCheckedChange={(checked) => {
                          if (checked !== true) pendingPriorityStopRef.current = null;
                          // Đi qua updateFormCalculations để ghi/xoá mốc holdStartDate/holdStartAt tự động.
                          updateFormCalculations({
                            status: checked === true ? 'hold' : 'planned',
                          });
                        }}
                      />
                      <Label htmlFor="plan-hold" className="cursor-pointer whitespace-nowrap">
                        Tạm dừng
                      </Label>
                    </div>
                    {/* Khi bật Hold → chọn lý do + ghi chú */}
                    {formData.status === 'hold' && (
                      <>
                        <Select
                          value={formData.holdType || 'other'}
                          onValueChange={(value) => {
                            pendingPriorityStopRef.current = null;
                            const holdType = value as ExtendedPlanEntry['holdType'];
                            // Hold loại "priority" → nếu có job đang chạy trên cùng máy, hỏi confirm.
                            if (holdType === 'priority' && formData.machine) {
                              const runningJob = autoPlans.find(
                                (p) =>
                                  p.machine === formData.machine &&
                                  p.id !== selectedPlan?.id &&
                                  p.status !== 'hold' &&
                                  p.status !== 'completed' &&
                                  p.progress > 0 &&
                                  p.progress < 100 &&
                                  (!p.actualStart || p.actualStart <= getTodayStr())
                              );
                              if (runningJob) {
                                setPriorityHoldConfirm({
                                  runningJob,
                                  pendingHoldType: 'priority',
                                });
                                return;
                              }
                            }
                            updateFormCalculations({ holdType });
                          }}
                        >
                          <SelectTrigger className="h-8 w-[180px] text-xs">
                            <SelectValue placeholder="Chọn lý do Hold" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="priority">Ưu tiên job khác</SelectItem>
                            <SelectItem value="maintenance">Bảo trì / Ngừng máy</SelectItem>
                            <SelectItem value="other">Lý do khác</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          className="h-8 w-[200px] text-xs"
                          placeholder="Ghi chú lý do Hold"
                          value={formData.holdReason || ''}
                          onChange={(e) =>
                            setFormData({ ...formData, holdReason: e.target.value })
                          }
                        />
                      </>
                    )}
                    {/* Số GIỜ đã bị Hold (READ-ONLY) — theo countHoldWorkingHours. */}
                    {formData.status === 'hold' && formData.holdStartDate && (
                      <span
                        className="shrink-0 whitespace-nowrap rounded border border-purple-200 bg-purple-50 px-2 py-1 text-xs font-medium text-purple-700"
                        title="Số giờ theo ca đã trôi qua kể từ mốc Hold (bỏ Chủ nhật và ngày/ca không làm việc)"
                      >
                        Đã Hold: {formHoldHours.hours}h (~{formHoldHours.days.toFixed(1)} ngày)
                      </span>
                    )}
                    {formData.status === 'hold' && formData.holdStartDate && (
                      <Badge
                        className="bg-purple-600 text-white text-[10px] px-1.5 py-0.5 shrink-0 whitespace-nowrap"
                        title={`Hold từ ${formatDateVN(formData.holdStartDate)}`}
                      >
                        {(formData.holdType === 'priority'
                          ? 'HOLD · Ưu tiên'
                          : formData.holdType === 'maintenance'
                          ? 'HOLD · Bảo trì'
                          : 'HOLD · Khác'
                        )} từ {formatDateVN(formData.holdStartDate)}
                      </Badge>
                    )}
                  </div>
                </div>
              </fieldset>

              {/* ② Lịch & Thời gian */}
              <fieldset className="rounded-lg border border-slate-200 p-4">
                <legend className="px-2 text-sm font-semibold text-slate-700">
                  ② Lịch &amp; Thời gian
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Qty</Label>
                    <Input
                      type="number"
                      step="any"
                      value={formData.qty}
                      onChange={(e) => updateFormCalculations({ qty: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <Label>Time / pc (h)</Label>
                    <Input
                      type="number"
                      step="any"
                      value={formData.hours}
                      onChange={(e) => updateFormCalculations({ hours: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <Label>Setup (h)</Label>
                    <Input
                      type="number"
                      step="any"
                      value={formData.setupHours}
                      onChange={(e) =>
                        updateFormCalculations({ setupHours: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <Label>Total Time (h)</Label>
                    <Input
                      type="number"
                      step="any"
                      value={formData.totalHours}
                      readOnly
                      className="bg-slate-100 cursor-not-allowed"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      (Tự động tính = Setup + Qty × Time/pc)
                    </p>
                  </div>
                  <div>
                    <Label>Shift (Ca làm việc)</Label>
                    <Select
                      value={formData.shift}
                      onValueChange={(val) => updateFormCalculations({ shift: val })}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Chọn chế độ ca..." />
                      </SelectTrigger>
                      <SelectContent>
                        {FEATURE_SHIFT_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-md border border-slate-200 p-3">
                    <div>
                      <Label>Start</Label>
                      <DateInput
                        value={formData.startDate}
                        onChange={(value) => updateFormCalculations({ startDate: value })}
                      />
                    </div>
                    <div>
                      <Label>Finish</Label>
                      <DateInput
                        value={formData.finishDate}
                        onChange={(value) => {
                          clearTailCascadePending();
                          setFormData({ ...formData, finishDate: value, tailAttached: false })
                        }}
                      />
                    </div>
                  </div>
                </div>
              </fieldset>

              {/* ③ Tiến độ thực tế */}
              <fieldset className="rounded-lg border border-slate-200 p-4">
                <legend className="px-2 text-sm font-semibold text-slate-700">
                  ③ Tiến độ thực tế
                </legend>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-3 flex items-center gap-2">
                    <Checkbox
                      id="plan-auto-progress"
                      checked={formData.autoProgress === true}
                      onCheckedChange={(checked) =>
                        updateFormCalculations({ autoProgress: checked === true })
                      }
                    />
                    <Label htmlFor="plan-auto-progress" className="cursor-pointer">
                      Tự động tính tiến độ theo ngày
                    </Label>
                  </div>
                  <div>
                    <Label>Qty Complete</Label>
                    <Input
                      type="number"
                      step="any"
                      value={formData.qtyCompleted}
                      readOnly={formData.autoProgress === true}
                      className={formData.autoProgress ? 'bg-slate-100' : undefined}
                      onChange={(e) =>
                        updateFormCalculations({ qtyCompleted: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <Label>Remaining</Label>
                    <Input value={formData.remaining} readOnly className="bg-slate-100" />
                  </div>
                  <div>
                    <Label>Progress % (tự động)</Label>
                    <div className="h-9 flex items-center px-3 rounded-md border border-slate-200 bg-slate-100 text-sm">
                      {formData.progress}%
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs">Act. Start</Label>
                    <DateInput
                      value={
                        formData.autoProgress
                          ? formAutoSchedule?.actualStart || formData.actualStart || ''
                          : formData.actualStart || ''
                      }
                      onChange={(value) => {
                        if (value === '') {
                          // Xoá trắng → cho phép auto lại. Job mới + đã chọn máy → điền lại ngay.
                          actualStartAutoRef.current = true;
                          actualStartManualRef.current = false;
                          {
                            const key = selectedPlan?.id || '__form_auto_progress__';
                            const override = manualActualOverridesRef.current.get(key) || {};
                            delete override.actualStart;
                            if (override.actualFinish) manualActualOverridesRef.current.set(key, override);
                            else manualActualOverridesRef.current.delete(key);
                          }
                          const suggested =
                            !selectedPlan && formData.machine
                              ? suggestActualStartForMachine(
                                  formData.machine,
                                  getJobSkipSunday(formData),
                                  getJobHolidayDates(formData)
                                )
                              : '';
                          updateFormCalculations({
                            actualStart: suggested,
                            manualActualStart: false,
                          });
                          return;
                        }
                        // User gõ tay → khoá auto, giữ nguyên giá trị user nhập.
                        actualStartAutoRef.current = false;
                        actualStartManualRef.current = true;
                        {
                          const key = selectedPlan?.id || '__form_auto_progress__';
                          const override =
                            manualActualOverridesRef.current.get(key) || {};
                          manualActualOverridesRef.current.set(key, {
                            ...override,
                            actualStart: value,
                          });
                        }
                        updateFormCalculations({
                          actualStart: value,
                          manualActualStart: true,
                        });
                      }}
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Act. Finish</Label>
                    <DateInput
                      value={
                        formData.autoProgress &&
                        !formData.manualActualWorkdays &&
                        !formData.manualActualFinish
                          ? formAutoSchedule?.actualFinish || formData.actualFinish || ''
                          : formData.actualFinish || ''
                      }
                      onChange={(value) => {
                        if (!value) {
                          // Xoá trắng → trả về chế độ tự động: tính lại từ Act. Start + Days.
                          actualFinishManualRef.current = false;
                          {
                            const key = selectedPlan?.id || '__form_auto_progress__';
                            const override =
                              manualActualOverridesRef.current.get(key) || {};
                            delete override.actualFinish;
                            if (override.actualStart) manualActualOverridesRef.current.set(key, override);
                            else manualActualOverridesRef.current.delete(key);
                          }
                          updateFormCalculations({
                            actualFinish: '',
                            manualActualFinish: false,
                          });
                          return;
                        }
                        // User gõ tay → khoá auto-fill, không ghi đè giá trị của user nữa.
                        actualFinishManualRef.current = true;
                        clearTailCascadePending();
                        {
                          const key = selectedPlan?.id || '__form_auto_progress__';
                          const override =
                            manualActualOverridesRef.current.get(key) || {};
                          manualActualOverridesRef.current.set(key, {
                            ...override,
                            actualFinish: value,
                          });
                        }
                        setFormData((prev) => ({
                          ...prev,
                          actualFinish: value,
                          manualActualFinish: true,
                          tailAttached: false,
                        }));
                      }}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <Label className="text-xs">Công ngày (Actual)</Label>
                      {formData.manualActualWorkdays && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-[10px]"
                          disabled={
                            !canEditOrDelete ||
                            formData.status === 'completed' ||
                            formData.progress >= 100 ||
                            Number(formData.qtyCompleted) > 0
                          }
                          onClick={() => {
                            clearTailCascadePending();
                            setFormData((previous) => ({
                              ...previous,
                              manualActualWorkdays: false,
                              tailAttached: false,
                              actualWorkdays: countWorkingDays(
                                previous.actualStart || '',
                                previous.actualFinish || '',
                                getJobSkipSunday(previous),
                                getJobHolidayDates(previous),
                                previous.machine,
                                machineDowntime
                              ),
                            }));
                          }}
                        >
                          Tự tính
                        </Button>
                      )}
                    </div>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      disabled={
                        !canEditOrDelete ||
                        formData.status === 'completed' ||
                        formData.progress >= 100 ||
                        Number(formData.qtyCompleted) > 0
                      }
                      value={
                        formData.manualActualWorkdays
                          ? Number(formData.actualWorkdays) || 0
                          : countWorkingDays(
                              formData.actualStart || '',
                              formData.actualFinish || '',
                              getJobSkipSunday(formData),
                              getJobHolidayDates(formData),
                              formData.machine,
                              machineDowntime
                            )
                      }
                      onChange={(event) => {
                        if (
                          formData.status === 'completed' ||
                          formData.progress >= 100 ||
                          Number(formData.qtyCompleted) > 0
                        ) {
                          toast.warning('Job đã chạy/hoàn thành; không thể sửa Công ngày (Actual).');
                          return;
                        }
                        const currentActualStart =
                          formData.actualStart || formAutoSchedule?.actualStart || '';
                        if (!currentActualStart) {
                          toast.error('Chưa có ngày Act. Start — không thể nhập Công ngày (Actual).');
                          return;
                        }
                        const actualWorkdays = Math.max(0, Number(event.target.value) || 0);
                        actualFinishManualRef.current = false;
                        clearTailCascadePending();
                        const key = selectedPlan?.id || '__form_auto_progress__';
                        const override = manualActualOverridesRef.current.get(key) || {};
                        delete override.actualFinish;
                        if (override.actualStart) manualActualOverridesRef.current.set(key, override);
                        else manualActualOverridesRef.current.delete(key);
                        setFormData((previous) => {
                          return {
                            ...previous,
                            actualWorkdays,
                            manualActualWorkdays: true,
                            tailAttached: false,
                            actualFinish: addActualFinishFromWorkdays(
                              previous.actualStart || formAutoSchedule?.actualStart || '',
                              actualWorkdays,
                              getJobSkipSunday(previous),
                              getJobHolidayDates(previous),
                              previous.machine,
                              machineDowntime
                            ),
                            manualActualFinish: false,
                          };
                        });
                      }}
                    />
                    <p className="mt-1 text-[10px] text-slate-500">
                      Đổi số ngày sẽ tính lại Act. Finish từ Act. Start.
                    </p>
                  </div>
                  <div className="md:col-span-3 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleTailAfterPrevious}
                      disabled={!tailAttachState.enabled}
                      className={
                        tailAttachState.enabled
                          ? 'bg-primary text-primary-foreground opacity-100 cursor-pointer hover:bg-primary/90'
                          : 'bg-slate-200 text-slate-500 opacity-60 cursor-not-allowed'
                      }
                      title={
                        tailAttachState.enabled
                          ? 'Gắn Act. Start/Finish theo Job active phía trên, không lưu DB'
                          : tailAttachState.reason
                      }
                    >
                      Gắn vào chuỗi máy
                    </Button>
                    {formData.tailAttached === true || tailCascadePending ? (
                      <Badge className="bg-emerald-600 text-white">
                        {tailCascadePending ? 'Đã gắn chuỗi - chờ Lưu' : 'Đã gắn chuỗi'}
                      </Badge>
                    ) : (
                      <span
                        className={`rounded px-2 py-1 text-xs ${
                          manualActualState || !actualChainLinked
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {manualActualState || !actualChainLinked ? 'Nhập tay' : 'Đã gắn chuỗi'}
                      </span>
                    )}
                  </div>
                  <div className="md:col-span-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md border bg-slate-50 px-3 py-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={getJobSkipSunday(formData)}
                        onCheckedChange={(checked) => {
                          if (formData.manualActualWorkdays) actualFinishManualRef.current = false;
                          updateFormCalculations({ skipSunday: checked === true });
                        }}
                        disabled={!canEditOrDelete}
                      />
                      <span>Nghỉ Chủ nhật</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={
                          typeof formData.skipHolidays === 'boolean'
                            ? formData.skipHolidays
                            : excludeHolidays
                        }
                        onCheckedChange={(checked) => {
                          if (formData.manualActualWorkdays) actualFinishManualRef.current = false;
                          updateFormCalculations({ skipHolidays: checked === true });
                        }}
                        disabled={!canEditOrDelete}
                      />
                      <span>Nghỉ ngày lễ đã khai báo</span>
                    </label>
                    <span className="text-xs text-slate-500">
                      Lịch ngày lễ: {holidays.length} ngày
                    </span>
                  </div>
                  <div className="md:col-span-3">
                    <Label>Note (Ghi chú / Lý do Hold)</Label>
                    <Textarea
                      value={formData.note}
                      onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                    />
                  </div>
                </div>
              </fieldset>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    tailCascadePreviewRef.current.clear();
                    manualActualOverridesRef.current.clear();
                    setTailCascadePending(false);
                    actualStartManualRef.current = false;
                    actualFinishManualRef.current = false;
                    setIsDialogOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={!canEditOrDelete || isSavingPlans || !plansLoaded || !!plansLoadError}
                >
                  {isSavingPlans ? 'Đang lưu...' : 'Save'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
