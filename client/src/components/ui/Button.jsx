import React, { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';

const VARIANT_CLASSES = {
  primary:
    'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] border border-transparent hover:bg-[var(--rf-ink-hover)]',
  secondary:
    'bg-[var(--rf-bg-surface)] text-[var(--rf-ink-primary)] border border-[var(--rf-border)] hover:bg-[var(--rf-bg-subtle)] hover:border-[var(--rf-border-strong)]',
  ghost:
    'bg-transparent text-[var(--rf-text-secondary)] border border-transparent hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)]',
  danger:
    'bg-[var(--rf-danger)] text-[var(--rf-bg-surface)] border border-transparent hover:bg-[#991B1B]',
};

const SIZE_CLASSES = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-xs gap-2',
  lg: 'h-10 px-4 text-sm gap-2',
};

/**
 * Standardized accessible action button following Archival Folio tokens.
 */
const Button = forwardRef(function Button(
  {
    variant = 'primary',
    size = 'md',
    type = 'button',
    loading = false,
    disabled = false,
    className = '',
    children,
    ...rest
  },
  ref
) {
  const isDisabled = disabled || loading;
  const variantClass = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center font-medium rounded-[var(--rf-radius-control)] transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${variantClass} ${sizeClass} ${className}`.trim()}
      {...rest}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />}
      {children}
    </button>
  );
});

export default Button;
