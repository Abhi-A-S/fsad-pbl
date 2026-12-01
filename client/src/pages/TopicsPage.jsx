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
  X,
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { topicApi } from '../services/topicApi.js';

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
    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <Link
            to="/topics"
            className="inline-flex items-center gap-1.5 text-xs font-mono text-stone-500 hover:text-stone-800 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Topics</span>
          </Link>
        </div>

        {detailLoading ? (
          <div className="p-12 text-center bg-white rounded-xl border border-stone-200">
            <Loader2 className="h-6 w-6 text-stone-400 animate-spin mx-auto mb-2" />
            <p className="text-xs text-stone-500">Loading topic details...</p>
          </div>
        ) : detailError && !selectedTopic ? (
          <div className="p-8 text-center bg-white rounded-xl border border-red-200">
            <AlertCircle className="h-6 w-6 text-red-500 mx-auto mb-2" />
            <p className="text-sm font-medium text-stone-800">{detailError}</p>
          </div>
        ) : selectedTopic ? (
          <div className="space-y-5">
            <div className="bg-white p-6 rounded-xl border border-stone-200 shadow-xs space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3.5 w-3.5 rounded-full shrink-0 border border-stone-200"
                      style={{ backgroundColor: selectedTopic.color || '#4F46E5' }}
                    />
                    <h1 className="font-serif text-2xl font-semibold text-stone-900">
                      {selectedTopic.name}
                    </h1>
                    <span className="font-mono text-[11px] px-2 py-0.5 bg-stone-100 text-stone-600 rounded">
                      {selectedTopic.slug}
                    </span>
                  </div>
                  {selectedTopic.description && (
                    <p className="text-sm text-stone-600">{selectedTopic.description}</p>
                  )}
                  <p className="text-xs font-mono text-stone-400">
                    {selectedTopic.paperCount ?? detailPagination.total} associated publication
                    {(selectedTopic.paperCount ?? detailPagination.total) === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(selectedTopic)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-stone-200 rounded-md text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(selectedTopic);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-red-200 rounded-md text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              {detailError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                  {detailError}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <h2 className="text-xs font-mono uppercase tracking-wider text-stone-500 font-semibold">
                Associated Publications
              </h2>
              {topicPapers.length === 0 ? (
                <div className="p-10 text-center bg-white rounded-xl border border-dashed border-stone-300 text-xs text-stone-500">
                  No papers are linked to this topic yet. Assign topics from any paper detail page.
                </div>
              ) : (
                topicPapers.map((paper) => (
                  <div
                    key={paper.id}
                    className="bg-white p-4 rounded-lg border border-stone-200 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/library/${paper.id}`}
                        className="font-serif text-base font-medium text-stone-900 hover:text-amber-800 transition-colors block truncate"
                      >
                        {paper.title}
                      </Link>
                      <p className="text-xs text-stone-500 truncate">
                        {Array.isArray(paper.authors) ? paper.authors.join(', ') : ''}
                        {paper.year ? ` (${paper.year})` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePaperFromTopic(paper.id)}
                      disabled={removingPaperId === paper.id}
                      className="px-2.5 py-1 border border-stone-200 rounded text-xs text-stone-600 hover:bg-stone-50 disabled:opacity-50 shrink-0"
                    >
                      {removingPaperId === paper.id ? 'Removing...' : 'Remove'}
                    </button>
                  </div>
                ))
              )}

              {detailPagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-stone-600">
                  <button
                    type="button"
                    onClick={() => loadTopicDetail(selectedTopic.id, detailPagination.page - 1)}
                    disabled={detailPagination.page <= 1}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-stone-200 rounded bg-white disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Previous</span>
                  </button>
                  <span className="font-mono">
                    Page {detailPagination.page} of {detailPagination.totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => loadTopicDetail(selectedTopic.id, detailPagination.page + 1)}
                    disabled={detailPagination.page >= detailPagination.totalPages}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-stone-200 rounded bg-white disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {topicModalOpen && (
          <TopicFormModal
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
        )}

        {deleteTarget && (
          <DeleteTopicModal
            topic={deleteTarget}
            deleting={deletingTopic}
            error={deleteError}
            onClose={() => setDeleteTarget(null)}
            onConfirm={handleConfirmDelete}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-stone-900">Research Topics</h1>
          <p className="text-xs text-stone-500 mt-1">
            Organize conceptual themes separately from paper tags and link publications to your knowledge graph.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openConvertModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 rounded-md text-xs font-medium transition-colors"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>Convert Tag to Topic</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-stone-900 hover:bg-stone-800 text-stone-50 rounded-md text-xs font-medium transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Topic</span>
          </button>
        </div>
      </div>

      <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
        <input
          type="text"
          value={searchFilter}
          onChange={(e) => setSearchFilter(e.target.value)}
          placeholder="Filter topics by name or description..."
          className="flex-1 px-3 py-2 text-sm bg-white border border-stone-200 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-400"
        />
        <button
          type="submit"
          className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-md text-xs font-medium"
        >
          Filter
        </button>
      </form>

      {topicsLoading ? (
        <div className="p-12 text-center bg-white rounded-xl border border-stone-200">
          <Loader2 className="h-6 w-6 text-stone-400 animate-spin mx-auto mb-2" />
          <p className="text-xs text-stone-500">Loading topics...</p>
        </div>
      ) : topicsError ? (
        <div className="p-6 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{topicsError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadTopics(searchFilter)}
            className="px-3 py-1.5 bg-stone-900 text-stone-50 rounded text-xs font-medium"
          >
            Retry
          </button>
        </div>
      ) : topics.length === 0 ? (
        <div className="p-12 text-center bg-white rounded-xl border border-dashed border-stone-300 space-y-2">
          <Tags className="h-8 w-8 text-stone-300 mx-auto" />
          <p className="text-sm font-medium text-stone-700">No topics created yet.</p>
          <p className="text-xs text-stone-400">
            Create a topic manually or convert an existing paper tag into a topic.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {topics.map((topic) => (
            <div
              key={topic.id}
              className="bg-white p-5 rounded-xl border border-stone-200 shadow-xs flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Link
                    to={`/topics/${topic.id}`}
                    className="flex items-center gap-2 font-serif text-lg font-semibold text-stone-900 hover:text-amber-800 transition-colors"
                  >
                    <span
                      className="h-3 w-3 rounded-full shrink-0"
                      style={{ backgroundColor: topic.color || '#4F46E5' }}
                    />
                    <span>{topic.name}</span>
                  </Link>
                  <span className="font-mono text-[11px] px-2 py-0.5 bg-stone-100 text-stone-600 rounded">
                    {topic.paperCount ?? 0} paper{(topic.paperCount ?? 0) === 1 ? '' : 's'}
                  </span>
                </div>
                {topic.description && (
                  <p className="text-xs text-stone-600 line-clamp-2">{topic.description}</p>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-xs">
                <span className="font-mono text-[11px] text-stone-400">{topic.slug}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditModal(topic)}
                    className="text-stone-600 hover:text-stone-900 font-medium"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(topic);
                    }}
                    className="text-red-600 hover:text-red-800 font-medium"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {topicModalOpen && (
        <TopicFormModal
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
      )}

      {deleteTarget && (
        <DeleteTopicModal
          topic={deleteTarget}
          deleting={deletingTopic}
          error={deleteError}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {convertOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Convert Tag to Topic"
          className="fixed inset-0 z-50 bg-stone-950/40 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl border border-stone-200 max-w-lg w-full p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <h2 className="font-serif text-lg font-semibold text-stone-900">
                Convert Tag to Topic
              </h2>
              <button
                type="button"
                onClick={() => setConvertOpen(false)}
                disabled={converting}
                className="text-stone-400 hover:text-stone-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handlePreviewConversion} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Existing Paper Tag *
                </label>
                <input
                  type="text"
                  value={convertTag}
                  onChange={(e) => {
                    setConvertTag(e.target.value);
                    setPreviewData(null);
                  }}
                  placeholder="e.g. deep-learning"
                  className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md"
                  required
                />
                <p className="text-[11px] text-stone-400 mt-1">
                  Original Paper.tags values are preserved untouched.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Topic Name (optional)
                  </label>
                  <input
                    type="text"
                    value={convertTopicName}
                    onChange={(e) => setConvertTopicName(e.target.value)}
                    placeholder="Defaults to tag"
                    className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Topic Color
                  </label>
                  <div className="flex items-center gap-1.5 pt-1">
                    {PRESET_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setConvertColor(hex)}
                        className={`h-6 w-6 rounded-full border-2 ${
                          convertColor === hex ? 'border-stone-900' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Select color ${hex}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {convertError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                  {convertError}
                </div>
              )}

              {previewData && !conversionProgress && (
                <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-lg space-y-2 text-xs">
                  {previewData.totalMatchingPaperCount === 0 ? (
                    <p className="text-stone-600">No matching papers found for this tag.</p>
                  ) : (
                    <>
                      <p className="font-medium text-stone-800">
                        Preview: {previewData.matchedPaperCount} of{' '}
                        {previewData.totalMatchingPaperCount} matching papers in first batch
                      </p>
                      <p className="text-stone-600">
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
                <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-lg space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-medium text-stone-800">
                    {converting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : conversionProgress.pausedOnFailure ? (
                      <AlertCircle className="h-4 w-4 text-amber-600" />
                    ) : (
                      <Check className="h-4 w-4 text-emerald-600" />
                    )}
                    <span>
                      Processed {conversionProgress.processedCount} of{' '}
                      {conversionProgress.totalMatchingPaperCount} papers
                    </span>
                  </div>
                  <p className="text-stone-600">
                    Linked: {conversionProgress.linkedCount} · Already linked:{' '}
                    {conversionProgress.alreadyLinkedCount} · Failed:{' '}
                    {conversionProgress.failedCount}
                  </p>
                  {conversionProgress.pausedOnFailure && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          runConversionFromCursor(conversionProgress.currentCursor, {
                            ...conversionProgress,
                            processedCount:
                              conversionProgress.processedCount -
                              (previewData?.matchedPaperCount || 0),
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-stone-900 text-stone-50 rounded text-xs font-medium"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Retry Current Batch</span>
                      </button>
                      {conversionProgress.hasMore && conversionProgress.nextCursor && (
                        <button
                          type="button"
                          onClick={() =>
                            runConversionFromCursor(conversionProgress.nextCursor, conversionProgress)
                          }
                          className="px-3 py-1.5 border border-stone-300 rounded text-xs font-medium text-stone-700"
                        >
                          Continue Next Batch
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConvertOpen(false)}
                  disabled={converting}
                  className="px-3 py-1.5 border border-stone-200 rounded-md text-xs font-medium text-stone-700"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={!convertTag.trim() || previewLoading || converting}
                  className="px-3 py-1.5 border border-stone-300 bg-white hover:bg-stone-50 rounded-md text-xs font-medium text-stone-800 disabled:opacity-50"
                >
                  {previewLoading ? 'Previewing...' : 'Preview Conversion'}
                </button>
                {previewData && previewData.totalMatchingPaperCount > 0 && !conversionProgress && (
                  <button
                    type="button"
                    onClick={() => runConversionFromCursor(null, null)}
                    disabled={converting}
                    className="px-3.5 py-1.5 bg-stone-900 hover:bg-stone-800 text-stone-50 rounded-md text-xs font-medium disabled:opacity-50"
                  >
                    {converting ? 'Converting...' : 'Confirm & Convert'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function TopicFormModal({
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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editingTopic ? 'Edit Topic' : 'Create Topic'}
      className="fixed inset-0 z-50 bg-stone-950/40 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-xl border border-stone-200 max-w-md w-full p-6 space-y-4 shadow-lg">
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <h2 className="font-serif text-lg font-semibold text-stone-900">
            {editingTopic ? 'Edit Topic' : 'Create Topic'}
          </h2>
          <button type="button" onClick={onClose} className="text-stone-400 hover:text-stone-600">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">Topic Name *</label>
            <input
              type="text"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Attention Mechanisms"
              className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">Description</label>
            <textarea
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              rows={3}
              placeholder="Optional description of this research theme..."
              className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">Color</label>
            <div className="flex items-center gap-2">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setFormColor(hex)}
                  className={`h-6 w-6 rounded-full border-2 ${
                    formColor === hex ? 'border-stone-900' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Color ${hex}`}
                />
              ))}
            </div>
          </div>

          {topicFormError && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
              {topicFormError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={savingTopic}
              className="px-3 py-1.5 border border-stone-200 rounded-md text-xs font-medium text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!formName.trim() || savingTopic}
              className="px-3.5 py-1.5 bg-stone-900 hover:bg-stone-800 text-stone-50 rounded-md text-xs font-medium disabled:opacity-50"
            >
              {savingTopic ? 'Saving...' : editingTopic ? 'Save Changes' : 'Create Topic'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function DeleteTopicModal({ topic, deleting, error, onClose, onConfirm }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Delete Topic"
      className="fixed inset-0 z-50 bg-stone-950/40 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-xl border border-stone-200 max-w-md w-full p-6 space-y-4 shadow-lg">
        <h2 className="font-serif text-lg font-semibold text-stone-900">Delete Topic?</h2>
        <p className="text-xs text-stone-600">
          Are you sure you want to delete <strong>{topic.name}</strong>? Associated publications
          and their original tags will remain untouched in your library.
        </p>
        {error && (
          <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
            {error}
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="px-3 py-1.5 border border-stone-200 rounded-md text-xs font-medium text-stone-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-medium disabled:opacity-50"
          >
            {deleting ? 'Deleting...' : 'Delete Topic'}
          </button>
        </div>
      </div>
    </div>
  );
}
