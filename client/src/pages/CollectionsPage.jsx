import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  FolderKanban,
  Plus,
  Trash2,
  ArrowRight,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import {
  Badge,
  Button,
  EmptyState,
  FormField,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  StatusBanner,
} from '../components/ui/index.js';

export default function CollectionsPage() {
  const {
    collections,
    collectionsLoading,
    collectionsError,
    fetchCollections,
    createCollection,
    removePaperFromCollection,
  } = useLibrary();
  const { id: activeColId } = useParams();

  const [newColName, setNewColName] = useState('');
  const [newColDesc, setNewColDesc] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createError, setCreateError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [removingPaperId, setRemovingPaperId] = useState(null);
  const [removeError, setRemoveError] = useState(null);

  const handleOpenCreateModal = () => {
    setNewColName('');
    setNewColDesc('');
    setCreateError(null);
    setShowCreateModal(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    const trimmedName = newColName.trim();
    if (!trimmedName) {
      setCreateError('Collection name is required');
      return;
    }
    if (trimmedName.length > 100) {
      setCreateError('Collection name cannot exceed 100 characters');
      return;
    }

    setIsSubmitting(true);
    setCreateError(null);

    try {
      await createCollection(trimmedName, newColDesc.trim());
      setNewColName('');
      setNewColDesc('');
      setShowCreateModal(false);
    } catch (err) {
      setCreateError(err.message || 'Failed to create collection');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedCollection = activeColId
    ? collections.find((c) => c.id === activeColId || c._id === activeColId)
    : null;

  const handleRemovePaper = async (paperId) => {
    if (!selectedCollection) return;
    setRemovingPaperId(paperId);
    setRemoveError(null);
    try {
      await removePaperFromCollection(selectedCollection.id, paperId);
    } catch (err) {
      setRemoveError(err.message || 'Failed to remove paper from collection');
    } finally {
      setRemovingPaperId(null);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header */}
      <PageHeader
        title="Research Collections"
        description="Group, curate, and structure your papers into thematic research dossiers."
        actions={
          <Button variant="primary" size="sm" onClick={handleOpenCreateModal}>
            <Plus className="h-4 w-4" />
            <span>New Collection</span>
          </Button>
        }
      />

      {/* Global Error Banner */}
      {collectionsError && (
        <StatusBanner
          variant="error"
          title="Error Loading Collections"
          message={collectionsError}
          action={
            <Button variant="secondary" size="sm" onClick={() => fetchCollections()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </Button>
          }
        />
      )}

      {/* Loading State */}
      {collectionsLoading && collections.length === 0 && (
        <LoadingState
          label="Loading Research Collections"
          detail="Retrieving research dossiers..."
        />
      )}

      {/* Empty State */}
      {!collectionsLoading && !collectionsError && collections.length === 0 && (
        <div className="max-w-lg mx-auto">
          <EmptyState
            icon={FolderKanban}
            title="No Research Collections Yet"
            description='Organize your papers into thematic dossiers such as "LLM Reasoning", "Quantum Error Correction", or "Survey Papers".'
            action={
              <Button variant="primary" size="sm" onClick={handleOpenCreateModal}>
                <Plus className="h-4 w-4" />
                <span>Create Your First Collection</span>
              </Button>
            }
          />
        </div>
      )}

      {/* Collections Grid */}
      {collections.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {collections.map((col) => {
            const colId = col.id || col._id;
            const paperCount = Array.isArray(col.papers) ? col.papers.length : 0;
            const isActive = Boolean(activeColId) && activeColId === colId;

            return (
              <article
                key={colId}
                className={`p-5 rounded-[var(--rf-radius-card)] border transition-colors flex flex-col justify-between shadow-[var(--rf-shadow-card)] ${
                  isActive
                    ? 'border-[var(--rf-accent)] bg-[var(--rf-accent-soft)]/35 ring-1 ring-[var(--rf-accent-soft)]'
                    : 'border-[var(--rf-border)] bg-[var(--rf-bg-surface)] hover:border-[var(--rf-border-strong)]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="h-7 w-7 rounded-[var(--rf-radius-control)] bg-[var(--rf-amber-soft)] text-[var(--rf-amber-text)] border border-[var(--rf-amber-border)] flex items-center justify-center">
                      <FolderKanban className="h-4 w-4" />
                    </div>
                    <Badge variant={isActive ? 'accent' : 'neutral'} mono className="tabular-nums">
                      {paperCount} {paperCount === 1 ? 'paper' : 'papers'}
                    </Badge>
                  </div>

                  <h3 className="font-serif text-lg font-semibold text-[var(--rf-ink-primary)] leading-snug">
                    {col.name}
                  </h3>
                  <p className="text-xs text-[var(--rf-text-secondary)] mt-1.5 leading-relaxed line-clamp-2">
                    {col.description || 'No description provided.'}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-[var(--rf-border)] flex items-center justify-between text-xs">
                  <span className="font-mono text-[11px] text-[var(--rf-text-muted)] tabular-nums">
                    Created {new Date(col.createdAt).toLocaleDateString()}
                  </span>
                  <Link
                    to={`/collections/${colId}`}
                    className="font-medium text-[var(--rf-ink-primary)] hover:text-[var(--rf-accent)] inline-flex items-center gap-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] rounded-[var(--rf-radius-control)]"
                  >
                    <span>Explore</span>
                    <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Selected Collection View */}
      {selectedCollection && (
        <section
          aria-label={`Collection dossier: ${selectedCollection.name}`}
          className="mt-8 pt-6 border-t border-[var(--rf-border)] space-y-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[var(--rf-ink-primary)]">
                Collection: {selectedCollection.name}
              </h2>
              <p className="text-xs text-[var(--rf-text-secondary)] mt-0.5">
                {selectedCollection.description || 'No description provided.'}
              </p>
            </div>
            <Link
              to="/collections"
              className="text-xs font-mono text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] transition-colors rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
            >
              Close Detail
            </Link>
          </div>

          {removeError && (
            <StatusBanner
              variant="error"
              message={removeError}
              onDismiss={() => setRemoveError(null)}
            />
          )}

          {!Array.isArray(selectedCollection.papers) || selectedCollection.papers.length === 0 ? (
            <EmptyState
              compact
              title="No publications in this collection"
              description="No publications currently added to this collection. Navigate to Library to assign papers."
            />
          ) : (
            <div className="bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] divide-y divide-[var(--rf-border)]">
              {selectedCollection.papers.map((p) => {
                const paperId = typeof p === 'string' ? p : p.id || p._id;
                const isObject = typeof p === 'object' && p !== null;
                const title = isObject ? p.title : `Paper ID: ${paperId}`;
                const authorsFormatted =
                  isObject && Array.isArray(p.authors)
                    ? p.authors.join(', ')
                    : isObject && p.authors
                    ? p.authors
                    : '';
                const yearFormatted = isObject && p.year ? ` (${p.year})` : '';

                return (
                  <div
                    key={paperId}
                    className="p-4 hover:bg-[var(--rf-bg-subtle)] transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/library/${paperId}`}
                        className="font-serif text-base font-semibold text-[var(--rf-ink-primary)] hover:text-[var(--rf-accent)] transition-colors block truncate focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] rounded-[var(--rf-radius-control)]"
                      >
                        {title}
                      </Link>
                      {authorsFormatted && (
                        <p className="text-xs text-[var(--rf-text-secondary)] truncate mt-0.5">
                          {authorsFormatted}
                          {yearFormatted}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRemovePaper(paperId)}
                        disabled={removingPaperId === paperId}
                        className="text-xs text-[var(--rf-text-muted)] hover:text-[var(--rf-danger)] hover:bg-[var(--rf-danger-soft)] p-1.5 rounded-[var(--rf-radius-control)] transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
                        title="Remove from this collection"
                        aria-label="Remove from this collection"
                      >
                        {removingPaperId === paperId ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <Link
                        to={`/library/${paperId}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--rf-ink-primary)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] hover:bg-[var(--rf-bg-subtle)] rounded-[var(--rf-radius-control)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
                      >
                        Open
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Collection Not Found Fallback */}
      {activeColId && !selectedCollection && !collectionsLoading && collections.length > 0 && (
        <div className="mt-8 max-w-md mx-auto">
          <EmptyState
            icon={FolderKanban}
            title="Collection Not Found"
            description="The requested research dossier does not exist in your account."
            action={
              <Link
                to="/collections"
                className="inline-flex items-center justify-center px-4 py-2 bg-[var(--rf-ink-primary)] hover:bg-[var(--rf-ink-hover)] text-white rounded-[var(--rf-radius-control)] text-xs font-medium transition-colors"
              >
                Return to Collections
              </Link>
            }
          />
        </div>
      )}

      {/* Create Collection Modal */}
      <Modal
        open={showCreateModal}
        onClose={() => !isSubmitting && setShowCreateModal(false)}
        title="Create New Research Collection"
        size="md"
        disableClose={isSubmitting}
      >
        {createError && <StatusBanner variant="error" message={createError} />}

        <form onSubmit={handleCreate} className="space-y-4">
          <FormField id="create-collection-name" label="Collection Name" required>
            <Input
              type="text"
              required
              disabled={isSubmitting}
              maxLength={100}
              value={newColName}
              onChange={(e) => {
                setNewColName(e.target.value);
                if (createError) setCreateError(null);
              }}
              placeholder="e.g. LLM Reasoning Benchmarks"
            />
          </FormField>

          <FormField id="create-collection-desc" label="Description">
            <Input
              as="textarea"
              rows={3}
              disabled={isSubmitting}
              maxLength={1000}
              value={newColDesc}
              onChange={(e) => setNewColDesc(e.target.value)}
              placeholder="Thematic scope and objectives for this collection..."
            />
          </FormField>

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--rf-border)]">
            <Button
              variant="secondary"
              size="sm"
              disabled={isSubmitting}
              onClick={() => setShowCreateModal(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={isSubmitting}
              disabled={isSubmitting || !newColName.trim()}
            >
              <span>{isSubmitting ? 'Creating...' : 'Create Collection'}</span>
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
