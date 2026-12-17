import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findDowntimeConflict,
  getProductionPlanImportKey,
  getScheduleConflicts,
  getRunningPlanStatus,
  isPlanDelayed,
  rangesOverlap,
} from './planConflict.ts';
import type { ExtendedPlanEntry, MachineDowntime } from './types.ts';

function makePlan(
  id: string,
  startDate: string,
  finishDate: string,
  status: 'planned' | 'completed' = 'planned'
): ExtendedPlanEntry {
  return {
    id,
    jobNo: id,
    project: '',
    machine: 'M1',
    drawingNo: '',
    description: '',
    startDate,
    finishDate,
    actualStart: startDate,
    actualFinish: finishDate,
    qty: 1,
    qtyCompleted: 0,
    remaining: 1,
    hours: 1,
    totalHours: 1,
    setupHours: 0,
    shift: '10h/2shift',
    days: 1,
    progress: status === 'completed' ? 100 : 0,
    status,
  };
}

test('adjacent date boundaries are not schedule or downtime conflicts', () => {
  const first = makePlan('AL-1', '2026-12-20', '2026-12-21', 'completed');
  const second = makePlan('AL-2', '2026-12-21', '2026-12-22');
  const downtime: MachineDowntime = {
    id: 'downtime-1',
    machine: 'M1',
    startDate: '2026-12-21',
    endDate: '2026-12-22',
    note: '',
  };

  assert.equal(rangesOverlap('2026-12-20', '2026-12-21', '2026-12-21', '2026-12-22'), false);
  assert.deepEqual(getScheduleConflicts([first, second]), []);
  assert.equal(
    findDowntimeConflict('M1', '2026-12-20', '2026-12-21', [downtime]),
    undefined
  );
});

test('identical one-day schedule and downtime ranges remain conflicts', () => {
  const first = makePlan('AL-1', '2026-12-21', '2026-12-21', 'completed');
  const second = makePlan('AL-2', '2026-12-21', '2026-12-21');
  const downtime: MachineDowntime = {
    id: 'downtime-1',
    machine: 'M1',
    startDate: '2026-12-21',
    endDate: '2026-12-21',
    note: '',
  };

  assert.equal(rangesOverlap('2026-12-21', '2026-12-21', '2026-12-21', '2026-12-21'), true);
  assert.equal(getScheduleConflicts([first, second]).length, 1);
  assert.equal(
    findDowntimeConflict('M1', '2026-12-21', '2026-12-21', [downtime]),
    downtime
  );
});

test('Hold jobs are excluded from schedule and downtime conflicts', () => {
  const hold = {
    ...makePlan('AL-HOLD', '2026-12-21', '2026-12-21'),
    status: 'hold' as const,
  };
  const active = makePlan('AL-ACTIVE', '2026-12-21', '2026-12-21');
  const downtime: MachineDowntime = {
    id: 'downtime-hold',
    machine: 'M1',
    startDate: '2026-12-21',
    endDate: '2026-12-21',
    note: '',
  };

  assert.deepEqual(getScheduleConflicts([hold, active]), []);
  assert.equal(
    findDowntimeConflict('M1', '2026-12-21', '2026-12-21', [downtime], 'hold'),
    undefined
  );
});

test('schedule conflicts use Actual dates rather than Plan dates', () => {
  const first = {
    ...makePlan('AL-1', '2026-12-20', '2026-12-21'),
    actualStart: '2026-12-10',
    actualFinish: '2026-12-12',
  };
  const second = {
    ...makePlan('AL-2', '2026-12-20', '2026-12-21'),
    actualStart: '2026-12-13',
    actualFinish: '2026-12-15',
  };

  assert.deepEqual(getScheduleConflicts([first, second]), []);
  assert.equal(
    getScheduleConflicts([
      first,
      { ...second, actualStart: '2026-12-11', actualFinish: '2026-12-14' },
    ]).length,
    1
  );
});

test('same id is excluded from self conflict and normalized machine matching works', () => {
  const same = {
    ...makePlan('AL-5776-A', '2026-12-30', '2026-12-31'),
    drawingNo: '19374537-DAD',
  };
  const differentRecord = {
    ...makePlan('AL-5776-B', '2026-12-30', '2026-12-31'),
    drawingNo: '19374443-DAD',
  };
  const duplicateSelf = { ...same };

  assert.deepEqual(getScheduleConflicts([duplicateSelf, same]), []);
  assert.equal(getScheduleConflicts([same, differentRecord]).length, 1);

  const normalizedMachine = {
    ...differentRecord,
    machine: '  máy phay cnc hision GNU  ',
  };
  const originalMachine = {
    ...same,
    machine: 'Máy Phay CNC Hision GNU',
  };
  assert.equal(getScheduleConflicts([originalMachine, normalizedMachine]).length, 1);
});

test('Excel import dedupe key includes Job No, Drawing No and Operation', () => {
  const first = makePlan('plan-1', '2026-12-10', '2026-12-12');
  first.jobNo = 'AL-5776';
  first.drawingNo = '19374537-DAD';
  first.operationNo = 1;

  const duplicate = {
    ...first,
    id: 'plan-2',
  };
  duplicate.jobNo = '  al-5776  ';
  duplicate.drawingNo = ' 19374537-DAD ';

  assert.equal(
    getProductionPlanImportKey(first),
    getProductionPlanImportKey(duplicate)
  );
});

test('future Actual Start with zero progress is planned, not running', () => {
  const future = {
    ...makePlan('AL-future', '2026-12-10', '2026-12-12'),
    actualStart: '2027-01-01',
    actualFinish: '2027-01-01',
    status: 'running' as const,
    progress: 0,
  };
  assert.equal(getRunningPlanStatus(future, '2026-12-17'), 'planned');
});

test('progress greater than zero remains running even if Plan Finish is past', () => {
  const running = {
    ...makePlan('AL-running', '2026-12-10', '2026-12-12'),
    progress: 33,
    status: 'running' as const,
  };
  assert.equal(getRunningPlanStatus(running, '2026-12-17'), 'running');
  assert.equal(isPlanDelayed(running, '2026-12-17'), true);
});
