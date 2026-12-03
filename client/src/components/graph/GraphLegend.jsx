import React from 'react';

export default function GraphLegend() {
  return (
    <section
      aria-label="Knowledge graph visual legend"
      className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] px-4 py-3 shadow-[var(--rf-shadow-card)]"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[var(--rf-text-secondary)]">
        <span className="font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
          Legend
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-3 w-3 rounded-full bg-[var(--rf-ink-primary)] border-2 border-[var(--rf-amber)] inline-block"
            aria-hidden="true"
          />
          <span>Center paper</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-3 w-3 rounded-full bg-[var(--rf-bg-surface)] border-2 border-[var(--rf-ink-hover)] inline-block"
            aria-hidden="true"
          />
          <span>Library paper</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-3.5 rounded-xs bg-[var(--rf-bg-subtle)] border border-dashed border-[var(--rf-text-muted)] inline-block"
            aria-hidden="true"
          />
          <span>External paper</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-3 w-3 rounded-xs bg-teal-600 inline-block"
            aria-hidden="true"
          />
          <span>Topic</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0.5 w-4 bg-[var(--rf-ink-hover)] inline-block"
            aria-hidden="true"
          />
          <span>Citation</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="w-4 border-t-2 border-dotted border-teal-600 inline-block"
            aria-hidden="true"
          />
          <span>Topic link</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-1 w-4 rounded-full bg-[var(--rf-amber)] inline-block"
            aria-hidden="true"
          />
          <span>Semantic similarity</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-3 w-3 rounded-full bg-[var(--rf-bg-surface)] border-2 border-[var(--rf-accent)] inline-block"
            aria-hidden="true"
          />
          <span>Selected</span>
        </span>
      </div>
    </section>
  );
}
