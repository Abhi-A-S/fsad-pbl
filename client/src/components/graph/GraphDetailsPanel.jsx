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
        className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs"
      >
        <div className="flex items-start gap-2.5 text-stone-500">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-stone-400" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-stone-900">Inspector</h2>
            <p className="text-xs leading-relaxed text-stone-500">
              Tap or click any paper, external reference, topic, or connection on the canvas to inspect its details and navigate connections.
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
        className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs space-y-3"
      >
        <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-stone-900">{edgeTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selection"
            className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <dl className="space-y-2 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Direction</dt>
            <dd className="font-mono text-stone-800 capitalize">{data.direction}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Resolution</dt>
            <dd className="font-mono text-stone-800 capitalize">{data.resolution}</dd>
          </div>
          {typeof data.score === 'number' && (
            <div className="flex justify-between gap-2">
              <dt className="text-stone-500">Cosine Similarity</dt>
              <dd className="font-mono font-semibold text-amber-800">
                {data.score.toFixed(3)} ({data.scorePercent})
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Provenance</dt>
            <dd className="font-mono text-stone-800">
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
        className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs space-y-4"
      >
        <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-teal-800 border border-teal-200">
              <Tags className="h-3 w-3" />
              Topic
            </span>
            <h2 className="text-base font-serif font-semibold text-stone-900">
              #{payload.name || data.fullLabel}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selection"
            className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {payload.description ? (
          <p className="text-xs leading-relaxed text-stone-600">{payload.description}</p>
        ) : (
          <p className="text-xs italic text-stone-400">No topic description provided.</p>
        )}

        <dl className="space-y-1.5 text-xs border-t border-stone-100 pt-3">
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Source</dt>
            <dd className="font-mono text-stone-800">{payload.source || 'user_manual'}</dd>
          </div>
          {typeof payload.linkedPaperCount === 'number' && (
            <div className="flex justify-between gap-2">
              <dt className="text-stone-500">Linked Papers</dt>
              <dd className="font-mono text-stone-800">{payload.linkedPaperCount}</dd>
            </div>
          )}
        </dl>

        {data.entityId && (
          <Link
            to={`/topics/${data.entityId}`}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-100 transition-colors"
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
        className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs space-y-4"
      >
        <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-600 border border-stone-200">
              External Reference
            </span>
            <h2 className="text-sm font-serif font-semibold text-stone-900 leading-snug">
              {payload.title || payload.doi || payload.externalKey || 'External Reference'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Clear selection"
            className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <dl className="space-y-1.5 text-xs">
          {authors.length > 0 && (
            <div>
              <dt className="text-stone-500 mb-0.5">Authors</dt>
              <dd className="text-stone-800">{authors.join(', ')}</dd>
            </div>
          )}
          {payload.year && (
            <div className="flex justify-between gap-2">
              <dt className="text-stone-500">Year</dt>
              <dd className="font-mono text-stone-800">{payload.year}</dd>
            </div>
          )}
          {payload.venue && (
            <div className="flex justify-between gap-2">
              <dt className="text-stone-500">Venue</dt>
              <dd className="text-stone-800 text-right">{payload.venue}</dd>
            </div>
          )}
          {payload.doi && (
            <div className="flex justify-between gap-2">
              <dt className="text-stone-500">DOI</dt>
              <dd className="font-mono text-stone-800 break-all text-right">{payload.doi}</dd>
            </div>
          )}
        </dl>

        {doiUrl && (
          <a
            href={doiUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-100 transition-colors"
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
      className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs space-y-4"
    >
      <div className="flex items-start justify-between gap-2 border-b border-stone-100 pb-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {data.isCenter ? (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-amber-900 border border-amber-300">
                Center Paper
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-stone-700 border border-stone-200">
                Library Paper
              </span>
            )}
            {typeof data.hop === 'number' && data.hop > 0 && (
              <span className="inline-flex items-center rounded-full bg-stone-50 px-2 py-0.5 text-[10px] font-mono text-stone-600 border border-stone-200">
                Hop {data.hop}
              </span>
            )}
          </div>
          <h2 className="text-sm font-serif font-semibold text-stone-900 leading-snug">
            {payload.title || data.fullLabel || 'Untitled Paper'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClearSelection}
          aria-label="Clear selection"
          className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <dl className="space-y-2 text-xs">
        {authors.length > 0 && (
          <div>
            <dt className="text-stone-500 mb-0.5">Authors</dt>
            <dd className="text-stone-800 leading-relaxed">{authors.join(', ')}</dd>
          </div>
        )}
        {payload.year && (
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Year</dt>
            <dd className="font-mono text-stone-800">{payload.year}</dd>
          </div>
        )}
        {payload.venue && (
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Venue</dt>
            <dd className="text-stone-800 text-right">{payload.venue}</dd>
          </div>
        )}
        {payload.doi && (
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">DOI</dt>
            <dd className="font-mono text-stone-800 break-all text-right">{payload.doi}</dd>
          </div>
        )}
        {typeof data.similarityScore === 'number' && (
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Similarity</dt>
            <dd className="font-mono font-semibold text-amber-800">
              {data.similarityScore.toFixed(2)} ({Math.round(data.similarityScore * 100)}%)
            </dd>
          </div>
        )}
        {data.sharedTopicCount > 0 && (
          <div className="flex justify-between gap-2">
            <dt className="text-stone-500">Shared Topics</dt>
            <dd className="font-mono text-teal-800 font-semibold">{data.sharedTopicCount}</dd>
          </div>
        )}
        {Array.isArray(data.relationsPresent) && data.relationsPresent.length > 0 && (
          <div className="pt-1">
            <dt className="text-stone-500 mb-1">Active Links</dt>
            <dd className="flex flex-wrap gap-1">
              {data.relationsPresent.map((rel) => (
                <span
                  key={rel}
                  className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] text-stone-700"
                >
                  {formatRelationBadge(rel)}
                </span>
              ))}
            </dd>
          </div>
        )}
        {tags.length > 0 && (
          <div className="pt-1">
            <dt className="text-stone-500 mb-1">Tags</dt>
            <dd className="flex flex-wrap gap-1">
              {tags.slice(0, 6).map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-[10px] text-stone-600"
                >
                  {tag}
                </span>
              ))}
            </dd>
          </div>
        )}
      </dl>

      <div className="space-y-2 border-t border-stone-100 pt-3">
        {data.entityId && !data.isCenter && (
          <button
            type="button"
            onClick={() => onExplorePaper(data.entityId)}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-stone-900 px-3 py-2 text-xs font-medium text-stone-100 hover:bg-stone-800 transition-colors"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>Explore From Here</span>
          </button>
        )}

        {data.entityId && (
          <Link
            to={`/library/${data.entityId}`}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 hover:text-stone-900 transition-colors"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Open Paper Dossier</span>
          </Link>
        )}
      </div>
    </section>
  );
}
