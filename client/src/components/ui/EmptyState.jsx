import React, { isValidElement } from 'react';

/**
 * Consistent recovery-oriented empty state container.
 */
export default function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
  className = '',
}) {
  const paddingClass = compact ? 'p-8' : 'p-12';

  const renderedIcon = Icon ? (
    isValidElement(Icon) ? (
      Icon
    ) : (
      <Icon className="h-8 w-8 text-[var(--rf-text-muted)] mx-auto mb-3" aria-hidden="true" />
    )
  ) : null;

  return (
    <div
      className={`${paddingClass} text-center bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-card)] border border-dashed border-[var(--rf-border-strong)] ${className}`.trim()}
    >
      {renderedIcon}
      {title && (
        <h2 className="font-serif text-lg font-semibold text-[var(--rf-ink-primary)]">
          {title}
        </h2>
      )}
      {description && (
        <p className="text-xs text-[var(--rf-text-secondary)] mt-1.5 max-w-md mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}
