import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { paperApi, PaperApiError } from '../paperApi.js';

describe('paperApi.retryPaperEmbedding', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('sends POST /api/papers/:id/embedding/retry with credentials and returns embedding payload', async () => {
    const payload = {
      embedding: {
        status: 'pending',
        action: 'retried',
        paperId: 'paper-123',
      },
    };

    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      status: 202,
      headers: { get: () => 'application/json' },
      json: async () => payload,
    });

    const result = await paperApi.retryPaperEmbedding('paper-123');

    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/papers/paper-123/embedding/retry',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
      })
    );
    expect(result).toEqual(payload);
  });

  it('throws PaperApiError on 401 unauthorized or 404 not found responses', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      headers: { get: () => 'application/json' },
      json: async () => ({ error: { message: 'Authentication required' } }),
    });

    await expect(paperApi.retryPaperEmbedding('paper-123')).rejects.toMatchObject({
      name: 'PaperApiError',
      message: 'Authentication required',
      status: 401,
    });

    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      headers: { get: () => 'application/json' },
      json: async () => ({ error: { message: 'Paper not found' } }),
    });

    await expect(paperApi.retryPaperEmbedding('paper-missing')).rejects.toBeInstanceOf(PaperApiError);
  });
});

describe('paperApi citation endpoints (P8-05C)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('calls GET /api/papers/:id/citations with query parameters', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ citations: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } }),
    });

    await paperApi.getPaperCitations('p-1', { direction: 'outgoing', source: 'user_manual', page: 2, limit: 10 });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/papers/p-1/citations?direction=outgoing&source=user_manual&targetType=all&page=2&limit=10',
      expect.objectContaining({ method: 'GET', credentials: 'include' })
    );
  });

  it('calls POST /api/papers/:id/citations/extract, POST /citations, and DELETE /citations/:edgeId', async () => {
    globalThis.fetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ status: 'preview', processedCount: 2 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        headers: { get: () => 'application/json' },
        json: async () => ({ created: true, citation: { id: 'edge-1' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ message: 'Citation removed successfully', edgeId: 'edge-1' }),
      });

    await paperApi.extractPaperCitations('p-1', { provider: 'openalex', dryRun: true });
    expect(globalThis.fetch).toHaveBeenNthCalledWith(
      1,
      '/api/papers/p-1/citations/extract',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ provider: 'openalex', openAlexId: null, dryRun: true }),
      })
    );

    await paperApi.addPaperCitation('p-1', { targetPaperId: 'p-2' });
    expect(globalThis.fetch).toHaveBeenNthCalledWith(
      2,
      '/api/papers/p-1/citations',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ targetPaperId: 'p-2' }),
      })
    );

    await paperApi.removePaperCitation('p-1', 'edge-1');
    expect(globalThis.fetch).toHaveBeenNthCalledWith(
      3,
      '/api/papers/p-1/citations/edge-1',
      expect.objectContaining({ method: 'DELETE', credentials: 'include' })
    );
  });
});
