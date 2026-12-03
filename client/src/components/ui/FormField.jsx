import React, { cloneElement, isValidElement, useId } from 'react';

/**
 * Accessible field wrapper linking sentence-case labels, hints, and validation errors to controls.
 */
export default function FormField({
  id: providedId,
  label,
  required = false,
  hint,
  error,
  className = '',
  children,
}) {
  const generatedId = useId();
  const fieldId = providedId || generatedId;
  const hintId = hint ? `${fieldId}-hint` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;

  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const control = isValidElement(children)
    ? cloneElement(children, {
        id: children.props.id || fieldId,
        'aria-invalid': error ? true : children.props['aria-invalid'],
        'aria-describedby':
          [children.props['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined,
        ...(children.type?.displayName || typeof children.type === 'object' ? { error: Boolean(error) || children.props.error } : {}),
      })
    : children;

  const resolvedControlId = isValidElement(control) ? control.props.id || fieldId : fieldId;

  return (
    <div className={`space-y-1.5 ${className}`.trim()}>
      {label && (
        <label
          htmlFor={resolvedControlId}
          className="block text-[13px] font-medium text-[var(--rf-text-secondary)]"
        >
          <span>{label}</span>
          {required && (
            <span className="text-[var(--rf-danger)] ml-0.5" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}

      {control}

      {hint && !error && (
        <p id={hintId} className="text-xs text-[var(--rf-text-muted)] leading-relaxed">
          {hint}
        </p>
      )}

      {error && (
        <p id={errorId} role="alert" className="text-xs text-[var(--rf-danger)] leading-relaxed">
          {error}
        </p>
      )}
    </div>
  );
}
