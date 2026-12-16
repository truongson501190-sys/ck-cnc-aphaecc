import { useEffect, useMemo, useRef, useState } from 'react';

import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import {
  CATEGORY_LABELS,
  type MachineCategory,
  type MachineMasterItem,
} from '@/features/production-plan/domain/machineCatalog';

interface MachineComboboxProps {
  id?: string;
  value: string;
  /** Trả về tên máy chuẩn (ten_may) khi chọn/xác nhận; '' khi người dùng xoá trắng ô. */
  onChange: (name: string) => void;
  /** Danh sách máy đã merge (DB + fallback + plans) — biến `machineCatalog`. */
  machines: MachineMasterItem[];
  placeholder?: string;
  required?: boolean;
  className?: string;
  title?: string;
  /** Khóa ô (không cho đổi, không mở danh sách) — vẫn hiển thị giá trị hiện tại. */
  disabled?: boolean;
}

// Thứ tự nhóm = thứ tự hiển thị (giống group của Select cũ).
const CATEGORY_ORDER: MachineCategory[] = ['large', 'small', 'portable', 'other'];

/**
 * Combobox tìm kiếm cho ô Machine: gõ để lọc theo TÊN máy và ALIAS (không phân biệt hoa/thường,
 * khớp chứa chuỗi). Danh sách gợi ý hiển thị theo nhóm máy, cuộn được, click/Enter để chọn.
 *
 * Nguyên tắc an toàn dữ liệu:
 * - CHỈ commit giá trị khi CHỌN item trong danh sách HOẶC gõ đúng tên/alias (exact).
 * - Gõ dở dang rồi bấm ra ngoài → tự phục hồi về giá trị đã lưu (không lưu chuỗi rác).
 * - Giá trị cũ không nằm trong danh mục vẫn hiển thị đúng trong ô.
 */
export function MachineCombobox({
  id,
  value,
  onChange,
  machines,
  placeholder,
  required,
  className,
  title,
  disabled,
}: MachineComboboxProps) {
  const [open, setOpen] = useState(false);
  const [inputText, setInputText] = useState(value);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Giá trị bên ngoài đổi (auto-fill / mở form khác) mà ô không đang mở → đồng bộ hiển thị.
  useEffect(() => {
    if (!open) setInputText(value);
  }, [value, open]);

  const filtered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return machines;
    return machines.filter(
      (m) =>
        m.name.toLowerCase().includes(term) ||
        (m.aliases ?? []).some((alias) => alias.toLowerCase().includes(term))
    );
  }, [machines, searchTerm]);

  // Làm phẳng theo nhóm để thứ tự hiển thị khớp thứ tự điều hướng bàn phím.
  const ordered = useMemo(
    () => CATEGORY_ORDER.flatMap((category) => filtered.filter((m) => m.category === category)),
    [filtered]
  );

  const openList = () => {
    if (disabled) return;
    if (machines.length === 0) return; // danh mục rỗng → hành xử như input thường
    setSearchTerm('');
    setActiveIndex(0);
    setOpen(true);
  };

  const selectOption = (machine: MachineMasterItem) => {
    onChange(machine.name);
    setInputText(machine.name);
    setOpen(false);
  };

  const handleChange = (text: string) => {
    setInputText(text);
    setSearchTerm(text);
    setActiveIndex(0);
    setOpen(machines.length > 0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(ordered.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      const target = ordered[activeIndex];
      if (target) {
        e.preventDefault();
        selectOption(target);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const handleBlur = () => {
    const text = inputText.trim();
    if (!text) {
      if (value) onChange('');
      return;
    }
    const key = text.toLowerCase();
    const exact = machines.find(
      (m) =>
        m.name.trim().toLowerCase() === key ||
        (m.aliases ?? []).some((alias) => alias.trim().toLowerCase() === key)
    );
    if (exact && exact.name !== value) onChange(exact.name);
    // Không khớp exact → để effect (open=false) tự phục hồi inputText về `value`.
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          id={id}
          ref={inputRef}
          value={inputText}
          title={title ?? value}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          autoComplete="off"
          className={className}
          onFocus={openList}
          onClick={openList}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="!w-[var(--radix-popover-trigger-width)] !p-0 z-[9999]"
      >
        {ordered.length === 0 ? (
          <div className="px-3 py-2 text-sm text-muted-foreground">Không tìm thấy máy.</div>
        ) : (
          <ul className="max-h-72 overflow-y-auto py-1">
            {CATEGORY_ORDER.map((category) => {
              const items = ordered.filter((m) => m.category === category);
              if (items.length === 0) return null;
              return (
                <li key={category}>
                  <div className="sticky top-0 bg-slate-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {CATEGORY_LABELS[category]} ({items.length})
                  </div>
                  <ul>
                    {items.map((machine) => {
                      const index = ordered.indexOf(machine);
                      return (
                        <li
                          key={machine.name}
                          // mousedown + preventDefault → chọn trước khi input bị blur.
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectOption(machine);
                          }}
                          onMouseEnter={() => setActiveIndex(index)}
                          className={cn(
                            'cursor-pointer px-3 py-2 text-sm text-popover-foreground',
                            index === activeIndex ? 'bg-accent text-accent-foreground' : ''
                          )}
                        >
                          {machine.name}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
