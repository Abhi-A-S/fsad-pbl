import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

/**
 * Consistent editorial page header without uppercase eyebrow kickers.
 */
export default function PageHeader({
  title,
  description,
  backLink,
  actions,
  className = '',
}) {
  return (
    <header
      className={`flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[var(--rf-border)] pb-5 ${className}`.trim()}
    >
      <div className="space-y-1.5 min-w-0">
        {backLink && (
          <div>
            <Link
              to={backLink.to}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)] transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{backLink.label}</span>
            </Link>
          </div>
        )}

        <h1 className="font-serif text-2xl md:text-3xl font-semibold tracking-tight text-[var(--rf-ink-primary)] leading-tight">
          {title}
        </h1>

        {description && (
          <p className="text-sm text-[var(--rf-text-secondary)] max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </header>
  );
}
