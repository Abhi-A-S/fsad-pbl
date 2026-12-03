import React from 'react';

const VARIANT_CLASSES = {
  neutral: 'bg-[var(--rf-bg-subtle)] text-[var(--rf-text-secondary)] border-[var(--rf-border)]',
  accent: 'bg-[var(--rf-accent-soft)] text-[var(--rf-accent-deep)] border-[#BFDBFE]',
  amber: 'bg-[var(--rf-amber-soft)] text-[var(--rf-amber-text)] border-[var(--rf-amber-border)]',
  success: 'bg-[var(--rf-success-soft)] text-[var(--rf-success)] border-[var(--rf-success-border)]',
  danger: 'bg-[var(--rf-danger-soft)] text-[var(--rf-danger)] border-[var(--rf-danger-border)]',
};

/**
 * Compact status/identifier badge with WCAG-verified contrast pairings.
 */
export default function Badge({
  variant = 'neutral',
  pill = false,
  mono = false,
  className = '',
  children,
  ...rest
}) {
  const variantClass = VARIANT_CLASSES[variant] || VARIANT_CLASSES.neutral;
  const radiusClass = pill ? 'rounded-full' : 'rounded-[var(--rf-radius-control)]';
  const fontClass = mono ? 'font-mono' : 'font-sans';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium border leading-tight ${variantClass} ${radiusClass} ${fontClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </span>
  );
}
