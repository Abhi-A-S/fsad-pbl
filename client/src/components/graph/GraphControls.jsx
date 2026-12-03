import React from 'react';
import { RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Badge, Button, Input } from '../ui/index.js';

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
      className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] p-4 shadow-[var(--rf-shadow-card)] space-y-5"
    >
      <div className="flex items-center justify-between border-b border-[var(--rf-border)] pb-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--rf-ink-primary)]">
          <SlidersHorizontal className="h-4 w-4 text-[var(--rf-text-muted)]" />
          <span>Graph Controls</span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onResetFilters}
          disabled={disabled}
          className="h-7 px-2 text-xs text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)]"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset</span>
        </Button>
      </div>

      {/* Relationships */}
      <fieldset className="space-y-2">
        <legend className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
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
                className={`flex items-center justify-between rounded-[var(--rf-radius-control)] px-2.5 py-2 text-xs font-medium border transition-colors ${
                  checked
                    ? 'border-[var(--rf-border-strong)] bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)]'
                    : 'border-transparent text-[var(--rf-text-secondary)] hover:bg-[var(--rf-bg-subtle)]'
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
                  className="h-4 w-4 rounded border-[var(--rf-border-strong)] text-[var(--rf-accent)] focus:ring-[var(--rf-accent)]"
                />
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Citation Controls */}
      {hasCites && (
        <div className="space-y-3 border-t border-[var(--rf-border)] pt-4">
          <div className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
            Citation Options
          </div>

          <div className="space-y-1">
            <label
              htmlFor="graph-citation-direction"
              className="block text-xs font-medium text-[var(--rf-text-secondary)]"
            >
              Direction
            </label>
            <Input
              as="select"
              id="graph-citation-direction"
              value={direction}
              disabled={disabled}
              onChange={(e) => onChangeFilters({ ...filters, direction: e.target.value })}
              className="py-1.5 text-xs"
            >
              <option value="both">Both (Incoming &amp; Outgoing)</option>
              <option value="outgoing">Outgoing Citations</option>
              <option value="incoming">Incoming Citations</option>
            </Input>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="graph-citation-depth"
              className="block text-xs font-medium text-[var(--rf-text-secondary)]"
            >
              Traversal Depth ({depth} {depth === 1 ? 'hop' : 'hops'})
            </label>
            <Input
              as="select"
              id="graph-citation-depth"
              value={depth}
              disabled={disabled}
              onChange={(e) =>
                onChangeFilters({ ...filters, depth: Number(e.target.value) })
              }
              className="py-1.5 text-xs"
            >
              <option value={1}>1 hop</option>
              <option value={2}>2 hops</option>
              {maxDepth >= 3 && <option value={3}>3 hops (Citations only)</option>}
            </Input>
          </div>

          <label
            htmlFor="graph-include-external"
            className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--rf-text-secondary)] cursor-pointer pt-1"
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
              className="h-4 w-4 rounded border-[var(--rf-border-strong)] text-[var(--rf-accent)] focus:ring-[var(--rf-accent)]"
            />
          </label>
        </div>
      )}

      {/* Semantic Threshold Control */}
      {hasSemantic && (
        <div className="space-y-2 border-t border-[var(--rf-border)] pt-4">
          <div className="flex items-center justify-between">
            <label
              htmlFor="graph-min-score"
              className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold"
            >
              Semantic Threshold
            </label>
            <Badge
              variant="amber"
              mono
              data-testid="semantic-threshold-value"
              className="tabular-nums"
            >
              {Number(minScore).toFixed(2)}
            </Badge>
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
            className="w-full accent-[var(--rf-amber)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2 rounded"
          />
          <div className="flex justify-between text-[10px] font-mono text-[var(--rf-text-muted)] tabular-nums">
            <span>0.55 (default)</span>
            <span>1.00</span>
          </div>
        </div>
      )}

      {/* Layout Selector */}
      <div className="space-y-2.5 border-t border-[var(--rf-border)] pt-4">
        <label
          htmlFor="graph-layout-select"
          className="block text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold"
        >
          Graph Layout
        </label>
        <Input
          as="select"
          id="graph-layout-select"
          value={layoutName}
          disabled={disabled}
          onChange={(e) => onChangeLayout(e.target.value)}
          className="py-1.5 text-xs"
        >
          {LAYOUT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Input>
        {hasCites && !relations.includes('topic') && !hasSemantic && layoutName !== 'breadthfirst' && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onChangeLayout('breadthfirst')}
            className="w-full text-[11px]"
          >
            Switch to Breadthfirst Hierarchy
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          onClick={onRelayout}
          disabled={disabled}
          className="w-full"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Re-run Layout</span>
        </Button>
      </div>
    </aside>
  );
}
