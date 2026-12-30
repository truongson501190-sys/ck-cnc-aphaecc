import { addDays, differenceInCalendarDays, format, isValid, parseISO } from 'date-fns';
import type { ExtendedPlanEntry } from './types';

export function normalizeMachineKey(machine: string): string {
  return (machine || '').trim().toLowerCase();
}

export function isWorkingDay(
  date: string,
  skipSunday: boolean,
  holidays: readonly string[] = []
): boolean {
  const parsed = parseISO(date);
  if (!date || !isValid(parsed) || holidays.includes(date)) return false;
  return !(skipSunday && parsed.getDay() === 0);
}

export function countWorkingDays(
  startDate: string,
  endDate: string,
  skipSunday: boolean,
  holidays: readonly string[] = [],
  machine = '',
  downtime: readonly { machine: string; startDate: string; endDate: string }[] = []
): number {
  if (!startDate || !endDate || startDate > endDate) return 0;
  const cursor = parseISO(startDate);
  const end = parseISO(endDate);
  if (!isValid(cursor) || !isValid(end)) return 0;

  const machineKey = (v: string) => (v || '').trim().toLowerCase();
  const targetKey = machineKey(machine);
  const hasDowntime = Boolean(targetKey && downtime.length > 0);

  let count = 0;
  while (cursor <= end) {
    const dateStr = format(cursor, 'yyyy-MM-dd');
    const blockedByDowntime =
      hasDowntime &&
      downtime.some(
        (item) =>
          machineKey(item.machine) === targetKey &&
          dateStr >= item.startDate &&
          dateStr <= item.endDate
      );
    if (!blockedByDowntime && isWorkingDay(dateStr, skipSunday, holidays)) count += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

export function getOrderedMachineJobs(
  jobs: ExtendedPlanEntry[],
  machine: string
): ExtendedPlanEntry[] {
  const machineKey = normalizeMachineKey(machine);
  return jobs
    .filter((job) => normalizeMachineKey(job.machine) === machineKey)
    .sort((a, b) => {
      const aRank =
        typeof a.sortOrder === 'number' && a.sortOrder > 0
          ? a.sortOrder
          : Number.MAX_SAFE_INTEGER;
      const bRank =
        typeof b.sortOrder === 'number' && b.sortOrder > 0
          ? b.sortOrder
          : Number.MAX_SAFE_INTEGER;
      if (aRank !== bRank) return aRank - bRank;
      const aStart = a.actualStart || '9999-12-31';
      const bStart = b.actualStart || '9999-12-31';
      if (aStart !== bStart) return aStart.localeCompare(bStart);
      const aFinish = a.actualFinish || '9999-12-31';
      const bFinish = b.actualFinish || '9999-12-31';
      if (aFinish !== bFinish) return aFinish.localeCompare(bFinish);
      return (a.id || '').localeCompare(b.id || '');
    });
}

export function findPreviousActiveActualFinish(
  jobs: ExtendedPlanEntry[],
  currentId: string,
  machine: string
): { job: ExtendedPlanEntry; actualFinish: string } | { job: ExtendedPlanEntry; actualFinish: '' } | null {
  const ordered = getOrderedMachineJobs(jobs, machine);
  const currentIndex = ordered.findIndex((job) => job.id === currentId);
  if (currentIndex <= 0) return null;

  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    const job = ordered[index];
    if (job.status === 'hold') continue;
    if (!job.actualFinish || !isValid(parseISO(job.actualFinish))) {
      return { job, actualFinish: '' };
    }
    return { job, actualFinish: job.actualFinish };
  }
  return null;
}

export function getActualDurationCalendarDays(
  actualStart: string,
  actualFinish: string
): number | null {
  if (!actualStart || !actualFinish) return null;
  const start = parseISO(actualStart);
  const finish = parseISO(actualFinish);
  if (!isValid(start) || !isValid(finish) || finish < start) return null;
  return differenceInCalendarDays(finish, start);
}

export function mergeActualCascadePreview<T extends ExtendedPlanEntry>(
  plans: T[],
  preview: Map<string, { actualStart: string; actualFinish: string }>
): T[] {
  return plans.map((plan) => {
    const dates = preview.get(plan.id);
    return dates
      ? ({
          ...plan,
          actualStart: dates.actualStart,
          actualFinish: dates.actualFinish,
        } as T)
      : plan;
  });
}

export function getTailAttachState(args: {
  selectedPlan: boolean;
  tailAnchor: { actualFinish: string } | null;
  autoProgress: boolean;
  manualActualState: boolean;
}):
  | { enabled: true; reason: '' }
  | { enabled: false; reason: string } {
  if (!args.selectedPlan) {
    return { enabled: false, reason: 'Chức năng chỉ dùng khi sửa một Job đã có' };
  }
  if (!args.tailAnchor) {
    return { enabled: false, reason: 'Không có Job hợp lệ phía trên cùng máy' };
  }
  if (!args.tailAnchor.actualFinish) {
    return { enabled: false, reason: 'Job trên chưa có Act. Finish' };
  }
  if (args.autoProgress && !args.manualActualState) {
    return { enabled: false, reason: 'Job đã ở trạng thái Đã gắn chuỗi' };
  }
  return { enabled: true, reason: '' };
}

export function isActualChainLinked(
  jobs: ExtendedPlanEntry[],
  currentId: string,
  machine: string,
  skipSunday: boolean,
  findValidStart?: (date: string) => string
): boolean {
  const ordered = getOrderedMachineJobs(jobs, machine);
  const currentIndex = ordered.findIndex((job) => job.id === currentId);
  if (currentIndex <= 0) return true;
  const current = ordered[currentIndex];
  if (!current.actualStart || !current.actualFinish) return false;

  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    const previous = ordered[index];
    if (previous.status === 'hold') continue;
    if (!previous.actualFinish || !isValid(parseISO(previous.actualFinish))) {
      return false;
    }
    const expectedStart = findValidStart
      ? findValidStart(previous.actualFinish)
      : previous.actualFinish;
    if (current.actualStart !== expectedStart) return false;
    if (skipSunday && parseISO(current.actualStart).getDay() === 0) return false;
    return current.actualFinish >= current.actualStart;
  }
  return true;
}

export type ActualScheduleDate = {
  actualStart: string;
  actualFinish: string;
  actualWorkdays?: number;
};

export type ActualScheduleDuration = {
  calendarDays: number | null;
  workingDays: number;
};

export type ActualScheduleCallbacks = {
  getWorkingDays: (job: ExtendedPlanEntry) => number;
  countWorkingDays?: (startDate: string, endDate: string, job?: ExtendedPlanEntry) => number;
  startFromFinish: (
    finish: string,
    job: ExtendedPlanEntry,
    workingDays: number
  ) => string;
  findFirstAvailableAfter: (finish: string, job: ExtendedPlanEntry) => string;
  finishFromStart: (
    start: string,
    job: ExtendedPlanEntry,
    duration: ActualScheduleDuration
  ) => string;
};

export type AutoProgressScheduleCallbacks = {
  getInitialStart: (job: ExtendedPlanEntry) => string;
  getWorkingDays: (job: ExtendedPlanEntry) => number;
  findFirstAvailableOnOrAfter: (date: string, job: ExtendedPlanEntry) => string;
  findFirstAvailableAfter: (date: string, job: ExtendedPlanEntry) => string;
  startFromFinish: (
    finish: string,
    job: ExtendedPlanEntry,
    workingDays: number
  ) => string;
  finishFromStart: (start: string, job: ExtendedPlanEntry) => string;
};

export function cascadeAutoProgressActualDates(
  jobs: ExtendedPlanEntry[],
  callbacks: AutoProgressScheduleCallbacks,
  manualOverrides?: Map<string, { actualStart?: string; actualFinish?: string }>
): Map<string, ActualScheduleDate> {
  const validDate = (date: string | null | undefined): date is string =>
    Boolean(date && isValid(parseISO(date)));
  const dates = new Map<string, ActualScheduleDate>();
  let previousActualFinish = '';
  let previousActualStart = '';

  jobs.forEach((job) => {
    if (job.status === 'hold') return;

    const hasStart = validDate(job.actualStart);
    const hasFinish = validDate(job.actualFinish);
    const fixed =
      (hasStart || hasFinish) &&
      (job.status === 'completed' ||
        (Number(job.qty) > 0 && Number(job.qtyCompleted) >= Number(job.qty)));
    if (fixed) {
      if (hasFinish) {
        previousActualStart = hasStart ? job.actualStart! : '';
        previousActualFinish = job.actualFinish!;
      } else if (hasStart) {
        previousActualStart = job.actualStart!;
        previousActualFinish = callbacks.finishFromStart(job.actualStart!, job);
      }
      return;
    }

    if (job.autoProgress) {
      const override = manualOverrides?.get(job.id);
      let actualStart = override?.actualStart
        ? override.actualStart
        : previousActualFinish
          ? callbacks.findFirstAvailableOnOrAfter(previousActualFinish, job)
          : hasStart
          ? job.actualStart!
          : hasFinish
          ? callbacks.startFromFinish(job.actualFinish!, job, callbacks.getWorkingDays(job))
          : callbacks.getInitialStart(job);
      actualStart = callbacks.findFirstAvailableOnOrAfter(actualStart, job);
      if (!validDate(actualStart)) return;

      let actualFinish = override?.actualFinish
        ? override.actualFinish
        : callbacks.finishFromStart(actualStart, job);
      if (
        !override?.actualStart &&
        !override?.actualFinish &&
        previousActualStart === previousActualFinish &&
        actualStart === previousActualFinish &&
        actualFinish === actualStart
      ) {
        const nextAvailableDate = format(
          addDays(parseISO(previousActualFinish), 1),
          'yyyy-MM-dd'
        );
        actualStart = callbacks.findFirstAvailableAfter(nextAvailableDate, job);
        actualFinish = callbacks.finishFromStart(actualStart, job);
      }
      if (!validDate(actualFinish) || actualFinish < actualStart) return;
      dates.set(job.id, { actualStart, actualFinish });
      previousActualStart = actualStart;
      previousActualFinish = actualFinish;
      return;
    }

    if (hasFinish && (!hasStart || job.actualFinish! >= job.actualStart!)) {
      previousActualStart = hasStart ? job.actualStart! : '';
      previousActualFinish = job.actualFinish!;
    } else if (hasStart) {
      previousActualStart = job.actualStart!;
      previousActualFinish = callbacks.finishFromStart(job.actualStart!, job);
    }
  });

  return dates;
}

export function cascadeActualScheduleDates(
  jobs: ExtendedPlanEntry[],
  callbacks: ActualScheduleCallbacks,
  manualOverrides?: Map<string, { actualStart?: string; actualFinish?: string }>
): Map<string, ActualScheduleDate> {
  const validDate = (date: string | null | undefined): date is string =>
    Boolean(date && isValid(parseISO(date)));
  const durationFor = (job: ExtendedPlanEntry): ActualScheduleDuration => {
    if (
      validDate(job.actualStart) &&
      validDate(job.actualFinish) &&
      job.actualFinish >= job.actualStart
    ) {
      return {
        calendarDays: differenceInCalendarDays(
          parseISO(job.actualFinish),
          parseISO(job.actualStart)
        ),
        workingDays: 0,
      };
    }
    return {
      calendarDays: null,
      workingDays: Math.max(0, Math.ceil(callbacks.getWorkingDays(job))),
    };
  };

  const dates = new Map<string, ActualScheduleDate>();
  let previousActualStart = '';
  let previousActualFinish = '';
  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index];
    if (job.status === 'hold') continue;

    const fixed =
      job.status === 'completed' ||
      (Number(job.qty) > 0 && Number(job.qtyCompleted) >= Number(job.qty));
    if (fixed) {
      if (
        validDate(job.actualStart) &&
        validDate(job.actualFinish) &&
        job.actualFinish >= job.actualStart
      ) {
        dates.set(job.id, {
          actualStart: job.actualStart,
          actualFinish: job.actualFinish,
        });
        previousActualStart = job.actualStart;
        previousActualFinish = job.actualFinish;
      }
      continue;
    }

    const duration = durationFor(job);
    let actualStart = validDate(job.actualStart) ? job.actualStart : '';
    let actualFinish = validDate(job.actualFinish) ? job.actualFinish : '';

    const override = manualOverrides?.get(job.id);
    if (override?.actualStart) actualStart = override.actualStart;
    if (override?.actualFinish) actualFinish = override.actualFinish;
    if (override?.actualStart && !override.actualFinish) {
      actualFinish = callbacks.finishFromStart(actualStart, job, duration);
    }

    if (!previousActualFinish) {
      if (!actualStart) continue;
      if (!actualFinish || actualFinish < actualStart) {
        actualFinish = callbacks.finishFromStart(actualStart, job, duration);
      }
    } else if (!override?.actualStart && !override?.actualFinish) {
      actualStart = callbacks.findFirstAvailableAfter(previousActualFinish, job);
      actualFinish = callbacks.finishFromStart(actualStart, job, duration);
    } else if (override?.actualStart) {
      actualFinish =
        override.actualFinish
          ? override.actualFinish
          : callbacks.finishFromStart(actualStart, job, duration);
    }

    if (actualStart && actualFinish && actualFinish >= actualStart) {
      if (
        !override?.actualStart &&
        !override?.actualFinish &&
        Number(job.totalHours) > 0 &&
        previousActualStart === previousActualFinish &&
        actualStart === actualFinish &&
        previousActualFinish &&
        previousActualFinish === actualStart
      ) {
        const nextAvailableDate = format(
          addDays(parseISO(previousActualFinish), 1),
          'yyyy-MM-dd'
        );
        const nextStart = callbacks.findFirstAvailableAfter(nextAvailableDate, job);
        actualStart = nextStart;
        actualFinish = callbacks.finishFromStart(actualStart, job, duration);
      }
      dates.set(job.id, { actualStart, actualFinish });
      previousActualStart = actualStart;
      previousActualFinish = actualFinish;
    }
  }
  return dates;
}

/**
 * Cascade Actual dates sau khi đổi thứ tự hoặc resume Hold.
 * - Job FIXED/COMPLETED (Qty Comp. > 0, actualStart đã nhập, status completed/progress 100%)
 *   → GIỮ NGUYÊN Actual Start, Actual Finish, Qty Comp.
 * - Job chưa hoàn thành → Act. Start nối đuôi ngay sau Act. Finish của job liền trước
 *   (theo findFirstAvailableAfter: Finish 22/12 → Start 23/12 nếu 23/12 là ngày làm việc).
 *   Act. Finish tính lại theo Days (không giữ duration cũ), không để trống, không để Start > Finish.
 * - Job đang Hold → bỏ qua (không chiếm máy).
 * Trả về Map chứa CHỈ các job cần cập nhật (job fixed không nằm trong map → giữ nguyên).
 */
export function cascadeActualDatesForMachineOrder(
  jobs: ExtendedPlanEntry[],
  callbacks: ActualScheduleCallbacks,
  manualOverrides?: Map<string, { actualStart?: string; actualFinish?: string }>
): Map<string, ActualScheduleDate> {
  const validDate = (date: string | null | undefined): date is string =>
    Boolean(date && isValid(parseISO(date)));
  const durationFor = (job: ExtendedPlanEntry): ActualScheduleDuration => {
    return {
      calendarDays: null,
      workingDays: Math.max(0, Math.ceil(callbacks.getWorkingDays(job))),
    };
  };

  const isFixedJob = (job: ExtendedPlanEntry, previousActualFinish: string): boolean => {
    if (job.status === 'completed') return true;
    if (Number(job.qty) > 0 && Number(job.qtyCompleted) >= Number(job.qty)) return true;
    // Qty Comp. > 0 hoặc Actual Start đã nhập (không phải auto-fill) → coi như đã chạy, giữ nguyên.
    if (Number(job.qtyCompleted) > 0) return true;
    if (job.progress >= 100) return true;
    if (validDate(job.actualStart) && job.manualActualStart === true) {
      if (previousActualFinish) {
        const earliest = callbacks.findFirstAvailableAfter(previousActualFinish, job);
        if (validDate(earliest) && job.actualStart < earliest) return false;
      }
      return true;
    }
    return false;
  };

  const dates = new Map<string, ActualScheduleDate>();
  let previousActualFinish = '';

  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index];
    if (job.status === 'hold') continue;

    // Job fixed → giữ nguyên dates, cập nhật mốc previous cho job phía sau nối đuôi.
    if (isFixedJob(job, previousActualFinish)) {
      if (validDate(job.actualFinish)) {
        previousActualFinish = job.actualFinish;
      } else if (validDate(job.actualStart)) {
        const duration = durationFor(job);
        previousActualFinish = callbacks.finishFromStart(job.actualStart, job, duration);
      }
      continue;
    }

    const duration = durationFor(job);
    const override = manualOverrides?.get(job.id);

    // Job chưa xong, chưa fixed → nối đuôi sau previousActualFinish.
    if (previousActualFinish) {
      const earliestStart = callbacks.findFirstAvailableAfter(previousActualFinish, job);
      const actualStart =
        validDate(override?.actualStart) &&
        validDate(earliestStart) &&
        override.actualStart >= earliestStart
          ? override.actualStart
          : earliestStart;
      const actualFinish = override?.actualFinish
        ? override.actualFinish
        : callbacks.finishFromStart(actualStart, job, duration);
      if (validDate(actualStart) && validDate(actualFinish) && actualFinish >= actualStart) {
        dates.set(job.id, {
          actualStart,
          actualFinish,
          ...(callbacks.countWorkingDays
            ? { actualWorkdays: callbacks.countWorkingDays(actualStart, actualFinish, job) }
            : {}),
        });
        previousActualFinish = actualFinish;
      }
    } else if (override?.actualStart || validDate(job.actualStart)) {
      // Không có job fixed phía trước → dùng Start hiện tại (hoặc override), tính lại Finish.
      const actualStart = override?.actualStart || job.actualStart!;
      const actualFinish = override?.actualFinish
        ? override.actualFinish
        : callbacks.finishFromStart(actualStart, job, duration);
      if (validDate(actualStart) && validDate(actualFinish) && actualFinish >= actualStart) {
        dates.set(job.id, {
          actualStart,
          actualFinish,
          ...(callbacks.countWorkingDays
            ? { actualWorkdays: callbacks.countWorkingDays(actualStart, actualFinish, job) }
            : {}),
        });
        previousActualFinish = actualFinish;
      }
    }
  }

  return dates;
}
