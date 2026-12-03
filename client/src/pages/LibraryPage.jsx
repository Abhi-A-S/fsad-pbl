import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  BookOpen,
  PlusCircle,
  ChevronLeft,
  ChevronRight,
  X,
  Sparkles,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import {
  Button,
  EmptyState,
  Input,
  LoadingState,
  PageHeader,
  StatusBanner,
} from '../components/ui/index.js';
import PaperListRow from '../components/PaperListRow.jsx';

export default function LibraryPage() {
  const {
    papers,
    papersLoading,
    papersError,
    pagination,
    searchMeta,
    fetchPapers,
    collections,
  } = useLibrary();

  const [searchMode, setSearchMode] = useState('keyword');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedTag, setSelectedTag] = useState('');
  const debounceTimerRef = useRef(null);

  const loadData = useCallback(
    async (page, search, mode = 'keyword') => {
      try {
        await fetchPapers({ page, limit: 10, search, mode });
      } catch {
        // Error is set in LibraryContext
      }
    },
    [fetchPapers]
  );

  // Debounce search input (350ms)
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      const trimmed = searchInput.trim();
      if (searchMode === 'semantic') {
        if (trimmed.length === 0 && activeSearch !== '') {
          setActiveSearch('');
          setCurrentPage(1);
          loadData(1, '', 'semantic');
        } else if (trimmed.length >= 2 && trimmed !== activeSearch) {
          setActiveSearch(trimmed);
          setCurrentPage(1);
          loadData(1, trimmed, 'semantic');
        }
      } else if (trimmed !== activeSearch) {
        setActiveSearch(trimmed);
        setCurrentPage(1);
        loadData(1, trimmed, 'keyword');
      }
    }, 350);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchInput, activeSearch, searchMode, loadData]);

  const handleModeChange = (nextMode) => {
    if (nextMode === searchMode) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    setSearchMode(nextMode);
    setSelectedTag('');
    setCurrentPage(1);

    const trimmed = searchInput.trim();
    if (!trimmed) {
      if (activeSearch !== '') {
        setActiveSearch('');
        loadData(1, '', nextMode);
      }
      return;
    }

    if (nextMode === 'semantic') {
      if (trimmed.length >= 2) {
        setActiveSearch(trimmed);
        loadData(1, trimmed, 'semantic');
      } else {
        setActiveSearch('');
      }
    } else {
      setActiveSearch(trimmed);
      loadData(1, trimmed, 'keyword');
    }
  };

  const handlePageChange = (newPage) => {
    if (newPage < 1 || (pagination.totalPages && newPage > pagination.totalPages)) return;
    setCurrentPage(newPage);
    loadData(newPage, activeSearch, searchMode);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveSearch('');
    setSelectedTag('');
    setCurrentPage(1);
    loadData(1, '', searchMode);
  };

  const allTags = Array.from(new Set(papers.flatMap((p) => p.tags || [])));

  const displayedPapers = selectedTag
    ? papers.filter((p) => p.tags && p.tags.includes(selectedTag))
    : papers;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Personal Research Library"
        description="Browse, search by keyword or concept, and manage your catalog of academic publications."
        actions={
          <Link
            to="/import"
            className="inline-flex items-center justify-center gap-2 h-9 px-3.5 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] hover:bg-[var(--rf-ink-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
          >
            <PlusCircle className="h-4 w-4" aria-hidden="true" />
            <span>Add Paper</span>
          </Link>
        }
      />

      {/* Search & Tag Filters */}
      <section
        aria-label="Search and filter publications"
        className="bg-[var(--rf-bg-surface)] p-4 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] space-y-3"
      >
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div
            role="group"
            aria-label="Search mode"
            className="inline-flex rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] bg-[var(--rf-bg-subtle)] p-0.5 shrink-0"
          >
            <button
              type="button"
              aria-pressed={searchMode === 'keyword'}
              onClick={() => handleModeChange('keyword')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[4px] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                searchMode === 'keyword'
                  ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] shadow-[var(--rf-shadow-card)]'
                  : 'text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)]'
              }`}
            >
              Keyword Search
            </button>
            <button
              type="button"
              aria-pressed={searchMode === 'semantic'}
              onClick={() => handleModeChange('semantic')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[4px] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                searchMode === 'semantic'
                  ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] shadow-[var(--rf-shadow-card)]'
                  : 'text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Semantic Search</span>
            </button>
          </div>

          <div className="relative flex-1">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--rf-text-muted)] pointer-events-none"
              aria-hidden="true"
            />
            <Input
              type="text"
              aria-label={
                searchMode === 'semantic'
                  ? 'Semantic research search query'
                  : 'Keyword search query'
              }
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={
                searchMode === 'semantic'
                  ? 'Describe the research topic or concept you are looking for...'
                  : 'Search by title, author, abstract, DOI, or tag...'
              }
              className="pl-9 pr-10"
            />
            {searchInput && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search query"
                title="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-[var(--rf-radius-control)] text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-subtle)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--rf-border)]">
            <span className="text-xs font-medium text-[var(--rf-text-secondary)] mr-1">
              Tags on this page:
            </span>
            <button
              type="button"
              onClick={() => setSelectedTag('')}
              aria-pressed={!selectedTag}
              className={`px-2.5 py-1 text-xs font-medium rounded-[var(--rf-radius-control)] border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                !selectedTag
                  ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] border-transparent'
                  : 'bg-[var(--rf-bg-subtle)] text-[var(--rf-text-secondary)] border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] hover:text-[var(--rf-ink-primary)]'
              }`}
            >
              All
            </button>
            {allTags.slice(0, 6).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setSelectedTag(selectedTag === t ? '' : t)}
                aria-pressed={selectedTag === t}
                className={`px-2.5 py-1 text-xs font-mono rounded-[var(--rf-radius-control)] border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                  selectedTag === t
                    ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] border-transparent'
                    : 'bg-[var(--rf-bg-subtle)] text-[var(--rf-text-secondary)] border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] hover:text-[var(--rf-ink-primary)]'
                }`}
              >
                #{t}
              </button>
            ))}
          </div>
        )}

        {searchMode === 'semantic' && searchInput.trim().length === 1 && (
          <p className="text-xs text-[var(--rf-text-muted)]">
            Enter at least 2 characters to run semantic search.
          </p>
        )}
      </section>

      {papersError && (
        <StatusBanner
          variant="error"
          message={papersError}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => loadData(currentPage, activeSearch, searchMode)}
            >
              Retry
            </Button>
          }
        />
      )}

      {/* Results Count & Active Query Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--rf-text-secondary)] px-0.5">
        <span className="font-mono">
          {papersLoading ? (
            <LoadingState compact label="Loading publications..." />
          ) : pagination.total > 0 ? (
            `Showing ${(pagination.page - 1) * pagination.limit + 1}–${Math.min(
              pagination.page * pagination.limit,
              pagination.total
            )} of ${pagination.total} publications`
          ) : (
            '0 publications'
          )}
        </span>

        <div className="flex flex-wrap items-center gap-3">
          {selectedTag && (
            <button
              type="button"
              onClick={() => setSelectedTag('')}
              className="text-xs text-[var(--rf-accent)] hover:text-[var(--rf-accent-deep)] underline underline-offset-2 cursor-pointer"
            >
              Clear tag filter (#{selectedTag})
            </button>
          )}
          {activeSearch && (
            <span className="text-[var(--rf-amber-text)] font-medium">
              Query: &ldquo;{activeSearch}&rdquo;
            </span>
          )}
        </div>
      </div>

      {/* Paper List Content */}
      <div className="space-y-3">
        {papersLoading ? (
          <LoadingState
            label="Querying research library..."
            detail="Retrieving matching bibliographic records"
          />
        ) : displayedPapers.length === 0 ? (
          activeSearch && searchMode === 'semantic' && searchMeta?.libraryState === 'empty_library' ? (
            <EmptyState
              icon={BookOpen}
              title="Your research library is empty."
              description="Import papers before running semantic search across your library."
              action={
                <Link
                  to="/import"
                  className="inline-flex items-center justify-center gap-2 h-9 px-4 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] hover:bg-[var(--rf-ink-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
                >
                  <PlusCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Import Your First Paper</span>
                </Link>
              }
            />
          ) : activeSearch &&
            searchMode === 'semantic' &&
            searchMeta?.libraryState === 'no_usable_embeddings' ? (
            <EmptyState
              icon={Sparkles}
              title="Semantic embeddings are not available yet."
              description="Your library has publications, but usable semantic embeddings have not finished generating yet."
              action={
                <>
                  <Button onClick={() => handleModeChange('keyword')}>
                    Use Keyword Search
                  </Button>
                  <Button variant="secondary" onClick={handleClearSearch}>
                    Clear Search
                  </Button>
                </>
              }
            />
          ) : activeSearch || selectedTag ? (
            <EmptyState
              icon={Search}
              title="No publications match your search query."
              description={
                selectedTag
                  ? 'Try clearing the page tag filter or refining your search terms.'
                  : 'Try refining search terms or clearing the active filter.'
              }
              action={
                <Button variant="secondary" onClick={handleClearSearch}>
                  Clear Search
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={BookOpen}
              title="Your research library is empty."
              description="Ingest academic publications via DOI lookup across Crossref, DataCite, and arXiv or enter bibliographic records manually."
              action={
                <Link
                  to="/import"
                  className="inline-flex items-center justify-center gap-2 h-9 px-4 text-xs font-medium rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] hover:bg-[var(--rf-ink-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
                >
                  <PlusCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Import Your First Paper</span>
                </Link>
              }
            />
          )
        ) : (
          displayedPapers.map((paper) => {
            const paperId = paper.id || paper._id;
            const paperCollections = collections.filter(
              (c) =>
                Array.isArray(c.papers) &&
                c.papers.some((p) => {
                  const pId = typeof p === 'string' ? p : p?.id || p?._id;
                  return pId === paperId;
                })
            );

            return (
              <PaperListRow
                key={paperId}
                paper={paper}
                collections={paperCollections}
                selectedTag={selectedTag}
                onTagClick={(tag) => setSelectedTag(selectedTag === tag ? '' : tag)}
                actionLabel="Read Summary"
              />
            );
          })
        )}
      </div>

      {/* Pagination Controls */}
      {pagination.totalPages > 1 && (
        <nav
          aria-label="Library pagination"
          className="flex items-center justify-between pt-4 border-t border-[var(--rf-border)] text-xs"
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={pagination.page <= 1 || papersLoading}
            onClick={() => handlePageChange(pagination.page - 1)}
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Previous</span>
          </Button>

          <span className="font-mono text-[var(--rf-text-secondary)]">
            Page {pagination.page} of {pagination.totalPages}
          </span>

          <Button
            variant="secondary"
            size="sm"
            disabled={pagination.page >= pagination.totalPages || papersLoading}
            onClick={() => handlePageChange(pagination.page + 1)}
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  );
}
