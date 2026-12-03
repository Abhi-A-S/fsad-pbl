import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  GitCommitHorizontal,
  Plus,
  Trash2,
  Loader2,
  X,
  RefreshCw,
  ExternalLink,
  Search,
} from 'lucide-react';
import { paperApi } from '../services/paperApi.js';
import {
  Badge,
  Button,
  FormField,
  Input,
  LoadingState,
  Modal,
  StatusBanner,
} from './ui/index.js';

const PROVENANCE_LABELS = {
  user_manual: { label: 'Manual', variant: 'accent' },
  openalex: { label: 'OpenAlex', variant: 'neutral' },
  crossref: { label: 'Crossref', variant: 'amber' },
};

function CitationCard({ citation, onRemove, removingId }) {
  const isIncoming = citation.direction === 'incoming';
  const linkedPaper = isIncoming ? citation.sourcePaper : citation.targetPaper;
  const isInternal = citation.resolution === 'internal' && linkedPaper?.id;
  const prov = PROVENANCE_LABELS[citation.provenance?.source] || PROVENANCE_LABELS.user_manual;
  const meta = citation.targetMetadata || {};

  const displayTitle = isInternal
    ? linkedPaper.title || 'Untitled Library Paper'
    : meta.title || citation.targetDoi || citation.targetExternalId || citation.targetExternalKey || 'External Reference';
  const displayAuthors = isInternal ? linkedPaper.authors : meta.authors;
  const displayYear = isInternal ? linkedPaper.year : meta.year;
  const displayVenue = isInternal ? linkedPaper.venue : meta.venue;
  const displayDoi = isInternal ? linkedPaper.doi : citation.targetDoi;

  return (
    <article className="p-3.5 hover:bg-[var(--rf-bg-subtle)] transition-colors flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={isInternal ? 'success' : 'neutral'} mono>
            {isInternal ? 'In Library' : 'External Reference'}
          </Badge>
          <Badge variant={prov.variant} mono>
            {prov.label}
          </Badge>
        </div>

        {isInternal ? (
          <Link
            to={`/library/${linkedPaper.id}`}
            className="block font-serif text-[15px] font-semibold text-[var(--rf-ink-primary)] hover:text-[var(--rf-accent)] transition-colors leading-snug focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] rounded-[var(--rf-radius-control)]"
          >
            {displayTitle}
          </Link>
        ) : (
          <div className="font-serif text-[15px] font-semibold text-[var(--rf-ink-primary)] leading-snug">
            {displayTitle}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[var(--rf-text-secondary)]">
          {Array.isArray(displayAuthors) && displayAuthors.length > 0 && (
            <span>
              {displayAuthors.slice(0, 3).join(', ')}
              {displayAuthors.length > 3 ? ' et al.' : ''}
            </span>
          )}
          {displayYear && (
            <span className="font-mono tabular-nums text-[var(--rf-text-muted)]">{displayYear}</span>
          )}
          {displayVenue && <span className="italic text-[var(--rf-text-muted)]">{displayVenue}</span>}
          {displayDoi && (
            <a
              href={`https://doi.org/${displayDoi}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[var(--rf-accent)] hover:text-[var(--rf-accent-deep)] hover:underline"
            >
              <span>doi:{displayDoi}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {!isInternal && !displayDoi && citation.targetExternalKey && (
            <span className="font-mono text-[var(--rf-text-muted)]">{citation.targetExternalKey}</span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onRemove(citation.id)}
        disabled={removingId === citation.id}
        className="shrink-0 p-1.5 text-[var(--rf-text-muted)] hover:text-[var(--rf-danger)] hover:bg-[var(--rf-danger-soft)] rounded-[var(--rf-radius-control)] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
        title="Remove citation"
        aria-label={`Remove citation ${displayTitle}`}
      >
        {removingId === citation.id ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Trash2 className="h-4 w-4" />
        )}
      </button>
    </article>
  );
}

export default function PaperCitationsSection({ paper }) {
  const paperId = paper?.id;
  const [sourceFilter, setSourceFilter] = useState('all');
  const [outgoingPage, setOutgoingPage] = useState(1);
  const [incomingPage, setIncomingPage] = useState(1);

  const [outgoing, setOutgoing] = useState([]);
  const [outgoingPagination, setOutgoingPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 0 });
  const [incoming, setIncoming] = useState([]);
  const [incomingPagination, setIncomingPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 0 });
  const [summary, setSummary] = useState({ outgoingTotal: 0, incomingTotal: 0 });

  const [citationsLoading, setCitationsLoading] = useState(false);
  const [citationsError, setCitationsError] = useState(null);
  const [removingId, setRemovingId] = useState(null);

  // Extraction state
  const [provider, setProvider] = useState('auto');
  const [extracting, setExtracting] = useState(false);
  const [extractResult, setExtractResult] = useState(null);
  const [extractError, setExtractError] = useState(null);
  const [lastDryRunMode, setLastDryRunMode] = useState(false);

  // Manual Add Citation modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState('internal'); // 'internal' | 'external'
  const [libraryOptions, setLibraryOptions] = useState([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [selectedTargetId, setSelectedTargetId] = useState('');
  const [extDoi, setExtDoi] = useState('');
  const [extOpenAlexId, setExtOpenAlexId] = useState('');
  const [extTitle, setExtTitle] = useState('');
  const [extAuthors, setExtAuthors] = useState('');
  const [extYear, setExtYear] = useState('');
  const [extVenue, setExtVenue] = useState('');
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addError, setAddError] = useState(null);
  const [addSuccess, setAddSuccess] = useState(null);

  const fetchCitations = useCallback(async () => {
    if (!paperId || typeof paperApi.getPaperCitations !== 'function') return;
    setCitationsLoading(true);
    setCitationsError(null);
    try {
      const [outRes, inRes] = await Promise.all([
        paperApi.getPaperCitations(paperId, {
          direction: 'outgoing',
          source: sourceFilter,
          page: outgoingPage,
          limit: 10,
        }),
        paperApi.getPaperCitations(paperId, {
          direction: 'incoming',
          source: sourceFilter,
          page: incomingPage,
          limit: 10,
        }),
      ]);
      setOutgoing(Array.isArray(outRes?.citations) ? outRes.citations : []);
      setOutgoingPagination(outRes?.pagination || { page: 1, limit: 10, total: 0, totalPages: 0 });
      setIncoming(Array.isArray(inRes?.citations) ? inRes.citations : []);
      setIncomingPagination(inRes?.pagination || { page: 1, limit: 10, total: 0, totalPages: 0 });
      if (outRes?.summary) {
        setSummary(outRes.summary);
      }
    } catch (err) {
      setCitationsError(err.message || 'Failed to load citations.');
    } finally {
      setCitationsLoading(false);
    }
  }, [paperId, sourceFilter, outgoingPage, incomingPage]);

  useEffect(() => {
    fetchCitations();
  }, [fetchCitations]);

  const handleExtract = async ({ dryRun = false, openAlexId = null } = {}) => {
    if (!paperId || extracting || typeof paperApi.extractPaperCitations !== 'function') return;
    setExtracting(true);
    setExtractError(null);
    setLastDryRunMode(dryRun);
    try {
      const res = await paperApi.extractPaperCitations(paperId, {
        provider,
        openAlexId,
        dryRun,
      });
      setExtractResult(res);
      if (!dryRun && (res.status === 'completed' || res.status === 'partial_failure')) {
        await fetchCitations();
      }
    } catch (err) {
      setExtractError(err.message || 'Citation extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const handleRemoveCitation = async (edgeId) => {
    if (!paperId || !edgeId || removingId) return;
    setRemovingId(edgeId);
    setCitationsError(null);
    try {
      await paperApi.removePaperCitation(paperId, edgeId);
      await fetchCitations();
    } catch (err) {
      setCitationsError(err.message || 'Failed to remove citation.');
    } finally {
      setRemovingId(null);
    }
  };

  const handleOpenAddModal = async () => {
    setShowAddModal(true);
    setAddError(null);
    setAddSuccess(null);
    setSelectedTargetId('');
    setExtDoi('');
    setExtOpenAlexId('');
    setExtTitle('');
    setExtAuthors('');
    setExtYear('');
    setExtVenue('');

    if (typeof paperApi.getPapers === 'function') {
      setLibraryLoading(true);
      try {
        const res = await paperApi.getPapers({ page: 1, limit: 50 });
        const others = (res?.papers || []).filter((p) => p.id !== paperId);
        setLibraryOptions(others);
      } catch {
        setLibraryOptions([]);
      } finally {
        setLibraryLoading(false);
      }
    }
  };

  const handleAddCitationSubmit = async (e) => {
    e.preventDefault();
    if (!paperId || addSubmitting) return;
    setAddError(null);

    let payload;
    if (addMode === 'internal') {
      if (!selectedTargetId) {
        setAddError('Please select a target paper from your library.');
        return;
      }
      payload = { targetPaperId: selectedTargetId };
    } else {
      const hasDoi = Boolean(extDoi.trim());
      const hasOa = Boolean(extOpenAlexId.trim());
      const parsedAuthors = extAuthors
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      const hasMetaTriple = Boolean(extTitle.trim() && parsedAuthors.length > 0 && extYear.trim());

      if (!hasDoi && !hasOa && !hasMetaTriple) {
        setAddError('Provide a DOI, an OpenAlex ID, or all three of title, first author, and year.');
        return;
      }

      payload = {
        ...(hasDoi ? { doi: extDoi.trim() } : {}),
        ...(hasOa ? { openAlexId: extOpenAlexId.trim() } : {}),
        ...(extTitle.trim() ? { title: extTitle.trim() } : {}),
        ...(parsedAuthors.length > 0 ? { authors: parsedAuthors } : {}),
        ...(extYear.trim() ? { year: Number(extYear.trim()) } : {}),
        ...(extVenue.trim() ? { venue: extVenue.trim() } : {}),
      };
    }

    setAddSubmitting(true);
    try {
      const res = await paperApi.addPaperCitation(paperId, payload);
      setShowAddModal(false);
      setAddSuccess(
        res?.ambiguousMatch
          ? 'Added as an external citation because multiple library papers matched.'
          : res?.created
            ? `Citation added (${res.resolvedAs === 'internal' ? 'linked to library paper' : 'saved as external reference'}).`
            : 'This citation already exists.'
      );
      await fetchCitations();
    } catch (err) {
      setAddError(err.message || 'Failed to add citation.');
    } finally {
      setAddSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Citations Workspace"
      className="pt-6 border-t border-[var(--rf-border)] space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <GitCommitHorizontal className="h-4 w-4 text-[var(--rf-text-muted)]" />
          <h3 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
            Citations
          </h3>
          <span className="text-xs font-mono text-[var(--rf-text-secondary)] tabular-nums">
            ({summary.outgoingTotal} outgoing · {summary.incomingTotal} incoming)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-48">
            <Input
              as="select"
              aria-label="Citation extraction provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              disabled={extracting}
              className="py-1.5 text-xs"
            >
              <option value="auto">Auto (OpenAlex → Crossref)</option>
              <option value="openalex">OpenAlex Only</option>
              <option value="crossref">Crossref Only</option>
            </Input>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleExtract({ dryRun: true })}
            disabled={extracting}
          >
            <Search className="h-3.5 w-3.5" />
            <span>Preview Extract</span>
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={() => handleExtract({ dryRun: false })}
            loading={extracting}
          >
            {!extracting && <RefreshCw className="h-3.5 w-3.5" />}
            <span>{extracting ? 'Extracting...' : 'Extract Citations'}</span>
          </Button>

          <Button variant="secondary" size="sm" onClick={handleOpenAddModal}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Citation</span>
          </Button>
        </div>
      </div>

      {/* Add citation confirmation */}
      {addSuccess && (
        <StatusBanner
          variant="success"
          message={addSuccess}
          onDismiss={() => setAddSuccess(null)}
        />
      )}

      {/* Extraction error banner */}
      {extractError && (
        <StatusBanner
          variant="error"
          message={extractError}
          onDismiss={() => setExtractError(null)}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleExtract({ dryRun: lastDryRunMode })}
            >
              Retry
            </Button>
          }
        />
      )}

      {/* Extraction preview / ambiguous_source / completion / partial_failure panel */}
      {extractResult && (
        <div className="p-4 bg-[var(--rf-bg-subtle)] border border-[var(--rf-border)] rounded-[var(--rf-radius-card)] space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-[var(--rf-ink-primary)]">
              {extractResult.status === 'preview' && 'Citation Extraction Preview (No changes saved)'}
              {extractResult.status === 'completed' && 'Citation Extraction Completed'}
              {extractResult.status === 'partial_failure' && 'Citation Extraction Partially Completed'}
              {extractResult.status === 'no_references' && 'No Outgoing References Found'}
              {extractResult.status === 'ambiguous_source' && 'Select Matching Source Work'}
              {extractResult.providerUsed && (
                <span className="ml-2 font-mono font-normal text-[var(--rf-text-muted)]">
                  [{extractResult.providerUsed}]
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setExtractResult(null)}
              className="text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] p-0.5 rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
              aria-label="Close extraction summary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {extractResult.status === 'ambiguous_source' && (
            <div className="space-y-2">
              <p className="text-[var(--rf-text-secondary)]">
                This paper has no DOI or OpenAlex URL. Select the matching work to extract its references:
              </p>
              <div className="divide-y divide-[var(--rf-border)] bg-[var(--rf-bg-surface)] border border-[var(--rf-border)] rounded-[var(--rf-radius-control)]">
                {(extractResult.candidates || []).map((c) => (
                  <div
                    key={c.openAlexId}
                    className="p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--rf-ink-primary)] truncate">{c.title}</div>
                      <div className="text-[var(--rf-text-muted)] font-mono text-[11px] tabular-nums">
                        {(c.authors || []).slice(0, 2).join(', ')}
                        {c.year ? ` (${c.year})` : ''} · {c.openAlexId}
                      </div>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => handleExtract({ dryRun: lastDryRunMode, openAlexId: c.openAlexId })}
                      disabled={extracting}
                      className="shrink-0"
                    >
                      Select &amp; Extract
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {extractResult.status !== 'ambiguous_source' && (
            <>
              {extractResult.truncated && (
                <StatusBanner
                  variant="warning"
                  message={`Upstream listed ${extractResult.totalReferencesAvailable} references; capped at the first ${extractResult.maxReferencesLimit || 100}.`}
                />
              )}

              <div className="flex flex-wrap gap-3 text-[var(--rf-text-secondary)] font-mono text-[11px] tabular-nums">
                <span>
                  Processed: <strong className="text-[var(--rf-ink-primary)]">{extractResult.processedCount}</strong>
                </span>
                <span>
                  {extractResult.status === 'preview' ? 'New Internal:' : 'Created Internal:'}{' '}
                  <strong className="text-[var(--rf-ink-primary)]">{extractResult.createdInternalCount}</strong>
                </span>
                <span>
                  {extractResult.status === 'preview' ? 'New External:' : 'Created External:'}{' '}
                  <strong className="text-[var(--rf-ink-primary)]">{extractResult.createdExternalCount}</strong>
                </span>
                <span>
                  Already Exists: <strong className="text-[var(--rf-ink-primary)]">{extractResult.alreadyExistsCount}</strong>
                </span>
                {extractResult.skippedIncompleteCount > 0 && (
                  <span>
                    Skipped Incomplete:{' '}
                    <strong className="text-[var(--rf-ink-primary)]">{extractResult.skippedIncompleteCount}</strong>
                  </span>
                )}
                {extractResult.ambiguousCount > 0 && (
                  <span className="text-[var(--rf-amber-text)]">
                    Ambiguous (kept external): <strong>{extractResult.ambiguousCount}</strong>
                  </span>
                )}
                {extractResult.failedCount > 0 && (
                  <span className="text-[var(--rf-danger)]">
                    Failed: <strong>{extractResult.failedCount}</strong>
                  </span>
                )}
              </div>

              {extractResult.partialFailure && (
                <StatusBanner
                  variant="error"
                  title={`Some references failed to save (${extractResult.failedCount}). Previously saved citations were kept; you can safely retry.`}
                  action={
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => handleExtract({ dryRun: false })}
                      disabled={extracting}
                    >
                      Retry Extraction
                    </Button>
                  }
                >
                  <div className="space-y-1 pt-1">
                    {(extractResult.failedReferences || []).slice(0, 5).map((f, idx) => (
                      <div key={idx} className="text-[11px] font-mono">
                        [{f.errorCode}] {f.title || f.targetKey || `Reference #${f.index + 1}`}: {f.reason}
                      </div>
                    ))}
                  </div>
                </StatusBanner>
              )}

              {extractResult.status === 'preview' && (
                <div className="flex items-center gap-2 pt-1">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleExtract({ dryRun: false })}
                    disabled={extracting}
                  >
                    Confirm &amp; Save Citations
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setExtractResult(null)}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Filter & Lists */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="citation-source-filter" className="text-xs text-[var(--rf-text-muted)]">
          Filter by source:
        </label>
        <div className="w-44">
          <Input
            id="citation-source-filter"
            as="select"
            aria-label="Filter citations by source"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              setOutgoingPage(1);
              setIncomingPage(1);
            }}
            className="py-1.5 text-xs"
          >
            <option value="all">All Sources</option>
            <option value="user_manual">Manual Only</option>
            <option value="openalex">OpenAlex Only</option>
            <option value="crossref">Crossref Only</option>
          </Input>
        </div>
      </div>

      {citationsError && <StatusBanner variant="error" message={citationsError} />}

      {citationsLoading ? (
        <LoadingState compact label="Loading citations..." />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Outgoing Citations */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-mono font-semibold text-[var(--rf-text-secondary)] uppercase tracking-[0.06em]">
              Outgoing Citations (References · {outgoingPagination.total})
            </h4>
            {outgoing.length === 0 ? (
              <div className="p-4 border border-dashed border-[var(--rf-border)] rounded-[var(--rf-radius-card)] text-xs text-[var(--rf-text-muted)] italic">
                No outgoing citations recorded.
              </div>
            ) : (
              <div className="bg-[var(--rf-bg-surface)] border border-[var(--rf-border)] rounded-[var(--rf-radius-card)] divide-y divide-[var(--rf-border)]">
                {outgoing.map((c) => (
                  <CitationCard
                    key={c.id}
                    citation={c}
                    onRemove={handleRemoveCitation}
                    removingId={removingId}
                  />
                ))}
              </div>
            )}
            {outgoingPagination.totalPages > 1 && (
              <div className="flex items-center justify-between pt-1 text-xs">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={outgoingPage <= 1}
                  onClick={() => setOutgoingPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <span className="font-mono text-[var(--rf-text-muted)] tabular-nums">
                  Page {outgoingPagination.page} / {outgoingPagination.totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={outgoingPage >= outgoingPagination.totalPages}
                  onClick={() => setOutgoingPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>

          {/* Incoming Citations */}
          <div className="space-y-2.5">
            <h4 className="text-[11px] font-mono font-semibold text-[var(--rf-text-secondary)] uppercase tracking-[0.06em]">
              Incoming Citations (Cited By · {incomingPagination.total})
            </h4>
            {incoming.length === 0 ? (
              <div className="p-4 border border-dashed border-[var(--rf-border)] rounded-[var(--rf-radius-card)] text-xs text-[var(--rf-text-muted)] italic">
                No incoming citations from your library.
              </div>
            ) : (
              <div className="bg-[var(--rf-bg-surface)] border border-[var(--rf-border)] rounded-[var(--rf-radius-card)] divide-y divide-[var(--rf-border)]">
                {incoming.map((c) => (
                  <CitationCard
                    key={c.id}
                    citation={c}
                    onRemove={handleRemoveCitation}
                    removingId={removingId}
                  />
                ))}
              </div>
            )}
            {incomingPagination.totalPages > 1 && (
              <div className="flex items-center justify-between pt-1 text-xs">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={incomingPage <= 1}
                  onClick={() => setIncomingPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <span className="font-mono text-[var(--rf-text-muted)] tabular-nums">
                  Page {incomingPagination.page} / {incomingPagination.totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={incomingPage >= incomingPagination.totalPages}
                  onClick={() => setIncomingPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Manual Add Citation Modal */}
      <Modal
        open={showAddModal}
        onClose={() => !addSubmitting && setShowAddModal(false)}
        title="Add Outgoing Citation"
        size="md"
        disableClose={addSubmitting}
      >
        <form onSubmit={handleAddCitationSubmit} className="space-y-4">
          <div className="flex gap-2 border-b border-[var(--rf-border)] pb-3 text-xs">
            <Button
              variant={addMode === 'internal' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => {
                setAddMode('internal');
                setAddError(null);
              }}
            >
              Library Paper
            </Button>
            <Button
              variant={addMode === 'external' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => {
                setAddMode('external');
                setAddError(null);
              }}
            >
              External Reference
            </Button>
          </div>

          {addMode === 'internal' ? (
            libraryLoading ? (
              <LoadingState compact label="Loading library papers..." />
            ) : (
              <FormField id="target-paper-select" label="Target Paper in Library">
                <Input
                  as="select"
                  value={selectedTargetId}
                  onChange={(e) => setSelectedTargetId(e.target.value)}
                >
                  <option value="">-- Select a paper --</option>
                  {libraryOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} {p.year ? `(${p.year})` : ''}
                    </option>
                  ))}
                </Input>
              </FormField>
            )
          ) : (
            <div className="space-y-3">
              <FormField id="ext-doi" label="DOI (optional)">
                <Input
                  type="text"
                  mono
                  value={extDoi}
                  onChange={(e) => setExtDoi(e.target.value)}
                  placeholder="10.1038/nature14539"
                />
              </FormField>
              <FormField id="ext-oa" label="OpenAlex ID (optional)">
                <Input
                  type="text"
                  mono
                  value={extOpenAlexId}
                  onChange={(e) => setExtOpenAlexId(e.target.value)}
                  placeholder="W2741809807"
                />
              </FormField>
              <FormField id="ext-title" label="Title">
                <Input
                  type="text"
                  value={extTitle}
                  onChange={(e) => setExtTitle(e.target.value)}
                  placeholder="Deep learning"
                />
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField id="ext-authors" label="Authors (comma-separated)">
                  <Input
                    type="text"
                    value={extAuthors}
                    onChange={(e) => setExtAuthors(e.target.value)}
                    placeholder="Yann LeCun, Yoshua Bengio"
                  />
                </FormField>
                <FormField id="ext-year" label="Year">
                  <Input
                    type="number"
                    mono
                    value={extYear}
                    onChange={(e) => setExtYear(e.target.value)}
                    placeholder="2015"
                  />
                </FormField>
              </div>
              <FormField id="ext-venue" label="Venue (optional)">
                <Input
                  type="text"
                  value={extVenue}
                  onChange={(e) => setExtVenue(e.target.value)}
                  placeholder="Nature"
                />
              </FormField>
            </div>
          )}

          {addError && <StatusBanner variant="error" message={addError} />}

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--rf-border)]">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowAddModal(false)}
              disabled={addSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={addSubmitting}>
              <span>{addSubmitting ? 'Saving...' : 'Save Citation'}</span>
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
