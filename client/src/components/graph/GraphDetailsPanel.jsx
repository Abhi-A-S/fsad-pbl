import React from 'react';
import { Link } from 'react-router-dom';
import {
  Compass,
  ExternalLink,
  FileText,
  GitBranch,
  Info,
  Tags,
  X,
} from 'lucide-react';
import { EDGE_TYPES, NODE_TYPES } from '../../utils/graphTransformers.js';
import { Badge, Button } from '../ui/index.js';

function formatRelationBadge(relation) {
  if (relation === 'cites') return 'Citation';
  if (relation === 'topic') return 'Topic';
  if (relation === 'semantic') return 'Semantic';
  return relation;
}

export default function GraphDetailsPanel({
  selectedElement,
  onExplorePaper,
  onClearSelection,
}) {
  if (!selectedElement?.data) {
    return (
      <section
        aria-label="Graph node details inspector"
        className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] p-4 shadow-[var(--rf-shadow-card)]"
      >
        <div className="flex items-start gap-2.5 text-[var(--rf-text-secondary)]">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--rf-text-muted)]" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[var(--rf-ink-primary)]">Inspector</h2>
            <p className="text-xs leading-relaxed text-[var(--rf-text-secondary)]">
              Tap or click any paper, external reference, topic, or connection on the canvas—or choose one from the accessible node index—to inspect its details and navigate connections.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const isEdge = selectedElement.group === 'edges';
  const data = selectedElement.data;
  const raw = data.raw || {};
  const payload = raw.data || {};

  if (isEdge) {
    const edgeTitle =
      data.edgeType === EDGE_TYPES.CITES
        ? 'Citation Relationship'
        : data.edgeType === EDGE_TYPES.TOPIC_MEMBERSHIP
          ? 'Topic Membership'
          : 'Semantic Similarity';

    return (
      <section
        aria-label="Graph edge details inspector"
        className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] p-4 shadow-[var(--rf-shadow-card)] space-y-3"
      >
        <div className="flex items-start justify-between gap-2 border-b border-[var(--rf-border)] pb-3">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-[var(--rf-amber)]" />
            <h2 className="text-sm font-semibold text-[var(--rf-ink-primary)]">{edgeTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selection"
            className="rounded-[var(--rf-radius-control)] p-1 text-[var(--rf-text-muted)] hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <dl className="space-y-2 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Direction</dt>
            <dd className="font-mono text-[var(--rf-ink-primary)] capitalize">{data.direction}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Resolution</dt>
            <dd className="font-mono text-[var(--rf-ink-primary)] capitalize">{data.resolution}</dd>
          </div>
          {typeof data.score === 'number' && (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--rf-text-muted)]">Cosine Similarity</dt>
              <dd className="font-mono font-semibold text-[var(--rf-amber-text)] tabular-nums">
                {data.score.toFixed(3)} ({data.scorePercent})
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Provenance</dt>
            <dd className="font-mono text-[var(--rf-ink-primary)]">
              {data.provenance?.source || 'unknown'}
            </dd>
          </div>
        </dl>
      </section>
    );
  }

  // Topic Node
  if (data.nodeType === NODE_TYPES.TOPIC) {
    return (
      <section
        aria-label="Graph topic details inspector"
        className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] p-4 shadow-[var(--rf-shadow-card)] space-y-4"
      >
        <div className="flex items-start justify-between gap-2 border-b border-[var(--rf-border)] pb-3">
          <div className="space-y-1.5 min-w-0">
            <Badge variant="success" pill mono className="uppercase tracking-wider">
              <Tags className="h-3 w-3" />
              <span>Topic</span>
            </Badge>
            <h2 className="text-base font-serif font-semibold text-[var(--rf-ink-primary)] break-words">
              #{payload.name || data.fullLabel}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selection"
            className="rounded-[var(--rf-radius-control)] p-1 text-[var(--rf-text-muted)] hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {payload.description ? (
          <p className="text-xs leading-relaxed text-[var(--rf-text-secondary)]">
            {payload.description}
          </p>
        ) : (
          <p className="text-xs italic text-[var(--rf-text-muted)]">No topic description provided.</p>
        )}

        <dl className="space-y-1.5 text-xs border-t border-[var(--rf-border)] pt-3">
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Source</dt>
            <dd className="font-mono text-[var(--rf-ink-primary)]">
              {payload.source || 'user_manual'}
            </dd>
          </div>
          {typeof payload.linkedPaperCount === 'number' && (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--rf-text-muted)]">Linked Papers</dt>
              <dd className="font-mono text-[var(--rf-ink-primary)] tabular-nums">
                {payload.linkedPaperCount}
              </dd>
            </div>
          )}
        </dl>

        {data.entityId && (
          <Link
            to={`/topics/${data.entityId}`}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] bg-[var(--rf-bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--rf-ink-primary)] hover:border-[var(--rf-border-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <Tags className="h-3.5 w-3.5" />
            <span>Open Topic Workspace</span>
          </Link>
        )}
      </section>
    );
  }

  // External Citation Node
  if (data.nodeType === NODE_TYPES.EXTERNAL_PAPER) {
    const authors = Array.isArray(payload.authors) ? payload.authors : [];
    const doiUrl = payload.doi ? `https://doi.org/${payload.doi}` : null;

    return (
      <section
        aria-label="Graph external paper details inspector"
        className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] p-4 shadow-[var(--rf-shadow-card)] space-y-4"
      >
        <div className="flex items-start justify-between gap-2 border-b border-[var(--rf-border)] pb-3">
          <div className="space-y-1.5 min-w-0">
            <Badge variant="neutral" pill mono className="uppercase tracking-wider">
              External Reference
            </Badge>
            <h2 className="text-sm font-serif font-semibold text-[var(--rf-ink-primary)] leading-snug break-words">
              {payload.title || payload.doi || payload.externalKey || 'External Reference'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selection"
            className="rounded-[var(--rf-radius-control)] p-1 text-[var(--rf-text-muted)] hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <dl className="space-y-1.5 text-xs">
          {authors.length > 0 && (
            <div>
              <dt className="text-[var(--rf-text-muted)] mb-0.5">Authors</dt>
              <dd className="text-[var(--rf-ink-primary)]">{authors.join(', ')}</dd>
            </div>
          )}
          {payload.year && (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--rf-text-muted)]">Year</dt>
              <dd className="font-mono text-[var(--rf-ink-primary)] tabular-nums">{payload.year}</dd>
            </div>
          )}
          {payload.venue && (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--rf-text-muted)]">Venue</dt>
              <dd className="text-[var(--rf-ink-primary)] text-right">{payload.venue}</dd>
            </div>
          )}
          {payload.doi && (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--rf-text-muted)]">DOI</dt>
              <dd className="font-mono text-[var(--rf-ink-primary)] break-all text-right">
                {payload.doi}
              </dd>
            </div>
          )}
        </dl>

        {doiUrl && (
          <a
            href={doiUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] bg-[var(--rf-bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--rf-ink-primary)] hover:border-[var(--rf-border-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <span>Open DOI Record</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </section>
    );
  }

  // Internal Library Paper Node
  const authors = Array.isArray(payload.authors) ? payload.authors : [];
  const tags = Array.isArray(payload.tags) ? payload.tags : [];

  return (
    <section
      aria-label="Graph paper details inspector"
      className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] p-4 shadow-[var(--rf-shadow-card)] space-y-4"
    >
      <div className="flex items-start justify-between gap-2 border-b border-[var(--rf-border)] pb-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {data.isCenter ? (
              <Badge variant="amber" pill mono className="uppercase tracking-wider">
                Center Paper
              </Badge>
            ) : (
              <Badge variant="neutral" pill mono className="uppercase tracking-wider">
                Library Paper
              </Badge>
            )}
            {typeof data.hop === 'number' && data.hop > 0 && (
              <Badge variant="neutral" pill mono className="tabular-nums">
                Hop {data.hop}
              </Badge>
            )}
          </div>
          <h2 className="text-sm font-serif font-semibold text-[var(--rf-ink-primary)] leading-snug break-words">
            {payload.title || data.fullLabel || 'Untitled Paper'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClearSelection}
          aria-label="Clear selection"
          className="rounded-[var(--rf-radius-control)] p-1 text-[var(--rf-text-muted)] hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <dl className="space-y-2 text-xs">
        {authors.length > 0 && (
          <div>
            <dt className="text-[var(--rf-text-muted)] mb-0.5">Authors</dt>
            <dd className="text-[var(--rf-ink-primary)] leading-relaxed">{authors.join(', ')}</dd>
          </div>
        )}
        {payload.year && (
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Year</dt>
            <dd className="font-mono text-[var(--rf-ink-primary)] tabular-nums">{payload.year}</dd>
          </div>
        )}
        {payload.venue && (
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Venue</dt>
            <dd className="text-[var(--rf-ink-primary)] text-right">{payload.venue}</dd>
          </div>
        )}
        {payload.doi && (
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">DOI</dt>
            <dd className="font-mono text-[var(--rf-ink-primary)] break-all text-right">
              {payload.doi}
            </dd>
          </div>
        )}
        {typeof data.similarityScore === 'number' && (
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Similarity</dt>
            <dd className="font-mono font-semibold text-[var(--rf-amber-text)] tabular-nums">
              {data.similarityScore.toFixed(2)} ({Math.round(data.similarityScore * 100)}%)
            </dd>
          </div>
        )}
        {data.sharedTopicCount > 0 && (
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--rf-text-muted)]">Shared Topics</dt>
            <dd className="font-mono text-teal-800 font-semibold tabular-nums">
              {data.sharedTopicCount}
            </dd>
          </div>
        )}
        {Array.isArray(data.relationsPresent) && data.relationsPresent.length > 0 && (
          <div className="pt-1">
            <dt className="text-[var(--rf-text-muted)] mb-1">Active Links</dt>
            <dd className="flex flex-wrap gap-1">
              {data.relationsPresent.map((rel) => (
                <Badge key={rel} variant="accent" mono>
                  {formatRelationBadge(rel)}
                </Badge>
              ))}
            </dd>
          </div>
        )}
        {tags.length > 0 && (
          <div className="pt-1">
            <dt className="text-[var(--rf-text-muted)] mb-1">Tags</dt>
            <dd className="flex flex-wrap gap-1">
              {tags.slice(0, 6).map((tag) => (
                <Badge key={tag} variant="neutral" pill>
                  {tag}
                </Badge>
              ))}
            </dd>
          </div>
        )}
      </dl>

      <div className="space-y-2 border-t border-[var(--rf-border)] pt-3">
        {data.entityId && !data.isCenter && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => onExplorePaper(data.entityId)}
            className="w-full"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>Explore From Here</span>
          </Button>
        )}

        {data.entityId && (
          <Link
            to={`/library/${data.entityId}`}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] px-3 py-2 text-xs font-medium text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-subtle)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Open Paper Dossier</span>
          </Link>
        )}
      </div>
    </section>
  );
}
