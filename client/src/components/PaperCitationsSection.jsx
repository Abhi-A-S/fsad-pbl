import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  GitCommitHorizontal,
  Plus,
  Trash2,
  Loader2,
  AlertCircle,
  Check,
  X,
  RefreshCw,
  ExternalLink,
  Search,
} from 'lucide-react';
import { paperApi } from '../services/paperApi.js';

const PROVENANCE_LABELS = {
  user_manual: { label: 'Manual', className: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  openalex: { label: 'OpenAlex', className: 'bg-sky-50 text-sky-800 border-sky-200' },
  crossref: { label: 'Crossref', className: 'bg-amber-50 text-amber-800 border-amber-200' },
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
    <div className="p-3.5 bg-stone-50/80 border border-stone-200/80 rounded-lg flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono font-medium ${
              isInternal
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-stone-100 text-stone-700 border-stone-200'
            }`}
          >
            {isInternal ? 'In Library' : 'External Reference'}
          </span>
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono font-medium ${prov.className}`}
          >
            {prov.label}
          </span>
        </div>

        {isInternal ? (
          <Link
            to={`/library/${linkedPaper.id}`}
            className="block text-sm font-medium text-stone-900 hover:text-amber-700 hover:underline leading-snug"
          >
            {displayTitle}
          </Link>
        ) : (
          <div className="text-sm font-medium text-stone-900 leading-snug">{displayTitle}</div>
        )}

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-stone-500">
          {Array.isArray(displayAuthors) && displayAuthors.length > 0 && (
            <span>
              {displayAuthors.slice(0, 3).join(', ')}
              {displayAuthors.length > 3 ? ' et al.' : ''}
            </span>
          )}
          {displayYear && <span className="font-mono">{displayYear}</span>}
          {displayVenue && <span className="italic">{displayVenue}</span>}
          {displayDoi && (
            <a
              href={`https://doi.org/${displayDoi}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-mono text-amber-700 hover:underline"
            >
              <span>doi:{displayDoi}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {!isInternal && !displayDoi && citation.targetExternalKey && (
            <span className="font-mono text-stone-400">{citation.targetExternalKey}</span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onRemove(citation.id)}
        disabled={removingId === citation.id}
        className="shrink-0 p-1.5 text-stone-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors disabled:opacity-50"
        title="Remove citation"
        aria-label={`Remove citation ${displayTitle}`}
      >
        {removingId === citation.id ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Trash2 className="h-4 w-4" />
        )}
      </button>
    </div>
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
      className="pt-5 border-t border-stone-100 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <GitCommitHorizontal className="h-4 w-4 text-stone-500" />
          <h3 className="text-xs font-mono uppercase tracking-wider text-stone-400 font-semibold">
            Citations
          </h3>
          <span className="text-xs font-mono text-stone-500">
            ({summary.outgoingTotal} outgoing · {summary.incomingTotal} incoming)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Citation extraction provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            disabled={extracting}
            className="px-2.5 py-1.5 bg-white border border-stone-200 rounded-md text-xs text-stone-700"
          >
            <option value="auto">Auto (OpenAlex → Crossref)</option>
            <option value="openalex">OpenAlex Only</option>
            <option value="crossref">Crossref Only</option>
          </select>

          <button
            type="button"
            onClick={() => handleExtract({ dryRun: true })}
            disabled={extracting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 rounded-md text-xs font-medium transition-colors disabled:opacity-50"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Preview Extract</span>
          </button>

          <button
            type="button"
            onClick={() => handleExtract({ dryRun: false })}
            disabled={extracting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-stone-900 hover:bg-stone-800 text-stone-100 rounded-md text-xs font-medium transition-colors disabled:opacity-50"
          >
            {extracting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Extracting...</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Extract Citations</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleOpenAddModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 rounded-md text-xs font-medium transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Citation</span>
          </button>
        </div>
      </div>

      {/* Add citation confirmation */}
      {addSuccess && (
        <div className="p-2.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Check className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{addSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setAddSuccess(null)}
            className="text-emerald-700 hover:text-emerald-950 p-0.5"
            aria-label="Dismiss citation confirmation"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Extraction error banner */}
      {extractError && (
        <div className="p-3 bg-red-50 text-red-700 border border-red-200 rounded-md text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{extractError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExtract({ dryRun: lastDryRunMode })}
              className="px-2 py-1 bg-white border border-red-200 rounded text-red-700 hover:bg-red-100 font-medium"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setExtractError(null)}
              aria-label="Dismiss extraction error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Extraction preview / ambiguous_source / completion / partial_failure panel */}
      {extractResult && (
        <div className="p-4 bg-stone-50 border border-stone-200 rounded-lg space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-stone-800">
              {extractResult.status === 'preview' && 'Citation Extraction Preview (No changes saved)'}
              {extractResult.status === 'completed' && 'Citation Extraction Completed'}
              {extractResult.status === 'partial_failure' && 'Citation Extraction Partially Completed'}
              {extractResult.status === 'no_references' && 'No Outgoing References Found'}
              {extractResult.status === 'ambiguous_source' && 'Select Matching Source Work'}
              {extractResult.providerUsed && (
                <span className="ml-2 font-mono font-normal text-stone-500">
                  [{extractResult.providerUsed}]
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setExtractResult(null)}
              className="text-stone-400 hover:text-stone-700"
              aria-label="Close extraction summary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {extractResult.status === 'ambiguous_source' && (
            <div className="space-y-2">
              <p className="text-stone-600">
                This paper has no DOI or OpenAlex URL. Select the matching work to extract its references:
              </p>
              <div className="space-y-1.5">
                {(extractResult.candidates || []).map((c) => (
                  <div
                    key={c.openAlexId}
                    className="p-2.5 bg-white border border-stone-200 rounded flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-stone-900 truncate">{c.title}</div>
                      <div className="text-stone-500">
                        {(c.authors || []).slice(0, 2).join(', ')}
                        {c.year ? ` (${c.year})` : ''} · <span className="font-mono">{c.openAlexId}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleExtract({ dryRun: lastDryRunMode, openAlexId: c.openAlexId })}
                      disabled={extracting}
                      className="shrink-0 px-2.5 py-1 bg-stone-900 text-stone-100 rounded hover:bg-stone-800 font-medium"
                    >
                      Select &amp; Extract
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {extractResult.status !== 'ambiguous_source' && (
            <>
              {extractResult.truncated && (
                <div className="p-2 bg-amber-50 text-amber-800 border border-amber-200 rounded">
                  Upstream listed {extractResult.totalReferencesAvailable} references; capped at the first{' '}
                  {extractResult.maxReferencesLimit || 100}.
                </div>
              )}

              <div className="flex flex-wrap gap-3 text-stone-700">
                <span>Processed: <strong>{extractResult.processedCount}</strong></span>
                <span>
                  {extractResult.status === 'preview' ? 'New Internal:' : 'Created Internal:'}{' '}
                  <strong>{extractResult.createdInternalCount}</strong>
                </span>
                <span>
                  {extractResult.status === 'preview' ? 'New External:' : 'Created External:'}{' '}
                  <strong>{extractResult.createdExternalCount}</strong>
                </span>
                <span>Already Exists: <strong>{extractResult.alreadyExistsCount}</strong></span>
                {extractResult.skippedIncompleteCount > 0 && (
                  <span>Skipped Incomplete: <strong>{extractResult.skippedIncompleteCount}</strong></span>
                )}
                {extractResult.ambiguousCount > 0 && (
                  <span className="text-amber-800">
                    Ambiguous (kept external): <strong>{extractResult.ambiguousCount}</strong>
                  </span>
                )}
                {extractResult.failedCount > 0 && (
                  <span className="text-red-700">
                    Failed: <strong>{extractResult.failedCount}</strong>
                  </span>
                )}
              </div>

              {extractResult.partialFailure && (
                <div className="p-2.5 bg-red-50 text-red-800 border border-red-200 rounded space-y-1">
                  <div className="font-medium">
                    Some references failed to save ({extractResult.failedCount}). Previously saved citations were kept; you can safely retry.
                  </div>
                  {(extractResult.failedReferences || []).slice(0, 5).map((f, idx) => (
                    <div key={idx} className="text-[11px] font-mono">
                      [{f.errorCode}] {f.title || f.targetKey || `Reference #${f.index + 1}`}: {f.reason}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => handleExtract({ dryRun: false })}
                    disabled={extracting}
                    className="mt-1 px-2.5 py-1 bg-red-700 text-white rounded hover:bg-red-800 font-medium"
                  >
                    Retry Extraction
                  </button>
                </div>
              )}

              {extractResult.status === 'preview' && (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleExtract({ dryRun: false })}
                    disabled={extracting}
                    className="px-3 py-1.5 bg-stone-900 text-stone-100 rounded hover:bg-stone-800 font-medium"
                  >
                    Confirm &amp; Save Citations
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtractResult(null)}
                    className="px-3 py-1.5 bg-white border border-stone-200 text-stone-700 rounded hover:bg-stone-100 font-medium"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Filter & Lists */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-stone-500">Filter by source:</span>
        <select
          aria-label="Filter citations by source"
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value);
            setOutgoingPage(1);
            setIncomingPage(1);
          }}
          className="px-2.5 py-1 bg-white border border-stone-200 rounded-md text-xs text-stone-700"
        >
          <option value="all">All Sources</option>
          <option value="user_manual">Manual Only</option>
          <option value="openalex">OpenAlex Only</option>
          <option value="crossref">Crossref Only</option>
        </select>
      </div>

      {citationsError && (
        <div className="p-2.5 bg-red-50 text-red-700 border border-red-200 rounded-md text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{citationsError}</span>
        </div>
      )}

      {citationsLoading ? (
        <div className="py-4 flex items-center gap-2 text-xs text-stone-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading citations...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Outgoing Citations */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-stone-700 uppercase tracking-wide">
              Outgoing Citations (References · {outgoingPagination.total})
            </h4>
            {outgoing.length === 0 ? (
              <p className="text-xs text-stone-400 italic py-2">No outgoing citations recorded.</p>
            ) : (
              <div className="space-y-2">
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
                <button
                  type="button"
                  disabled={outgoingPage <= 1}
                  onClick={() => setOutgoingPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 border border-stone-200 rounded disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="font-mono text-stone-500">
                  Page {outgoingPagination.page} / {outgoingPagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={outgoingPage >= outgoingPagination.totalPages}
                  onClick={() => setOutgoingPage((p) => p + 1)}
                  className="px-2 py-1 border border-stone-200 rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>

          {/* Incoming Citations */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-stone-700 uppercase tracking-wide">
              Incoming Citations (Cited By · {incomingPagination.total})
            </h4>
            {incoming.length === 0 ? (
              <p className="text-xs text-stone-400 italic py-2">No incoming citations from your library.</p>
            ) : (
              <div className="space-y-2">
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
                <button
                  type="button"
                  disabled={incomingPage <= 1}
                  onClick={() => setIncomingPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 border border-stone-200 rounded disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="font-mono text-stone-500">
                  Page {incomingPagination.page} / {incomingPagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={incomingPage >= incomingPagination.totalPages}
                  onClick={() => setIncomingPage((p) => p + 1)}
                  className="px-2 py-1 border border-stone-200 rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Manual Add Citation Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 backdrop-blur-xs p-4">
          <form
            onSubmit={handleAddCitationSubmit}
            className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl border border-stone-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-stone-900">Add Outgoing Citation</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-stone-400 hover:text-stone-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex gap-2 border-b border-stone-100 pb-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setAddMode('internal');
                  setAddError(null);
                }}
                className={`px-3 py-1.5 rounded-md font-medium ${
                  addMode === 'internal'
                    ? 'bg-stone-900 text-stone-100'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                Library Paper
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddMode('external');
                  setAddError(null);
                }}
                className={`px-3 py-1.5 rounded-md font-medium ${
                  addMode === 'external'
                    ? 'bg-stone-900 text-stone-100'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                External Reference
              </button>
            </div>

            {addMode === 'internal' ? (
              <div className="space-y-1.5">
                <label htmlFor="target-paper-select" className="block text-xs font-medium text-stone-700">
                  Target Paper in Library
                </label>
                {libraryLoading ? (
                  <div className="text-xs text-stone-500 py-2 flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Loading library papers...</span>
                  </div>
                ) : (
                  <select
                    id="target-paper-select"
                    value={selectedTargetId}
                    onChange={(e) => setSelectedTargetId(e.target.value)}
                    className="w-full px-3 py-2 border border-stone-200 rounded-md text-xs bg-white"
                  >
                    <option value="">-- Select a paper --</option>
                    {libraryOptions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} {p.year ? `(${p.year})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 text-xs">
                <div>
                  <label htmlFor="ext-doi" className="block font-medium text-stone-700 mb-1">
                    DOI (optional)
                  </label>
                  <input
                    id="ext-doi"
                    type="text"
                    value={extDoi}
                    onChange={(e) => setExtDoi(e.target.value)}
                    placeholder="10.1038/nature14539"
                    className="w-full px-3 py-1.5 border border-stone-200 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="ext-oa" className="block font-medium text-stone-700 mb-1">
                    OpenAlex ID (optional)
                  </label>
                  <input
                    id="ext-oa"
                    type="text"
                    value={extOpenAlexId}
                    onChange={(e) => setExtOpenAlexId(e.target.value)}
                    placeholder="W2741809807"
                    className="w-full px-3 py-1.5 border border-stone-200 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="ext-title" className="block font-medium text-stone-700 mb-1">
                    Title
                  </label>
                  <input
                    id="ext-title"
                    type="text"
                    value={extTitle}
                    onChange={(e) => setExtTitle(e.target.value)}
                    placeholder="Deep learning"
                    className="w-full px-3 py-1.5 border border-stone-200 rounded-md"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="ext-authors" className="block font-medium text-stone-700 mb-1">
                      Authors (comma-separated)
                    </label>
                    <input
                      id="ext-authors"
                      type="text"
                      value={extAuthors}
                      onChange={(e) => setExtAuthors(e.target.value)}
                      placeholder="Yann LeCun, Yoshua Bengio"
                      className="w-full px-3 py-1.5 border border-stone-200 rounded-md"
                    />
                  </div>
                  <div>
                    <label htmlFor="ext-year" className="block font-medium text-stone-700 mb-1">
                      Year
                    </label>
                    <input
                      id="ext-year"
                      type="number"
                      value={extYear}
                      onChange={(e) => setExtYear(e.target.value)}
                      placeholder="2015"
                      className="w-full px-3 py-1.5 border border-stone-200 rounded-md"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="ext-venue" className="block font-medium text-stone-700 mb-1">
                    Venue (optional)
                  </label>
                  <input
                    id="ext-venue"
                    type="text"
                    value={extVenue}
                    onChange={(e) => setExtVenue(e.target.value)}
                    placeholder="Nature"
                    className="w-full px-3 py-1.5 border border-stone-200 rounded-md"
                  />
                </div>
              </div>
            )}

            {addError && (
              <div className="p-2.5 bg-red-50 text-red-700 border border-red-200 rounded-md text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{addError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-stone-100">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                disabled={addSubmitting}
                className="px-3 py-1.5 border border-stone-200 rounded-md text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addSubmitting}
                className="px-3 py-1.5 bg-stone-900 text-stone-100 rounded-md text-xs font-medium hover:bg-stone-800 disabled:opacity-50"
              >
                {addSubmitting ? 'Saving...' : 'Save Citation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
