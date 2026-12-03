import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockCyHandlers = new Map();
const mockRun = vi.fn();
const mockLayout = vi.fn(() => ({ run: mockRun }));
const mockFit = vi.fn();
const mockZoom = vi.fn(() => 1);
const mockDestroy = vi.fn();
const mockAdd = vi.fn();
const mockRemove = vi.fn();
const mockRemoveClass = vi.fn();
const mockAddClass = vi.fn();
const mockClosedNeighborhood = vi.fn(() => ({
  removeClass: vi.fn(() => ({ addClass: mockAddClass })),
}));
const mockElementById = vi.fn((id) => {
  if (!id) return { length: 0 };
  return {
    length: 1,
    isNode: () => id.startsWith('paper:') || id.startsWith('topic:'),
    isEdge: () => id.startsWith('sem:') || id.startsWith('edge'),
    closedNeighborhood: mockClosedNeighborhood,
    connectedNodes: vi.fn(() => ({
      add: vi.fn(() => ({
        removeClass: vi.fn(() => ({ addClass: mockAddClass })),
      })),
    })),
    removeClass: vi.fn(() => ({ addClass: mockAddClass })),
  };
});

const mockCyInstance = {
  on: vi.fn((event, selectorOrCb, cb) => {
    const key = typeof selectorOrCb === 'string' ? `${event}:${selectorOrCb}` : event;
    mockCyHandlers.set(key, typeof selectorOrCb === 'function' ? selectorOrCb : cb);
  }),
  batch: vi.fn((fn) => fn()),
  elements: vi.fn(() => ({
    remove: mockRemove,
    removeClass: mockRemoveClass,
    addClass: mockAddClass,
  })),
  add: mockAdd,
  layout: mockLayout,
  fit: mockFit,
  zoom: mockZoom,
  width: vi.fn(() => 800),
  height: vi.fn(() => 600),
  getElementById: mockElementById,
  destroy: mockDestroy,
};

const mockCytoscapeFactory = vi.fn(() => mockCyInstance);

vi.mock('cytoscape', () => ({
  default: (...args) => mockCytoscapeFactory(...args),
}));

import KnowledgeGraphCanvas from '../KnowledgeGraphCanvas.jsx';
import GraphControls from '../GraphControls.jsx';
import GraphDetailsPanel from '../GraphDetailsPanel.jsx';
import GraphLegend from '../GraphLegend.jsx';

describe('Knowledge Graph UI components', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCyHandlers.clear();
  });

  describe('KnowledgeGraphCanvas', () => {
    const sampleElements = [
      {
        group: 'nodes',
        data: { id: 'paper:p1', label: 'Center Paper', nodeType: 'paper', isCenter: true },
      },
      {
        group: 'nodes',
        data: { id: 'topic:t1', label: '#ML', nodeType: 'topic' },
      },
      {
        group: 'edges',
        data: { id: 'e1', source: 'paper:p1', target: 'topic:t1', edgeType: 'topic_membership' },
      },
    ];

    it('initializes Cytoscape once, runs layout on element/layout changes, handles tap selection and zoom controls', () => {
      const onSelectElement = vi.fn();
      const onClearSelection = vi.fn();

      const { rerender, unmount } = render(
        <KnowledgeGraphCanvas
          elements={sampleElements}
          layoutName="cose"
          centerPaperId="p1"
          selectedElement={null}
          onSelectElement={onSelectElement}
          onClearSelection={onClearSelection}
        />
      );

      expect(mockCytoscapeFactory).toHaveBeenCalledTimes(1);
      expect(mockAdd).toHaveBeenCalledWith(sampleElements);
      expect(mockLayout).toHaveBeenCalledWith(expect.objectContaining({ name: 'cose' }));
      expect(mockRun).toHaveBeenCalledTimes(1);

      // Node tap invokes callback with group & data (supports click & touch)
      const tapNodeHandler = mockCyHandlers.get('tap:node');
      tapNodeHandler({ target: { data: () => sampleElements[0].data } });
      expect(onSelectElement).toHaveBeenCalledWith({ group: 'nodes', data: sampleElements[0].data });

      // Selection highlight update must NOT reinitialize Cytoscape or re-run layout
      rerender(
        <KnowledgeGraphCanvas
          elements={sampleElements}
          layoutName="cose"
          centerPaperId="p1"
          selectedElement={sampleElements[0]}
          onSelectElement={onSelectElement}
          onClearSelection={onClearSelection}
        />
      );
      expect(mockCytoscapeFactory).toHaveBeenCalledTimes(1);
      expect(mockRun).toHaveBeenCalledTimes(1);
      expect(mockElementById).toHaveBeenCalledWith('paper:p1');

      // New array reference with identical elements must NOT re-run layout
      rerender(
        <KnowledgeGraphCanvas
          elements={[...sampleElements]}
          layoutName="cose"
          centerPaperId="p1"
          selectedElement={sampleElements[0]}
          onSelectElement={onSelectElement}
          onClearSelection={onClearSelection}
        />
      );
      expect(mockRun).toHaveBeenCalledTimes(1);

      // Switch to Breadthfirst layout
      rerender(
        <KnowledgeGraphCanvas
          elements={sampleElements}
          layoutName="breadthfirst"
          centerPaperId="p1"
          selectedElement={sampleElements[0]}
          onSelectElement={onSelectElement}
          onClearSelection={onClearSelection}
        />
      );
      expect(mockLayout).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'breadthfirst', directed: true })
      );

      // Viewport buttons
      fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));
      expect(mockZoom).toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /fit graph to view/i }));
      expect(mockFit).toHaveBeenCalled();

      // Background tap clears selection
      const bgTap = mockCyHandlers.get('tap');
      bgTap({ target: mockCyInstance });
      expect(onClearSelection).toHaveBeenCalledTimes(1);

      unmount();
      expect(mockDestroy).toHaveBeenCalledTimes(1);
    });
  });

  describe('GraphControls', () => {
    it('updates filters, enforces minimum one active relation, and restricts threshold slider to 0.55–1.0', () => {
      const onChangeFilters = vi.fn();
      const onChangeLayout = vi.fn();
      const onRelayout = vi.fn();
      const onResetFilters = vi.fn();

      const { rerender } = render(
        <GraphControls
          filters={{
            relations: ['cites', 'topic', 'semantic'],
            direction: 'both',
            depth: 1,
            includeExternal: true,
            minScore: 0.55,
          }}
          layoutName="cose"
          onChangeFilters={onChangeFilters}
          onChangeLayout={onChangeLayout}
          onRelayout={onRelayout}
          onResetFilters={onResetFilters}
        />
      );

      const semanticSlider = screen.getByLabelText(/semantic threshold/i);
      expect(semanticSlider).toHaveAttribute('min', '0.55');
      expect(semanticSlider).toHaveAttribute('max', '1');
      fireEvent.change(semanticSlider, { target: { value: '0.75' } });
      expect(onChangeFilters).toHaveBeenCalledWith(expect.objectContaining({ minScore: 0.75 }));

      fireEvent.change(screen.getByLabelText(/direction/i), { target: { value: 'outgoing' } });
      expect(onChangeFilters).toHaveBeenCalledWith(expect.objectContaining({ direction: 'outgoing' }));

      fireEvent.change(screen.getByLabelText(/graph layout/i), { target: { value: 'concentric' } });
      expect(onChangeLayout).toHaveBeenCalledWith('concentric');

      // Last active relation cannot be unchecked
      rerender(
        <GraphControls
          filters={{
            relations: ['cites'],
            direction: 'both',
            depth: 2,
            includeExternal: true,
            minScore: 0.55,
          }}
          layoutName="cose"
          onChangeFilters={onChangeFilters}
          onChangeLayout={onChangeLayout}
          onRelayout={onRelayout}
          onResetFilters={onResetFilters}
        />
      );

      const citesCheckbox = screen.getByLabelText('Citations');
      expect(citesCheckbox).toBeDisabled();
      expect(screen.getByRole('option', { name: /3 hops/i })).toBeInTheDocument();
    });
  });

  describe('GraphDetailsPanel & GraphLegend', () => {
    it('renders details for paper, external paper, topic, and edge selections', () => {
      const onExplorePaper = vi.fn();
      const onClearSelection = vi.fn();

      const { rerender } = render(
        <MemoryRouter>
          <GraphLegend />
          <GraphDetailsPanel
            selectedElement={null}
            onExplorePaper={onExplorePaper}
            onClearSelection={onClearSelection}
          />
        </MemoryRouter>
      );

      expect(screen.getByText(/tap or click any paper/i)).toBeInTheDocument();
      expect(screen.getByText('Semantic similarity')).toBeInTheDocument();

      // Library Peer Paper node -> shows Explore From Here & Open Paper Dossier
      rerender(
        <MemoryRouter>
          <GraphDetailsPanel
            selectedElement={{
              group: 'nodes',
              data: {
                id: 'paper:p2',
                nodeType: 'paper',
                entityId: 'p2',
                isCenter: false,
                hop: 1,
                similarityScore: 0.88,
                relationsPresent: ['cites', 'semantic'],
                raw: {
                  data: {
                    id: 'p2',
                    title: 'Peer Research Paper',
                    authors: ['Alice', 'Bob'],
                    year: 2022,
                    venue: 'ICLR',
                    tags: ['nlp'],
                  },
                },
              },
            }}
            onExplorePaper={onExplorePaper}
            onClearSelection={onClearSelection}
          />
        </MemoryRouter>
      );

      expect(screen.getByText('Peer Research Paper')).toBeInTheDocument();
      expect(screen.getByText(/0.88 \(88%\)/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /explore from here/i }));
      expect(onExplorePaper).toHaveBeenCalledWith('p2');
      expect(screen.getByRole('link', { name: /open paper dossier/i })).toHaveAttribute(
        'href',
        '/library/p2'
      );

      // External Paper node
      rerender(
        <MemoryRouter>
          <GraphDetailsPanel
            selectedElement={{
              group: 'nodes',
              data: {
                id: 'ext:doi:10.1000/x',
                nodeType: 'external_paper',
                entityId: null,
                raw: { data: { title: 'External Ref', doi: '10.1000/x', year: 2019 } },
              },
            }}
            onExplorePaper={onExplorePaper}
            onClearSelection={onClearSelection}
          />
        </MemoryRouter>
      );
      expect(screen.getByText('External Ref')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /open doi record/i })).toHaveAttribute(
        'href',
        'https://doi.org/10.1000/x'
      );

      // Topic node
      rerender(
        <MemoryRouter>
          <GraphDetailsPanel
            selectedElement={{
              group: 'nodes',
              data: {
                id: 'topic:t1',
                nodeType: 'topic',
                entityId: 't1',
                raw: { data: { id: 't1', name: 'Deep Learning', linkedPaperCount: 5 } },
              },
            }}
            onExplorePaper={onExplorePaper}
            onClearSelection={onClearSelection}
          />
        </MemoryRouter>
      );
      expect(screen.getByText('#Deep Learning')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /open topic workspace/i })).toHaveAttribute(
        'href',
        '/topics/t1'
      );

      // Edge details
      rerender(
        <MemoryRouter>
          <GraphDetailsPanel
            selectedElement={{
              group: 'edges',
              data: {
                id: 'sem:p1:p2',
                edgeType: 'semantic_similarity',
                direction: 'undirected',
                resolution: 'computed',
                score: 0.79,
                scorePercent: '79%',
                provenance: { source: 'embedding_cosine' },
              },
            }}
            onExplorePaper={onExplorePaper}
            onClearSelection={onClearSelection}
          />
        </MemoryRouter>
      );
      expect(screen.getByText('Semantic Similarity')).toBeInTheDocument();
      expect(screen.getByText('0.790 (79%)')).toBeInTheDocument();
    });

    it('renders Archival Folio selected legend indicator alongside relation items', () => {
      render(
        <MemoryRouter>
          <GraphLegend />
        </MemoryRouter>
      );

      expect(screen.getByText('Selected')).toBeInTheDocument();
      expect(screen.getByText('Center paper')).toBeInTheDocument();
      expect(screen.getByText('Topic link')).toBeInTheDocument();
    });
  });
});
