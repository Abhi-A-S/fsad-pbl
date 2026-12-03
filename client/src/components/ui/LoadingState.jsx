import React from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Accessible loading feedback state without infrastructure jargon.
 */
export default function LoadingState({
  label = 'Loading...',
  detail,
  compact = false,
  className = '',
}) {
  if (compact) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`inline-flex items-center gap-2 text-xs text-[var(--rf-text-secondary)] ${className}`.trim()}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--rf-text-muted)]" aria-hidden="true" />
        <span>{label}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`p-12 text-center bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] ${className}`.trim()}
    >
      <Loader2
        className="h-6 w-6 animate-spin text-[var(--rf-text-muted)] mx-auto mb-3"
        aria-hidden="true"
      />
      <p className="text-sm font-medium text-[var(--rf-ink-primary)]">{label}</p>
      {detail && <p className="text-xs text-[var(--rf-text-muted)] mt-1">{detail}</p>}
    </div>
  );
}
