import { differenceInCalendarDays, isValid, parseISO } from 'date-fns';
import type { ExtendedPlanEntry } from './types';

export type ActualScheduleDate = {
  actualStart: string;
  actualFinish: string;
};

export type ActualScheduleDuration = {
  calendarDays: number | null;
  workingDays: number;
};

export type ActualScheduleCallbacks = {
  getWorkingDays: (job: ExtendedPlanEntry) => number;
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
  callbacks: AutoProgressScheduleCallbacks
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
      let actualStart = previousActualFinish
        ? callbacks.findFirstAvailableOnOrAfter(previousActualFinish, job)
        : hasStart
        ? job.actualStart!
        : hasFinish
        ? callbacks.startFromFinish(job.actualFinish!, job, callbacks.getWorkingDays(job))
        : callbacks.getInitialStart(job);
      if (!validDate(actualStart)) return;

      let actualFinish = callbacks.finishFromStart(actualStart, job);
      if (
        previousActualStart === previousActualFinish &&
        actualStart === previousActualFinish &&
        actualFinish === actualStart
      ) {
        actualStart = callbacks.findFirstAvailableAfter(previousActualFinish, job);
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
  callbacks: ActualScheduleCallbacks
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
  const firstActualIndex = jobs.findIndex(
    (job) => validDate(job.actualStart) || validDate(job.actualFinish)
  );
  if (firstActualIndex < 0) return dates;

  let previousActualFinish = '';
  let firstDatedProcessed = false;
  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index];
    if (job.status === 'hold') continue;
    if (!validDate(job.actualStart) && !validDate(job.actualFinish)) continue;

    const fixed =
      job.status === 'completed' ||
      (Number(job.qty) > 0 && Number(job.qtyCompleted) >= Number(job.qty));
    const duration = durationFor(job);
    let actualStart = validDate(job.actualStart) ? job.actualStart : '';
    let actualFinish =
      validDate(job.actualFinish) ? job.actualFinish : '';

    if (fixed) {
      if (!actualFinish && actualStart) {
        actualFinish = callbacks.finishFromStart(actualStart, job, duration);
      }
      if (actualStart && actualFinish && actualFinish >= actualStart) {
        dates.set(job.id, { actualStart, actualFinish });
        previousActualFinish = actualFinish;
      }
      firstDatedProcessed = true;
      continue;
    }

    if (!firstDatedProcessed && previousActualFinish === '') {
      if (!actualStart && actualFinish) {
        actualStart = callbacks.startFromFinish(actualFinish, job, duration.workingDays);
      } else if (!actualStart) {
        continue;
      }
      actualFinish =
        actualFinish && actualFinish >= actualStart
          ? actualFinish
          : callbacks.finishFromStart(actualStart, job, duration);
      firstDatedProcessed = true;
    } else if (previousActualFinish) {
      actualStart = callbacks.findFirstAvailableAfter(previousActualFinish, job);
      actualFinish = callbacks.finishFromStart(actualStart, job, duration);
    } else {
      continue;
    }

    if (actualStart && actualFinish && actualFinish >= actualStart) {
      dates.set(job.id, { actualStart, actualFinish });
      previousActualFinish = actualFinish;
    }
  }
  return dates;
}
