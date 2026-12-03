import { describe, it, expect, vi, beforeEach } from 'vitest';
import { graphApi, GraphApiError, buildGraphQueryString } from '../graphApi.js';

describe('graphApi service', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('builds deterministic whitelisted query strings and strips unknown keys', () => {
    const qs = buildGraphQueryString(
      {
        relations: ['cites', 'semantic'],
        depth: 2,
        direction: 'outgoing',
        includeExternal: false,
        minScore: 0.7,
        unknownParam: 'should-be-stripped',
        emptyParam: '',
        nullParam: null,
      },
      ['relations', 'depth', 'direction', 'includeExternal', 'minScore']
    );

    expect(qs).toBe(
      'relations=cites%2Csemantic&depth=2&direction=outgoing&includeExternal=false&minScore=0.7'
    );
    expect(qs).not.toContain('unknownParam');
  });

  it('throws GraphApiError when relations array is explicitly empty', () => {
    expect(() => buildGraphQueryString({ relations: [] })).toThrow(GraphApiError);
  });

  it('calls combined endpoint GET /api/graph/papers/:id with credentials and signal', async () => {
    const mockPayload = { centerPaperId: 'p1', nodes: [], edges: [], meta: {} };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => mockPayload,
    });
    const controller = new AbortController();

    const result = await graphApi.getPaperGraph(
      'p1',
      {
        relations: ['cites', 'topic'],
        depth: 2,
        direction: 'incoming',
        includeExternal: true,
        minScore: 0.65,
        ignoredField: 'nope',
      },
      { signal: controller.signal }
    );

    expect(result).toEqual(mockPayload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(
      '/api/graph/papers/p1?relations=cites%2Ctopic&depth=2&direction=incoming&includeExternal=true&minScore=0.65'
    );
    expect(options.credentials).toBe('include');
    expect(options.signal).toBe(controller.signal);
  });

  it('calls specialized /citations, /topics, and /semantic endpoints with strict parameter whitelists', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ nodes: [], edges: [] }),
    });

    await graphApi.getCitationGraph('p1', { depth: 3, direction: 'both', relations: ['cites'] });
    await graphApi.getTopicGraph('p1', { topicIds: ['t1', 't2'], maxPeers: 40, minScore: 0.9 });
    await graphApi.getSemanticGraph('p1', { minScore: 0.72, limit: 15, direction: 'both' });

    expect(fetchMock.mock.calls[0][0]).toBe('/api/graph/papers/p1/citations?direction=both&depth=3');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/graph/papers/p1/topics?topicIds=t1%2Ct2&maxPeers=40');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/graph/papers/p1/semantic?minScore=0.72&limit=15');
  });

  it('rejects empty or invalid paperId before issuing network requests', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    expect(() => graphApi.getPaperGraph('')).toThrow(GraphApiError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves AbortError without wrapping in GraphApiError', async () => {
    const abortError = new DOMException('Aborted', 'AbortError');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError);

    await expect(graphApi.getPaperGraph('p1')).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('maps structured backend errors and network failures into GraphApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: { get: () => 'application/json' },
      json: async () => ({
        error: { message: 'Unsupported query key: foo', code: 'INVALID_GRAPH_QUERY' },
      }),
    });

    await expect(graphApi.getPaperGraph('p1')).rejects.toMatchObject({
      name: 'GraphApiError',
      status: 400,
      code: 'INVALID_GRAPH_QUERY',
      message: 'Unsupported query key: foo',
    });

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(graphApi.getPaperGraph('p1')).rejects.toMatchObject({
      name: 'GraphApiError',
      status: 0,
      code: 'NETWORK_ERROR',
    });
  });
});
