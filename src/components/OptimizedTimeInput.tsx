// Thời gian gia công
// Thời gian gá phôi  
// src/components/OptimizedTimeInput.tsx
import React, { useEffect, useRef, useState } from 'react';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

import { Clock, Plus } from 'lucide-react';

import type { WorkTimeEntry } from '@/types/production';

type ShiftType = 'ngay' | 'dem' | '';

type TimeInterval = {
  startTime: string;
  endTime: string;
};

interface OptimizedTimeInputProps {
  onTimeChange?: (
    machiningHours: string,
    setupHours: string,
    shift: ShiftType,
    machiningEntries: WorkTimeEntry[],
    setupEntries: WorkTimeEntry[]
  ) => void;
  initialMachiningEntries?: WorkTimeEntry[];
  initialSetupEntries?: WorkTimeEntry[];
  /**
   * ✅ NEW: ca ban đầu từ parent (OCR hoặc user đã chọn trước đó).
   * Nếu có giá trị → không tự detect ca từ giờ bắt đầu.
   */
  initialShift?: ShiftType | string;
}

interface TimeSectionProps {
  title: string;
  intervals: TimeInterval[];
  totalHours: string;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onUpdate: (
    index: number,
    field: keyof TimeInterval,
    value: string
  ) => void;
}

function calculateHours(interval: TimeInterval): number {
  if (!interval.startTime || !interval.endTime) return 0;

  const formatTimeForCalc = (time: string) => {
    time = String(time).trim();
    if (/^(\d{1,2}):(\d{2})$/.test(time)) {
      let [h, m] = time.split(':').map(Number);
      h = Math.max(0, Math.min(23, h));
      m = Math.max(0, Math.min(59, m));
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return time;
  };

  const formattedStart = formatTimeForCalc(interval.startTime);
  const formattedEnd = formatTimeForCalc(interval.endTime);

  const start = new Date(`2000-01-01T${formattedStart}`);
  const end = new Date(`2000-01-01T${formattedEnd}`);

  if (end < start) {
    end.setDate(end.getDate() + 1);
  }

  const diffMs = end.getTime() - start.getTime();
  return Math.max(0, diffMs / (1000 * 60 * 60));
}

function convertToEntries(intervals: TimeInterval[]): WorkTimeEntry[] {
  return intervals
    .filter((x) => x.startTime && x.endTime)
    .map((x) => ({
      thoiGianBatDau: x.startTime,
      thoiGianKetThuc: x.endTime,
      soGio: calculateHours(x),
    }));
}

function convertFromEntries(entries: WorkTimeEntry[]): TimeInterval[] {
  if (!entries || entries.length === 0) {
    return [{ startTime: '', endTime: '' }];
  }
  return entries.map((entry) => ({
    startTime: entry.thoiGianBatDau || '',
    endTime: entry.thoiGianKetThuc || '',
  }));
}

/**
 * ✅ FIX: chỉ chấp nhận 'ngay' | 'dem' | '', fallback '' cho mọi giá trị lạ
 */
function toShiftType(value: unknown): ShiftType {
  if (value === 'ngay' || value === 'dem') return value;
  return '';
}

const TimeSection: React.FC<TimeSectionProps> = ({
  title,
  intervals,
  totalHours,
  onAdd,
  onRemove,
  onUpdate,
}) => {
  return (
    <Card className="bg-blue-50 border-blue-200">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-blue-600 flex items-center gap-2">
            <Clock className="w-5 h-5" />
            {title}
          </CardTitle>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onAdd}
            disabled={intervals.length >= 10}
          >
            <Plus className="w-4 h-4 mr-1" />
            Thêm ({intervals.length}/10)
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {intervals.map((interval, index) => {
          const hours = calculateHours(interval);

          return (
            <div key={index} className="p-4 border rounded-lg bg-white">
              <div className="flex items-center justify-between mb-3">
                <Label className="font-semibold">
                  Khoảng thời gian {index + 1}
                </Label>

                {intervals.length > 1 && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => onRemove(index)}
                  >
                    Xóa
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label>Giờ bắt đầu</Label>
                  <Input
                    type="time"
                    lang="vi-VN"
                    value={interval.startTime}
                    onChange={(e) =>
                      onUpdate(index, 'startTime', e.target.value)
                    }
                  />
                </div>

                <div>
                  <Label>Giờ kết thúc</Label>
                  <Input
                    type="time"
                    lang="vi-VN"
                    value={interval.endTime}
                    onChange={(e) =>
                      onUpdate(index, 'endTime', e.target.value)
                    }
                  />
                </div>

                <div>
                  <Label>Số giờ</Label>
                  <Input
                    readOnly
                    value={hours.toFixed(2)}
                    className="bg-gray-100"
                  />
                </div>
              </div>
            </div>
          );
        })}

        {totalHours && (
          <div className="p-4 rounded-lg bg-white border border-blue-200">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              <span className="font-medium text-blue-800">Tổng số giờ:</span>
              <span className="text-lg font-bold text-blue-600">
                {totalHours}
              </span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export const OptimizedTimeInput: React.FC<OptimizedTimeInputProps> = ({
  onTimeChange,
  initialMachiningEntries = [],
  initialSetupEntries = [],
  initialShift,
}) => {
  // ✅ FIX: normalize initialShift về ShiftType (tránh TS suy ra string)
  const normalizedInitialShift: ShiftType = toShiftType(initialShift);

  const [machiningIntervals, setMachiningIntervals] = useState<TimeInterval[]>(
    () => convertFromEntries(initialMachiningEntries)
  );

  const [setupIntervals, setSetupIntervals] = useState<TimeInterval[]>(() =>
    convertFromEntries(initialSetupEntries)
  );

  const [machiningHours, setMachiningHours] = useState('');
  const [setupHours, setSetupHours] = useState('');
  const [shift, setShift] = useState<ShiftType>(normalizedInitialShift);

  const hasMountedRef = useRef(false);
  const lastInitialShiftRef = useRef<ShiftType>(normalizedInitialShift);

  // Sync khi parent đổi initialShift (user click button ca)
  useEffect(() => {
    const next = toShiftType(initialShift);
    if (next !== lastInitialShiftRef.current) {
      lastInitialShiftRef.current = next;
      setShift(next);
    }
  }, [initialShift]);

  const addInterval = (
    setter: React.Dispatch<React.SetStateAction<TimeInterval[]>>
  ) => {
    setter((prev) => {
      if (prev.length >= 10) return prev;
      return [...prev, { startTime: '', endTime: '' }];
    });
  };

  const removeInterval = (
    setter: React.Dispatch<React.SetStateAction<TimeInterval[]>>,
    index: number
  ) => {
    setter((prev) => prev.filter((_, i) => i !== index));
  };

  const updateInterval = (
    setter: React.Dispatch<React.SetStateAction<TimeInterval[]>>,
    index: number,
    field: keyof TimeInterval,
    value: string
  ) => {
    setter((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, [field]: value } : item
      )
    );
  };

  useEffect(() => {
    const totalMachining = machiningIntervals.reduce(
      (sum, item) => sum + calculateHours(item),
      0
    );

    const totalSetup = setupIntervals.reduce(
      (sum, item) => sum + calculateHours(item),
      0
    );

    setMachiningHours(totalMachining > 0 ? totalMachining.toFixed(2) : '');
    setSetupHours(totalSetup > 0 ? totalSetup.toFixed(2) : '');

    // ✅ FIX BUG 3: emit shift
    const isFirstMount = !hasMountedRef.current;
    hasMountedRef.current = true;

    let emitShift: ShiftType;

    if (normalizedInitialShift) {
      // Có ca từ OCR/user → KHÔNG auto-detect, giữ nguyên
      emitShift = normalizedInitialShift;
    } else if (isFirstMount) {
      // Lần mount đầu, chưa có ca → auto-detect từ giờ bắt đầu
      let detectedShift: ShiftType = '';
      const firstStart =
        machiningIntervals.find((x) => x.startTime)?.startTime ||
        setupIntervals.find((x) => x.startTime)?.startTime;

      if (firstStart) {
        const hour = Number(firstStart.split(':')[0]);
        detectedShift = hour >= 6 && hour < 18 ? 'ngay' : 'dem';
      }
      setShift(detectedShift);
      emitShift = detectedShift;
    } else {
      // Đã có ca rồi (hoặc user vừa sửa intervals) → giữ shift hiện tại
      emitShift = shift;
    }

    // ✅ FIX: dùng optional chaining (tránh "expected 0 arguments")
    onTimeChange?.(
      totalMachining.toFixed(2),
      totalSetup.toFixed(2),
      emitShift,
      convertToEntries(machiningIntervals),
      convertToEntries(setupIntervals)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machiningIntervals, setupIntervals, normalizedInitialShift]);

  return (
    <div className="space-y-6">
      <TimeSection
        title="Thời gian gá phôi"
        intervals={setupIntervals}
        totalHours={setupHours}
        onAdd={() => addInterval(setSetupIntervals)}
        onRemove={(index) => removeInterval(setSetupIntervals, index)}
        onUpdate={(index, field, value) =>
          updateInterval(setSetupIntervals, index, field, value)
        }
      />

      <TimeSection
        title="Thời gian gia công"
        intervals={machiningIntervals}
        totalHours={machiningHours}
        onAdd={() => addInterval(setMachiningIntervals)}
        onRemove={(index) => removeInterval(setMachiningIntervals, index)}
        onUpdate={(index, field, value) =>
          updateInterval(setMachiningIntervals, index, field, value)
        }
      />

      {shift && (
        <Card className="border-green-200 bg-green-50">
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-green-600" />
              <span className="font-medium text-green-800">Ca làm việc:</span>
              <span className="font-bold text-green-600">
                {shift === 'ngay' ? 'Ca ngày' : 'Ca đêm'}
              </span>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};