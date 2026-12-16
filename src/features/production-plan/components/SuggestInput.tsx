import { useMemo, useRef, useState } from 'react';

import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface SuggestOption {
  label: string; // chữ hiển thị trong danh sách gợi ý
  value: string; // giá trị điền vào ô khi chọn
}

interface SuggestInputProps {
  id?: string;
  value: string;
  /** fromList = true khi giá trị đến từ việc CHỌN item trong danh sách gợi ý (khác gõ tay). */
  onValueChange: (value: string, fromList?: boolean) => void;
  options: SuggestOption[];
  placeholder?: string;
  required?: boolean;
  className?: string;
  title?: string;
  /** Số gợi ý tối đa hiển thị cùng lúc (mặc định 50). */
  maxItems?: number;
}

/**
 * Ô nhập có gợi ý (searchable input): vừa GÕ TAY tự do, vừa CHỌN từ danh sách lọc theo text.
 * - Khác `<Select>`: KHÔNG khoá giá trị, cho phép nhập chuỗi ngoài danh sách.
 * - Giữ style giống `Input` hiện tại; danh sách gợi ý mở khi focus/gõ.
 * - Điều hướng bằng ArrowUp/ArrowDown, chọn bằng Enter; click chọn bằng chuột.
 */
export function SuggestInput({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  required,
  className,
  title,
  maxItems = 50,
}: SuggestInputProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [anchorWidth, setAnchorWidth] = useState<number | undefined>(undefined);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const source = term
      ? options.filter(
          (opt) =>
            opt.label.toLowerCase().includes(term) ||
            opt.value.toLowerCase().includes(term)
        )
      : options;
    return source.slice(0, maxItems);
  }, [options, query, maxItems]);

  const openList = () => {
    if (options.length === 0) return; // danh sách rỗng → hành xử như input thường
    // Đo bề rộng input để popover canh đúng (PopoverAnchor không set sẵn CSS var trigger-width).
    setAnchorWidth(inputRef.current?.offsetWidth);
    setQuery('');
    setActiveIndex(0);
    setOpen(true);
  };

  const selectOption = (option: SuggestOption) => {
    onValueChange(option.value, true);
    setOpen(false);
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
      setActiveIndex((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      const target = filtered[activeIndex];
      if (target) {
        e.preventDefault();
        selectOption(target);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          id={id}
          value={value}
          title={title}
          placeholder={placeholder}
          required={required}
          autoComplete="off"
          className={className}
          onFocus={openList}
          onClick={openList}
          onChange={(e) => {
            const next = e.target.value;
            onValueChange(next);
            setQuery(next);
            setActiveIndex(0);
            setOpen(options.length > 0);
          }}
          onKeyDown={handleKeyDown}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="!w-[var(--radix-popover-trigger-width)] !p-0 z-[9999]"
      >
        {filtered.length === 0 ? (
          <div className="px-3 py-2 text-sm text-muted-foreground">Không tìm thấy.</div>
        ) : (
          <ul className="max-h-60 overflow-y-auto py-1">
            {filtered.map((option, index) => (
              <li
                key={option.value}
                // Dùng mousedown + preventDefault để chọn trước khi input bị blur.
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectOption(option);
                }}
                onMouseEnter={() => setActiveIndex(index)}
                className={cn(
                  'cursor-pointer px-3 py-2 text-sm text-popover-foreground',
                  index === activeIndex ? 'bg-accent text-accent-foreground' : ''
                )}
              >
                {option.label}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
