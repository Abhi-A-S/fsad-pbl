import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ExternalLink,
  BookOpen,
  FolderPlus,
  Check,
  X,
  Loader2,
  Trash2,
  Sparkles,
  RefreshCw,
  Tags,
  Share2,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import { paperApi } from '../services/paperApi.js';
import { topicApi } from '../services/topicApi.js';
import PaperCitationsSection from '../components/PaperCitationsSection.jsx';
import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Modal,
  StatusBanner,
} from '../components/ui/index.js';

const FIELD_LABELS = {
  abstract: 'Abstract',
  venue: 'Venue / Journal',
  year: 'Publication Year',
  publicationDate: 'Publication Date',
  publisher: 'Publisher',
  url: 'Landing URL',
  doi: 'DOI',
  authors: 'Authors',
};

function formatFieldValue(val) {
  if (val === null || val === undefined || val === '') {
    return <span className="text-[var(--rf-text-muted)] italic font-sans">(Not recorded)</span>;
  }
  if (Array.isArray(val)) {
    return val.join(', ');
  }
  return String(val);
}

export default function PaperDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    collections,
    addPaperToCollection,
    removePaperFromCollection,
    deletePaper,
  } = useLibrary();

  const [paper, setPaper] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isNotFound, setIsNotFound] = useState(false);

  // Delete modal / state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  // Collection modal state
  const [showCollectionModal, setShowCollectionModal] = useState(false);
  const [togglingColId, setTogglingColId] = useState(null);
  const [removingCollectionId, setRemovingCollectionId] = useState(null);
  const [collectionModalError, setCollectionModalError] = useState(null);
  const [collectionActionError, setCollectionActionError] = useState(null);

  // Metadata enrichment state
  const [enrichOpen, setEnrichOpen] = useState(false);
  const [enrichLoading, setEnrichLoading] = useState(false);
  const [enrichStatus, setEnrichStatus] = useState(null); // 'ready' | 'ambiguous' | 'not_found' | 'error' | null
  const [enrichError, setEnrichError] = useState(null);
  const [enrichSuccess, setEnrichSuccess] = useState(null);
  const [enrichMessage, setEnrichMessage] = useState(null);
  const [matchedWork, setMatchedWork] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [selectedFields, setSelectedFields] = useState({});
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState(null);

  // Semantic embedding status & retry state
  const [embeddingState, setEmbeddingState] = useState(null);
  const [retryingEmbedding, setRetryingEmbedding] = useState(false);
  const [retrySuccess, setRetrySuccess] = useState(null);
  const [retryError, setRetryError] = useState(null);

  // Paper-Topic membership state
  const [paperTopics, setPaperTopics] = useState([]);
  const [allTopics, setAllTopics] = useState([]);
  const [showTopicModal, setShowTopicModal] = useState(false);
  const [topicsModalLoading, setTopicsModalLoading] = useState(false);
  const [togglingTopicId, setTogglingTopicId] = useState(null);
  const [removingTopicId, setRemovingTopicId] = useState(null);
  const [topicActionError, setTopicActionError] = useState(null);
  const [topicModalError, setTopicModalError] = useState(null);

  // Request enrichment suggestions from OpenAlex (GET /api/papers/:id/enrich-suggestions)
  const handleStartEnrichment = async (openAlexId = null) => {
    if (!paper?.id || enrichLoading || isApplying) return;

    setEnrichOpen(true);
    setEnrichLoading(true);
    setEnrichError(null);
    setEnrichSuccess(null);
    setEnrichMessage(null);
    setApplyError(null);

    try {
      const data = await paperApi.getEnrichSuggestions(paper.id, openAlexId);
      setEnrichStatus(data.status);

      if (data.status === 'ready') {
        setMatchedWork(data.matchedWork || null);
        const suggList = Array.isArray(data.suggestions) ? data.suggestions : [];
        setSuggestions(suggList);

        // Pre-select 'add' items; strictly leave 'update' unchecked
        // (Ensures destructive overwrites and author alterations require explicit opt-in)
        const initialSelection = {};
        suggList.forEach((s) => {
          initialSelection[s.field] = s.type === 'add';
        });
        setSelectedFields(initialSelection);
      } else if (data.status === 'ambiguous') {
        setCandidates(Array.isArray(data.candidates) ? data.candidates : []);
      } else if (data.status === 'not_found') {
        setEnrichMessage(data.message || 'No matching publication found in OpenAlex.');
      }
    } catch (err) {
      setEnrichStatus('error');
      setEnrichError(err.message || 'Failed to retrieve enrichment suggestions from OpenAlex.');
    } finally {
      setEnrichLoading(false);
    }
  };

  const handleSelectCandidate = (openAlexId) => {
    handleStartEnrichment(openAlexId);
  };

  const handleToggleField = (field) => {
    setSelectedFields((prev) => ({
      ...prev,
      [field]: !prev[field],
    }));
  };

  const handleApplyChanges = async () => {
    if (!paper?.id || isApplying) return;

    const fieldsToApply = suggestions.filter((s) => selectedFields[s.field]);
    if (fieldsToApply.length === 0) return;

    setIsApplying(true);
    setApplyError(null);

    const updatePayload = {};
    for (const s of fieldsToApply) {
      updatePayload[s.field] = s.suggestedValue;
    }

    try {
      const res = await paperApi.updatePaper(paper.id, updatePayload);
      if (res?.paper) {
        setPaper(res.paper);
      }
      setEnrichSuccess('Metadata successfully enriched and saved to your library.');
      setEnrichOpen(false);
      setEnrichStatus(null);
      setSuggestions([]);
      setMatchedWork(null);
      setCandidates([]);
      setSelectedFields({});
    } catch (err) {
      setApplyError(err.message || 'Failed to apply metadata changes.');
    } finally {
      setIsApplying(false);
    }
  };

  const handleCloseEnrichment = () => {
    setEnrichOpen(false);
    setEnrichStatus(null);
    setEnrichError(null);
    setEnrichMessage(null);
    setMatchedWork(null);
    setSuggestions([]);
    setCandidates([]);
    setSelectedFields({});
    setApplyError(null);
  };

  // Fetch paper details directly from MongoDB backend (GET /api/papers/:id)
  useEffect(() => {
    let isMounted = true;

    async function fetchPaperDetails() {
      if (!id) return;
      setLoading(true);
      setError(null);
      setIsNotFound(false);

      try {
        const result = await paperApi.getPaper(id);
        if (isMounted) {
          setPaper(result.paper);
          setEmbeddingState(result.paper?.embedding || null);
          setRetrySuccess(null);
          setRetryError(null);
          topicApi
            .getPaperTopics(id)
            .then((topicRes) => {
              if (isMounted && Array.isArray(topicRes?.topics)) {
                setPaperTopics(topicRes.topics);
              }
            })
            .catch(() => {
              if (isMounted) setPaperTopics([]);
            });
        }
      } catch (err) {
        if (isMounted) {
          if (err.status === 404) {
            setIsNotFound(true);
          } else {
            setError(err.message || 'Failed to load publication record.');
          }
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    fetchPaperDetails();

    return () => {
      isMounted = false;
    };
  }, [id]);

  // Handle Paper Deletion (DELETE /api/papers/:id)
  const handleDeletePaper = async () => {
    if (!paper?.id || isDeleting) return;

    setIsDeleting(true);
    setDeleteError(null);

    try {
      await deletePaper(paper.id);
      navigate('/library', { replace: true });
    } catch (err) {
      setDeleteError(err.message || 'Failed to delete publication from library.');
      setIsDeleting(false);
    }
  };

  const handleOpenTopicModal = async () => {
    setTopicModalError(null);
    setTopicActionError(null);
    setShowTopicModal(true);
    setTopicsModalLoading(true);
    try {
      const res = await topicApi.getTopics({ page: 1, limit: 50 });
      setAllTopics(Array.isArray(res?.topics) ? res.topics : []);
    } catch (err) {
      setTopicModalError(err.message || 'Failed to load topics.');
    } finally {
      setTopicsModalLoading(false);
    }
  };

  const handleToggleTopic = async (topic, isCurrentlyAssigned) => {
    if (!paper?.id || togglingTopicId) return;
    setTogglingTopicId(topic.id);
    setTopicModalError(null);
    try {
      if (isCurrentlyAssigned) {
        await topicApi.removePaperFromTopic(topic.id, paper.id);
        setPaperTopics((prev) => prev.filter((t) => t.id !== topic.id));
      } else {
        await topicApi.addPaperToTopic(topic.id, paper.id);
        setPaperTopics((prev) =>
          prev.some((t) => t.id === topic.id) ? prev : [...prev, topic]
        );
      }
    } catch (err) {
      setTopicModalError(err.message || 'Failed to update topic assignment.');
    } finally {
      setTogglingTopicId(null);
    }
  };

  const handleRemoveTopicFromPaper = async (topicId) => {
    if (!paper?.id || removingTopicId) return;
    setRemovingTopicId(topicId);
    setTopicActionError(null);
    try {
      await topicApi.removePaperFromTopic(topicId, paper.id);
      setPaperTopics((prev) => prev.filter((t) => t.id !== topicId));
    } catch (err) {
      setTopicActionError(err.message || 'Failed to remove topic from paper.');
    } finally {
      setRemovingTopicId(null);
    }
  };

  // Handle Manual Embedding Retry (POST /api/papers/:id/embedding/retry)
  const handleRetryEmbedding = async () => {
    if (!paper?.id || retryingEmbedding) return;

    setRetryingEmbedding(true);
    setRetryError(null);
    setRetrySuccess(null);

    try {
      const result = await paperApi.retryPaperEmbedding(paper.id);
      const updatedEmbedding = result?.embedding || null;
      if (updatedEmbedding) {
        setEmbeddingState(updatedEmbedding);
      }

      const actionMessages = {
        retried: 'Embedding generation re-queued.',
        enqueued: 'Embedding generation queued.',
        requeued_stale: 'Stale embedding re-queued for regeneration.',
        already_processing: 'Embedding generation is already in progress.',
        already_pending: 'Embedding job is already queued.',
        already_completed: 'Semantic embedding is already up to date.',
      };
      setRetrySuccess(
        actionMessages[updatedEmbedding?.action] || 'Embedding status updated.'
      );
    } catch (err) {
      setRetryError(err.message || 'Failed to retry embedding generation.');
    } finally {
      setRetryingEmbedding(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl">
        <LoadingState
          label="Loading Publication Record"
          detail="Retrieving publication metadata..."
        />
      </div>
    );
  }

  if (isNotFound) {
    return (
      <div className="max-w-lg mx-auto">
        <EmptyState
          icon={BookOpen}
          title="Publication Not Found"
          description="The requested paper record does not exist in your library or was deleted."
          action={
            <Button variant="primary" onClick={() => navigate('/library')}>
              Return to Library
            </Button>
          }
        />
      </div>
    );
  }

  if (error || !paper) {
    return (
      <div className="max-w-lg mx-auto">
        <StatusBanner
          variant="error"
          action={
            <Button variant="primary" size="sm" onClick={() => navigate('/library')}>
              Return to Library
            </Button>
          }
        >
          <h2 className="font-semibold text-sm">Error Loading Publication</h2>
          <p>{error || 'An unexpected error occurred.'}</p>
        </StatusBanner>
      </div>
    );
  }

  const assignedCollections = collections.filter(
    (col) =>
      Array.isArray(col.papers) &&
      col.papers.some((p) => {
        const pId = typeof p === 'string' ? p : p.id || p._id;
        return pId === paper?.id;
      })
  );

  const handleRemoveFromCollection = async (collectionId) => {
    if (!paper) return;
    setRemovingCollectionId(collectionId);
    setCollectionActionError(null);
    try {
      await removePaperFromCollection(collectionId, paper.id);
    } catch (err) {
      setCollectionActionError(err.message || 'Failed to remove from collection');
    } finally {
      setRemovingCollectionId(null);
    }
  };

  const handleToggleCollection = async (colId, isCurrentlyAssigned) => {
    if (!paper) return;
    setTogglingColId(colId);
    setCollectionModalError(null);
    try {
      if (isCurrentlyAssigned) {
        await removePaperFromCollection(colId, paper.id);
      } else {
        await addPaperToCollection(colId, paper.id);
      }
    } catch (err) {
      setCollectionModalError(err.message || 'Failed to update collection assignment');
    } finally {
      setTogglingColId(null);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Back link */}
      <div>
        <Link
          to="/library"
          className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] transition-colors rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Library</span>
        </Link>
      </div>

      {/* Main Scholarly Dossier */}
      <article className="bg-[var(--rf-bg-surface)] p-6 sm:p-8 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] space-y-7">
        {/* Title, Bibliographic Metadata & Primary Actions */}
        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {paper.year && (
              <Badge variant="neutral" mono className="tabular-nums">
                {paper.year}
              </Badge>
            )}
            {paper.doi && (
              <span className="font-mono text-xs text-[var(--rf-text-secondary)]">
                DOI: {paper.doi}
              </span>
            )}
            {paper.arxivId && (
              <Badge variant="amber" mono>
                arXiv: {paper.arxivId}
              </Badge>
            )}
            {paper.publicationDate && (
              <span className="font-mono text-xs text-[var(--rf-text-muted)] tabular-nums">
                Published: {new Date(paper.publicationDate).toLocaleDateString()}
              </span>
            )}
          </div>

          <h1 className="font-serif text-[clamp(1.625rem,2.6vw,2.125rem)] font-semibold text-[var(--rf-ink-primary)] leading-[1.2] tracking-[-0.02em]">
            {paper.title}
          </h1>

          <div className="text-sm sm:text-[15px] font-medium text-[var(--rf-text-secondary)] leading-relaxed">
            {Array.isArray(paper.authors) ? paper.authors.join(', ') : paper.authors}
          </div>

          {(paper.venue || paper.publisher) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--rf-text-muted)]">
              {paper.venue && (
                <span className="italic">
                  Published in: {paper.venue}
                </span>
              )}
              {paper.publisher && (
                <span>
                  Publisher: {paper.publisher}
                </span>
              )}
            </div>
          )}

          {/* Operate Action Strip */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {paper.url && (
                <a
                  href={paper.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[var(--rf-ink-primary)] hover:bg-[var(--rf-ink-hover)] text-white rounded-[var(--rf-radius-control)] text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2"
                >
                  <span>View Original Source</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}

              <Link
                to={`/graph/${paper.id || id}`}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[var(--rf-ink-primary)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] hover:bg-[var(--rf-bg-subtle)] hover:border-[var(--rf-border-strong)] rounded-[var(--rf-radius-control)] text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2"
              >
                <Share2 className="h-3.5 w-3.5 text-[var(--rf-accent)]" />
                <span>Explore Graph</span>
              </Link>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleStartEnrichment()}
                disabled={enrichLoading || isApplying}
                loading={enrichLoading}
              >
                {!enrichLoading && <Sparkles className="h-3.5 w-3.5 text-[var(--rf-amber)]" />}
                <span>Enrich Metadata</span>
              </Button>
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowDeleteConfirm(true)}
              className="text-[var(--rf-text-muted)] hover:text-[var(--rf-danger)] hover:bg-[var(--rf-danger-soft)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Paper</span>
            </Button>
          </div>
        </header>

        {/* Enrichment Success Banner */}
        {enrichSuccess && (
          <StatusBanner
            variant="success"
            message={enrichSuccess}
            onDismiss={() => setEnrichSuccess(null)}
          />
        )}

        {/* Inline Metadata Enrichment Panel */}
        {enrichOpen && (
          <section
            aria-label="Metadata Enrichment Panel"
            className="p-5 bg-[var(--rf-bg-subtle)] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[var(--rf-border)] pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--rf-amber)]" />
                <h2 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-secondary)] font-semibold">
                  OpenAlex Metadata Enrichment
                </h2>
              </div>
              <button
                type="button"
                onClick={handleCloseEnrichment}
                disabled={isApplying}
                className="text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] p-1 rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] disabled:opacity-50"
                title="Close enrichment panel"
                aria-label="Close enrichment panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Loading State */}
            {enrichLoading && (
              <LoadingState
                compact
                label="Connecting to OpenAlex..."
                detail="Searching and diffing publication metadata"
              />
            )}

            {/* Error State */}
            {!enrichLoading && enrichStatus === 'error' && (
              <StatusBanner
                variant="error"
                title="Unable to retrieve enrichment suggestions"
                message={enrichError}
                action={
                  <div className="flex items-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => handleStartEnrichment()}>
                      Try Again
                    </Button>
                    <Button variant="secondary" size="sm" onClick={handleCloseEnrichment}>
                      Dismiss
                    </Button>
                  </div>
                }
              />
            )}

            {/* Not Found State */}
            {!enrichLoading && enrichStatus === 'not_found' && (
              <StatusBanner
                variant="warning"
                title="No Matching Publication Found"
                message={
                  enrichMessage ||
                  'OpenAlex did not return any records matching this paper’s title or DOI.'
                }
                action={
                  <div className="flex items-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => handleStartEnrichment()}>
                      Retry Search
                    </Button>
                    <Button variant="secondary" size="sm" onClick={handleCloseEnrichment}>
                      Dismiss
                    </Button>
                  </div>
                }
              />
            )}

            {/* Ambiguous Candidates State */}
            {!enrichLoading && enrichStatus === 'ambiguous' && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold text-[var(--rf-ink-primary)]">
                    Multiple Matching Publications Found
                  </h3>
                  <p className="text-xs text-[var(--rf-text-secondary)]">
                    Please select the OpenAlex publication that corresponds to your paper to review its suggestions:
                  </p>
                </div>

                <div className="divide-y divide-[var(--rf-border)] bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] max-h-72 overflow-y-auto">
                  {candidates.map((cand) => (
                    <div
                      key={cand.id || cand.openAlexId}
                      className="p-3.5 hover:bg-[var(--rf-bg-subtle)] transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 flex-1 min-w-0">
                        <h4 className="text-xs font-semibold text-[var(--rf-ink-primary)] leading-snug">
                          {cand.title}
                        </h4>
                        <p className="text-xs text-[var(--rf-text-secondary)]">
                          {Array.isArray(cand.authors) ? cand.authors.join(', ') : cand.authors || 'Unknown authors'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--rf-text-muted)] font-mono tabular-nums">
                          {cand.year && <span>{cand.year}</span>}
                          {cand.venue && <span>• {cand.venue}</span>}
                          {cand.openAlexId && <span>• {cand.openAlexId}</span>}
                          {cand.doi && <span>• DOI: {cand.doi}</span>}
                        </div>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => handleSelectCandidate(cand.openAlexId)}
                        className="shrink-0 self-start md:self-center"
                      >
                        Select Candidate
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Ready Suggestions State */}
            {!enrichLoading && enrichStatus === 'ready' && (
              <div className="space-y-4">
                {/* Matched Work Summary */}
                {matchedWork && (
                  <div className="p-3.5 bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] text-xs space-y-1">
                    <div className="flex items-center justify-between text-[var(--rf-text-muted)] text-[11px] font-mono tabular-nums">
                      <span>Matched Work: {matchedWork.openAlexId || matchedWork.id}</span>
                      {matchedWork.year && <span>{matchedWork.year}</span>}
                    </div>
                    <div className="font-medium text-[var(--rf-ink-primary)]">{matchedWork.title}</div>
                    {matchedWork.venue && (
                      <div className="text-[var(--rf-text-secondary)] italic text-[11px]">{matchedWork.venue}</div>
                    )}
                  </div>
                )}

                {suggestions.length === 0 ? (
                  <div className="p-5 bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] text-center space-y-2">
                    <p className="text-xs font-medium text-[var(--rf-ink-primary)]">
                      Your paper already contains all available metadata matching this publication.
                    </p>
                    <p className="text-xs text-[var(--rf-text-muted)]">
                      No new fields or alternative values to suggest.
                    </p>
                    <div className="pt-1">
                      <Button variant="secondary" size="sm" onClick={handleCloseEnrichment}>
                        Done
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-[var(--rf-ink-primary)]">
                          Proposed Metadata Changes ({suggestions.length})
                        </h3>
                        <span className="text-[11px] font-mono text-[var(--rf-text-muted)] tabular-nums">
                          {Object.values(selectedFields).filter(Boolean).length} selected
                        </span>
                      </div>
                      <p className="text-xs text-[var(--rf-text-secondary)]">
                        Select which fields to apply. Existing metadata is never overwritten without your explicit selection.
                      </p>
                    </div>

                    {applyError && <StatusBanner variant="error" message={applyError} />}

                    <div className="space-y-2.5">
                      {suggestions.map((s) => {
                        const isSelected = Boolean(selectedFields[s.field]);
                        const isAdd = s.type === 'add';

                        return (
                          <label
                            key={s.field}
                            htmlFor={`enrich-field-${s.field}`}
                            className={`block p-3.5 rounded-[var(--rf-radius-card)] border text-xs cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[var(--rf-bg-surface)] border-[var(--rf-amber)] ring-1 ring-[var(--rf-amber-border)]'
                                : 'bg-[var(--rf-bg-surface)] border-[var(--rf-border)] hover:border-[var(--rf-border-strong)]'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                id={`enrich-field-${s.field}`}
                                checked={isSelected}
                                onChange={() => handleToggleField(s.field)}
                                disabled={isApplying}
                                className="mt-1 h-4 w-4 rounded text-[var(--rf-accent)] focus:ring-[var(--rf-accent)] border-[var(--rf-border-strong)] cursor-pointer"
                              />
                              <div className="flex-1 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[var(--rf-ink-primary)]">
                                    {FIELD_LABELS[s.field] || s.field}
                                  </span>
                                  <Badge variant={isAdd ? 'success' : 'amber'} mono>
                                    {isAdd ? 'New Addition' : 'Update / Alternative'}
                                  </Badge>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1.5 border-t border-[var(--rf-border)] text-xs">
                                  <div className="space-y-0.5">
                                    <span className="text-[10px] uppercase font-mono text-[var(--rf-text-muted)] font-semibold block">
                                      Current Value
                                    </span>
                                    <div className="text-[var(--rf-text-secondary)]">
                                      {formatFieldValue(s.currentValue)}
                                    </div>
                                  </div>
                                  <div className="space-y-0.5">
                                    <span className="text-[10px] uppercase font-mono text-[var(--rf-text-muted)] font-semibold block">
                                      Proposed Value
                                    </span>
                                    <div className="text-[var(--rf-ink-primary)] font-medium">
                                      {formatFieldValue(s.suggestedValue)}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>

                    {/* Action buttons */}
                    <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--rf-border)]">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={handleCloseEnrichment}
                        disabled={isApplying}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={handleApplyChanges}
                        loading={isApplying}
                        disabled={isApplying || Object.values(selectedFields).filter(Boolean).length === 0}
                      >
                        {isApplying ? (
                          <span>Applying Changes...</span>
                        ) : (
                          <span>
                            Apply {Object.values(selectedFields).filter(Boolean).length} Selected Change
                            {Object.values(selectedFields).filter(Boolean).length === 1 ? '' : 's'}
                          </span>
                        )}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* Abstract — flattened archival typography without heavy boxed backdrop */}
        <section aria-label="Abstract" className="pt-6 border-t border-[var(--rf-border)] space-y-2.5">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
            Abstract
          </h2>
          <p className="max-w-[70ch] text-left text-[15px] sm:text-base text-[var(--rf-ink-primary)] font-serif leading-[1.7]">
            {paper.abstract || 'No abstract recorded for this publication.'}
          </p>
        </section>

        {/* Keywords & Tags */}
        {paper.tags && paper.tags.length > 0 && (
          <section className="pt-1 space-y-2">
            <h3 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
              Keywords &amp; Tags
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {paper.tags.map((tag) => (
                <Badge key={tag} variant="neutral" mono>
                  #{tag}
                </Badge>
              ))}
            </div>
          </section>
        )}

        {/* Collections & Topics Organization Strip */}
        <div className="pt-6 border-t border-[var(--rf-border)] grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Assigned Collections */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
                Assigned Collections
              </h3>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCollectionActionError(null);
                  setShowCollectionModal(true);
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Manage Collections</span>
              </Button>
            </div>

            {collectionActionError && (
              <StatusBanner
                variant="error"
                message={collectionActionError}
                onDismiss={() => setCollectionActionError(null)}
              />
            )}

            <div className="flex flex-wrap gap-2">
              {assignedCollections.length === 0 ? (
                <span className="text-xs text-[var(--rf-text-muted)] italic">
                  Not assigned to any collections yet.
                </span>
              ) : (
                assignedCollections.map((col) => {
                  const colId = col.id || col._id;
                  return (
                    <Badge key={colId} variant="amber" className="gap-1.5 py-1 px-2.5">
                      <Link to={`/collections/${colId}`} className="hover:underline">
                        {col.name}
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleRemoveFromCollection(colId)}
                        disabled={removingCollectionId === colId}
                        className="hover:text-[var(--rf-ink-primary)] p-0.5 rounded-[var(--rf-radius-control)] transition-colors disabled:opacity-50"
                        title="Remove from collection"
                        aria-label="Remove from collection"
                      >
                        {removingCollectionId === colId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <X className="h-3 w-3" />
                        )}
                      </button>
                    </Badge>
                  );
                })
              )}
            </div>
          </section>

          {/* Research Topics */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
                Research Topics
              </h3>
              <Button variant="secondary" size="sm" onClick={handleOpenTopicModal}>
                <Tags className="h-3.5 w-3.5" />
                <span>Manage Topics</span>
              </Button>
            </div>

            {topicActionError && (
              <StatusBanner
                variant="error"
                message={topicActionError}
                onDismiss={() => setTopicActionError(null)}
              />
            )}

            <div className="flex flex-wrap gap-2">
              {paperTopics.length === 0 ? (
                <span className="text-xs text-[var(--rf-text-muted)] italic">
                  No topics assigned yet.
                </span>
              ) : (
                paperTopics.map((topic) => (
                  <Badge key={topic.id} variant="neutral" className="gap-1.5 py-1 px-2.5 text-[var(--rf-ink-primary)]">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: topic.color || '#4F46E5' }}
                    />
                    <Link to={`/topics/${topic.id}`} className="hover:underline">
                      {topic.name}
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleRemoveTopicFromPaper(topic.id)}
                      disabled={removingTopicId === topic.id}
                      className="hover:text-[var(--rf-danger)] p-0.5 rounded-[var(--rf-radius-control)] transition-colors disabled:opacity-50"
                      title="Remove topic"
                      aria-label="Remove topic"
                    >
                      {removingTopicId === topic.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <X className="h-3 w-3" />
                      )}
                    </button>
                  </Badge>
                ))
              )}
            </div>
          </section>
        </div>

        {/* Semantic Embedding Status & Manual Retry */}
        {(() => {
          const currentEmbedding = embeddingState ?? paper?.embedding ?? null;
          const status = currentEmbedding?.status || null;
          const canRetry = status === 'failed' || status === 'outdated';

          const statusMeta = {
            completed: {
              label: 'Completed',
              variant: 'success',
              description: 'Semantic embedding is indexed and ready for semantic search.',
            },
            pending: {
              label: 'Pending',
              variant: 'neutral',
              description: 'Queued for semantic embedding generation.',
            },
            processing: {
              label: 'Processing',
              variant: 'accent',
              description: 'Semantic embedding is currently being generated.',
            },
            failed: {
              label: 'Failed',
              variant: 'danger',
              description: 'Embedding generation failed. You can manually retry queueing this paper.',
            },
            outdated: {
              label: 'Outdated',
              variant: 'amber',
              description: 'Paper content changed since the last embedding was generated.',
            },
          };

          const activeMeta = status ? statusMeta[status] : null;

          return (
            <section
              aria-label="Semantic Embedding Status"
              className="pt-6 border-t border-[var(--rf-border)] space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
                    Semantic Embedding
                  </h3>
                  <Badge variant={activeMeta ? activeMeta.variant : 'neutral'} mono>
                    {activeMeta ? activeMeta.label : 'Status Unavailable'}
                  </Badge>
                </div>

                {canRetry && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleRetryEmbedding}
                    loading={retryingEmbedding}
                  >
                    {!retryingEmbedding && <RefreshCw className="h-3.5 w-3.5" />}
                    <span>{retryingEmbedding ? 'Retrying...' : 'Retry Embedding'}</span>
                  </Button>
                )}
              </div>

              <p className="text-xs text-[var(--rf-text-secondary)]">
                {activeMeta
                  ? activeMeta.description
                  : 'Embedding status is not included in the paper details response.'}
              </p>

              {retrySuccess && (
                <StatusBanner
                  variant="success"
                  message={retrySuccess}
                  onDismiss={() => setRetrySuccess(null)}
                />
              )}

              {retryError && (
                <StatusBanner
                  variant="error"
                  message={retryError}
                  onDismiss={() => setRetryError(null)}
                />
              )}
            </section>
          );
        })()}

        {/* Citations Workspace */}
        <PaperCitationsSection paper={paper} />

        {/* Archival Footer */}
        <footer className="pt-5 border-t border-[var(--rf-border)] flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-[var(--rf-text-muted)] tabular-nums">
          <span>
            Cataloged {new Date(paper.createdAt || paper.addedAt || Date.now()).toLocaleDateString()}
          </span>
          {paper.openAlexId && <span>OpenAlex: {paper.openAlexId}</span>}
        </footer>
      </article>

      {/* Delete Confirmation Modal */}
      <Modal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title="Delete Publication"
        size="sm"
        disableClose={isDeleting}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowDeleteConfirm(false)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleDeletePaper}
              loading={isDeleting}
            >
              <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
            </Button>
          </>
        }
      >
        <p className="text-xs text-[var(--rf-text-secondary)] leading-relaxed">
          Are you sure you want to delete{' '}
          <strong className="font-semibold text-[var(--rf-ink-primary)]">&ldquo;{paper.title}&rdquo;</strong>{' '}
          from your library? This will permanently remove this record from your library.
        </p>

        {deleteError && <StatusBanner variant="error" message={deleteError} />}
      </Modal>

      {/* Collection Modal */}
      <Modal
        open={showCollectionModal}
        onClose={() => setShowCollectionModal(false)}
        title="Organize Collections"
        description="Select the collections this publication belongs to:"
        size="md"
        footer={
          <Button variant="primary" size="sm" onClick={() => setShowCollectionModal(false)}>
            Done
          </Button>
        }
      >
        {collectionModalError && <StatusBanner variant="error" message={collectionModalError} />}

        <div className="space-y-2 max-h-60 overflow-y-auto">
          {collections.length === 0 ? (
            <EmptyState
              compact
              title="No research collections created yet."
              action={
                <Link
                  to="/collections"
                  className="text-xs font-medium text-[var(--rf-accent)] underline hover:text-[var(--rf-accent-deep)]"
                >
                  Go to Collections to create one
                </Link>
              }
            />
          ) : (
            collections.map((col) => {
              const colId = col.id || col._id;
              const isAssigned =
                Array.isArray(col.papers) &&
                col.papers.some((p) => {
                  const pId = typeof p === 'string' ? p : p.id || p._id;
                  return pId === paper?.id;
                });
              const isToggling = togglingColId === colId;

              return (
                <button
                  key={colId}
                  type="button"
                  disabled={isToggling}
                  onClick={() => handleToggleCollection(colId, isAssigned)}
                  className={`w-full text-left p-3 rounded-[var(--rf-radius-control)] border text-xs flex items-center justify-between transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] ${
                    isAssigned
                      ? 'border-[var(--rf-amber-border)] bg-[var(--rf-amber-soft)] text-[var(--rf-amber-text)] font-medium'
                      : 'border-[var(--rf-border)] hover:bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)]'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block font-medium">{col.name}</span>
                    <span className="text-[11px] text-[var(--rf-text-muted)] block mt-0.5 line-clamp-1">
                      {col.description || 'No description provided.'}
                    </span>
                  </div>
                  <div className="shrink-0 ml-3">
                    {isToggling ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--rf-text-muted)]" />
                    ) : isAssigned ? (
                      <Check className="h-4 w-4 text-[var(--rf-amber-text)]" />
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </Modal>

      {/* Manage Topics Modal */}
      <Modal
        open={showTopicModal}
        onClose={() => setShowTopicModal(false)}
        title="Manage Topics"
        description="Assign or remove conceptual research themes for this publication."
        size="md"
        footer={
          <Button variant="primary" size="sm" onClick={() => setShowTopicModal(false)}>
            Done
          </Button>
        }
      >
        {topicModalError && <StatusBanner variant="error" message={topicModalError} />}

        <div className="max-h-64 overflow-y-auto space-y-2">
          {topicsModalLoading ? (
            <LoadingState compact label="Loading topics..." />
          ) : allTopics.length === 0 ? (
            <EmptyState
              compact
              title="No topics available yet."
              action={
                <Link
                  to="/topics"
                  className="text-xs font-medium text-[var(--rf-accent)] hover:underline"
                >
                  Create a Topic
                </Link>
              }
            />
          ) : (
            allTopics.map((topic) => {
              const isAssigned = paperTopics.some((t) => t.id === topic.id);
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => handleToggleTopic(topic, isAssigned)}
                  disabled={togglingTopicId === topic.id}
                  className={`w-full text-left px-3 py-2.5 rounded-[var(--rf-radius-control)] border text-xs flex items-center justify-between transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] ${
                    isAssigned
                      ? 'bg-[var(--rf-bg-subtle)] border-[var(--rf-border-strong)] text-[var(--rf-ink-primary)] font-medium'
                      : 'bg-[var(--rf-bg-surface)] border-[var(--rf-border)] text-[var(--rf-text-secondary)] hover:bg-[var(--rf-bg-subtle)]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: topic.color || '#4F46E5' }}
                    />
                    <span>{topic.name}</span>
                  </span>
                  {togglingTopicId === topic.id ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--rf-text-muted)]" />
                  ) : isAssigned ? (
                    <Check className="h-4 w-4 text-[var(--rf-ink-primary)]" />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </Modal>
    </div>
  );
}
