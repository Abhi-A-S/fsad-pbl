import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Badge } from './ui/index.js';

/**
 * Shared archival paper index row for Dashboard, Research Library, and Collection views.
 */
export default function PaperListRow({
  paper,
  collections = [],
  selectedTag = '',
  onTagClick,
  showAbstract = true,
  actionLabel = 'Read Dossier',
}) {
  const paperId = paper.id || paper._id;
  const authorsText = Array.isArray(paper.authors) ? paper.authors.join(', ') : paper.authors;

  const hasSimilarity =
    typeof paper.similarityScore === 'number' && Number.isFinite(paper.similarityScore);

  return (
    <article className="bg-[var(--rf-bg-surface)] p-5 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] shadow-[var(--rf-shadow-card)] hover:shadow-[var(--rf-shadow-card-hover)] transition-all duration-150">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="font-serif text-lg font-semibold text-[var(--rf-ink-primary)] leading-snug">
            <Link
              to={`/library/${paperId}`}
              className="hover:text-[var(--rf-accent-deep)] hover:underline underline-offset-2 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              {paper.title}
            </Link>
          </h2>

          {authorsText && (
            <p className="text-[13px] font-medium text-[var(--rf-text-secondary)]">
              {authorsText}
            </p>
          )}

          {paper.venue && (
            <p className="text-xs text-[var(--rf-text-muted)] italic">{paper.venue}</p>
          )}
        </div>

        {(hasSimilarity || paper.year) && (
          <div className="flex items-center gap-2 shrink-0 sm:mt-0.5">
            {hasSimilarity && (
              <Badge variant="success" mono>
                Similarity: {paper.similarityScore.toFixed(2)}
              </Badge>
            )}
            {paper.year && (
              <span className="text-xs font-mono text-[var(--rf-text-muted)]">
                {paper.year}
              </span>
            )}
          </div>
        )}
      </div>

      {showAbstract && paper.abstract && (
        <p className="text-[13px] text-[var(--rf-text-secondary)] leading-relaxed mt-3 line-clamp-2 text-left max-w-[75ch]">
          {paper.abstract}
        </p>
      )}

      <div className="mt-4 pt-3 border-t border-[var(--rf-border)] flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {paper.tags?.map((tag) =>
            onTagClick ? (
              <button
                key={tag}
                type="button"
                onClick={() => onTagClick(tag)}
                aria-pressed={selectedTag === tag}
                className={`px-2 py-0.5 rounded-[var(--rf-radius-control)] text-xs font-mono border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                  selectedTag === tag
                    ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] border-transparent'
                    : 'bg-[var(--rf-bg-subtle)] text-[var(--rf-text-secondary)] border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] hover:text-[var(--rf-ink-primary)]'
                }`}
              >
                #{tag}
              </button>
            ) : (
              <Badge key={tag} mono>
                #{tag}
              </Badge>
            )
          )}

          {collections.map((col) => (
            <Badge key={col.id || col._id} variant="amber">
              {col.name}
            </Badge>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 ml-auto">
          {paper.arxivId && (
            <span className="font-mono text-xs text-[var(--rf-amber-text)]">
              arXiv: {paper.arxivId}
            </span>
          )}
          {paper.doi && (
            <span className="font-mono text-xs text-[var(--rf-text-muted)]">
              DOI: {paper.doi}
            </span>
          )}
          <Link
            to={`/library/${paperId}`}
            className="text-xs font-medium text-[var(--rf-accent)] hover:text-[var(--rf-accent-deep)] inline-flex items-center gap-1 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <span>{actionLabel}</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}
