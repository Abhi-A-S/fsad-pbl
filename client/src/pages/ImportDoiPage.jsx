import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  Check,
  CheckCircle2,
  Save,
  Edit3,
  Globe,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import {
  Badge,
  Button,
  FormField,
  Input,
  PageHeader,
  StatusBanner,
} from '../components/ui/index.js';

export default function ImportDoiPage() {
  const navigate = useNavigate();
  const { lookupDoi, addPaper, checkDuplicateDoi, collections, addPaperToCollection } = useLibrary();

  const [entryMode, setEntryMode] = useState('doi');

  const [doiInput, setDoiInput] = useState('10.1038/nature14539');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const [metadata, setMetadata] = useState(null);
  const [saveLoading, setSaveLoading] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [partialSaveWarning, setPartialSaveWarning] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [selectedCollections, setSelectedCollections] = useState([]);

  const handleSwitchToManual = (initialDoi = '') => {
    setEntryMode('manual');
    setLookupError('');
    setSaveError('');
    setPartialSaveWarning('');
    setSavedSuccess(false);
    setMetadata({
      title: '',
      authors: [],
      abstract: '',
      doi: initialDoi || '',
      arxivId: '',
      year: '',
      publicationDate: '',
      venue: '',
      publisher: '',
      url: '',
      tags: [],
    });
  };

  const handleSwitchToDoi = () => {
    setEntryMode('doi');
    setSaveError('');
    setPartialSaveWarning('');
    setSavedSuccess(false);
    if (!metadata || !metadata.title) {
      setMetadata(null);
    }
  };

  const handleLookup = async (e) => {
    e.preventDefault();
    const cleanDoi = doiInput.trim();
    if (!cleanDoi) return;

    setLookupError('');
    setSaveError('');
    setPartialSaveWarning('');
    setSavedSuccess(false);

    if (checkDuplicateDoi(cleanDoi)) {
      setLookupError(`Notice: DOI "${cleanDoi}" already exists in your library.`);
      return;
    }

    setLookupLoading(true);
    try {
      const res = await lookupDoi(cleanDoi);
      if (res.success && res.data) {
        setMetadata({
          title: res.data.title || '',
          authors: Array.isArray(res.data.authors) ? res.data.authors : [],
          abstract: res.data.abstract || '',
          doi: res.data.doi || cleanDoi,
          arxivId: res.data.arxivId || '',
          year: res.data.year || '',
          publicationDate: res.data.publicationDate || '',
          venue: res.data.venue || '',
          publisher: res.data.publisher || '',
          url: res.data.url || '',
          tags: Array.isArray(res.data.tags) ? res.data.tags : ['DOI-Import'],
        });
      } else {
        const errorMsg =
          res.error ||
          (res.status === 404
            ? 'DOI not found. Please verify the DOI or enter the paper manually.'
            : res.status === 429
            ? 'Metadata provider rate limit exceeded. Please wait a moment and try again.'
            : 'Failed to resolve DOI metadata. Please verify or enter manually.');
        setLookupError(errorMsg);
      }
    } catch (err) {
      setLookupError(err.message || 'An error occurred during metadata resolution.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleFieldChange = (field, value) => {
    setMetadata((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleAuthorsChange = (value) => {
    setMetadata((prev) => ({
      ...prev,
      authors: value.split(',').map((a) => a.trim()).filter(Boolean),
    }));
  };

  const handleTagsChange = (value) => {
    setMetadata((prev) => ({
      ...prev,
      tags: value.split(',').map((t) => t.trim()).filter(Boolean),
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saveLoading || savedSuccess) return;

    setSaveError('');
    setPartialSaveWarning('');

    const title = metadata?.title?.trim();
    if (!title) {
      setSaveError('Publication title is required.');
      return;
    }

    const authors = Array.isArray(metadata?.authors)
      ? metadata.authors.map((a) => a.trim()).filter(Boolean)
      : [];
    if (authors.length === 0) {
      setSaveError('At least one author is required.');
      return;
    }

    const payload = {
      title,
      authors,
    };

    if (metadata.abstract && typeof metadata.abstract === 'string' && metadata.abstract.trim()) {
      payload.abstract = metadata.abstract.trim();
    }

    if (metadata.doi && typeof metadata.doi === 'string' && metadata.doi.trim()) {
      payload.doi = metadata.doi.trim();
    }

    if (metadata.arxivId && typeof metadata.arxivId === 'string' && metadata.arxivId.trim()) {
      payload.arxivId = metadata.arxivId.trim();
    }

    if (metadata.year !== '' && metadata.year !== null && metadata.year !== undefined) {
      const yearNum = parseInt(metadata.year, 10);
      if (!isNaN(yearNum)) {
        payload.year = yearNum;
      }
    }

    if (
      metadata.publicationDate &&
      typeof metadata.publicationDate === 'string' &&
      metadata.publicationDate.trim()
    ) {
      payload.publicationDate = metadata.publicationDate.trim();
    }

    if (metadata.venue && typeof metadata.venue === 'string' && metadata.venue.trim()) {
      payload.venue = metadata.venue.trim();
    }

    if (metadata.publisher && typeof metadata.publisher === 'string' && metadata.publisher.trim()) {
      payload.publisher = metadata.publisher.trim();
    }

    if (metadata.url && typeof metadata.url === 'string' && metadata.url.trim()) {
      payload.url = metadata.url.trim();
    }

    if (Array.isArray(metadata.tags) && metadata.tags.length > 0) {
      payload.tags = metadata.tags.map((t) => t.trim()).filter(Boolean);
    }

    setSaveLoading(true);
    try {
      const createdPaper = await addPaper(payload);
      const paperId = createdPaper.id || createdPaper._id;

      if (selectedCollections.length > 0) {
        const results = await Promise.allSettled(
          selectedCollections.map((colId) => addPaperToCollection(colId, paperId))
        );
        const failed = results.filter((r) => r.status === 'rejected');
        if (failed.length > 0) {
          setPartialSaveWarning(
            `Paper saved to library, but failed to assign to ${failed.length} collection(s). You can manage collections from the publication details page.`
          );
          setSaveLoading(false);
          setTimeout(() => {
            navigate(`/library/${paperId}`);
          }, 2500);
          return;
        }
      }

      setSavedSuccess(true);
      setTimeout(() => {
        navigate(`/library/${paperId}`);
      }, 700);
    } catch (err) {
      if (err.status === 409) {
        setSaveError('A paper with this DOI already exists in your library.');
      } else {
        setSaveError(err.message || 'Failed to save paper to library.');
      }
    } finally {
      setSaveLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Publication Ingestion & Cataloging"
        description="Resolve verified bibliographic records by DOI across Crossref, DataCite, arXiv, and OpenAlex, or enter records manually."
        actions={
          <div
            role="group"
            aria-label="Import entry mode"
            className="inline-flex rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] bg-[var(--rf-bg-subtle)] p-0.5"
          >
            <button
              type="button"
              aria-pressed={entryMode === 'doi'}
              onClick={handleSwitchToDoi}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                entryMode === 'doi'
                  ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] shadow-[var(--rf-shadow-card)]'
                  : 'text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)]'
              }`}
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lookup via DOI</span>
            </button>
            <button
              type="button"
              aria-pressed={entryMode === 'manual'}
              onClick={() => handleSwitchToManual()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                entryMode === 'manual'
                  ? 'bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] shadow-[var(--rf-shadow-card)]'
                  : 'text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)]'
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Manual Entry</span>
            </button>
          </div>
        }
      />

      {/* Primary Workflow: DOI Lookup */}
      {entryMode === 'doi' && (
        <section
          aria-label="DOI Metadata Lookup"
          className="bg-[var(--rf-bg-surface)] p-6 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] space-y-4"
        >
          <form onSubmit={handleLookup} className="space-y-3">
            <FormField
              id="doi-lookup-input"
              label="Digital Object Identifier (DOI)"
              hint={
                <span>
                  Supports bare DOIs,{' '}
                  <code className="font-mono text-[var(--rf-ink-primary)]">
                    https://doi.org/...
                  </code>{' '}
                  links, Crossref DOIs (
                  <code className="font-mono text-[var(--rf-ink-primary)]">
                    10.1038/nature14539
                  </code>
                  ), and DataCite / arXiv DOIs (
                  <code className="font-mono text-[var(--rf-ink-primary)]">
                    10.48550/arXiv.1706.03762
                  </code>
                  ).
                </span>
              }
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  id="doi-lookup-input"
                  type="text"
                  required
                  mono
                  value={doiInput}
                  onChange={(e) => setDoiInput(e.target.value)}
                  placeholder="10.xxxx/xxxxx"
                  className="flex-1"
                />
                <Button type="submit" loading={lookupLoading} className="shrink-0">
                  {!lookupLoading && <Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>{lookupLoading ? 'Resolving...' : 'Lookup Metadata'}</span>
                </Button>
              </div>
            </FormField>
          </form>

          <div className="pt-2 border-t border-[var(--rf-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--rf-text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>You can review and edit all resolved fields before saving.</span>
            </span>
            <button
              type="button"
              onClick={() => handleSwitchToManual()}
              className="text-xs font-medium text-[var(--rf-accent)] hover:text-[var(--rf-accent-deep)] underline underline-offset-2 cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              Prefer to enter fields manually?
            </button>
          </div>

          {lookupError && (
            <StatusBanner
              variant="error"
              message={lookupError}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleSwitchToManual(doiInput)}
                >
                  Enter manually instead
                </Button>
              }
            />
          )}
        </section>
      )}

      {/* Secondary Workflow Notice: Manual Entry */}
      {entryMode === 'manual' && (
        <StatusBanner
          variant="info"
          title="Manual Publication Entry"
          message="Enter bibliographic details directly. Publication title and at least one author are required; DOI, abstract, venue, and links are optional."
        />
      )}

      {/* Shared Metadata Verification & Edit Form */}
      {metadata && (
        <form
          onSubmit={handleSave}
          className="bg-[var(--rf-bg-surface)] p-6 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--rf-border)] pb-4">
            <div className="space-y-0.5">
              <h2 className="font-serif text-lg font-semibold text-[var(--rf-ink-primary)]">
                {entryMode === 'manual'
                  ? 'Manual Paper Metadata'
                  : 'Bibliographic Metadata Verification'}
              </h2>
              <p className="text-xs text-[var(--rf-text-secondary)]">
                {entryMode === 'manual'
                  ? 'Complete publication fields below and save to your personal library.'
                  : 'Review and refine resolved metadata before adding this record to your library.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {metadata.arxivId && (
                <Badge variant="amber" mono>
                  arXiv: {metadata.arxivId}
                </Badge>
              )}
              <Badge variant="success">
                {entryMode === 'manual' ? 'Manual Record' : 'Ready for Review'}
              </Badge>
            </div>
          </div>

          {saveError && <StatusBanner variant="error" message={saveError} />}
          {partialSaveWarning && (
            <StatusBanner variant="warning" message={partialSaveWarning} />
          )}

          <div className="space-y-4">
            <FormField id="meta-title" label="Publication Title" required>
              <Input
                type="text"
                required
                value={metadata.title || ''}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                placeholder="e.g. Attention Is All You Need"
                className="font-serif font-medium"
              />
            </FormField>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                id="meta-authors"
                label="Authors (comma-separated)"
                required
              >
                <Input
                  type="text"
                  required
                  value={metadata.authors ? metadata.authors.join(', ') : ''}
                  onChange={(e) => handleAuthorsChange(e.target.value)}
                  placeholder="e.g. Yann LeCun, Yoshua Bengio, Geoffrey Hinton"
                />
              </FormField>

              <FormField id="meta-year" label="Publication Year">
                <Input
                  type="number"
                  mono
                  value={metadata.year ?? ''}
                  onChange={(e) => handleFieldChange('year', e.target.value)}
                  placeholder="e.g. 2024"
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                id="meta-doi"
                label={`Digital Object Identifier (DOI)${
                  entryMode === 'manual' ? ' (Optional)' : ''
                }`}
              >
                <Input
                  type="text"
                  mono
                  value={metadata.doi || ''}
                  onChange={(e) => handleFieldChange('doi', e.target.value)}
                  placeholder="10.xxxx/xxxxx"
                />
              </FormField>

              <FormField id="meta-venue" label="Journal / Venue">
                <Input
                  type="text"
                  value={metadata.venue || ''}
                  onChange={(e) => handleFieldChange('venue', e.target.value)}
                  placeholder="e.g. Nature, NeurIPS, IEEE Trans."
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField id="meta-publisher" label="Publisher">
                <Input
                  type="text"
                  value={metadata.publisher || ''}
                  onChange={(e) => handleFieldChange('publisher', e.target.value)}
                  placeholder="e.g. Springer, IEEE, ACM"
                />
              </FormField>

              <FormField id="meta-url" label="Canonical URL">
                <Input
                  type="url"
                  mono
                  value={metadata.url || ''}
                  onChange={(e) => handleFieldChange('url', e.target.value)}
                  placeholder="https://..."
                />
              </FormField>
            </div>

            <FormField id="meta-abstract" label="Abstract">
              <Input
                as="textarea"
                rows={4}
                value={metadata.abstract || ''}
                onChange={(e) => handleFieldChange('abstract', e.target.value)}
                placeholder="Enter or paste paper abstract..."
                className="font-serif leading-relaxed"
              />
            </FormField>

            <FormField id="meta-tags" label="Tags & Topic Keywords (comma-separated)">
              <Input
                type="text"
                value={metadata.tags ? metadata.tags.join(', ') : ''}
                onChange={(e) => handleTagsChange(e.target.value)}
                placeholder="Deep Learning, NLP, Architecture"
              />
            </FormField>

            {/* Collection assignment */}
            <fieldset className="space-y-2">
              <legend className="text-[13px] font-medium text-[var(--rf-text-secondary)]">
                Assign to Initial Collection
              </legend>
              {collections.length === 0 ? (
                <p className="text-xs text-[var(--rf-text-muted)]">
                  No collections created yet. You can assign collections later from the paper dossier.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {collections.map((col) => {
                    const colId = col.id || col._id;
                    const isChecked = selectedCollections.includes(colId);
                    return (
                      <button
                        type="button"
                        key={colId}
                        aria-pressed={isChecked}
                        onClick={() => {
                          setSelectedCollections((prev) =>
                            isChecked ? prev.filter((id) => id !== colId) : [...prev, colId]
                          );
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--rf-radius-control)] text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)] ${
                          isChecked
                            ? 'bg-[var(--rf-amber-soft)] text-[var(--rf-amber-text)] border-[var(--rf-amber-border)]'
                            : 'bg-[var(--rf-bg-subtle)] text-[var(--rf-text-secondary)] border-[var(--rf-border)] hover:border-[var(--rf-border-strong)] hover:text-[var(--rf-ink-primary)]'
                        }`}
                      >
                        {isChecked && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                        <span>{col.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </fieldset>
          </div>

          <div className="pt-4 border-t border-[var(--rf-border)] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[var(--rf-text-muted)] font-mono">
              {metadata.doi ? `DOI: ${metadata.doi}` : 'No DOI assigned'}
            </span>
            <Button
              type="submit"
              size="lg"
              loading={saveLoading}
              disabled={savedSuccess}
              className="text-xs"
            >
              {savedSuccess ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  <span>Added to Library! Redirecting...</span>
                </>
              ) : saveLoading ? (
                <span>Saving publication...</span>
              ) : (
                <>
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>Confirm & Save to Library</span>
                </>
              )}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
