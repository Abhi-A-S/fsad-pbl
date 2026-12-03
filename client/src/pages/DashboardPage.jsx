import React from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  FolderKanban,
  PlusCircle,
  Search,
  Share2,
  ArrowUpRight,
  Clock,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import { EmptyState, LoadingState, PageHeader } from '../components/ui/index.js';
import PaperListRow from '../components/PaperListRow.jsx';

export default function DashboardPage() {
  const { papers, papersLoading, collections, pagination } = useLibrary();

  const recentPapers = [...papers].slice(0, 5);
  const totalPublications =
    typeof pagination?.total === 'number' && pagination.total > 0
      ? pagination.total
      : papers.length;

  const getPaperCollections = (paperId) =>
    collections.filter(
      (c) =>
        Array.isArray(c.papers) &&
        c.papers.some((p) => {
          const pId = typeof p === 'string' ? p : p?.id || p?._id;
          return pId === paperId;
        })
    );

  return (
    <div className="space-y-8">
      <PageHeader
        title="Research Workspace"
        description="Ingest scholarly publications, curate collections, and explore citation and semantic connections."
        actions={
          <>
            <Link
              to="/import"
              className="inline-flex items-center justify-center gap-2 h-9 px-3.5 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] hover:bg-[var(--rf-ink-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              <span>Import via DOI</span>
            </Link>
            <Link
              to="/library"
              className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-bg-surface)] text-[var(--rf-ink-primary)] border border-[var(--rf-border)] hover:bg-[var(--rf-bg-subtle)] hover:border-[var(--rf-border-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <span>Open Library</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </>
        }
      />

      {/* Archival Index Overview & Quick Workflows */}
      <section
        aria-label="Workspace overview"
        className="bg-[var(--rf-bg-surface)] border border-[var(--rf-border)] rounded-[var(--rf-radius-card)] shadow-[var(--rf-shadow-card)] divide-y md:divide-y-0 md:divide-x divide-[var(--rf-border)] grid grid-cols-1 md:grid-cols-3"
      >
        <Link
          to="/library"
          className="p-5 flex items-center justify-between gap-4 hover:bg-[var(--rf-bg-subtle)]/60 transition-colors rounded-t-[var(--rf-radius-card)] md:rounded-l-[var(--rf-radius-card)] md:rounded-tr-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--rf-accent)]"
        >
          <div className="space-y-1">
            <span className="text-xs font-medium text-[var(--rf-text-secondary)] block">
              Cataloged Publications
            </span>
            <div className="flex items-baseline gap-2">
              <span className="font-serif text-3xl font-semibold text-[var(--rf-ink-primary)] tabular-nums">
                {totalPublications}
              </span>
              <span className="text-xs text-[var(--rf-text-muted)]">in library</span>
            </div>
          </div>
          <BookOpen className="h-5 w-5 text-[var(--rf-text-muted)] shrink-0" aria-hidden="true" />
        </Link>

        <Link
          to="/collections"
          className="p-5 flex items-center justify-between gap-4 hover:bg-[var(--rf-bg-subtle)]/60 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--rf-accent)]"
        >
          <div className="space-y-1">
            <span className="text-xs font-medium text-[var(--rf-text-secondary)] block">
              Thematic Collections
            </span>
            <div className="flex items-baseline gap-2">
              <span className="font-serif text-3xl font-semibold text-[var(--rf-ink-primary)] tabular-nums">
                {collections.length}
              </span>
              <span className="text-xs text-[var(--rf-text-muted)]">active dossiers</span>
            </div>
          </div>
          <FolderKanban className="h-5 w-5 text-[var(--rf-text-muted)] shrink-0" aria-hidden="true" />
        </Link>

        <div className="p-5 flex flex-col justify-center gap-2">
          <span className="text-xs font-medium text-[var(--rf-text-secondary)]">
            Discovery Tools
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/library"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)] border border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <Search className="h-3.5 w-3.5 text-[var(--rf-accent)]" aria-hidden="true" />
              <span>Search Papers</span>
            </Link>
            <Link
              to="/graph"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)] border border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <Share2 className="h-3.5 w-3.5 text-[var(--rf-accent)]" aria-hidden="true" />
              <span>Knowledge Graph</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Recently Cataloged Publications */}
      <section aria-labelledby="recent-publications-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[var(--rf-text-muted)]" aria-hidden="true" />
            <h2
              id="recent-publications-heading"
              className="font-serif text-xl font-semibold text-[var(--rf-ink-primary)]"
            >
              Recently Cataloged Publications
            </h2>
          </div>
          {totalPublications > 0 && (
            <Link
              to="/library"
              className="text-xs font-medium text-[var(--rf-accent)] hover:text-[var(--rf-accent-deep)] inline-flex items-center gap-1 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <span>View all ({totalPublications})</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>

        {papersLoading && papers.length === 0 ? (
          <LoadingState label="Loading recent publications..." />
        ) : recentPapers.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No publications cataloged yet"
            description="Import your first academic paper using a Crossref, DataCite, or arXiv DOI, or enter bibliographic details manually."
            action={
              <Link
                to="/import"
                className="inline-flex items-center justify-center gap-2 h-9 px-4 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] hover:bg-[var(--rf-ink-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
              >
                <PlusCircle className="h-4 w-4" aria-hidden="true" />
                <span>Import your first paper</span>
              </Link>
            }
          />
        ) : (
          <div className="space-y-3">
            {recentPapers.map((paper) => {
              const paperId = paper.id || paper._id;
              return (
                <PaperListRow
                  key={paperId}
                  paper={paper}
                  collections={getPaperCollections(paperId)}
                  showAbstract={false}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
