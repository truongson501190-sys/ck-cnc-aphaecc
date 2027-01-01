import { useEffect, useMemo, useRef, useState } from 'react';
import { format, isValid, parseISO } from 'date-fns';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CalendarDays, Link2, Plus } from 'lucide-react';

import {
  CATEGORY_LABELS as FEATURE_CATEGORY_LABELS,
  normalizeLookupKey as normalizeMachineKey,
} from '@/features/production-plan/domain/machineCatalog';

import type {
  MachineCategory,
  MachineMasterItem,
} from '@/features/production-plan/domain/machineCatalog';

import type {
  CalendarDowntime,
  ExtendedPlanEntry,
  MachineDowntime,
} from '@/features/production-plan/domain/types';

import type { ProductionPlanHoliday } from '@/api/productionPlan';

import type {
  MachineWeeklyCalendar,
  MachineCalendarDateOverride,
  PlanDisplayStatus,
} from '../../pages/ProductionPlan';

interface ProductionPlanMachineViewProps {
  machines: MachineMasterItem[];
  plans: ExtendedPlanEntry[];
  machineDowntime: MachineDowntime[];
  machineFilter: string;
  onMachineFilterChange: (machine: string) => void;
  timelineDays: Date[];
  monthGroups: { key: string; label: string; count: number }[];
  spanStartStr: string;
  spanEndStr: string;
  todayStr: string;
  skipSunday: boolean;
  holidayDates: readonly string[];
  holidays: ProductionPlanHoliday[];
  excludeHolidays: boolean;
  showTimeline: boolean;
  canEditOrDelete: boolean;
  onCascadeScheduleForMachine: (targetMachine: string) => Promise<void>;
  onOpenDowntimeDialog: (machine: string) => void;
  onOpenNewDialog: (presetMachine?: string) => void;
  onEditPlan: (plan: ExtendedPlanEntry) => void;

  getShiftCalendarCached: (
    machine: string,
    shiftValue: string,
    skipSunday: boolean
  ) => MachineWeeklyCalendar;

  isPlanInMaintenance: (
    plan: ExtendedPlanEntry,
    downtime: MachineDowntime[]
  ) => boolean;

  getDominantShift: (jobs: ExtendedPlanEntry[]) => string;

  getMachineCapacityInRange: (args: {
    machine: string;
    startDate: string;
    endDate: string;
    calendar?: MachineWeeklyCalendar;
    overrides?: MachineCalendarDateOverride[];
    downtime?: CalendarDowntime[];
    holidays?: readonly string[];
  }) => number;

  getPlanDisplayStatus: (
    plan: ExtendedPlanEntry,
    todayStr: string,
    downtime: MachineDowntime[]
  ) => PlanDisplayStatus;
}

interface ProductionPlanMachineRow {
  machine: MachineMasterItem;
  machineJobs: ExtendedPlanEntry[];
  activeJob?: ExtendedPlanEntry;
  scheduledHoursInSpan: number;
  capacityHours: number;
  loadPct: number;
  downtimeInSpan: MachineDowntime[];
}

interface TimelineBarGeometry {
  left: number;
  width: number;
  startIndex: number;
  endIndex: number;
}

interface TimelineJobLayout {
  job: ExtendedPlanEntry;
  planBar: TimelineBarGeometry | null;
  actualBar: TimelineBarGeometry | null;
  lane: number;
  left: number;
  width: number;
}

interface TimelineJobLayoutResult {
  placed: TimelineJobLayout[];
  hidden: number;
}

type ProductionPlanGanttRow =
  | {
      type: 'group';
      key: string;
      category: MachineCategory;
      label: string;
      count: number;
    }
  | {
      type: 'machine';
      key: string;
      row: ProductionPlanMachineRow;
      layout: TimelineJobLayoutResult;
    };

const MACHINE_ROW_HEIGHT = 46;
const MACHINE_GROUP_HEIGHT = 30;
const MACHINE_LANE_HEIGHT = 22;
const MAX_MACHINE_LANES = 2;
const MIN_MACHINE_BAR_WIDTH = 38;

function getScheduledHoursInRange(
  jobs: ExtendedPlanEntry[],
  startDate: string,
  endDate: string
): number {
  const spanStart = parseISO(startDate);
  const spanEnd = parseISO(endDate);
  return jobs.filter((job) => job.status !== 'hold').reduce((sum, job) => {
    if (!job.startDate || !job.finishDate) return sum;
    const jobStart = parseISO(job.startDate);
    const jobFinish = parseISO(job.finishDate);
    if (!isValid(jobStart) || !isValid(jobFinish)) return sum;
    if (jobFinish < spanStart || jobStart > spanEnd) return sum;
    const totalDays =
      Math.round((jobFinish.getTime() - jobStart.getTime()) / 86400000) + 1;
    const overlapStart = jobStart > spanStart ? jobStart : spanStart;
    const overlapEnd = jobFinish < spanEnd ? jobFinish : spanEnd;
    const overlapDays =
      Math.max(0, Math.round((overlapEnd.getTime() - overlapStart.getTime()) / 86400000) + 1);
    const hours = Number(job.totalHours) || 0;
    return sum + (hours * overlapDays) / Math.max(1, totalDays);
  }, 0);
}

export function ProductionPlanMachineView({
  machines,
  plans,
  machineDowntime,
  machineFilter,
  onMachineFilterChange,
  timelineDays,
  monthGroups,
  spanStartStr,
  spanEndStr,
  todayStr,
  skipSunday,
  holidayDates,
  holidays,
  excludeHolidays,
  showTimeline,
  canEditOrDelete,
  onCascadeScheduleForMachine,
  onOpenDowntimeDialog,
  onOpenNewDialog,
  onEditPlan,
  getShiftCalendarCached,
  isPlanInMaintenance,
  getDominantShift,
  getMachineCapacityInRange,
  getPlanDisplayStatus,
}: ProductionPlanMachineViewProps) {
  const [collapsedCategories, setCollapsedCategories] = useState<Set<MachineCategory>>(
    () => new Set()
  );
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isGanttOpen, setIsGanttOpen] = useState(true);
  const [isWorkloadOpen, setIsWorkloadOpen] = useState(true);
  const [isJobSummaryOpen, setIsJobSummaryOpen] = useState(true);
  const [isSummaryExpanded, setIsSummaryExpanded] = useState(true);
  const [isWorkloadExpanded, setIsWorkloadExpanded] = useState(true);
  const [dayWidth, setDayWidth] = useState(26);
  const [leftWidth, setLeftWidth] = useState(260);
  const [detailWidth, setDetailWidth] = useState(320);
  const [bottomHeight, setBottomHeight] = useState(220);
  const [bottomSplit, setBottomSplit] = useState(50);
  const [focusedMachine, setFocusedMachine] = useState<string | null>(null);
  const machineRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const timelineRef = useRef<HTMLDivElement>(null);
  const timelineScrollbarRef = useRef<HTMLDivElement>(null);
  const isBottomAreaCollapsed =
    (!isWorkloadOpen || !isWorkloadExpanded) &&
    (!isJobSummaryOpen || !isSummaryExpanded);

  const startDrag = (
    event: ReactMouseEvent,
    onMove: (moveEvent: MouseEvent) => void
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const move = (moveEvent: MouseEvent) => onMove(moveEvent);
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const handleTimelineMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    const element = timelineRef.current;
    const target = event.target as HTMLElement;
    if (
      !element ||
      !showTimeline ||
      target.closest('[data-job-bar], [data-no-timeline-pan], button, input, select, textarea, a')
    ) {
      return;
    }

    event.preventDefault();
    const startX = event.clientX;
    const startScroll = element.scrollLeft;
    const move = (moveEvent: MouseEvent) => {
      element.scrollLeft = startScroll - (moveEvent.clientX - startX);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const machineKeysWithJobs = useMemo(() => {
    const keys = new Set<string>();
    plans.forEach((plan) => {
      if (plan.machine) keys.add(normalizeMachineKey(plan.machine));
    });
    return keys;
  }, [plans]);

  const visibleMachines = useMemo(
    () =>
      machines.filter((machine) => {
        const key = normalizeMachineKey(machine.name);
        if (!machineKeysWithJobs.has(key)) return false;
        return (
          machineFilter === 'all' ||
          normalizeMachineKey(machineFilter) === key
        );
      }),
    [machines, machineKeysWithJobs, machineFilter]
  );

  const machineRows = useMemo<ProductionPlanMachineRow[]>(() => {
    return visibleMachines.map((machine) => {
        const machineJobs = plans.filter(
          (plan) => normalizeMachineKey(plan.machine) === normalizeMachineKey(machine.name)
        );
        const openJobs = machineJobs.filter(
          (plan) =>
            plan.progress < 100 &&
            plan.status !== 'completed' &&
            plan.status !== 'hold' &&
            !isPlanInMaintenance(plan, machineDowntime)
        );
        const activeJob =
          openJobs.find(
            (job) => getPlanDisplayStatus(job, todayStr, machineDowntime) === 'running'
          ) || openJobs[0];

        const scheduledHoursInSpan = getScheduledHoursInRange(
          machineJobs,
          spanStartStr,
          spanEndStr
        );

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
          (window) =>
            normalizeMachineKey(window.machine) === normalizeMachineKey(machine.name) &&
            window.startDate <= spanEndStr &&
            window.endDate >= spanStartStr
        );

        return {
          machine,
          machineJobs,
          activeJob,
          scheduledHoursInSpan,
          capacityHours,
          loadPct,
          downtimeInSpan,
        };
      });
  }, [
    visibleMachines,
    plans,
    machineDowntime,
    todayStr,
    spanStartStr,
    spanEndStr,
    skipSunday,
    holidayDates,
  ]);

  const workloadYear = spanStartStr.slice(0, 4);
  const workloadYearStart = `${workloadYear}-01-01`;
  const workloadYearEnd = `${workloadYear}-12-31`;
  const annualWorkloadRows = useMemo(
    () => machineRows.map((row) => {
      const scheduledHoursInSpan = getScheduledHoursInRange(
        row.machineJobs,
        workloadYearStart,
        workloadYearEnd
      );
      const dominantShift = getDominantShift(row.machineJobs);
      const calendar = getShiftCalendarCached(row.machine.name, dominantShift, skipSunday);
      const capacityHours = getMachineCapacityInRange({
        machine: row.machine.name,
        startDate: workloadYearStart,
        endDate: workloadYearEnd,
        calendar,
        downtime: machineDowntime,
        holidays: holidayDates,
      });
      const loadPct = capacityHours > 0
        ? Math.round((scheduledHoursInSpan / capacityHours) * 100)
        : scheduledHoursInSpan > 0
        ? 100
        : 0;
      return { ...row, scheduledHoursInSpan, capacityHours, loadPct };
    }),
    [
      machineRows,
      workloadYearStart,
      workloadYearEnd,
      getDominantShift,
      getShiftCalendarCached,
      skipSunday,
      getMachineCapacityInRange,
      machineDowntime,
      holidayDates,
    ]
  );

  const machineJobSummary = useMemo(
    () => machineRows.map((row) => {
      const uniqueJobs = new Map<string, { plan: ExtendedPlanEntry; drawingNos: Set<string> }>();
      row.machineJobs
        .filter((job) => getPlanDisplayStatus(job, todayStr, machineDowntime) === 'completed')
        .forEach((job) => {
        const normalizedJobNo = job.jobNo.trim().toLocaleUpperCase();
        const jobKey = normalizedJobNo || job.id;
        const existing = uniqueJobs.get(jobKey) ?? { plan: job, drawingNos: new Set<string>() };
        const drawingNo = job.drawingNo.trim().toLocaleUpperCase();
        if (drawingNo) existing.drawingNos.add(drawingNo);
        uniqueJobs.set(jobKey, existing);
      });
      return {
        machine: row.machine,
        jobs: Array.from(uniqueJobs.values()).map(({ plan, drawingNos }) => ({
          plan,
          detailCount: drawingNos.size,
        })),
      };
    }).filter((row) => row.jobs.length > 0),
    [machineRows, todayStr, machineDowntime, getPlanDisplayStatus]
  );

  const categoryOrder: MachineCategory[] = ['large', 'small', 'portable', 'other'];
  const groupedMachineRows = categoryOrder
    .map((category) => ({
      category,
      rows: machineRows.filter((row) => row.machine.category === category),
    }))
    .filter((group) => group.rows.length > 0);
  const groupKeys = groupedMachineRows.map((group) => group.category);
  const allGroupsCollapsed =
    groupedMachineRows.length > 0 && groupedMachineRows.every((group) => collapsedCategories.has(group.category));

  useEffect(() => {
    if (!focusedMachine) return;
    const machine = machines.find((item) => item.name === focusedMachine);
    if (machine && collapsedCategories.has(machine.category)) {
      setCollapsedCategories((previous) => {
        const next = new Set(previous);
        next.delete(machine.category);
        return next;
      });
      return;
    }
    const machineRow = machineRowRefs.current[focusedMachine];
    if (!machineRow) return;
    machineRow.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    const timeout = window.setTimeout(() => setFocusedMachine(null), 2200);
    return () => window.clearTimeout(timeout);
  }, [collapsedCategories, focusedMachine, machineRows, machines]);
  const selectedJob = selectedJobId
    ? plans.find((plan) => plan.id === selectedJobId) ?? null
    : null;
  const dayCount = showTimeline ? timelineDays.length : 0;
  const getTimelineBarGeometry = (
    startDate?: string,
    finishDate?: string
  ): TimelineBarGeometry | null => {
    if (
      !showTimeline ||
      timelineDays.length === 0 ||
      !startDate ||
      !finishDate ||
      finishDate < startDate
    ) return null;
    const firstVisibleDate = format(timelineDays[0], 'yyyy-MM-dd');
    const lastVisibleDate = format(timelineDays[timelineDays.length - 1], 'yyyy-MM-dd');
    if (finishDate < firstVisibleDate || startDate > lastVisibleDate) return null;

    const firstVisibleIndex = timelineDays.findIndex(
      (day) => format(day, 'yyyy-MM-dd') >= startDate
    );
    const firstAfterFinishIndex = timelineDays.findIndex(
      (day) => format(day, 'yyyy-MM-dd') > finishDate
    );
    const startIndex = firstVisibleIndex < 0 ? dayCount : firstVisibleIndex;
    const endIndex = firstAfterFinishIndex < 0 ? dayCount : firstAfterFinishIndex;
    if (startIndex >= endIndex) return null;
    return {
      left: startIndex * dayWidth + 1,
      width: Math.max(MIN_MACHINE_BAR_WIDTH, (endIndex - startIndex) * dayWidth - 2),
      startIndex,
      endIndex,
    };
  };

  const getTimelineJobLayouts = (row: ProductionPlanMachineRow): TimelineJobLayoutResult => {
    const jobs = row.machineJobs
      .map((job) => ({
        job,
        planBar: getTimelineBarGeometry(job.startDate, job.finishDate),
        actualBar: getTimelineBarGeometry(job.actualStart, job.actualFinish),
      }))
      .filter((item) => item.planBar || item.actualBar)
      .map((item) => {
        const left = Math.min(
          item.planBar?.left ?? Number.POSITIVE_INFINITY,
          item.actualBar?.left ?? Number.POSITIVE_INFINITY
        );
        const right = Math.max(
          item.planBar ? item.planBar.left + item.planBar.width : 0,
          item.actualBar ? item.actualBar.left + item.actualBar.width : 0
        );
        return { ...item, left, width: right - left };
      })
      .sort((a, b) => a.left - b.left);

    const laneEnds: Array<number | null> = Array(MAX_MACHINE_LANES).fill(null);
    const placed: TimelineJobLayout[] = [];
    let hidden = 0;
    for (const { job, planBar, actualBar, left, width } of jobs) {
      const lane = laneEnds.findIndex(
        (laneEnd) => laneEnd === null || left >= laneEnd + 2
      );
      if (lane < 0) {
        hidden += 1;
        continue;
      }
      laneEnds[lane] = left + width;
      placed.push({ job, planBar, actualBar, lane, left, width });
    }
    return { placed, hidden };
  };

  const ganttRows = groupedMachineRows.flatMap((group): ProductionPlanGanttRow[] => {
    const groupRow: ProductionPlanGanttRow = {
      type: 'group',
      key: `group-${group.category}`,
      category: group.category,
      label: FEATURE_CATEGORY_LABELS[group.category],
      count: group.rows.length,
    };
    if (collapsedCategories.has(group.category)) return [groupRow];
    return [
      groupRow,
      ...group.rows.map((row) => ({
        type: 'machine' as const,
        key: `machine-${row.machine.name}`,
        row,
        layout: getTimelineJobLayouts(row),
      })),
    ];
  });

  const displayDate = (value?: string) => {
    if (!value) return '—';
    const parsed = parseISO(value);
    return isValid(parsed) ? format(parsed, 'dd/MM/yyyy') : value;
  };

  return (
    <Card className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-slate-50 shadow-sm">
      <CardContent className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              SƠ ĐỒ SẢN XUẤT
            </div>
            <div className="text-[11px] text-slate-500">
              {showTimeline && monthGroups.length > 0
                ? monthGroups[0].label + ' — ' + monthGroups[monthGroups.length - 1].label
                : 'Dải thời gian đang ẩn'}
              {' · '}{machineRows.length} máy
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex h-8 items-center rounded-md border border-slate-200 bg-white text-xs">
              <Button
                type="button"
                variant="ghost"
                className="h-8 rounded-none px-2 hover:bg-slate-50"
                onClick={() => setDayWidth((width) => Math.max(12, width - 2))}
                disabled={!showTimeline || dayWidth <= 12}
                aria-label="Thu nhỏ trục thời gian"
              >
                Zoom −
              </Button>
              <span className="border-x border-slate-200 px-2 text-slate-500">
                {dayWidth}px/ngày
              </span>
              <Button
                type="button"
                variant="ghost"
                className="h-8 rounded-none px-2 hover:bg-slate-50"
                onClick={() => setDayWidth((width) => Math.min(48, width + 2))}
                disabled={!showTimeline || dayWidth >= 48}
                aria-label="Phóng to trục thời gian"
              >
                Zoom +
              </Button>
            </div>
            <div className="inline-flex h-8 items-center overflow-hidden rounded-md border border-slate-200 bg-white">
              <Button
                type="button"
                variant="ghost"
                className={'h-8 rounded-none border-l-0 px-3 text-xs ' + (isGanttOpen ? 'bg-slate-100' : 'hover:bg-slate-50')}
                onClick={() => setIsGanttOpen((open) => !open)}
                aria-expanded={isGanttOpen}
              >
                {isGanttOpen ? 'Ẩn Gantt' : 'Mở Gantt'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className={'h-8 rounded-none border-l border-slate-200 px-3 text-xs ' + (isWorkloadOpen ? 'bg-slate-100' : 'hover:bg-slate-50')}
                onClick={() => setIsWorkloadOpen((open) => !open)}
                aria-expanded={isWorkloadOpen}
              >
                {isWorkloadOpen ? 'Ẩn tải máy' : 'Mở tải máy'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className={'h-8 rounded-none border-l border-slate-200 px-3 text-xs ' + (isJobSummaryOpen ? 'bg-slate-100' : 'hover:bg-slate-50')}
                onClick={() => setIsJobSummaryOpen((open) => !open)}
                aria-expanded={isJobSummaryOpen}
              >
                {isJobSummaryOpen ? 'Ẩn tổng hợp Job' : 'Mở tổng hợp Job'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className={'h-8 rounded-none border-l border-slate-200 px-3 text-xs ' + (isDetailOpen ? 'bg-slate-100' : 'hover:bg-slate-50')}
                onClick={() => setIsDetailOpen((open) => !open)}
                aria-expanded={isDetailOpen}
              >
                {isDetailOpen ? 'Ẩn chi tiết' : 'Mở chi tiết'}
              </Button>
            </div>
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {isGanttOpen && (
          <div className="flex min-h-[260px] min-w-0 flex-1 flex-col gap-2 overflow-hidden xl:flex-row">
            {/* Shared vertical scroll: the left machine list stays outside timeline horizontal scroll. */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
              {visibleMachines.length === 0 ? (
                <div className="flex min-h-[180px] flex-1 items-center justify-center text-xs text-slate-400">
                  Không có máy nào được giao Job
                </div>
              ) : (
                <>
                <div className="flex min-w-0">
                <div
                  className="relative z-30 shrink-0 border-r border-slate-200 bg-white"
                  style={{ width: leftWidth }}
                >
                  <div className="relative flex h-[60px] items-center justify-between border-b border-slate-200 bg-slate-50 px-2">
                    <span className="text-xs font-bold text-slate-700">DANH SÁCH MÁY</span>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                        onClick={() => setCollapsedCategories(new Set())}
                      >
                        Mở tất cả
                      </button>
                      <button
                        type="button"
                        className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                        onClick={() => setCollapsedCategories(new Set(groupKeys))}
                      >
                        Đóng tất cả
                      </button>
                    </div>
                    <div
                      data-no-timeline-pan
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Điều chỉnh độ rộng danh sách máy"
                      title="Kéo để thay đổi độ rộng danh sách máy"
                      onMouseDown={(event) => {
                        const startX = event.clientX;
                        const startW = leftWidth;
                        document.body.style.cursor = 'col-resize';
                        startDrag(event, (moveEvent) => {
                          setLeftWidth(Math.min(520, Math.max(180, startW + moveEvent.clientX - startX)));
                        });
                      }}
                      className="absolute bottom-0 right-0 top-0 w-1.5 cursor-col-resize bg-slate-200 transition-colors hover:bg-blue-400"
                    />
                  </div>

                  {ganttRows.map((ganttRow) =>
                    ganttRow.type === 'group' ? (
                      <button
                        key={ganttRow.key}
                        type="button"
                        style={{ height: MACHINE_GROUP_HEIGHT }}
                        className="flex w-full items-center justify-between border-b border-slate-200 bg-slate-100 px-2 text-left text-xs font-semibold text-slate-700"
                        onClick={() => {
                          setCollapsedCategories((previous) => {
                            const next = new Set(previous);
                            if (next.has(ganttRow.category)) next.delete(ganttRow.category);
                            else next.add(ganttRow.category);
                            return next;
                          });
                        }}
                        aria-expanded={!collapsedCategories.has(ganttRow.category)}
                      >
                        <span className="flex items-center gap-2">
                          <span aria-hidden="true">{collapsedCategories.has(ganttRow.category) ? '▸' : '▾'}</span>
                          {ganttRow.label}
                        </span>
                        <span className="text-[11px] text-slate-500">{ganttRow.count}</span>
                      </button>
                    ) : (
                      <div
                        key={ganttRow.key}
                        ref={(element) => {
                          machineRowRefs.current[ganttRow.row.machine.name] = element;
                        }}
                        style={{ height: MACHINE_ROW_HEIGHT }}
                        className={
                          'flex items-center gap-1 overflow-hidden border-b border-slate-200 px-1.5 text-xs font-medium text-slate-800 ' +
                          (focusedMachine === ganttRow.row.machine.name
                            ? 'bg-blue-50 ring-2 ring-inset ring-blue-500'
                            : normalizeMachineKey(machineFilter) === normalizeMachineKey(ganttRow.row.machine.name)
                            ? 'bg-blue-50'
                            : 'bg-slate-50/60')
                        }
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left hover:text-blue-700"
                          title={'Chọn máy ' + ganttRow.row.machine.name}
                          onClick={() => onMachineFilterChange(ganttRow.row.machine.name)}
                        >
                          {ganttRow.row.machine.name}
                        </button>
                        {ganttRow.layout.hidden > 0 && (
                          <span
                            className="shrink-0 rounded border border-red-200 bg-red-50 px-1 text-[9px] font-bold text-red-700"
                            title={`${ganttRow.layout.hidden} Job trùng lịch vượt quá ${MAX_MACHINE_LANES} lane hiển thị`}
                          >
                            +{ganttRow.layout.hidden}
                          </span>
                        )}
                        {canEditOrDelete && (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {ganttRow.row.machineJobs.length >= 2 &&
                              ganttRow.row.machineJobs.some((job) => job.status !== 'hold') && (
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-6 w-6 text-amber-600"
                                   title="Xếp lịch nối đuôi tự động cho máy này"
                                  onClick={() => onCascadeScheduleForMachine(ganttRow.row.machine.name)}
                                >
                                  <Link2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6 text-red-500"
                              title={'Lịch bảo trì/ngừng máy cho ' + ganttRow.row.machine.name}
                              onClick={() => onOpenDowntimeDialog(ganttRow.row.machine.name)}
                            >
                              <CalendarDays className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-6 w-6 text-blue-600"
                              title={'Giao việc cho ' + ganttRow.row.machine.name}
                              onClick={() => onOpenNewDialog(ganttRow.row.machine.name)}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>

                <div
                  ref={timelineRef}
                  onScroll={(event) => {
                    const scrollbar = timelineScrollbarRef.current;
                    if (scrollbar && scrollbar.scrollLeft !== event.currentTarget.scrollLeft) {
                      scrollbar.scrollLeft = event.currentTarget.scrollLeft;
                    }
                  }}
                  className="relative z-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  <div
                    style={{
                      width: showTimeline ? dayCount * dayWidth : undefined,
                      minWidth: showTimeline ? dayCount * dayWidth : 260,
                    }}
                  >
                    {showTimeline ? (
                      <div className="h-[60px] border-b border-slate-200 bg-white">
                        <div className="flex h-7 border-b border-slate-200 bg-slate-50">
                          {monthGroups.map((group) => (
                            <div
                              key={group.key}
                              style={{ width: group.count * dayWidth }}
                              className="h-7 shrink-0 border-r border-slate-200 text-center text-[11px] font-semibold leading-7 text-slate-700"
                            >
                              {group.label}
                            </div>
                          ))}
                        </div>
                        <div className="flex h-8">
                          {timelineDays.map((day) => {
                            const dayStr = format(day, 'yyyy-MM-dd');
                            const isToday = dayStr === todayStr;
                            const holiday = excludeHolidays
                              ? holidays.find((item) => item.date === dayStr)
                              : undefined;
                            const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                            return (
                              <div
                                key={dayStr}
                                style={{ width: dayWidth }}
                                className={
                                  'flex h-8 shrink-0 flex-col items-center justify-center border-r border-slate-100 text-[10px] leading-tight ' +
                                  (isToday
                                    ? 'border-l-2 border-l-red-500 bg-red-50 font-bold text-red-600'
                                    : holiday || isWeekend
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-slate-50 text-slate-600')
                                }
                                title={holiday ? 'Nghỉ lễ' + (holiday.label ? ': ' + holiday.label : '') : undefined}
                              >
                                <span>{format(day, 'dd')}</span>
                                <span className="text-[9px] opacity-70">{format(day, 'EEEEE')}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="flex h-[60px] items-center border-b border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
                        Bật “Dải ngày” trên thanh bộ lọc để xem lịch.
                      </div>
                    )}

                    {ganttRows.map((ganttRow) =>
                      ganttRow.type === 'group' ? (
                        <div
                          key={ganttRow.key}
                          style={{ height: MACHINE_GROUP_HEIGHT }}
                          className="border-b border-slate-200 bg-slate-100"
                        />
                      ) : showTimeline ? (
                        <div
                          key={ganttRow.key}
                          style={{ height: MACHINE_ROW_HEIGHT }}
                          className="relative overflow-hidden border-b border-slate-200 bg-white"
                        >
                          {timelineDays.map((day, index) => {
                            const dayStr = format(day, 'yyyy-MM-dd');
                            const isToday = dayStr === todayStr;
                            const holiday = excludeHolidays
                              ? holidays.find((item) => item.date === dayStr)
                              : undefined;
                            const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                            return (
                              <div
                                key={dayStr}
                                style={{ left: index * dayWidth, width: dayWidth }}
                                className={
                                  'pointer-events-none absolute bottom-0 top-0 border-r border-slate-100 ' +
                                  (isToday
                                    ? 'border-l-2 border-l-red-500 bg-red-50/40'
                                    : holiday || isWeekend
                                    ? 'bg-amber-50/50'
                                    : '')
                                }
                              />
                            );
                          })}
                          {ganttRow.layout.placed.map(({ job, planBar, actualBar, lane }) => {
                            const status = getPlanDisplayStatus(job, todayStr, machineDowntime);
                            const planClass =
                              status === 'hold'
                                ? 'border-purple-700 bg-purple-600'
                                : status === 'completed'
                                ? 'border-slate-600 bg-slate-500'
                                : status === 'delay'
                                ? 'border-red-700 bg-red-600'
                                : 'border-sky-700 bg-sky-600';
                            const selectedClass = selectedJobId === job.id
                              ? 'outline outline-2 outline-slate-900 outline-offset-[-2px]'
                              : '';
                            const laneTop = 3 + lane * MACHINE_LANE_HEIGHT;
                            const hasPlanAndActual = Boolean(planBar && actualBar);
                            const shortLabel = (width: number) =>
                              width < 64 ? job.jobNo.replace(/^[A-Z]+-?/i, '') : job.jobNo;
                            const selectJob = () => {
                              setSelectedJobId(job.id);
                              setIsDetailOpen(true);
                            };
                            const bars = [];
                            if (planBar) {
                              bars.push(
                                <button
                                  key={`${job.id}-plan`}
                                  type="button"
                                  data-job-bar
                                  className={`absolute z-20 flex items-center overflow-hidden rounded px-1 text-left font-semibold text-white shadow-sm hover:brightness-95 ${hasPlanAndActual ? 'text-[9px] leading-[10px]' : 'text-[10px] leading-[18px]'} ${planClass} ${selectedClass}`}
                                  style={{ left: planBar.left, width: planBar.width, top: laneTop, height: hasPlanAndActual ? 10 : 18 }}
                                  title={`Plan · ${job.jobNo} · ${displayDate(job.startDate)} – ${displayDate(job.finishDate)} · ${job.progress}%`}
                                  onClick={selectJob}
                                >
                                  <span className="truncate">{shortLabel(planBar.width)}</span>
                                  {planBar.width >= 64 && <span className="ml-auto pl-1 font-normal">P</span>}
                                </button>
                              );
                            }
                            if (actualBar) {
                              const actualOverlay = Boolean(planBar);
                              bars.push(
                                <button
                                  key={`${job.id}-actual`}
                                  type="button"
                                  data-job-bar
                                  className={
                                    `absolute z-30 flex items-center overflow-hidden rounded border-emerald-600 bg-emerald-500 text-white ${selectedClass} ` +
                                    (actualOverlay
                                      ? 'border-0 px-1 text-left text-[9px] font-semibold leading-[10px] shadow-sm hover:brightness-95'
                                      : 'px-1 text-left text-[10px] font-semibold leading-[18px] shadow-sm hover:brightness-95')
                                  }
                                  style={{
                                    left: actualBar.left,
                                    width: actualBar.width,
                                    top: actualOverlay ? laneTop + 11 : laneTop,
                                    height: actualOverlay ? 10 : 18,
                                  }}
                                  title={`Actual · ${job.jobNo} · ${displayDate(job.actualStart)} – ${displayDate(job.actualFinish)} · ${job.progress}%`}
                                  onClick={selectJob}
                                >
                                  <span className="truncate">{shortLabel(actualBar.width)}</span>
                                  {actualBar.width >= 64 && <span className="ml-auto pl-1 font-normal">A</span>}
                                </button>
                              );
                            }
                            return bars;
                          })}
                        </div>
                      ) : (
                        <div
                          key={ganttRow.key}
                          style={{ height: MACHINE_ROW_HEIGHT }}
                          className="flex items-center border-b border-slate-200 px-3 text-[11px] text-slate-500"
                        >
                          {ganttRow.row.machineJobs.length} Job · {ganttRow.row.activeJob?.jobNo || 'Trống lịch'}
                        </div>
                      )
                    )}
                    {machineRows.length === 0 && (
                      <div className="flex h-40 items-center justify-center text-xs text-slate-400">
                        Không có máy phù hợp với bộ lọc hiện tại.
                      </div>
                    )}
                    {allGroupsCollapsed && (
                      <div className="flex h-40 items-center justify-center text-xs text-slate-400">
                        Mở nhóm máy để xem lịch
                      </div>
                    )}
                  </div>
                </div>
                </div>
                {showTimeline && (
                  <div className="sticky bottom-0 z-40 flex h-4 w-full shrink-0 border-t border-slate-200 bg-white">
                    <div
                      aria-hidden="true"
                      className="shrink-0 border-r border-slate-200 bg-slate-50"
                      style={{ width: leftWidth }}
                    />
                    <div
                      ref={timelineScrollbarRef}
                      onScroll={(event) => {
                        const timeline = timelineRef.current;
                        if (timeline && timeline.scrollLeft !== event.currentTarget.scrollLeft) {
                          timeline.scrollLeft = event.currentTarget.scrollLeft;
                        }
                      }}
                      aria-label="Cuộn ngang timeline Gantt"
                      className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
                    >
                      <div aria-hidden="true" style={{ width: dayCount * dayWidth, height: 1 }} />
                    </div>
                  </div>
                )}
                </>
              )}
            </div>

            {isDetailOpen && (
              <>
                <div
                  data-no-timeline-pan
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Điều chỉnh độ rộng chi tiết Job"
                  title="Kéo để thay đổi độ rộng chi tiết Job"
                  onMouseDown={(event) => {
                    const startX = event.clientX;
                    const startW = detailWidth;
                    document.body.style.cursor = 'col-resize';
                    startDrag(event, (moveEvent) => {
                      setDetailWidth(Math.min(560, Math.max(240, startW - (moveEvent.clientX - startX))));
                    });
                  }}
                  className="hidden w-1.5 shrink-0 cursor-col-resize bg-slate-200 transition-colors hover:bg-blue-400 xl:block"
                />
                <aside
                  className="flex max-h-56 w-full shrink-0 flex-col overflow-auto rounded-lg border border-slate-200 bg-white shadow-sm xl:max-h-none xl:w-[var(--detail-panel-width)]"
                  style={{ '--detail-panel-width': `${detailWidth}px` } as CSSProperties}
                >
                  <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-3 py-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">CHI TIẾT JOB</div>
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setIsDetailOpen(false)}>
                      Thu gọn
                    </Button>
                  </div>
                  {selectedJob ? (
                    <div className="space-y-3 p-3 text-xs">
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Mã Job</div>
                        <div className="text-base font-bold text-slate-900">{selectedJob.jobNo || '—'}</div>
                      </div>
                      <div className="rounded-md bg-slate-50 p-2">
                        <div className="text-[10px] uppercase text-slate-500">Sản phẩm</div>
                        <div className="font-medium text-slate-800">{selectedJob.description || selectedJob.drawingNo || '—'}</div>
                        {selectedJob.drawingNo && <div className="mt-0.5 text-slate-500">Bản vẽ: {selectedJob.drawingNo}</div>}
                      </div>
                      <dl className="grid grid-cols-2 gap-x-2 gap-y-2">
                        <dt className="text-slate-500">Công đoạn</dt>
                        <dd className="text-right font-medium">{selectedJob.operationNo ?? '—'}</dd>
                        <dt className="text-slate-500">Máy</dt>
                        <dd className="truncate text-right font-medium">{selectedJob.machine || '—'}</dd>
                        <dt className="text-slate-500">Plan Start</dt>
                        <dd className="text-right font-medium">{displayDate(selectedJob.startDate)}</dd>
                        <dt className="text-slate-500">Plan Finish</dt>
                        <dd className="text-right font-medium">{displayDate(selectedJob.finishDate)}</dd>
                        {selectedJob.actualStart && <><dt className="text-slate-500">Actual Start</dt><dd className="text-right font-medium">{displayDate(selectedJob.actualStart)}</dd></>}
                        {selectedJob.actualFinish && <><dt className="text-slate-500">Actual Finish</dt><dd className="text-right font-medium">{displayDate(selectedJob.actualFinish)}</dd></>}
                        <dt className="text-slate-500">Tổng giờ</dt>
                        <dd className="text-right font-medium">{Number(selectedJob.totalHours) || 0}h</dd>
                        <dt className="text-slate-500">Số lượng</dt>
                        <dd className="text-right font-medium">{selectedJob.qty}</dd>
                        <dt className="text-slate-500">Đã hoàn thành</dt>
                        <dd className="text-right font-medium">{selectedJob.qtyCompleted}</dd>
                        <dt className="text-slate-500">Còn lại</dt>
                        <dd className="text-right font-medium">{selectedJob.remaining}</dd>
                        <dt className="text-slate-500">Tiến độ</dt>
                        <dd className="text-right font-semibold">{selectedJob.progress}%</dd>
                      </dl>
                      {canEditOrDelete && (
                        <Button type="button" size="sm" className="w-full" onClick={() => onEditPlan(selectedJob)}>
                          Chỉnh sửa Job
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className="p-4 text-xs leading-relaxed text-slate-500">
                      Chọn một Job trên timeline để xem mã Job, sản phẩm, lịch và tiến độ.
                    </div>
                  )}
                </aside>
              </>
            )}
          </div>
          )}
        {isGanttOpen && (isWorkloadOpen || isJobSummaryOpen) && !isBottomAreaCollapsed && (
          <div
            data-no-timeline-pan
            role="separator"
            aria-orientation="horizontal"
            aria-label="Điều chỉnh chiều cao Gantt và bảng tổng hợp Job"
            title="Kéo để đổi chiều cao Gantt / tổng hợp Job"
            onMouseDown={(event) => {
              const startY = event.clientY;
              const startH = bottomHeight;
              document.body.style.cursor = 'row-resize';
              startDrag(event, (moveEvent) => {
                document.body.style.cursor = 'row-resize';
                setBottomHeight(Math.min(460, Math.max(140, startH - (moveEvent.clientY - startY))));
              });
            }}
            className="h-2 w-full shrink-0 cursor-row-resize bg-slate-200 transition-colors hover:bg-blue-400 active:bg-blue-500"
          />
        )}
        {(isWorkloadOpen || isJobSummaryOpen) && (
          <div
            className="flex min-w-0 shrink-0 items-start overflow-hidden"
            style={{ height: isBottomAreaCollapsed ? 44 : bottomHeight }}
          >
            {isWorkloadOpen && (
              <div
                className={isJobSummaryOpen ? 'h-full min-w-0 pr-1.5' : 'h-full min-w-0 flex-1'}
                style={isJobSummaryOpen ? { width: `${bottomSplit}%` } : undefined}
              >
              <section className={`flex min-h-0 min-w-0 flex-col rounded-lg border border-slate-200 bg-white shadow-sm ${isWorkloadExpanded ? 'h-full' : 'h-fit'}`}>
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-700">TẢI MÁY</h2>
                    {isWorkloadExpanded && (
                      <p className="text-[10px] text-slate-500">
                        Kế hoạch và công suất khả dụng cả năm {workloadYear}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className="h-7 rounded border border-slate-200 bg-white px-2 text-[11px] text-slate-600 hover:bg-slate-50"
                    onClick={() => setIsWorkloadExpanded((expanded) => !expanded)}
                  >
                    {isWorkloadExpanded ? 'Thu gọn' : 'Mở rộng'}
                  </button>
                </div>
                {isWorkloadExpanded && <div className="min-h-0 flex-1 space-y-1 overflow-y-scroll [scrollbar-gutter:stable] px-2 py-2">
                  {annualWorkloadRows.length === 0 ? (
                    <div className="py-3 text-center text-xs text-slate-500">Không có dữ liệu tải máy.</div>
                  ) : annualWorkloadRows.map((row) => {
                    const remainingCapacityHours = Math.max(
                      0,
                      row.capacityHours - row.scheduledHoursInSpan
                    );
                    const isCapacityMissing = row.capacityHours <= 0;
                    const loadState = isCapacityMissing
                      ? row.scheduledHoursInSpan > 0
                        ? 'Không có công suất'
                        : 'Chưa có công suất'
                      : row.loadPct > 100
                      ? 'Quá tải'
                      : row.loadPct >= 75
                      ? 'Gần đầy tải'
                      : 'Còn công suất';
                    const loadStateClass = isCapacityMissing || row.loadPct > 100
                      ? 'text-red-700'
                      : row.loadPct >= 75
                      ? 'text-amber-700'
                      : 'text-emerald-700';

                    return (
                      <button
                        key={row.machine.name}
                        type="button"
                        className={
                          'block w-full min-w-0 rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-blue-200 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ' +
                          (focusedMachine === row.machine.name ? 'border-blue-300 bg-blue-50' : '')
                        }
                        onClick={() => setFocusedMachine(row.machine.name)}
                        title={'Định vị ' + row.machine.name + ' trên Gantt'}
                      >
                        <div className="grid min-w-0 grid-cols-[minmax(76px,145px)_minmax(48px,1fr)_auto] items-center gap-2 text-[10px]">
                          <span className="truncate font-semibold text-slate-700" title={row.machine.name}>
                            {row.machine.name}
                          </span>
                          <div
                            className="h-2 overflow-hidden rounded bg-slate-100"
                            title={`${row.scheduledHoursInSpan.toFixed(1)}h / ${row.capacityHours.toFixed(1)}h`}
                          >
                            <div
                              className="h-full rounded transition-[width]"
                              style={{
                                width: `${Math.min(100, Math.max(0, row.loadPct))}%`,
                                backgroundColor: isCapacityMissing || row.loadPct > 100
                                  ? '#dc2626'
                                  : row.loadPct >= 75
                                  ? '#d97706'
                                  : '#059669',
                              }}
                            />
                          </div>
                          <span className={`whitespace-nowrap text-right font-semibold ${loadStateClass}`}>
                            {loadState}{!isCapacityMissing && ` · ${row.loadPct}%`}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 pl-0 text-[10px] text-slate-600">
                          <span>Kế hoạch: <strong className="text-slate-800">{row.scheduledHoursInSpan.toFixed(1)}h</strong></span>
                          <span>Khả dụng: <strong className="text-slate-800">{row.capacityHours.toFixed(1)}h</strong></span>
                          <span>Còn: <strong className={remainingCapacityHours > 0 ? 'text-emerald-700' : 'text-slate-800'}>{remainingCapacityHours.toFixed(1)}h</strong></span>
                          {row.scheduledHoursInSpan > row.capacityHours && (
                            <span className="font-semibold text-red-700">
                              Vượt: {(row.scheduledHoursInSpan - row.capacityHours).toFixed(1)}h
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>}
              </section>
              </div>
            )}

            {isWorkloadOpen && isJobSummaryOpen && (
              <div
                data-no-timeline-pan
                role="separator"
                aria-orientation="vertical"
                aria-label="Kéo để thay đổi độ rộng của Tải máy và Tổng hợp Job"
                title="Kéo để đổi độ rộng"
                onMouseDown={(event) => {
                  const container = event.currentTarget.parentElement;
                  if (!container) return;
                  const startX = event.clientX;
                  const startSplit = bottomSplit;
                  const totalW = container.getBoundingClientRect().width || 1;
                  document.body.style.cursor = 'col-resize';
                  startDrag(event, (moveEvent) => {
                    document.body.style.cursor = 'col-resize';
                    const deltaPct = ((moveEvent.clientX - startX) / totalW) * 100;
                    setBottomSplit(Math.min(75, Math.max(25, startSplit + deltaPct)));
                  });
                }}
                className="flex w-3 shrink-0 cursor-col-resize items-center justify-center rounded bg-slate-100 transition-colors hover:bg-blue-100 active:bg-blue-200"
              >
                <span aria-hidden="true" className="h-9 w-1 rounded-full bg-slate-400" />
              </div>
            )}

            {isJobSummaryOpen && (
              <div className={isWorkloadOpen ? 'h-full min-w-0 flex-1 pl-1.5' : 'h-full min-w-0 flex-1'}>
                <section className={`flex min-h-0 min-w-0 flex-col rounded-lg border border-slate-200 bg-white shadow-sm ${isSummaryExpanded ? 'h-full' : 'h-fit'}`}>
                  {(() => {
                    const totalJobs = machineJobSummary.reduce((sum, row) => sum + row.jobs.length, 0);
                    const totalDetails = machineJobSummary.reduce(
                      (sum, row) => sum + row.jobs.reduce((jobSum, job) => jobSum + job.detailCount, 0),
                      0
                    );
                    return (
                      <>
                        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2">
                          <div>
                            <div className="text-xs font-bold text-slate-800">TỔNG HỢP JOB THEO MÁY</div>
                            <div className="text-[11px] text-slate-500">
                              {totalJobs} Job hoàn thành · {totalDetails} chi tiết trên {machineJobSummary.length} máy
                            </div>
                          </div>
                          <button
                            type="button"
                            className="h-7 rounded border border-slate-200 bg-white px-2 text-[11px] text-slate-600 hover:bg-slate-50"
                            onClick={() => setIsSummaryExpanded((expanded) => !expanded)}
                          >
                            {isSummaryExpanded ? 'Thu gọn' : 'Mở rộng'}
                          </button>
                        </div>
                        {isSummaryExpanded && (
                          <div className="min-h-0 flex-1 overflow-scroll [scrollbar-gutter:stable]">
                            {machineJobSummary.length === 0 ? (
                              <div className="flex h-full min-h-[100px] items-center justify-center px-4 text-center text-xs text-slate-500">
                                Chưa có Job hoàn thành trên các máy đang hiển thị.
                              </div>
                            ) : (
                              <div className="min-w-[460px] divide-y divide-slate-100">
                                <div className="grid grid-cols-[minmax(140px,1.1fr)_52px_68px_minmax(160px,1.6fr)] gap-2 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                                  <span>Máy</span>
                                  <span className="text-right">Job</span>
                                  <span className="text-right">Chi tiết</span>
                                  <span>Các Job</span>
                                </div>
                                {machineJobSummary.map((row) => {
                                  const detailCount = row.jobs.reduce((sum, job) => sum + job.detailCount, 0);
                                  return (
                                    <div
                                      key={row.machine.name}
                                      className="grid grid-cols-[minmax(140px,1.1fr)_52px_68px_minmax(160px,1.6fr)] items-start gap-2 px-3 py-2 hover:bg-slate-50/60"
                                    >
                                      <span className="truncate text-xs font-medium text-slate-800" title={row.machine.name}>
                                        {row.machine.name}
                                      </span>
                                      <span className="text-right text-xs font-semibold text-slate-800">
                                        {row.jobs.length}
                                      </span>
                                      <span className="text-right text-xs text-slate-600">
                                        {detailCount}
                                      </span>
                                      <div className="flex flex-wrap gap-1">
                                        {row.jobs.map(({ plan, detailCount: jobDetailCount }) => {
                                          const status = getPlanDisplayStatus(plan, todayStr, machineDowntime);
                                          const statusChipClass = status === 'hold'
                                            ? 'border-purple-200 bg-purple-100 text-purple-700'
                                            : status === 'delay'
                                            ? 'border-red-200 bg-red-100 text-red-700'
                                            : status === 'completed'
                                            ? 'border-emerald-200 bg-emerald-100 text-emerald-700'
                                            : status === 'running'
                                            ? 'border-blue-200 bg-blue-100 text-blue-700'
                                            : 'border-slate-200 bg-slate-100 text-slate-700';
                                          return (
                                            <button
                                              key={plan.id}
                                              type="button"
                                              onClick={() => {
                                                setSelectedJobId(plan.id);
                                                setIsDetailOpen(true);
                                                setFocusedMachine(row.machine.name);
                                              }}
                                              title={`${plan.jobNo} · ${plan.startDate} → ${plan.finishDate} · ${plan.progress}%`}
                                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium hover:brightness-95 ${statusChipClass} ${selectedJobId === plan.id ? 'ring-1 ring-slate-500' : ''}`}
                                            >
                                              {plan.jobNo}
                                              <span className="opacity-70">·{jobDetailCount}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                })}
                                <div className="grid grid-cols-[minmax(140px,1.1fr)_52px_68px_minmax(160px,1.6fr)] gap-2 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700">
                                  <span>Tổng</span>
                                  <span className="text-right">{totalJobs}</span>
                                  <span className="text-right">{totalDetails}</span>
                                  <span />
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </section>
              </div>
            )}
          </div>
        )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[10px] text-slate-600">
          <span className="font-semibold">Chú thích:</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm bg-blue-500" />Đang chạy</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm bg-green-500" />Hoàn thành 100%</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm bg-red-500" />Trễ tiến độ</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm bg-purple-500" />Tạm dừng / Bảo trì</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-3 rounded-sm bg-blue-200" />Kế hoạch (Plan)</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-3 rounded-sm bg-emerald-500" />Thực tế (Actual)</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm border border-red-300 bg-red-100" />Downtime</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 border-l-2 border-red-500" />Hôm nay</span>
        </div>
      </CardContent>
    </Card>
  );
}
