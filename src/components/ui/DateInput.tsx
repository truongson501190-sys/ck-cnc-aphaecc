import React, { useState, useEffect, useRef } from 'react';
import { CalendarIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Calendar } from './calendar';
import { Input } from './input';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

interface DateInputProps {
  value: string; // YYYY-MM-DD
  onChange: (value: string) => void;
  [key: string]: any;
}

// YYYY-MM-DD -> Date (giờ LOCAL, tránh lệch ngày do UTC).
function toDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const parts = value.split('-');
  if (parts.length !== 3) return undefined;
  const [y, m, d] = parts.map(Number);
  if (!y || !m || !d) return undefined;
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime())) return undefined;
  // Reject rollover dates (31/02 → 03/03): Date constructor tự rollover, phải check roundtrip.
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return undefined;
  }
  return date;
}

// Date -> YYYY-MM-DD (dùng giờ LOCAL để gửi DB).
function toISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// YYYY-MM-DD -> DD/MM/YYYY để hiển thị.
function toDisplay(value?: string): string {
  if (!value) return '';
  const parts = value.split('-');
  if (parts.length !== 3) return value;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function DateInput({ value, onChange, className, onBlur, ...props }: DateInputProps) {
  const [open, setOpen] = useState(false);
  const [displayValue, setDisplayValue] = useState(() => toDisplay(value));
  const [invalidFlash, setInvalidFlash] = useState(false);
  const invalidRef = useRef(false);

  // Đồng bộ text hiển thị khi giá trị gốc (ISO) thay đổi từ bên ngoài.
  useEffect(() => {
    setDisplayValue(toDisplay(value));
    invalidRef.current = false;
  }, [value]);

  // Cho phép gõ tay trực tiếp: DD/MM/YYYY -> ISO khi đủ 3 phần hợp lệ.
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setDisplayValue(val);

    // Xoá trắng → báo parent là "không có ngày" thay vì giữ im lặng giá trị cũ.
    if (val.trim() === '') {
      invalidRef.current = false;
      onChange('');
      return;
    }

    const parts = val.split('/');
    if (parts.length !== 3) {
      invalidRef.current = true;
      return;
    }

    const day = parts[0].padStart(2, '0');
    const month = parts[1].padStart(2, '0');
    const year = parts[2].padStart(4, '0');

    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (
      !Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d) ||
      m < 1 || m > 12 || d < 1 || d > 31 ||
      y < 1900 || y > 2200
    ) {
      invalidRef.current = true;
      return;
    }
    // Roundtrip check: chặn 31/02, 30/02, 31/04...
    const check = new Date(y, m - 1, d);
    if (
      check.getFullYear() !== y ||
      check.getMonth() !== m - 1 ||
      check.getDate() !== d
    ) {
      invalidRef.current = true;
      return;
    }

    invalidRef.current = false;
    onChange(`${year}-${month}-${day}`);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (invalidRef.current) {
      // Ngày sai khi blur → trả lại giá trị hợp lệ gần nhất và nháy viền đỏ.
      setDisplayValue(toDisplay(value));
      setInvalidFlash(true);
      window.setTimeout(() => setInvalidFlash(false), 800);
      invalidRef.current = false;
    }
    onBlur?.(e);
  };

  // Chọn ngày trên lịch -> cập nhật ISO + đóng Popover.
  const handleSelect = (date?: Date) => {
    if (!date) return;
    const iso = toISO(date);
    setDisplayValue(toDisplay(iso));
    invalidRef.current = false;
    onChange(iso);
    setOpen(false);
  };

  const selectedDate = toDate(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <div className="relative cursor-pointer">
          <Input
            {...props}
            type="text"
            value={displayValue}
            onChange={handleInputChange}
            onBlur={handleBlur}
            placeholder="dd/mm/yyyy"
            className={cn(
              'pr-9',
              invalidFlash && 'border-red-500 ring-1 ring-red-500',
              className
            )}
          />
          <CalendarIcon className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      </PopoverTrigger>
      <PopoverContent
        className="z-[70] w-auto max-w-[calc(100vw-24px)] p-0"
        align="start"
        sideOffset={8}
      >
        <Calendar
          mode="single"
          selected={selectedDate}
          defaultMonth={selectedDate}
          onSelect={handleSelect}
        />
      </PopoverContent>
    </Popover>
  );
}