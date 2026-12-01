import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { topicApi, TopicApiError } from '../topicApi.js';

describe('topicApi', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('calls GET /api/topics with query params and credentials', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ topics: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }),
    });

    await topicApi.getTopics({ page: 2, limit: 10, q: 'attention' });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/topics?page=2&limit=10&sort=name&q=attention',
      expect.objectContaining({ method: 'GET', credentials: 'include' })
    );
  });

  it('calls POST /api/topics/convert-tag with dryRun and cursor', async () => {
    const payload = {
      dryRun: false,
      matchedPaperCount: 5,
      totalMatchingPaperCount: 5,
      linkedCount: 5,
      hasMore: false,
      nextCursor: null,
    };
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => payload,
    });

    const res = await topicApi.convertTagToTopic({
      tag: 'deep-learning',
      dryRun: false,
      cursor: '673dc0000000000000000500',
    });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/topics/convert-tag',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({
          tag: 'deep-learning',
          dryRun: false,
          cursor: '673dc0000000000000000500',
        }),
      })
    );
    expect(res).toEqual(payload);
  });

  it('throws TopicApiError on 409 conflict', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 409,
      headers: { get: () => 'application/json' },
      json: async () => ({
        error: { message: 'A topic with this name or slug already exists in your library' },
      }),
    });

    await expect(topicApi.createTopic({ name: 'Duplicate' })).rejects.toBeInstanceOf(TopicApiError);
  });
});
