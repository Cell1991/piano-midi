import React, { useCallback, useEffect, useRef, useState } from 'react';
import { List, X } from '@phosphor-icons/react';

export interface ResponsiveSidebarDrawerProps {
  /** Accessible dialog label and mobile drawer title */
  title: string;
  /** Compact toggle button label shown on <lg viewports */
  triggerLabel: string;
  /** Optional current selection hint shown beside the toggle on <lg viewports */
  activeSummary?: string;
  /** Desktop inline sidebar width class (defaults to w-[268px]) */
  desktopWidthClass?: string;
  /** Sidebar content; receives a `close` callback to auto-close the mobile drawer on item selection */
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}

/**
 * Responsive conservatory sidebar:
 * - On `lg:` (>= 1024px): renders inline `<aside>` at the configured width.
 * - Below `lg` (< 1024px): hides the fixed sidebar behind a compact top bar toggle button
 *   that opens a slide-over drawer with backdrop click, `Esc` dismissal, and auto-close on selection.
 */
export const ResponsiveSidebarDrawer: React.FC<ResponsiveSidebarDrawerProps> = ({
  title,
  triggerLabel,
  activeSummary,
  desktopWidthClass = 'w-[268px]',
  children,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const closeDrawer = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const renderContent = (close: () => void) =>
    typeof children === 'function' ? children(close) : children;

  const noop = useCallback(() => {}, []);

  return (
    <>
      {/* Compact <lg Top Bar Toggle */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.07] bg-[#F3F2EE] px-4 py-2 lg:hidden">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="inline-flex h-8 items-center gap-2 rounded-full bg-white px-3.5 text-[12.5px] font-medium text-[#161614] shadow-[0_1px_2px_rgba(22,22,20,0.07)] ring-1 ring-inset ring-black/[0.08] outline-none transition hover:bg-[#FAF9F6] focus-visible:ring-2 focus-visible:ring-[#9A5B13]/45"
        >
          <List size={15} weight="bold" className="text-[#9A5B13]" />
          <span>{triggerLabel}</span>
        </button>
        {activeSummary && (
          <span className="min-w-0 truncate text-[12.5px] font-medium text-[#5A5853]">
            {activeSummary}
          </span>
        )}
      </div>

      {/* Desktop Inline Sidebar (>= lg) */}
      <aside
        className={`hidden ${desktopWidthClass} shrink-0 flex-col border-r border-black/[0.07] bg-[#F3F2EE] lg:flex`}
      >
        {renderContent(noop)}
      </aside>

      {/* Mobile / Compact Slide-Over Drawer (< lg) */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="fixed inset-0 bg-[#161614]/35 backdrop-blur-[2px]"
            aria-hidden="true"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="fixed inset-y-0 left-0 z-40 flex w-[292px] max-w-[85vw] flex-col border-r border-black/[0.09] bg-[#F3F2EE] shadow-[0_24px_64px_rgba(22,22,20,0.28)]"
          >
            <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-black/[0.08] bg-white/75 px-4">
              <span className="text-[13px] font-semibold text-[#161614]">{title}</span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                aria-label={`Close ${title}`}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#5A5853] outline-none transition hover:bg-black/[0.06] hover:text-[#161614] focus-visible:ring-2 focus-visible:ring-[#9A5B13]/45"
              >
                <X size={15} weight="bold" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {renderContent(closeDrawer)}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
