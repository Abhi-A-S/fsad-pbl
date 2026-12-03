import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import KnowledgeGraphPage from '../KnowledgeGraphPage.jsx';
import { renderWithProviders } from '../../test/test-utils.jsx';
import { graphApi } from '../../services/graphApi.js';
import { paperApi } from '../../services/paperApi.js';
import { collectionApi } from '../../services/collectionApi.js';
import { authApi } from '../../services/authApi.js';

vi.mock('../../components/graph/KnowledgeGraphCanvas.jsx', () => ({
  default: ({ elements, layoutName, onSelectElement, onClearSelection }) => (
    <div data-testid="mock-graph-canvas" data-layout={layoutName}>
      <span data-testid="canvas-element-count">{elements.length}</span>
      {elements
        .filter((el) => el.group === 'nodes')
        .map((node) => (
          <button
            key={node.data.id}
            type="button"
            data-testid={`select-node-${node.data.id}`}
            onClick={() => onSelectElement(node)}
          >
            {node.data.fullLabel || node.data.label}
          </button>
        ))}
      <button type="button" data-testid="clear-canvas-selection" onClick={onClearSelection}>
        Clear Canvas
      </button>
    </div>
  ),
}));

vi.mock('../../services/graphApi.js', () => ({
  graphApi: {
    getPaperGraph: vi.fn(),
    getCitationGraph: vi.fn(),
    getTopicGraph: vi.fn(),
    getSemanticGraph: vi.fn(),
  },
}));

vi.mock('../../services/paperApi.js', () => ({
  paperApi: {
    getPapers: vi.fn(),
    searchPapers: vi.fn(),
    lookupDoi: vi.fn(),
    createPaper: vi.fn(),
    getPaper: vi.fn(),
    updatePaper: vi.fn(),
    deletePaper: vi.fn(),
  },
}));

vi.mock('../../services/collectionApi.js', () => ({
  collectionApi: {
    getCollections: vi.fn(),
  },
}));

vi.mock('../../services/authApi.js', () => ({
  authApi: {
    getCurrentUser: vi.fn(),
  },
}));

const sampleCombinedPayload = {
  centerPaperId: 'p1',
  query: {
    relations: ['cites', 'topic', 'semantic'],
    depth: 1,
    direction: 'both',
    includeExternal: true,
    minScore: 0.55,
  },
  nodes: [
    {
      id: 'paper:p1',
      type: 'paper',
      entityId: 'p1',
      isCenter: true,
      hop: 0,
      relationsPresent: ['cites', 'topic', 'semantic'],
      data: { id: 'p1', title: 'Attention Is All You Need', year: 2017, authors: ['Vaswani et al.'] },
    },
    {
      id: 'paper:p2',
      type: 'paper',
      entityId: 'p2',
      isCenter: false,
      hop: 1,
      similarityScore: 0.87,
      relationsPresent: ['semantic'],
      data: { id: 'p2', title: 'BERT Pretraining', year: 2018, authors: ['Devlin et al.'] },
    },
    {
      id: 'topic:t1',
      type: 'topic',
      entityId: 't1',
      data: { id: 't1', name: 'Transformers', color: '#0f766e', linkedPaperCount: 3 },
    },
  ],
  edges: [
    {
      id: 'sem:p1:p2',
      type: 'semantic_similarity',
      direction: 'undirected',
      source: 'paper:p1',
      target: 'paper:p2',
      score: 0.87,
    },
    {
      id: 'edge-topic-1',
      type: 'topic_membership',
      direction: 'directed',
      source: 'paper:p1',
      target: 'topic:t1',
    },
  ],
  meta: {
    counts: { totalNodes: 3, totalEdges: 2 },
    truncated: false,
    truncationReasons: [],
    semantic: { status: 'ready', embeddingStatus: 'completed', computed: true },
  },
};

describe('KnowledgeGraphPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApi.getCurrentUser.mockResolvedValue({
      user: { id: 'u1', email: 'researcher@example.com', displayName: 'Ada' },
    });
    collectionApi.getCollections.mockResolvedValue({ collections: [] });
    paperApi.getPapers.mockResolvedValue({
      papers: [
        { id: 'p1', title: 'Attention Is All You Need', year: 2017 },
        { id: 'p2', title: 'BERT Pretraining', year: 2018 },
      ],
      pagination: { total: 2, page: 1, limit: 10, totalPages: 1 },
    });
  });

  function renderGraphRoute(initialEntry = '/graph/p1') {
    return renderWithProviders(
      <Routes>
        <Route path="/graph" element={<KnowledgeGraphPage />} />
        <Route path="/graph/:id" element={<KnowledgeGraphPage />} />
      </Routes>,
      { route: initialEntry }
    );
  }

  it('renders empty library prompt on /graph when user has no papers', async () => {
    paperApi.getPapers.mockResolvedValue({
      papers: [],
      pagination: { total: 0, page: 1, limit: 10, totalPages: 0 },
    });

    renderGraphRoute('/graph');

    await waitFor(() => {
      expect(screen.getByText(/no papers in your library yet/i)).toBeInTheDocument();
    });
    expect(graphApi.getPaperGraph).not.toHaveBeenCalled();
  });

  it('shows loading state then renders graph, allows node inspection and recentering via Explore From Here', async () => {
    graphApi.getPaperGraph.mockImplementation((id) => {
      if (id === 'p2') {
        return Promise.resolve({
          ...sampleCombinedPayload,
          centerPaperId: 'p2',
          nodes: [
            {
              id: 'paper:p2',
              type: 'paper',
              entityId: 'p2',
              isCenter: true,
              hop: 0,
              data: { id: 'p2', title: 'BERT Pretraining', year: 2018 },
            },
          ],
          edges: [],
        });
      }
      return Promise.resolve(sampleCombinedPayload);
    });

    renderGraphRoute('/graph/p1');

    expect(screen.getByRole('status', { name: /loading knowledge graph/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('canvas-element-count')).toHaveTextContent('5');
    });

    expect(screen.getByRole('heading', { name: 'Attention Is All You Need' })).toBeInTheDocument();

    // Select internal peer paper node
    fireEvent.click(screen.getByTestId('select-node-paper:p2'));
    expect(screen.getByRole('heading', { name: 'BERT Pretraining' })).toBeInTheDocument();

    // Recenter graph explicitly via Explore From Here
    fireEvent.click(screen.getByRole('button', { name: /explore from here/i }));

    await waitFor(() => {
      expect(graphApi.getPaperGraph).toHaveBeenLastCalledWith(
        'p2',
        expect.any(Object),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });
  });

  it('displays truncation banner and unavailable semantic status without failing the graph', async () => {
    graphApi.getPaperGraph.mockResolvedValue({
      ...sampleCombinedPayload,
      meta: {
        counts: { totalNodes: 3, totalEdges: 2 },
        truncated: true,
        truncationReasons: ['MAX_NODES_REACHED'],
        semantic: { status: 'missing', embeddingStatus: null, computed: false },
      },
    });

    renderGraphRoute('/graph/p1');

    await waitFor(() => {
      expect(screen.getByText(/does not have a generated embedding yet/i)).toBeInTheDocument();
      expect(screen.getByText(/showing a bounded neighborhood \(node cap reached\)/i)).toBeInTheDocument();
    });
  });

  it('displays API error state with Retry action and routes to citations endpoint when only Citations is checked', async () => {
    graphApi.getPaperGraph.mockRejectedValueOnce(new Error('Network down'));
    graphApi.getPaperGraph.mockResolvedValueOnce(sampleCombinedPayload);
    graphApi.getCitationGraph.mockResolvedValue({
      ...sampleCombinedPayload,
      edges: [],
    });

    renderGraphRoute('/graph/p1');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Network down');
    });

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getByTestId('canvas-element-count')).toHaveTextContent('5');
    });

    // Uncheck Topics and Semantic Similarity -> switches to /citations endpoint
    fireEvent.click(screen.getByLabelText('Topics'));
    await waitFor(() => {
      expect(graphApi.getPaperGraph).toHaveBeenLastCalledWith(
        'p1',
        expect.objectContaining({ relations: ['cites', 'semantic'] }),
        expect.any(Object)
      );
    });

    fireEvent.click(screen.getByLabelText('Semantic Similarity'));
    await waitFor(() => {
      expect(graphApi.getCitationGraph).toHaveBeenCalledWith(
        'p1',
        expect.objectContaining({ direction: 'both', depth: 1, includeExternal: true }),
        expect.any(Object)
      );
    });
  });

  it('handles empty backend graph response gracefully', async () => {
    graphApi.getPaperGraph.mockResolvedValue({
      centerPaperId: 'p1',
      nodes: [],
      edges: [],
      meta: { counts: { totalNodes: 0, totalEdges: 0 }, truncated: false },
    });

    renderGraphRoute('/graph/p1');

    await waitFor(() => {
      expect(screen.getByText(/no graph elements to display/i)).toBeInTheDocument();
    });
  });

  it('debounces semantic threshold slider changes by 250ms before querying the API', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      graphApi.getPaperGraph.mockResolvedValue(sampleCombinedPayload);

      renderGraphRoute('/graph/p1');

      await waitFor(() => {
        expect(graphApi.getPaperGraph).toHaveBeenCalledTimes(1);
      });

      const slider = screen.getByLabelText(/semantic threshold/i);
      fireEvent.change(slider, { target: { value: '0.70' } });
      fireEvent.change(slider, { target: { value: '0.85' } });

      // Before 250ms elapses, no additional API call should have fired.
      await act(async () => {
        vi.advanceTimersByTime(249);
      });
      expect(graphApi.getPaperGraph).toHaveBeenCalledTimes(1);

      // Once 250ms elapses, only the latest threshold (0.85) is queried.
      await act(async () => {
        vi.advanceTimersByTime(2);
      });

      await waitFor(() => {
        expect(graphApi.getPaperGraph).toHaveBeenCalledTimes(2);
      });
      expect(graphApi.getPaperGraph).toHaveBeenLastCalledWith(
        'p1',
        expect.objectContaining({ minScore: 0.85 }),
        expect.any(Object)
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts in-flight requests on filter change and ignores stale responses', async () => {
    const createDeferred = () => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const firstRequest = createDeferred();
    const secondRequest = createDeferred();
    const signals = [];

    graphApi.getPaperGraph
      .mockImplementationOnce((_id, _params, opts) => {
        signals.push(opts.signal);
        return firstRequest.promise;
      })
      .mockImplementationOnce((_id, _params, opts) => {
        signals.push(opts.signal);
        return secondRequest.promise;
      });

    renderGraphRoute('/graph/p1');

    await waitFor(() => {
      expect(graphApi.getPaperGraph).toHaveBeenCalledTimes(1);
    });
    expect(signals[0].aborted).toBe(false);

    // Trigger a newer request while the first is still pending.
    fireEvent.click(screen.getByLabelText('Topics'));

    await waitFor(() => {
      expect(graphApi.getPaperGraph).toHaveBeenCalledTimes(2);
    });
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    // Resolve the newer second request (1 node, 0 edges -> count 1).
    const newerPayload = {
      centerPaperId: 'p1',
      nodes: [sampleCombinedPayload.nodes[0]],
      edges: [],
      meta: { counts: { totalNodes: 1, totalEdges: 0 }, truncated: false },
    };
    await act(async () => {
      secondRequest.resolve(newerPayload);
    });

    await waitFor(() => {
      expect(screen.getByTestId('canvas-element-count')).toHaveTextContent('1');
    });

    // Late resolution of the superseded first request must NOT overwrite newer results.
    await act(async () => {
      firstRequest.resolve(sampleCombinedPayload);
    });

    expect(screen.getByTestId('canvas-element-count')).toHaveTextContent('1');
  });

  it('supports keyboard-accessible node index selection into the inspector panel', async () => {
    graphApi.getPaperGraph.mockResolvedValue(sampleCombinedPayload);

    renderGraphRoute('/graph/p1');

    await waitFor(() => {
      expect(screen.getByText(/accessible node index \(3\)/i)).toBeInTheDocument();
    });

    const summaryEl = screen.getByText(/accessible node index \(3\)/i);
    fireEvent.click(summaryEl);
    const detailsRegion = summaryEl.closest('details');
    const topicNodeBtn = within(detailsRegion).getByRole('button', { name: /transformers/i });
    fireEvent.click(topicNodeBtn);

    expect(screen.getByRole('heading', { name: '#Transformers' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open topic workspace/i })).toHaveAttribute(
      'href',
      '/topics/t1'
    );
  });
});
