import React, { forwardRef } from 'react';

const BASE_CLASSES =
  'w-full px-3 py-2 text-sm bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)] placeholder:text-[var(--rf-text-muted)] border rounded-[var(--rf-radius-control)] transition-colors duration-150 focus:bg-[var(--rf-bg-surface)] focus-visible:outline-2 focus-visible:outline-offset-0 disabled:opacity-60 disabled:cursor-not-allowed';

const STATE_CLASSES = {
  default:
    'border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] focus:border-[var(--rf-accent)] focus-visible:outline-[var(--rf-accent)]',
  error:
    'border-[var(--rf-danger)] bg-[var(--rf-danger-soft)]/30 focus:border-[var(--rf-danger)] focus-visible:outline-[var(--rf-danger)]',
};

/**
 * Standardized text input (and optional multiline textarea) with archival tokens and error/mono modes.
 */
const Input = forwardRef(function Input(
  {
    as = 'input',
    error = false,
    mono = false,
    endAdornment = null,
    className = '',
    ...rest
  },
  ref
) {
  const Component = as === 'textarea' ? 'textarea' : as === 'select' ? 'select' : 'input';
  const stateClass = error ? STATE_CLASSES.error : STATE_CLASSES.default;
  const fontClass = mono ? 'font-mono' : 'font-sans';
  const adornmentPadding = endAdornment ? 'pr-10' : '';

  const control = (
    <Component
      ref={ref}
      aria-invalid={error ? true : undefined}
      className={`${BASE_CLASSES} ${stateClass} ${fontClass} ${adornmentPadding} ${className}`.trim()}
      {...rest}
    />
  );

  if (!endAdornment) {
    return control;
  }

  return (
    <div className="relative">
      {control}
      {endAdornment}
    </div>
  );
});

export default Input;
