import React from 'react';
import { RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react';

const RELATION_OPTIONS = [
  { key: 'cites', label: 'Citations' },
  { key: 'topic', label: 'Topics' },
  { key: 'semantic', label: 'Semantic Similarity' },
];

const LAYOUT_OPTIONS = [
  { value: 'cose', label: 'CoSE (Mixed Network — Default)' },
  { value: 'concentric', label: 'Concentric Rings' },
  { value: 'breadthfirst', label: 'Breadthfirst (Citation Hierarchy)' },
];

export default function GraphControls({
  filters,
  layoutName,
  onChangeFilters,
  onChangeLayout,
  onRelayout,
  onResetFilters,
  disabled = false,
}) {
  const {
    relations = ['cites', 'topic', 'semantic'],
    direction = 'both',
    depth = 1,
    includeExternal = true,
    minScore = 0.55,
  } = filters;

  const hasCites = relations.includes('cites');
  const hasSemantic = relations.includes('semantic');
  const citationsOnly = relations.length === 1 && relations[0] === 'cites';
  const maxDepth = citationsOnly ? 3 : 2;

  const handleToggleRelation = (relationKey) => {
    const exists = relations.includes(relationKey);
    if (exists && relations.length <= 1) {
      return;
    }

    const nextRelations = exists
      ? relations.filter((r) => r !== relationKey)
      : [...relations, relationKey];

    // Clamp depth down cleanly if switching away from citations-only depth=3.
    const nextCitationsOnly = nextRelations.length === 1 && nextRelations[0] === 'cites';
    const nextDepth = !nextCitationsOnly && depth > 2 ? 2 : depth;

    onChangeFilters({
      ...filters,
      relations: nextRelations,
      depth: nextDepth,
    });
  };

  return (
    <aside
      aria-label="Graph filters and layout controls"
      className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs space-y-5"
    >
      <div className="flex items-center justify-between border-b border-stone-100 pb-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <SlidersHorizontal className="h-4 w-4 text-stone-500" />
          <span>Graph Controls</span>
        </div>
        <button
          type="button"
          onClick={onResetFilters}
          disabled={disabled}
          className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 hover:text-stone-900 disabled:opacity-50"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset</span>
        </button>
      </div>

      {/* Relationships */}
      <fieldset className="space-y-2">
        <legend className="text-[11px] font-mono uppercase tracking-wider text-stone-500 font-semibold">
          Relationships
        </legend>
        <div className="space-y-1.5 pt-1">
          {RELATION_OPTIONS.map((opt) => {
            const checked = relations.includes(opt.key);
            const isLastSelected = checked && relations.length === 1;
            const inputId = `graph-rel-${opt.key}`;

            return (
              <label
                key={opt.key}
                htmlFor={inputId}
                className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium border transition-colors ${
                  checked
                    ? 'border-stone-300 bg-stone-50 text-stone-900'
                    : 'border-transparent text-stone-600 hover:bg-stone-50'
                } ${isLastSelected ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                title={
                  isLastSelected
                    ? 'At least one relationship type must remain active'
                    : undefined
                }
              >
                <span>{opt.label}</span>
                <input
                  id={inputId}
                  type="checkbox"
                  checked={checked}
                  disabled={disabled || isLastSelected}
                  onChange={() => handleToggleRelation(opt.key)}
                  className="h-3.5 w-3.5 rounded border-stone-300 text-stone-900 focus:ring-stone-500"
                />
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Citation Controls */}
      {hasCites && (
        <div className="space-y-3 border-t border-stone-100 pt-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-stone-500 font-semibold">
            Citation Options
          </div>

          <div className="space-y-1">
            <label htmlFor="graph-citation-direction" className="block text-xs font-medium text-stone-700">
              Direction
            </label>
            <select
              id="graph-citation-direction"
              value={direction}
              disabled={disabled}
              onChange={(e) => onChangeFilters({ ...filters, direction: e.target.value })}
              className="w-full rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
            >
              <option value="both">Both (Incoming & Outgoing)</option>
              <option value="outgoing">Outgoing Citations</option>
              <option value="incoming">Incoming Citations</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="graph-citation-depth" className="block text-xs font-medium text-stone-700">
              Traversal Depth ({depth} {depth === 1 ? 'hop' : 'hops'})
            </label>
            <select
              id="graph-citation-depth"
              value={depth}
              disabled={disabled}
              onChange={(e) =>
                onChangeFilters({ ...filters, depth: Number(e.target.value) })
              }
              className="w-full rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
            >
              <option value={1}>1 hop</option>
              <option value={2}>2 hops</option>
              {maxDepth >= 3 && <option value={3}>3 hops (Citations only)</option>}
            </select>
          </div>

          <label
            htmlFor="graph-include-external"
            className="flex items-center justify-between gap-2 text-xs font-medium text-stone-700 cursor-pointer pt-1"
          >
            <span>Include external citations</span>
            <input
              id="graph-include-external"
              type="checkbox"
              checked={Boolean(includeExternal)}
              disabled={disabled}
              onChange={(e) =>
                onChangeFilters({ ...filters, includeExternal: e.target.checked })
              }
              className="h-3.5 w-3.5 rounded border-stone-300 text-stone-900 focus:ring-stone-500"
            />
          </label>
        </div>
      )}

      {/* Semantic Threshold Control */}
      {hasSemantic && (
        <div className="space-y-2 border-t border-stone-100 pt-4">
          <div className="flex items-center justify-between">
            <label
              htmlFor="graph-min-score"
              className="text-[11px] font-mono uppercase tracking-wider text-stone-500 font-semibold"
            >
              Semantic Threshold
            </label>
            <span
              data-testid="semantic-threshold-value"
              className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 border border-amber-200"
            >
              {Number(minScore).toFixed(2)}
            </span>
          </div>
          <input
            id="graph-min-score"
            type="range"
            min="0.55"
            max="1"
            step="0.05"
            value={minScore}
            disabled={disabled}
            onChange={(e) =>
              onChangeFilters({ ...filters, minScore: Number(e.target.value) })
            }
            className="w-full accent-amber-600 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-stone-400">
            <span>0.55 (default)</span>
            <span>1.00</span>
          </div>
        </div>
      )}

      {/* Layout Selector */}
      <div className="space-y-2 border-t border-stone-100 pt-4">
        <label
          htmlFor="graph-layout-select"
          className="block text-[11px] font-mono uppercase tracking-wider text-stone-500 font-semibold"
        >
          Graph Layout
        </label>
        <select
          id="graph-layout-select"
          value={layoutName}
          disabled={disabled}
          onChange={(e) => onChangeLayout(e.target.value)}
          className="w-full rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
        >
          {LAYOUT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {hasCites && !relations.includes('topic') && !hasSemantic && layoutName !== 'breadthfirst' && (
          <button
            type="button"
            onClick={() => onChangeLayout('breadthfirst')}
            className="w-full rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100 transition-colors"
          >
            Switch to Breadthfirst Hierarchy
          </button>
        )}
        <button
          type="button"
          onClick={onRelayout}
          disabled={disabled}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 hover:text-stone-900 transition-colors disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Re-run Layout</span>
        </button>
      </div>
    </aside>
  );
}
