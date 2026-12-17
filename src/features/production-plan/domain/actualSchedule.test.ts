import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, format, parseISO } from 'date-fns';
import {
  cascadeActualScheduleDates,
  cascadeAutoProgressActualDates,
} from './actualSchedule.ts';
import type { ExtendedPlanEntry } from './types.ts';

function makeJob(
  id: string,
  actualStart: string,
  actualFinish: string,
  days = 1,
  status: ExtendedPlanEntry['status'] = 'running'
): ExtendedPlanEntry {
  return {
    id,
    jobNo: id,
    project: '',
    machine: 'M1',
    drawingNo: '',
    description: '',
    startDate: '',
    finishDate: '',
    actualStart,
    actualFinish,
    qty: 1,
    qtyCompleted: 0,
    remaining: 1,
    hours: 1,
    totalHours: 1,
    setupHours: 0,
    shift: '10h/2shift',
    days,
    progress: 0,
    status,
  };
}

const callbacks = {
  getWorkingDays: (job: ExtendedPlanEntry) => job.days,
  startFromFinish: (finish: string, _job: ExtendedPlanEntry, days: number) =>
    format(addDays(parseISO(finish), -(Math.max(1, days) - 1)), 'yyyy-MM-dd'),
  findFirstAvailableAfter: (finish: string) => finish,
  finishFromStart: (
    start: string,
    _job: ExtendedPlanEntry,
    duration: { calendarDays: number | null; workingDays: number }
  ) =>
    format(
      addDays(
        parseISO(start),
        duration.calendarDays ?? Math.max(0, duration.workingDays - 1)
      ),
      'yyyy-MM-dd'
    ),
};

const autoProgressCallbacks = {
  getInitialStart: () => '2026-12-17',
  getWorkingDays: (job: ExtendedPlanEntry) => job.days,
  findFirstAvailableOnOrAfter: (date: string) => date,
  findFirstAvailableAfter: (date: string) =>
    format(addDays(parseISO(date), 1), 'yyyy-MM-dd'),
  startFromFinish: (finish: string, _job: ExtendedPlanEntry, days: number) =>
    format(addDays(parseISO(finish), -(Math.max(1, days) - 1)), 'yyyy-MM-dd'),
  finishFromStart: (start: string, job: ExtendedPlanEntry) =>
    format(addDays(parseISO(start), Math.max(0, job.days - 1)), 'yyyy-MM-dd'),
};

test('autoProgress fills blank Actual dates from the preceding machine job', () => {
  const jobs = [
    makeJob('AL-previous', '2026-12-09', '2026-12-12'),
    { ...makeJob('AL-auto-1', '', '', 2), autoProgress: true },
    { ...makeJob('AL-auto-2', '', '', 1), autoProgress: true },
  ];

  const dates = cascadeAutoProgressActualDates(jobs, autoProgressCallbacks);

  assert.equal(dates.has('AL-previous'), false);
  assert.deepEqual(dates.get('AL-auto-1'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-13',
  });
  assert.deepEqual(dates.get('AL-auto-2'), {
    actualStart: '2026-12-13',
    actualFinish: '2026-12-13',
  });
});

test('autoProgress reorder recalculates the entire machine chain', () => {
  const jobs = [
    makeJob('AL-previous', '2026-12-09', '2026-12-12'),
    { ...makeJob('AL-after-1', '2026-12-14', '2026-12-15'), autoProgress: true },
    { ...makeJob('AL-after-2', '2026-12-16', '2026-12-17'), autoProgress: true },
  ];

  const reordered = [jobs[0], jobs[2], jobs[1]];
  const dates = cascadeAutoProgressActualDates(reordered, autoProgressCallbacks);

  assert.deepEqual(dates.get('AL-after-2'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-12',
  });
  assert.deepEqual(dates.get('AL-after-1'), {
    actualStart: '2026-12-13',
    actualFinish: '2026-12-13',
  });
});

test('autoProgress uses a valid initial date when there is no prior Actual anchor', () => {
  const dates = cascadeAutoProgressActualDates(
    [{ ...makeJob('AL-auto', '', '', 2), autoProgress: true }],
    autoProgressCallbacks
  );

  assert.deepEqual(dates.get('AL-auto'), {
    actualStart: '2026-12-17',
    actualFinish: '2026-12-18',
  });
});

test('autoProgress avoids identical one-day Actual ranges', () => {
  const dates = cascadeAutoProgressActualDates(
    [
      makeJob('AL-previous', '2026-12-09', '2026-12-09'),
      { ...makeJob('AL-auto', '', '', 1), autoProgress: true },
    ],
    autoProgressCallbacks
  );

  assert.deepEqual(dates.get('AL-auto'), {
    actualStart: '2026-12-10',
    actualFinish: '2026-12-10',
  });
});

test('reordered sample chain cascades Actual dates and preserves each duration', () => {
  const jobs = [
    makeJob('AL-1', '2026-12-09', '2026-12-12'),
    makeJob('AL-3', '2026-12-12', '2026-12-15'),
    makeJob('AL-2', '2026-12-14', '2026-12-15'),
    makeJob('AL-4', '2026-12-12', '2026-12-15'),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.deepEqual(dates.get('AL-1'), {
    actualStart: '2026-12-09',
    actualFinish: '2026-12-12',
  });
  assert.deepEqual(dates.get('AL-3'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-15',
  });
  assert.deepEqual(dates.get('AL-2'), {
    actualStart: '2026-12-15',
    actualFinish: '2026-12-16',
  });
  assert.deepEqual(dates.get('AL-4'), {
    actualStart: '2026-12-16',
    actualFinish: '2026-12-19',
  });
});

test('undated jobs remain blank and do not break a dated Actual chain', () => {
  const jobs = [
    makeJob('AL-blank', '', ''),
    makeJob('AL-anchor', '2026-12-09', '2026-12-12'),
    makeJob('AL-unstarted', '', '', 5),
    makeJob('AL-after', '2026-12-14', '2026-12-15'),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.equal(dates.has('AL-blank'), false);
  assert.equal(dates.has('AL-unstarted'), false);
  assert.deepEqual(dates.get('AL-anchor'), {
    actualStart: '2026-12-09',
    actualFinish: '2026-12-12',
  });
  assert.deepEqual(dates.get('AL-after'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-13',
  });
  assert.equal(
    cascadeActualScheduleDates([makeJob('AL-empty', '', '')], callbacks).size,
    0
  );
});

test('zero-day and one-day durations cascade without reversing dates', () => {
  const jobs = [
    makeJob('AL-anchor', '2026-12-09', '2026-12-09'),
    makeJob('AL-zero', '2026-12-10', '', 0),
    makeJob('AL-one', '2026-12-11', '2026-12-11', 1),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.deepEqual(dates.get('AL-zero'), {
    actualStart: '2026-12-09',
    actualFinish: '2026-12-09',
  });
  assert.deepEqual(dates.get('AL-one'), {
    actualStart: '2026-12-09',
    actualFinish: '2026-12-09',
  });
});

test('Hold job is skipped and does not receive or block Actual dates', () => {
  const jobs = [
    makeJob('AL-active-before', '2026-12-09', '2026-12-12'),
    { ...makeJob('AL-hold', '', ''), status: 'hold' as const, autoProgress: true },
    { ...makeJob('AL-after', '', '', 2), autoProgress: true },
  ];

  const holdAndAfter = cascadeAutoProgressActualDates(jobs, autoProgressCallbacks);

  assert.equal(holdAndAfter.has('AL-hold'), false);
  assert.deepEqual(holdAndAfter.get('AL-after'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-13',
  });
});

test('resume A keeps completed B fixed and chains C to new A finish', () => {
  const b = makeJob('AL-B', '2026-12-10', '2026-12-12', 3, 'completed');
  const a = makeJob('AL-A', '2026-12-12', '2026-12-17', 6, 'running');
  const c = makeJob('AL-C', '2026-12-18', '2026-12-20', 3, 'running');

  const dates = cascadeActualScheduleDates([b, a, c], callbacks);

  assert.deepEqual(dates.get('AL-B'), {
    actualStart: '2026-12-10',
    actualFinish: '2026-12-12',
  });
  assert.deepEqual(dates.get('AL-A'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-17',
  });
  assert.deepEqual(dates.get('AL-C'), {
    actualStart: '2026-12-17',
    actualFinish: '2026-12-19',
  });
});

test('machine Hold move preserves Hold Actual and skips Hold in target chain', () => {
  const hold = { ...makeJob('AL-hold', '2026-12-14', '2026-12-16'), status: 'hold' as const };
  const machineJobs = [
    hold,
    makeJob('AL-target', '2026-12-12', '2026-12-13'),
  ];

  const dates = cascadeActualScheduleDates(machineJobs, callbacks);

  assert.equal(dates.has('AL-hold'), false);
  assert.equal(dates.has('AL-target'), true);
});

test('editing Hold fields preserves status, Hold marker and Actual dates', () => {
  const hold = {
    ...makeJob('AL-HOLD', '2026-12-14', '2026-12-16'),
    status: 'hold' as const,
    holdStartDate: '2026-12-10',
  };
  const updated = {
    ...hold,
    qty: 3,
    hours: 140,
    shift: '10h/2shift',
    note: 'Updated while Hold',
  };

  assert.equal(updated.status, 'hold');
  assert.equal(updated.holdStartDate, '2026-12-10');
  assert.equal(updated.actualStart, '2026-12-14');
  assert.equal(updated.actualFinish, '2026-12-16');
});
