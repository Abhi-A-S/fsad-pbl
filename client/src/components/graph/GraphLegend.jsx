import React from 'react';

export default function GraphLegend() {
  return (
    <section
      aria-label="Knowledge graph visual legend"
      className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-stone-600">
        <span className="font-mono uppercase tracking-wider text-stone-400 font-semibold">
          Legend
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-stone-900 border-2 border-amber-500 inline-block" />
          <span>Center paper</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-white border-2 border-stone-700 inline-block" />
          <span>Library paper</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-3.5 rounded-xs bg-stone-100 border border-dashed border-stone-500 inline-block" />
          <span>External paper</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-xs bg-teal-600 inline-block" />
          <span>Topic</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-stone-700 inline-block" />
          <span>Citation</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dotted border-teal-600 inline-block" />
          <span>Topic link</span>
        </span>

        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full bg-amber-600 inline-block" />
          <span>Semantic similarity</span>
        </span>
      </div>
    </section>
  );
}
