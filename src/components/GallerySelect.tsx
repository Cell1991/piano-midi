import React, { useEffect, useId, useRef, useState } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';

export interface GallerySelectOption {
  value: string;
  label: string;
  sub?: string;
  disabled?: boolean;
}

interface GallerySelectProps {
  value: string;
  options: GallerySelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  variant?: 'default' | 'compact' | 'pill';
  className?: string;
  menuClassName?: string;
  ariaLabel?: string;
}

/**
 * Custom Warm-Conservatory Dropdown replacing harsh native OS <select> popups.
 * Features soft alabaster surfaces, smooth spring reveal, active amber indicator,
 * auto-flipping menu placement, and full Escape / click-outside dismissal.
 */
export const GallerySelect: React.FC<GallerySelectProps> = React.memo(
  ({
    value,
    options,
    onChange,
    placeholder = 'Select...',
    disabled = false,
    variant = 'default',
    className = '',
    menuClassName = '',
    ariaLabel,
  }) => {
    const [open, setOpen] = useState(false);
    const [openUp, setOpenUp] = useState(false);
    const [activeIndex, setActiveIndex] = useState<number>(-1);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const focusOnOpenRef = useRef(false);
    const listId = useId();

    const selected = options.find((o) => o.value === value);

    const findEnabledIndex = (start: number, step: 1 | -1): number => {
      if (options.length === 0) return -1;
      for (let i = 0; i < options.length; i++) {
        const idx = (start + step * i + options.length) % options.length;
        if (!options[idx]?.disabled) return idx;
      }
      return -1;
    };

    const findFirstEnabledIndex = (): number => findEnabledIndex(0, 1);
    const findLastEnabledIndex = (): number => findEnabledIndex(options.length - 1, -1);

    const getInitialActiveIndex = (preferLast = false): number => {
      const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
      if (selectedIdx >= 0) return selectedIdx;
      return preferLast ? findLastEnabledIndex() : findFirstEnabledIndex();
    };

    const closeMenu = (restoreFocus = false) => {
      setOpen(false);
      setActiveIndex(-1);
      if (restoreFocus) {
        triggerRef.current?.focus();
      }
    };

    const openMenu = (initialIdx?: number, focusOption = false) => {
      if (disabled) return;
      if (triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        setOpenUp(spaceBelow < 240 && rect.top > spaceBelow);
      }
      const nextIdx = initialIdx !== undefined ? initialIdx : getInitialActiveIndex();
      focusOnOpenRef.current = focusOption;
      setActiveIndex(nextIdx);
      setOpen(true);
    };

    useEffect(() => {
      if (!open) return;
      const onPointerDown = (e: MouseEvent) => {
        if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
          closeMenu(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMenu(true);
        }
      };
      document.addEventListener('mousedown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('mousedown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [open]);

    useEffect(() => {
      if (!open || activeIndex < 0) return;
      const el = optionRefs.current[activeIndex];
      if (!el) return;
      el.scrollIntoView({ block: 'nearest' });
      if (focusOnOpenRef.current) {
        el.focus();
      }
    }, [open, activeIndex]);

    const toggleOpen = () => {
      if (disabled) return;
      if (open) {
        closeMenu(false);
      } else {
        openMenu(undefined, false);
      }
    };

    const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!open) {
          openMenu(getInitialActiveIndex(false), true);
        } else {
          focusOnOpenRef.current = true;
          setActiveIndex((prev) => findEnabledIndex(prev < 0 ? 0 : prev + 1, 1));
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!open) {
          openMenu(getInitialActiveIndex(true), true);
        } else {
          focusOnOpenRef.current = true;
          setActiveIndex((prev) =>
            findEnabledIndex(prev < 0 ? options.length - 1 : prev - 1, -1)
          );
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (!open) {
          openMenu(findFirstEnabledIndex(), true);
        } else {
          focusOnOpenRef.current = true;
          setActiveIndex(findFirstEnabledIndex());
        }
      } else if (e.key === 'End') {
        e.preventDefault();
        if (!open) {
          openMenu(findLastEnabledIndex(), true);
        } else {
          focusOnOpenRef.current = true;
          setActiveIndex(findLastEnabledIndex());
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (open) {
          closeMenu(true);
        } else {
          openMenu(getInitialActiveIndex(false), true);
        }
      }
    };

    const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusOnOpenRef.current = true;
        setActiveIndex((prev) => findEnabledIndex(prev < 0 ? 0 : prev + 1, 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        focusOnOpenRef.current = true;
        setActiveIndex((prev) =>
          findEnabledIndex(prev < 0 ? options.length - 1 : prev - 1, -1)
        );
      } else if (e.key === 'Home') {
        e.preventDefault();
        focusOnOpenRef.current = true;
        setActiveIndex(findFirstEnabledIndex());
      } else if (e.key === 'End') {
        e.preventDefault();
        focusOnOpenRef.current = true;
        setActiveIndex(findLastEnabledIndex());
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const opt = activeIndex >= 0 ? options[activeIndex] : undefined;
        if (opt && !opt.disabled) {
          onChange(opt.value);
          closeMenu(true);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    };

    const triggerStyles =
      variant === 'pill'
        ? 'h-8 rounded-full bg-[#F3F2EE] px-3.5 text-[12px] font-medium ring-black/[0.08] hover:bg-[#ECEAE4]'
        : variant === 'compact'
          ? 'rounded-lg bg-[#FAF9F6] px-2.5 py-1.5 text-[12px] font-medium ring-black/[0.09] hover:bg-white'
          : 'rounded-xl bg-[#FAF9F6] px-3.5 py-2.5 text-[13px] font-medium ring-black/[0.10] hover:bg-white';

    return (
      <div ref={rootRef} className={`relative ${className}`}>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={toggleOpen}
          onKeyDown={handleTriggerKeyDown}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={
            open && activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined
          }
          aria-label={ariaLabel}
          className={`flex w-full items-center justify-between gap-2 text-left text-[#161614] ring-1 ring-inset outline-none transition focus-visible:ring-2 focus-visible:ring-[#9A5B13]/45 disabled:cursor-not-allowed disabled:opacity-50 ${triggerStyles} ${
            open ? 'bg-white ring-[#9A5B13]/45 shadow-[0_2px_8px_rgba(22,22,20,0.06)]' : ''
          }`}
        >
          <span className="min-w-0 flex-1 truncate">
            {selected ? selected.label : placeholder}
          </span>
          <CaretDown
            size={13}
            weight="bold"
            className={`shrink-0 text-[#787670] transition-transform duration-150 ${
              open ? 'rotate-180 text-[#9A5B13]' : ''
            }`}
          />
        </button>

        {open && (
          <div
            id={listId}
            role="listbox"
            onKeyDown={handleListKeyDown}
            className={`gallery-scroll animate-slide-down absolute z-50 max-h-64 min-w-full w-max max-w-[min(440px,90vw)] overflow-y-auto rounded-xl bg-white/98 p-1.5 shadow-[0_16px_40px_-8px_rgba(22,22,20,0.22),0_0_0_1px_rgba(22,22,20,0.08)] backdrop-blur-xl ${
              openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
            } ${menuClassName}`}
          >
            {options.length === 0 ? (
              <div className="px-3 py-2 text-[12px] text-[#787670]">No options available</div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt.value}
                    id={`${listId}-opt-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    tabIndex={isActive ? 0 : -1}
                    onMouseEnter={() => {
                      if (!opt.disabled) {
                        focusOnOpenRef.current = false;
                        setActiveIndex(idx);
                      }
                    }}
                    onClick={() => {
                      onChange(opt.value);
                      closeMenu(true);
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-[#9A5B13]/45 disabled:opacity-40 ${
                      isSelected
                        ? 'bg-[#F7F6F2] text-[#161614] shadow-[inset_2.5px_0_0_0_#9A5B13]'
                        : isActive
                          ? 'bg-[#FAF9F6] text-[#161614]'
                          : 'text-[#3B3A36] hover:bg-[#FAF9F6] hover:text-[#161614]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium leading-snug">
                        {opt.label}
                      </div>
                      {opt.sub && (
                        <div className="truncate text-[11px] text-[#787670]">{opt.sub}</div>
                      )}
                    </div>
                    {isSelected && (
                      <Check size={13} weight="bold" className="shrink-0 text-[#9A5B13]" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  }
);
GallerySelect.displayName = 'GallerySelect';
