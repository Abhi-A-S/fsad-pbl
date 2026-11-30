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
