import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

const SIZE_CLASSES = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-2xl',
};

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Accessible dialog modal with ARIA semantics, Escape handling, backdrop close, and focus management.
 */
export default function Modal({
  open,
  onClose,
  title,
  description,
  footer,
  size = 'md',
  disableClose = false,
  className = '',
  children,
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef(null);
  const previousFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const disableCloseRef = useRef(disableClose);
  disableCloseRef.current = disableClose;

  useEffect(() => {
    if (!open) return undefined;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const panel = panelRef.current;
    if (panel) {
      const focusable = panel.querySelectorAll(FOCUSABLE_SELECTOR);
      const initialTarget = focusable.length > 0 ? focusable[0] : panel;
      if (initialTarget && typeof initialTarget.focus === 'function') {
        initialTarget.focus();
      }
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (!disableCloseRef.current) {
          event.stopPropagation();
          onCloseRef.current?.();
        }
        return;
      }

      if (event.key === 'Tab' && panel) {
        const focusable = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR));
        if (focusable.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      const prevEl = previousFocusRef.current;
      if (prevEl && prevEl.isConnected && typeof prevEl.focus === 'function') {
        prevEl.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#14171A]/40 backdrop-blur-[2px] p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !disableClose) {
          onClose?.();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`bg-[var(--rf-bg-surface)] border border-[var(--rf-border)] rounded-[var(--rf-radius-modal)] shadow-[var(--rf-shadow-modal)] w-full ${sizeClass} p-6 space-y-4 focus:outline-none ${className}`.trim()}
      >
        {(title || !disableClose) && (
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              {title && (
                <h2
                  id={titleId}
                  className="font-serif text-lg font-semibold text-[var(--rf-ink-primary)] leading-snug"
                >
                  {title}
                </h2>
              )}
              {description && (
                <p id={descriptionId} className="text-xs text-[var(--rf-text-secondary)] leading-relaxed">
                  {description}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => !disableClose && onClose?.()}
              disabled={disableClose}
              aria-label="Close dialog"
              className="p-1.5 -mr-1.5 -mt-1 rounded-[var(--rf-radius-control)] text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-subtle)] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <div>{children}</div>

        {footer && (
          <div className="pt-3 border-t border-[var(--rf-border)] flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
