import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Routes, Route } from 'react-router-dom';
import TopicsPage from '../TopicsPage.jsx';
import { renderWithProviders } from '../../test/test-utils.jsx';
import { topicApi } from '../../services/topicApi.js';
import { paperApi } from '../../services/paperApi.js';
import { collectionApi } from '../../services/collectionApi.js';
import { authApi } from '../../services/authApi.js';

vi.mock('../../services/topicApi.js', () => ({
  topicApi: {
    getTopics: vi.fn(),
    getTopic: vi.fn(),
    createTopic: vi.fn(),
    updateTopic: vi.fn(),
    deleteTopic: vi.fn(),
    addPaperToTopic: vi.fn(),
    removePaperFromTopic: vi.fn(),
    getPaperTopics: vi.fn(),
    convertTagToTopic: vi.fn(),
  },
}));

vi.mock('../../services/paperApi.js', () => ({
  paperApi: {
    getPapers: vi.fn(),
    searchPapers: vi.fn(),
    semanticSearchPapers: vi.fn(),
    lookupDoi: vi.fn(),
    createPaper: vi.fn(),
    getPaper: vi.fn(),
    updatePaper: vi.fn(),
    deletePaper: vi.fn(),
    getEnrichSuggestions: vi.fn(),
    retryPaperEmbedding: vi.fn(),
  },
}));

vi.mock('../../services/collectionApi.js', () => ({
  collectionApi: {
    getCollections: vi.fn(),
    createCollection: vi.fn(),
    addPaperToCollection: vi.fn(),
    removePaperFromCollection: vi.fn(),
  },
}));

vi.mock('../../services/authApi.js', () => ({
  authApi: {
    getCurrentUser: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  },
}));

const mockTopics = [
  {
    id: 'topic-1',
    name: 'Attention Mechanisms',
    slug: 'attention-mechanisms',
    description: 'Self-attention and transformers',
    color: '#4F46E5',
    paperCount: 2,
  },
];

function renderTopics(route = '/topics') {
  return renderWithProviders(
    <Routes>
      <Route path="/topics" element={<TopicsPage />} />
      <Route path="/topics/:id" element={<TopicsPage />} />
      <Route path="/library/:id" element={<div>Paper Detail</div>} />
    </Routes>,
    { route }
  );
}

describe('TopicsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApi.getCurrentUser.mockResolvedValue({
      user: { id: 'u1', email: 'scholar@institution.edu', displayName: 'Scholar One' },
    });
    paperApi.getPapers.mockResolvedValue({ papers: [], pagination: { total: 0 } });
    collectionApi.getCollections.mockResolvedValue({ collections: [] });
    topicApi.getTopics.mockResolvedValue({
      topics: mockTopics,
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
  });

  it('renders empty state when user has no topics and handles error retry', async () => {
    topicApi.getTopics
      .mockRejectedValueOnce(new Error('Failed to load topics'))
      .mockResolvedValueOnce({ topics: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 0 } });

    const user = userEvent.setup();
    renderTopics();

    await waitFor(() => {
      expect(screen.getByText('Failed to load topics')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getByText(/no topics created yet/i)).toBeInTheDocument();
    });
  });

  it('creates a new topic and displays duplicate conflict error', async () => {
    topicApi.createTopic
      .mockRejectedValueOnce(new Error('A topic with this name or slug already exists in your library'))
      .mockResolvedValueOnce({
        topic: {
          id: 'topic-2',
          name: 'Graph ML',
          slug: 'graph-ml',
          description: '',
          color: '#4F46E5',
          paperCount: 0,
        },
      });

    const user = userEvent.setup();
    renderTopics();

    await waitFor(() => {
      expect(screen.getByText('Attention Mechanisms')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /new topic/i }));
    await user.type(screen.getByPlaceholderText(/e\.g\. attention mechanisms/i), 'Graph ML');
    await user.click(screen.getByRole('button', { name: /^create topic$/i }));

    await waitFor(() => {
      expect(
        screen.getByText('A topic with this name or slug already exists in your library')
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /^create topic$/i }));

    await waitFor(() => {
      expect(topicApi.createTopic).toHaveBeenCalledTimes(2);
    });
  });

  it('renders topic detail page with associated papers and allows paper removal', async () => {
    topicApi.getTopic.mockResolvedValue({
      topic: mockTopics[0],
      papers: [{ id: 'p1', title: 'Attention Is All You Need', authors: ['Vaswani'], year: 2017 }],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });
    topicApi.removePaperFromTopic.mockResolvedValueOnce({ deletedCount: 1 });

    const user = userEvent.setup();
    renderTopics('/topics/topic-1');

    await waitFor(() => {
      expect(screen.getByText('Attention Is All You Need')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /^remove$/i }));

    await waitFor(() => {
      expect(topicApi.removePaperFromTopic).toHaveBeenCalledWith('topic-1', 'p1');
    });
  });

  it('previews tag conversion, handles cursor continuation, and retries failed batch with same cursor', async () => {
    topicApi.convertTagToTopic
      .mockResolvedValueOnce({
        dryRun: true,
        topic: null,
        wouldCreateTopic: true,
        targetName: 'transformers',
        targetSlug: 'transformers',
        matchedPaperCount: 500,
        totalMatchingPaperCount: 505,
        alreadyLinkedCount: 0,
        toLinkCount: 500,
        samplePapers: [],
        cursor: null,
        nextCursor: 'cursor-500',
        hasMore: true,
      })
      .mockResolvedValueOnce({
        dryRun: false,
        topic: { id: 'topic-9', name: 'transformers', slug: 'transformers' },
        topicCreated: true,
        existingTopicUsed: false,
        matchedPaperCount: 500,
        totalMatchingPaperCount: 505,
        linkedCount: 500,
        alreadyLinkedCount: 0,
        failedCount: 0,
        failedPaperIds: [],
        partialFailure: false,
        cursor: null,
        nextCursor: 'cursor-500',
        hasMore: true,
      })
      .mockResolvedValueOnce({
        dryRun: false,
        topic: { id: 'topic-9', name: 'transformers', slug: 'transformers' },
        topicCreated: false,
        existingTopicUsed: true,
        matchedPaperCount: 5,
        totalMatchingPaperCount: 505,
        linkedCount: 4,
        alreadyLinkedCount: 0,
        failedCount: 1,
        failedPaperIds: ['p-505'],
        partialFailure: true,
        cursor: 'cursor-500',
        nextCursor: null,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        dryRun: false,
        topic: { id: 'topic-9', name: 'transformers', slug: 'transformers' },
        topicCreated: false,
        existingTopicUsed: true,
        matchedPaperCount: 5,
        totalMatchingPaperCount: 505,
        linkedCount: 1,
        alreadyLinkedCount: 4,
        failedCount: 0,
        failedPaperIds: [],
        partialFailure: false,
        cursor: 'cursor-500',
        nextCursor: null,
        hasMore: false,
      });

    const user = userEvent.setup();
    renderTopics();

    await waitFor(() => {
      expect(screen.getByText('Attention Mechanisms')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /convert tag to topic/i }));
    await user.type(screen.getByPlaceholderText(/e\.g\. deep-learning/i), 'transformers');
    await user.click(screen.getByRole('button', { name: /preview conversion/i }));

    await waitFor(() => {
      expect(screen.getByText(/preview: 500 of 505 matching papers/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /confirm & convert/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /retry current batch/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /retry current batch/i }));

    await waitFor(() => {
      expect(topicApi.convertTagToTopic).toHaveBeenLastCalledWith({
        tag: 'transformers',
        dryRun: false,
        cursor: 'cursor-500',
        topicName: undefined,
        color: '#4F46E5',
      });
    });

    expect(screen.getByText(/failed: 0/i)).toBeInTheDocument();
  });

  it('supports Escape key closing and aria-pressed color selection in topic modals', async () => {
    const user = userEvent.setup();
    renderTopics();

    await waitFor(() => {
      expect(screen.getByText('Attention Mechanisms')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /new topic/i }));
    expect(screen.getByRole('dialog', { name: /create topic/i })).toBeInTheDocument();

    const emeraldSwatch = screen.getByRole('button', { name: 'Color #059669' });
    expect(emeraldSwatch).toHaveAttribute('aria-pressed', 'false');
    await user.click(emeraldSwatch);
    expect(emeraldSwatch).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /create topic/i })).not.toBeInTheDocument();
  });
});
