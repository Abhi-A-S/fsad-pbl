import React, { useState, useEffect, useCallback } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import {
  Tags,
  Plus,
  Edit3,
  Trash2,
  ArrowLeft,
  Loader2,
  AlertCircle,
  Check,
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { topicApi } from '../services/topicApi.js';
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

const PRESET_COLORS = ['#4F46E5', '#2563EB', '#059669', '#D97706', '#DC2626', '#7C3AED'];

export default function TopicsPage() {
  const { id: activeTopicId } = useParams();
  const navigate = useNavigate();

  // Topic list state
  const [topics, setTopics] = useState([]);
  const [topicsLoading, setTopicsLoading] = useState(true);
  const [topicsError, setTopicsError] = useState(null);
  const [searchFilter, setSearchFilter] = useState('');

  // Topic detail state
  const [selectedTopic, setSelectedTopic] = useState(null);
  const [topicPapers, setTopicPapers] = useState([]);
  const [detailPagination, setDetailPagination] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 0,
  });
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [removingPaperId, setRemovingPaperId] = useState(null);

  // Create / Edit modal state
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [editingTopic, setEditingTopic] = useState(null);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formColor, setFormColor] = useState('#4F46E5');
  const [savingTopic, setSavingTopic] = useState(false);
  const [topicFormError, setTopicFormError] = useState(null);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingTopic, setDeletingTopic] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  // Tag-to-Topic conversion modal state
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertTag, setConvertTag] = useState('');
  const [convertTopicName, setConvertTopicName] = useState('');
  const [convertColor, setConvertColor] = useState('#4F46E5');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [convertError, setConvertError] = useState(null);
  const [converting, setConverting] = useState(false);
  const [conversionProgress, setConversionProgress] = useState(null);

  const loadTopics = useCallback(async (q = '') => {
    setTopicsLoading(true);
    setTopicsError(null);
    try {
      const res = await topicApi.getTopics({ page: 1, limit: 50, q });
      setTopics(Array.isArray(res?.topics) ? res.topics : []);
    } catch (err) {
      setTopicsError(err.message || 'Failed to load topics.');
    } finally {
      setTopicsLoading(false);
    }
  }, []);

  const loadTopicDetail = useCallback(async (topicId, page = 1) => {
    if (!topicId) return;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await topicApi.getTopic(topicId, { page, limit: 10 });
      setSelectedTopic(res?.topic || null);
      setTopicPapers(Array.isArray(res?.papers) ? res.papers : []);
      if (res?.pagination) {
        setDetailPagination(res.pagination);
      }
    } catch (err) {
      setDetailError(err.message || 'Failed to load topic details.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTopicId) {
      loadTopicDetail(activeTopicId, 1);
    } else {
      setSelectedTopic(null);
      loadTopics(searchFilter);
    }
  }, [activeTopicId, loadTopicDetail, loadTopics]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadTopics(searchFilter);
  };

  const openCreateModal = () => {
    setEditingTopic(null);
    setFormName('');
    setFormDescription('');
    setFormColor('#4F46E5');
    setTopicFormError(null);
    setTopicModalOpen(true);
  };

  const openEditModal = (topic) => {
    setEditingTopic(topic);
    setFormName(topic.name || '');
    setFormDescription(topic.description || '');
    setFormColor(topic.color || '#4F46E5');
    setTopicFormError(null);
    setTopicModalOpen(true);
  };

  const handleSaveTopic = async (e) => {
    e.preventDefault();
    if (!formName.trim() || savingTopic) return;

    setSavingTopic(true);
    setTopicFormError(null);
    try {
      if (editingTopic) {
        const res = await topicApi.updateTopic(editingTopic.id, {
          name: formName.trim(),
          description: formDescription.trim(),
          color: formColor,
        });
        if (res?.topic && selectedTopic?.id === editingTopic.id) {
          setSelectedTopic((prev) => ({ ...prev, ...res.topic }));
        }
      } else {
        await topicApi.createTopic({
          name: formName.trim(),
          description: formDescription.trim(),
          color: formColor,
        });
      }
      setTopicModalOpen(false);
      if (activeTopicId) {
        loadTopicDetail(activeTopicId, detailPagination.page);
      } else {
        loadTopics(searchFilter);
      }
    } catch (err) {
      setTopicFormError(err.message || 'Failed to save topic.');
    } finally {
      setSavingTopic(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingTopic) return;
    setDeletingTopic(true);
    setDeleteError(null);
    try {
      await topicApi.deleteTopic(deleteTarget.id);
      setDeleteTarget(null);
      if (activeTopicId === deleteTarget.id) {
        navigate('/topics');
      } else {
        loadTopics(searchFilter);
      }
    } catch (err) {
      setDeleteError(err.message || 'Failed to delete topic.');
    } finally {
      setDeletingTopic(false);
    }
  };

  const handleRemovePaperFromTopic = async (paperId) => {
    if (!selectedTopic?.id || removingPaperId) return;
    setRemovingPaperId(paperId);
    setDetailError(null);
    try {
      await topicApi.removePaperFromTopic(selectedTopic.id, paperId);
      await loadTopicDetail(selectedTopic.id, detailPagination.page);
    } catch (err) {
      setDetailError(err.message || 'Failed to remove paper from topic.');
    } finally {
      setRemovingPaperId(null);
    }
  };

  const openConvertModal = () => {
    setConvertTag('');
    setConvertTopicName('');
    setConvertColor('#4F46E5');
    setPreviewData(null);
    setConvertError(null);
    setConversionProgress(null);
    setConvertOpen(true);
  };

  const handlePreviewConversion = async (e) => {
    if (e) e.preventDefault();
    if (!convertTag.trim() || previewLoading || converting) return;

    setPreviewLoading(true);
    setConvertError(null);
    setPreviewData(null);
    setConversionProgress(null);
    try {
      const res = await topicApi.convertTagToTopic({
        tag: convertTag.trim(),
        dryRun: true,
        topicName: convertTopicName.trim() || undefined,
        color: convertColor,
      });
      setPreviewData(res);
    } catch (err) {
      setConvertError(err.message || 'Failed to preview tag conversion.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const runConversionFromCursor = async (startCursor = null, initialSummary = null) => {
    if (!convertTag.trim() || converting) return;
    setConverting(true);
    setConvertError(null);

    let cursor = startCursor;
    let summary = initialSummary || {
      processedCount: 0,
      totalMatchingPaperCount: previewData?.totalMatchingPaperCount || 0,
      linkedCount: 0,
      alreadyLinkedCount: 0,
      failedCount: 0,
      failedPaperIds: [],
      topic: null,
      topicCreated: false,
      existingTopicUsed: false,
      currentCursor: startCursor,
      nextCursor: null,
      hasMore: false,
      pausedOnFailure: false,
      completed: false,
    };

    try {
      // Sequential cursor-based batch execution
      // Pauses immediately if a batch has failedCount > 0 so user can retry the same cursor
      while (true) {
        const res = await topicApi.convertTagToTopic({
          tag: convertTag.trim(),
          dryRun: false,
          cursor,
          topicName: convertTopicName.trim() || undefined,
          color: convertColor,
        });

        summary = {
          processedCount: summary.processedCount + (res.matchedPaperCount || 0),
          totalMatchingPaperCount: res.totalMatchingPaperCount ?? summary.totalMatchingPaperCount,
          linkedCount: summary.linkedCount + (res.linkedCount || 0),
          alreadyLinkedCount: summary.alreadyLinkedCount + (res.alreadyLinkedCount || 0),
          failedCount: res.failedCount || 0,
          failedPaperIds: res.failedPaperIds || [],
          topic: res.topic || summary.topic,
          topicCreated: summary.topicCreated || Boolean(res.topicCreated),
          existingTopicUsed: summary.existingTopicUsed || Boolean(res.existingTopicUsed),
          currentCursor: cursor,
          nextCursor: res.nextCursor || null,
          hasMore: Boolean(res.hasMore),
          pausedOnFailure: (res.failedCount || 0) > 0,
          completed: (res.failedCount || 0) === 0 && !res.hasMore,
        };
        setConversionProgress(summary);

        if (summary.pausedOnFailure || !res.hasMore || !res.nextCursor) {
          break;
        }
        cursor = res.nextCursor;
      }

      if (!activeTopicId) {
        loadTopics(searchFilter);
      }
    } catch (err) {
      setConvertError(err.message || 'Tag conversion failed.');
    } finally {
      setConverting(false);
    }
  };

  if (activeTopicId) {
    const associatedCount = selectedTopic?.paperCount ?? detailPagination.total;

    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <Link
            to="/topics"
            className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] transition-colors rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Topics</span>
          </Link>
        </div>

        {detailLoading ? (
          <LoadingState label="Loading topic details..." />
        ) : detailError && !selectedTopic ? (
          <StatusBanner variant="error" message={detailError} />
        ) : selectedTopic ? (
          <div className="space-y-6">
            <section className="bg-[var(--rf-bg-surface)] p-6 sm:p-7 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className="h-3.5 w-3.5 rounded-full shrink-0 border border-[var(--rf-border)]"
                      style={{ backgroundColor: selectedTopic.color || '#4F46E5' }}
                      aria-hidden="true"
                    />
                    <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[var(--rf-ink-primary)] tracking-[-0.02em]">
                      {selectedTopic.name}
                    </h1>
                    <Badge variant="neutral" mono>
                      {selectedTopic.slug}
                    </Badge>
                  </div>
                  {selectedTopic.description && (
                    <p className="text-sm text-[var(--rf-text-secondary)] max-w-[65ch] leading-relaxed">
                      {selectedTopic.description}
                    </p>
                  )}
                  <p className="text-xs font-mono text-[var(--rf-text-muted)] tabular-nums">
                    {associatedCount} associated publication{associatedCount === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditModal(selectedTopic)}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(selectedTopic);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete</span>
                  </Button>
                </div>
              </div>

              {detailError && <StatusBanner variant="error" message={detailError} />}
            </section>

            <section className="space-y-3">
              <h2 className="text-[11px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold">
                Associated Publications
              </h2>
              {topicPapers.length === 0 ? (
                <EmptyState
                  compact
                  title="No associated publications"
                  description="No papers are linked to this topic yet. Assign topics from any paper detail page."
                />
              ) : (
                <div className="bg-[var(--rf-bg-surface)] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] divide-y divide-[var(--rf-border)]">
                  {topicPapers.map((paper) => (
                    <div
                      key={paper.id}
                      className="p-4 sm:px-5 hover:bg-[var(--rf-bg-subtle)] transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/library/${paper.id}`}
                            className="font-serif text-base font-semibold text-[var(--rf-ink-primary)] hover:text-[var(--rf-accent)] transition-colors truncate focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] rounded-[var(--rf-radius-control)]"
                          >
                            {paper.title}
                          </Link>
                          {paper.year && (
                            <Badge variant="neutral" mono className="tabular-nums">
                              {paper.year}
                            </Badge>
                          )}
                        </div>
                        {Array.isArray(paper.authors) && paper.authors.length > 0 && (
                          <p className="text-xs text-[var(--rf-text-secondary)] truncate">
                            {paper.authors.join(', ')}
                          </p>
                        )}
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleRemovePaperFromTopic(paper.id)}
                        disabled={removingPaperId === paper.id}
                        className="shrink-0"
                      >
                        {removingPaperId === paper.id ? 'Removing...' : 'Remove'}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {detailPagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-[var(--rf-text-secondary)]">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => loadTopicDetail(selectedTopic.id, detailPagination.page - 1)}
                    disabled={detailPagination.page <= 1}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Previous</span>
                  </Button>
                  <span className="font-mono tabular-nums text-[var(--rf-text-muted)]">
                    Page {detailPagination.page} of {detailPagination.totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => loadTopicDetail(selectedTopic.id, detailPagination.page + 1)}
                    disabled={detailPagination.page >= detailPagination.totalPages}
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </section>
          </div>
        ) : null}

        <TopicFormModal
          open={topicModalOpen}
          editingTopic={editingTopic}
          formName={formName}
          setFormName={setFormName}
          formDescription={formDescription}
          setFormDescription={setFormDescription}
          formColor={formColor}
          setFormColor={setFormColor}
          savingTopic={savingTopic}
          topicFormError={topicFormError}
          onClose={() => setTopicModalOpen(false)}
          onSubmit={handleSaveTopic}
        />

        <DeleteTopicModal
          topic={deleteTarget}
          deleting={deletingTopic}
          error={deleteError}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <PageHeader
        title="Research Topics"
        description="Organize conceptual themes separately from paper tags and link publications to your knowledge graph."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={openConvertModal}>
              <ArrowRightLeft className="h-3.5 w-3.5" />
              <span>Convert Tag to Topic</span>
            </Button>
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-3.5 w-3.5" />
              <span>New Topic</span>
            </Button>
          </>
        }
      />

      <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
        <div className="flex-1">
          <Input
            type="text"
            aria-label="Filter topics"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Filter topics by name or description..."
          />
        </div>
        <Button type="submit" variant="secondary" size="md">
          Filter
        </Button>
      </form>

      {topicsLoading ? (
        <LoadingState label="Loading topics..." />
      ) : topicsError ? (
        <StatusBanner
          variant="error"
          message={topicsError}
          action={
            <Button
              variant="primary"
              size="sm"
              onClick={() => loadTopics(searchFilter)}
            >
              Retry
            </Button>
          }
        />
      ) : topics.length === 0 ? (
        <EmptyState
          icon={Tags}
          title="No topics created yet."
          description="Create a topic manually or convert an existing paper tag into a topic."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="secondary" size="sm" onClick={openConvertModal}>
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>Convert Tag to Topic</span>
              </Button>
              <Button variant="primary" size="sm" onClick={openCreateModal}>
                <Plus className="h-3.5 w-3.5" />
                <span>Create Topic</span>
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {topics.map((topic) => (
            <article
              key={topic.id}
              className="bg-[var(--rf-bg-surface)] p-5 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] hover:border-[var(--rf-border-strong)] transition-colors flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/topics/${topic.id}`}
                    className="flex items-center gap-2 font-serif text-lg font-semibold text-[var(--rf-ink-primary)] hover:text-[var(--rf-accent)] transition-colors rounded-[var(--rf-radius-control)] focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
                  >
                    <span
                      className="h-3 w-3 rounded-full shrink-0 border border-[var(--rf-border)]"
                      style={{ backgroundColor: topic.color || '#4F46E5' }}
                      aria-hidden="true"
                    />
                    <span>{topic.name}</span>
                  </Link>
                  <Badge variant="neutral" mono className="tabular-nums shrink-0">
                    {topic.paperCount ?? 0} paper{(topic.paperCount ?? 0) === 1 ? '' : 's'}
                  </Badge>
                </div>
                {topic.description && (
                  <p className="text-xs text-[var(--rf-text-secondary)] line-clamp-2 leading-relaxed">
                    {topic.description}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[var(--rf-border)] text-xs">
                <span className="font-mono text-[11px] text-[var(--rf-text-muted)]">
                  {topic.slug}
                </span>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => openEditModal(topic)}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(topic);
                    }}
                    className="text-[var(--rf-danger)] hover:bg-[var(--rf-danger-soft)] hover:text-[var(--rf-danger)]"
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <TopicFormModal
        open={topicModalOpen}
        editingTopic={editingTopic}
        formName={formName}
        setFormName={setFormName}
        formDescription={formDescription}
        setFormDescription={setFormDescription}
        formColor={formColor}
        setFormColor={setFormColor}
        savingTopic={savingTopic}
        topicFormError={topicFormError}
        onClose={() => setTopicModalOpen(false)}
        onSubmit={handleSaveTopic}
      />

      <DeleteTopicModal
        topic={deleteTarget}
        deleting={deletingTopic}
        error={deleteError}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <Modal
        open={convertOpen}
        onClose={() => !converting && setConvertOpen(false)}
        title="Convert Tag to Topic"
        size="lg"
        disableClose={converting}
      >
        <form onSubmit={handlePreviewConversion} className="space-y-4">
          <FormField
            id="convert-tag-input"
            label="Existing Paper Tag"
            required
            hint="Original Paper.tags values are preserved untouched."
          >
            <Input
              type="text"
              value={convertTag}
              onChange={(e) => {
                setConvertTag(e.target.value);
                setPreviewData(null);
              }}
              placeholder="e.g. deep-learning"
              required
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField id="convert-topic-name" label="Topic Name (optional)">
              <Input
                type="text"
                value={convertTopicName}
                onChange={(e) => setConvertTopicName(e.target.value)}
                placeholder="Defaults to tag"
              />
            </FormField>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[var(--rf-text-secondary)]">
                Topic Color
              </span>
              <div className="flex items-center gap-1.5 pt-1.5">
                {PRESET_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setConvertColor(hex)}
                    aria-pressed={convertColor === hex}
                    className={`h-6 w-6 rounded-full border-2 transition-transform focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2 ${
                      convertColor === hex
                        ? 'border-[var(--rf-ink-primary)] scale-110'
                        : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Select color ${hex}`}
                  />
                ))}
              </div>
            </div>
          </div>

          {convertError && <StatusBanner variant="error" message={convertError} />}

          {previewData && !conversionProgress && (
            <div className="p-3.5 bg-[var(--rf-bg-subtle)] border border-[var(--rf-border)] rounded-[var(--rf-radius-card)] space-y-1.5 text-xs">
              {previewData.totalMatchingPaperCount === 0 ? (
                <p className="text-[var(--rf-text-secondary)]">
                  No matching papers found for this tag.
                </p>
              ) : (
                <>
                  <p className="font-semibold text-[var(--rf-ink-primary)] font-mono text-[11px] tabular-nums">
                    Preview: {previewData.matchedPaperCount} of{' '}
                    {previewData.totalMatchingPaperCount} matching papers in first batch
                  </p>
                  <p className="text-[var(--rf-text-secondary)]">
                    {previewData.wouldCreateTopic
                      ? `Will create new topic "${previewData.targetName}" (${previewData.targetSlug})`
                      : `Will reuse existing topic "${previewData.topic?.name}" (${previewData.targetSlug})`}
                    {' · '}To link: {previewData.toLinkCount}, already linked:{' '}
                    {previewData.alreadyLinkedCount}
                  </p>
                </>
              )}
            </div>
          )}

          {conversionProgress && (
            <div className="p-3.5 bg-[var(--rf-bg-subtle)] border border-[var(--rf-border)] rounded-[var(--rf-radius-card)] space-y-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[var(--rf-ink-primary)] tabular-nums">
                {converting ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--rf-accent)]" />
                ) : conversionProgress.pausedOnFailure ? (
                  <AlertCircle className="h-4 w-4 text-[var(--rf-amber)]" />
                ) : (
                  <Check className="h-4 w-4 text-[var(--rf-success)]" />
                )}
                <span>
                  Processed {conversionProgress.processedCount} of{' '}
                  {conversionProgress.totalMatchingPaperCount} papers
                </span>
              </div>
              <p className="text-[var(--rf-text-secondary)] font-mono text-[11px] tabular-nums">
                Linked: {conversionProgress.linkedCount} · Already linked:{' '}
                {conversionProgress.alreadyLinkedCount} · Failed:{' '}
                {conversionProgress.failedCount}
              </p>
              {conversionProgress.pausedOnFailure && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      runConversionFromCursor(conversionProgress.currentCursor, {
                        ...conversionProgress,
                        processedCount:
                          conversionProgress.processedCount -
                          (previewData?.matchedPaperCount || 0),
                      })
                    }
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Retry Current Batch</span>
                  </Button>
                  {conversionProgress.hasMore && conversionProgress.nextCursor && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        runConversionFromCursor(conversionProgress.nextCursor, conversionProgress)
                      }
                    >
                      Continue Next Batch
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[var(--rf-border)]">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConvertOpen(false)}
              disabled={converting}
            >
              Close
            </Button>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={!convertTag.trim() || previewLoading || converting}
              loading={previewLoading}
            >
              <span>{previewLoading ? 'Previewing...' : 'Preview Conversion'}</span>
            </Button>
            {previewData && previewData.totalMatchingPaperCount > 0 && !conversionProgress && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => runConversionFromCursor(null, null)}
                loading={converting}
              >
                <span>{converting ? 'Converting...' : 'Confirm & Convert'}</span>
              </Button>
            )}
          </div>
        </form>
      </Modal>
    </div>
  );
}

function TopicFormModal({
  open,
  editingTopic,
  formName,
  setFormName,
  formDescription,
  setFormDescription,
  formColor,
  setFormColor,
  savingTopic,
  topicFormError,
  onClose,
  onSubmit,
}) {
  return (
    <Modal
      open={open}
      onClose={() => !savingTopic && onClose()}
      title={editingTopic ? 'Edit Topic' : 'Create Topic'}
      size="md"
      disableClose={savingTopic}
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <FormField id="topic-form-name" label="Topic Name" required>
          <Input
            type="text"
            value={formName}
            onChange={(e) => setFormName(e.target.value)}
            placeholder="e.g. Attention Mechanisms"
            required
          />
        </FormField>

        <FormField id="topic-form-description" label="Description">
          <Input
            as="textarea"
            value={formDescription}
            onChange={(e) => setFormDescription(e.target.value)}
            rows={3}
            placeholder="Optional description of this research theme..."
          />
        </FormField>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--rf-text-secondary)]">Color</span>
          <div className="flex items-center gap-2">
            {PRESET_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setFormColor(hex)}
                aria-pressed={formColor === hex}
                className={`h-6 w-6 rounded-full border-2 transition-transform focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] focus-visible:outline-offset-2 ${
                  formColor === hex
                    ? 'border-[var(--rf-ink-primary)] scale-110'
                    : 'border-transparent'
                }`}
                style={{ backgroundColor: hex }}
                aria-label={`Color ${hex}`}
              />
            ))}
          </div>
        </div>

        {topicFormError && <StatusBanner variant="error" message={topicFormError} />}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--rf-border)]">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={savingTopic}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={savingTopic}
            disabled={!formName.trim() || savingTopic}
          >
            <span>{savingTopic ? 'Saving...' : editingTopic ? 'Save Changes' : 'Create Topic'}</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteTopicModal({ topic, deleting, error, onClose, onConfirm }) {
  return (
    <Modal
      open={Boolean(topic)}
      onClose={() => !deleting && onClose()}
      title="Delete Topic?"
      size="sm"
      disableClose={deleting}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} loading={deleting}>
            <span>{deleting ? 'Deleting...' : 'Delete Topic'}</span>
          </Button>
        </>
      }
    >
      {topic && (
        <div className="space-y-3">
          <p className="text-xs text-[var(--rf-text-secondary)] leading-relaxed">
            Are you sure you want to delete{' '}
            <strong className="font-semibold text-[var(--rf-ink-primary)]">{topic.name}</strong>?
            Associated publications and their original tags will remain untouched in your library.
          </p>
          {error && <StatusBanner variant="error" message={error} />}
        </div>
      )}
    </Modal>
  );
}
