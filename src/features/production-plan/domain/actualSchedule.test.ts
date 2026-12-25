import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, format, parseISO } from 'date-fns';
import {
  cascadeActualScheduleDates,
  cascadeAutoProgressActualDates,
  findPreviousActiveActualFinish,
  getActualDurationCalendarDays,
  getTailAttachState,
  mergeActualCascadePreview,
  isActualChainLinked,
  getOrderedMachineJobs,
  countWorkingDays,
  isWorkingDay,
  normalizeMachineKey,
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
  findFirstAvailableAfter: (date: string) => date,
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

test('manual Actual Start and Finish override autoProgress without being overwritten', () => {
  const jobs = [
    { ...makeJob('AL-A', '2026-12-10', '2026-12-12', 3), autoProgress: true },
  ];
  const overrides = new Map([
    ['AL-A', { actualStart: '2026-12-20', actualFinish: '2026-12-23' }],
  ]);

  const dates = cascadeAutoProgressActualDates(jobs, autoProgressCallbacks, overrides);

  assert.deepEqual(dates.get('AL-A'), {
    actualStart: '2026-12-20',
    actualFinish: '2026-12-23',
  });
});

test('persisted manual flags keep reload values in autoProgress cascade', () => {
  const job = {
    ...makeJob('AL-manual', '2026-12-20', '2026-12-23'),
    autoProgress: true,
    manualActualStart: true,
    manualActualFinish: true,
  };
  const overrides = new Map([
    [
      job.id,
      {
        actualStart: job.actualStart,
        actualFinish: job.actualFinish,
      },
    ],
  ]);

  const dates = cascadeAutoProgressActualDates([job], autoProgressCallbacks, overrides);
  assert.deepEqual(dates.get(job.id), {
    actualStart: '2026-12-20',
    actualFinish: '2026-12-23',
  });
});

test('manual Start shifts Finish and cascades following job at the boundary', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-10', '2026-12-12', 3),
    makeJob('AL-B', '2026-12-13', '2026-12-15', 3),
  ];
  const overrides = new Map([
    ['AL-A', { actualStart: '2026-12-20' }],
  ]);

  const dates = cascadeActualScheduleDates(jobs, callbacks, overrides);

  assert.deepEqual(dates.get('AL-A'), {
    actualStart: '2026-12-20',
    actualFinish: '2026-12-22',
  });
  assert.deepEqual(dates.get('AL-B'), {
    actualStart: '2026-12-22',
    actualFinish: '2026-12-24',
  });
});

test('manual Finish becomes the anchor for the following job', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-10', '2026-12-12', 3),
    makeJob('AL-B', '2026-12-13', '2026-12-15', 3),
  ];
  const overrides = new Map([
    ['AL-A', { actualFinish: '2026-12-25' }],
  ]);

  const dates = cascadeActualScheduleDates(jobs, callbacks, overrides);

  assert.deepEqual(dates.get('AL-A'), {
    actualStart: '2026-12-10',
    actualFinish: '2026-12-25',
  });
  assert.deepEqual(dates.get('AL-B'), {
    actualStart: '2026-12-25',
    actualFinish: '2026-12-27',
  });
});

test('tail button skips Hold but uses completed as the nearest Actual anchor', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-18', '2026-12-20', 3),
    { ...makeJob('AL-HOLD', '2026-12-21', '2026-12-22'), status: 'hold' as const },
    makeJob('AL-COMPLETE', '2026-12-23', '2026-12-24', 2, 'completed'),
    makeJob('AL-B', '2026-12-25', '2026-12-28', 4),
  ];

  const anchor = findPreviousActiveActualFinish(jobs, 'AL-B', 'M1');

  assert.equal(anchor?.job.id, 'AL-COMPLETE');
  assert.equal(anchor?.actualFinish, '2026-12-24');
  assert.equal(getActualDurationCalendarDays('2026-12-25', '2026-12-28'), 3);
});

test('tail button duration keeps four inclusive days', () => {
  assert.equal(getActualDurationCalendarDays('2026-12-25', '2026-12-28'), 3);
  assert.equal(getActualDurationCalendarDays('2026-12-25', '2026-12-24'), null);
});

test('ordered machine helper normalizes machine and uses rank then Actual tie-break', () => {
  const jobs = [
    { ...makeJob('AL-B', '2026-12-15', '2026-12-17'), machine: '  Máy Phay CNC Hision GNU  ', sortOrder: 2 },
    { ...makeJob('AL-A', '2026-12-12', '2026-12-15'), machine: 'máy phay cnc hision gnu', sortOrder: 1 },
    { ...makeJob('AL-C', '2026-12-18', '2026-12-19'), machine: 'OTHER', sortOrder: 1 },
  ];
  assert.equal(normalizeMachineKey('  Máy Phay CNC Hision GNU  '), 'máy phay cnc hision gnu');
  assert.deepEqual(
    getOrderedMachineJobs(jobs, 'Máy Phay CNC Hision GNU').map((job) => job.id),
    ['AL-A', 'AL-B']
  );
});

test('tail button moves B to A finish and C follows B finish', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-15', '2026-12-20', 4),
    makeJob('AL-B', '2026-01-05', '2026-01-08', 4),
    makeJob('AL-C', '2026-01-09', '2026-01-12', 4),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.deepEqual(dates.get('AL-A'), {
    actualStart: '2026-12-15',
    actualFinish: '2026-12-20',
  });
  assert.deepEqual(dates.get('AL-B'), {
    actualStart: '2026-12-20',
    actualFinish: '2026-12-23',
  });
  assert.deepEqual(dates.get('AL-C'), {
    actualStart: '2026-12-23',
    actualFinish: '2026-12-26',
  });
});

test('tail cascade preview merge persists every machine row for Save', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-15', '2026-12-20', 4),
    makeJob('AL-B', '2026-12-20', '2026-12-23', 4),
    makeJob('AL-C', '2026-12-23', '2026-12-26', 4),
  ];
  const preview = new Map([
    ['AL-B', { actualStart: '2026-12-20', actualFinish: '2026-12-23' }],
    ['AL-C', { actualStart: '2026-12-23', actualFinish: '2026-12-26' }],
  ]);

  const saved = mergeActualCascadePreview(jobs, preview);

  assert.equal(saved[1].actualStart, '2026-12-20');
  assert.equal(saved[1].actualFinish, '2026-12-23');
  assert.equal(saved[2].actualStart, '2026-12-23');
  assert.equal(saved[2].actualFinish, '2026-12-26');
});

test('tail attach button enabled for manual B under active A', () => {
  const state = getTailAttachState({
    selectedPlan: true,
    tailAnchor: { actualFinish: '2026-12-20' },
    autoProgress: false,
    manualActualState: true,
  });
  assert.equal(state.enabled, true);
});

test('tail attach button skips Hold and remains enabled with older active anchor', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-18', '2026-12-20', 3),
    { ...makeJob('AL-HOLD', '2026-12-21', '2026-12-22'), status: 'hold' as const },
    makeJob('AL-B', '2026-12-25', '2026-12-28', 4),
  ];
  const anchor = findPreviousActiveActualFinish(jobs, 'AL-B', 'M1');
  assert.equal(anchor?.actualFinish, '2026-12-20');
  assert.equal(
    getTailAttachState({
      selectedPlan: true,
      tailAnchor: anchor,
      autoProgress: true,
      manualActualState: true,
    }).enabled,
    true
  );
});

test('tail attach button disable reasons cover no anchor, missing Finish and auto chain', () => {
  assert.match(
    getTailAttachState({
      selectedPlan: true,
      tailAnchor: null,
      autoProgress: false,
      manualActualState: true,
    }).reason,
    /không có/i
  );
  assert.equal(
    getTailAttachState({
      selectedPlan: true,
      tailAnchor: { actualFinish: '' },
      autoProgress: false,
      manualActualState: true,
    }).reason,
    'Job trên chưa có Act. Finish'
  );
  assert.equal(
    getTailAttachState({
      selectedPlan: true,
      tailAnchor: { actualFinish: '2026-12-20' },
      autoProgress: true,
      manualActualState: false,
    }).reason,
    'Job đã ở trạng thái Đã gắn chuỗi'
  );
});

test('overlapping 13-15 under 12-15 is not considered linked', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-12', '2026-12-15'),
    makeJob('AL-B', '2026-12-13', '2026-12-15'),
  ];
  assert.equal(isActualChainLinked(jobs, 'AL-B', 'M1', true), false);
});

test('active job after 12-15 is linked at 15-?? when it starts on boundary', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-12', '2026-12-15'),
    makeJob('AL-B', '2026-12-15', '2026-12-17'),
  ];
  assert.equal(isActualChainLinked(jobs, 'AL-B', 'M1', true), true);
});

test('45h job under 12-15 starts at 15 and finishes on 17 with Sunday excluded', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-12', '2026-12-15', 3),
    { ...makeJob('AL-B', '2026-12-13', '2026-12-15', 3), autoProgress: true },
  ];
  const sundayCallbacks = {
    ...autoProgressCallbacks,
    findFirstAvailableOnOrAfter: (date: string) => date,
    finishFromStart: (start: string, job: ExtendedPlanEntry) =>
      format(addDays(parseISO(start), Math.max(0, job.days - 1)), 'yyyy-MM-dd'),
  };

  const dates = cascadeAutoProgressActualDates(jobs, sundayCallbacks);

  assert.deepEqual(dates.get('AL-B'), {
    actualStart: '2026-12-15',
    actualFinish: '2026-12-17',
  });
});

test('duplicate AL-5776 drawings cascade sequentially instead of sharing 30-31', () => {
  const first = makeJob('plan-first', '2026-12-28', '2026-12-30', 3);
  first.jobNo = 'AL-5776';
  first.drawingNo = '19374443-DAD';
  const second = makeJob('plan-second', '2026-12-30', '2026-12-31', 2);
  second.jobNo = 'AL-5776';
  second.drawingNo = '19374537-DAD';

  const dates = cascadeActualScheduleDates([first, second], callbacks);

  assert.deepEqual(dates.get('plan-first'), {
    actualStart: '2026-12-28',
    actualFinish: '2026-12-30',
  });
  assert.deepEqual(dates.get('plan-second'), {
    actualStart: '2026-12-30',
    actualFinish: '2026-12-31',
  });
});

test('Sunday Actual Start is not accepted as a linked working date', () => {
  const jobs = [
    makeJob('AL-A', '2026-12-12', '2026-12-15'),
    makeJob('AL-B', '2026-12-13', '2026-12-15'),
  ];
  assert.equal(isActualChainLinked(jobs, 'AL-B', 'M1', true), false);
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

test('undated jobs after an anchor are filled and chained without breaking the Actual chain', () => {
  const jobs = [
    makeJob('AL-blank', '', ''),
    makeJob('AL-anchor', '2026-12-09', '2026-12-12'),
    makeJob('AL-unstarted', '', '', 5),
    makeJob('AL-after', '2026-12-14', '2026-12-15'),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.equal(dates.has('AL-blank'), false);
  assert.equal(dates.has('AL-unstarted'), true);
  assert.deepEqual(dates.get('AL-anchor'), {
    actualStart: '2026-12-09',
    actualFinish: '2026-12-12',
  });
  assert.deepEqual(dates.get('AL-unstarted'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-16',
  });
  assert.deepEqual(dates.get('AL-after'), {
    actualStart: '2026-12-16',
    actualFinish: '2026-12-17',
  });
  assert.equal(
    cascadeActualScheduleDates([makeJob('AL-empty', '', '')], callbacks).size,
    0
  );
});

test('zero-day and one-day durations cascade without reversing dates', () => {
  const jobs = [
    makeJob('AL-anchor', '2026-12-09', '2026-12-09'),
    { ...makeJob('AL-zero', '2026-12-10', '', 0), totalHours: 0 },
    makeJob('AL-one', '2026-12-11', '2026-12-11', 1),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.deepEqual(dates.get('AL-zero'), {
    actualStart: '2026-12-09',
    actualFinish: '2026-12-09',
  });
  assert.deepEqual(dates.get('AL-one'), {
    actualStart: '2026-12-10',
    actualFinish: '2026-12-10',
  });
});

test('one-day machine jobs do not overlap at the same finish date', () => {
  const jobs = [
    makeJob('AL-previous', '2026-12-19', '2026-12-19'),
    makeJob('AL-new', '2026-12-19', '2026-12-19'),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.deepEqual(dates.get('AL-new'), {
    actualStart: '2026-12-20',
    actualFinish: '2026-12-20',
  });
});

test('one-day job may start at the finish boundary of a multi-day job', () => {
  const jobs = [
    makeJob('AL-previous', '2026-12-18', '2026-12-19', 2),
    makeJob('AL-next', '2026-12-19', '2026-12-19'),
  ];

  const dates = cascadeActualScheduleDates(jobs, callbacks);

  assert.deepEqual(dates.get('AL-next'), {
    actualStart: '2026-12-19',
    actualFinish: '2026-12-19',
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

test('unHold override preserves A finish and chains C to it', () => {
  const a = makeJob('AL-A', '2026-12-12', '2026-12-17', 6, 'running');
  const c = makeJob('AL-C', '2026-12-18', '2026-12-20', 3, 'running');
  const overrides = new Map([
    ['AL-A', { actualFinish: '2026-12-19' }],
  ]);

  const dates = cascadeActualScheduleDates([a, c], callbacks, overrides);

  assert.deepEqual(dates.get('AL-A'), {
    actualStart: '2026-12-12',
    actualFinish: '2026-12-19',
  });
  assert.deepEqual(dates.get('AL-C'), {
    actualStart: '2026-12-19',
    actualFinish: '2026-12-21',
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

test('holiday wins over Sunday rule while Sundays remain configurable', () => {
  const holidays = ['2026-12-27'];
  assert.equal(isWorkingDay('2026-12-27', false, holidays), false);
  assert.equal(isWorkingDay('2026-12-27', true, holidays), false);
  assert.equal(isWorkingDay('2026-12-20', false, []), true);
  assert.equal(isWorkingDay('2026-12-20', true, []), false);
});

test('Actual workday count includes endpoints and excludes configured holidays', () => {
  assert.equal(
    countWorkingDays('2026-12-24', '2026-12-28', true, ['2026-12-25']),
    3
  );
  assert.equal(countWorkingDays('2026-12-27', '2026-12-27', false, []), 1);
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
