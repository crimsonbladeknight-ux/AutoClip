import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  group?: string;
  hint?: string;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'default' | 'subtle';
  leadingIcon?: ReactNode;
  className?: string;
  menuAlign?: 'left' | 'right';
  menuMinWidth?: number;
  stopPropagation?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<SelectProps['size']>, string> = {
  xs: 'h-7 px-2 text-[11px] font-semibold rounded-md gap-1.5',
  sm: 'h-8 px-2.5 text-[12px] font-medium rounded-lg gap-2',
  md: 'h-9 px-3 text-[12.5px] font-medium rounded-lg gap-2',
};

export function Select({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  title,
  disabled = false,
  size = 'sm',
  variant = 'default',
  leadingIcon,
  className = '',
  menuAlign = 'left',
  menuMinWidth,
  stopPropagation = false,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxHeight: number;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  // Group options preserving declaration order
  const grouped = useMemo(() => {
    const groups: Array<{ group?: string; items: Array<{ opt: SelectOption; idx: number }> }> = [];
    const seen = new Map<string | undefined, number>();
    options.forEach((opt, idx) => {
      const existingIdx = seen.get(opt.group);
      if (existingIdx !== undefined) {
        groups[existingIdx].items.push({ opt, idx });
      } else {
        seen.set(opt.group, groups.length);
        groups.push({ group: opt.group, items: [{ opt, idx }] });
      }
    });
    return groups;
  }, [options]);

  // Compute portal menu position relative to viewport
  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const minW = Math.max(rect.width, menuMinWidth ?? 180);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.min(280, Math.max(120, openUpward ? spaceAbove : spaceBelow));

    let left = menuAlign === 'right' ? rect.right - minW : rect.left;
    if (left + minW > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - minW - 8);
    }
    if (left < 8) left = 8;

    const top = openUpward
      ? Math.max(8, rect.top - Math.min(maxHeight, options.length * 36 + 24) - 6)
      : rect.bottom + 6;

    setMenuPos({ top, left, minWidth: minW, maxHeight });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const currentIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(currentIdx >= 0 ? currentIdx : options.findIndex((o) => !o.disabled));

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, options, value]);

  const moveActive = (delta: number) => {
    if (options.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < options.length; step++) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const commit = (opt: SelectOption) => {
    if (opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveActive(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveActive(-1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (activeIndex >= 0 && options[activeIndex]) {
        commit(options[activeIndex]);
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'Tab' && open) {
      setOpen(false);
    }
  };

  const variantClasses =
    variant === 'subtle'
      ? 'border-[#E5E7EB] bg-[#F9FAFB] text-[#111827] hover:border-[#D1D5DB] hover:bg-[#F3F4F6]'
      : 'border-[#E5E7EB] bg-white text-[#111827] shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-[#D1D5DB] hover:bg-[#FAFAFB]';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        title={title ?? selectedOption?.label}
        disabled={disabled}
        onClick={(e) => {
          if (stopPropagation) e.stopPropagation();
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
        className={`inline-flex items-center justify-between border transition-colors focus-visible:border-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-50 ${
          SIZE_CLASSES[size]
        } ${variantClasses} ${
          open ? 'border-indigo-500 ring-2 ring-indigo-500/15' : ''
        } ${className}`}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {leadingIcon && <span className="shrink-0">{leadingIcon}</span>}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#6B7280] transition-transform duration-150 ${
            open ? 'rotate-180 text-indigo-600' : ''
          }`}
        />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
            }}
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              minWidth: menuPos.minWidth,
              maxWidth: 'min(360px, calc(100vw - 16px))',
              maxHeight: menuPos.maxHeight,
            }}
            className="z-50 overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white p-1.5 shadow-[0_12px_28px_-6px_rgba(16,24,40,0.12),0_4px_10px_-2px_rgba(16,24,40,0.05)]"
          >
            {options.length === 0 ? (
              <div className="px-2.5 py-2 text-[12px] text-[#6B7280]">
                No options
              </div>
            ) : (
              grouped.map((section, sectionIdx) => (
                <div
                  key={section.group ?? `g-${sectionIdx}`}
                  className={sectionIdx > 0 ? 'mt-1 border-t border-[#F3F4F6] pt-1' : ''}
                >
                  {section.group && (
                    <div className="px-2.5 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                      {section.group}
                    </div>
                  )}
                  {section.items.map(({ opt, idx }) => {
                    const isSelected = opt.value === value;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={(e) => {
                          if (stopPropagation) e.stopPropagation();
                          commit(opt);
                        }}
                        className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          isSelected
                            ? 'bg-indigo-50/90 font-semibold text-indigo-700'
                            : isActive
                              ? 'bg-[#F3F4F6] font-medium text-[#111827]'
                              : 'font-medium text-[#374151] hover:bg-[#F9FAFB]'
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          {opt.label}
                          {opt.hint && (
                            <span className="ml-1.5 text-[11px] font-normal text-[#6B7280]">
                              {opt.hint}
                            </span>
                          )}
                        </span>
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
