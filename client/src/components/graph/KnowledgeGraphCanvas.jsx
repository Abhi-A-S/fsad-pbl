import React, { useEffect, useMemo, useRef } from 'react';
import cytoscape from 'cytoscape';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';

const GRAPH_STYLESHEET = [
  {
    selector: 'node',
    style: {
      label: 'data(label)',
      'font-size': '10px',
      'font-family': "'DM Sans', ui-sans-serif, system-ui, sans-serif",
      color: '#14171A',
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 5,
      'text-wrap': 'wrap',
      'text-max-width': '120px',
      'text-background-color': '#FAF9F6',
      'text-background-opacity': 0.92,
      'text-background-padding': '2px',
      'text-background-shape': 'roundrectangle',
      'background-color': '#FFFFFF',
      'border-width': 2,
      'border-color': '#262C33',
      width: 34,
      height: 34,
      'overlay-padding': 6,
    },
  },
  {
    selector: 'node[nodeType = "paper"]',
    style: {
      shape: 'ellipse',
      'background-color': '#FFFFFF',
      'border-color': '#262C33',
    },
  },
  {
    selector: 'node[?isCenter]',
    style: {
      shape: 'ellipse',
      width: 48,
      height: 48,
      'background-color': '#14171A',
      'border-width': 3.5,
      'border-color': '#B45309',
      'font-size': '11px',
      'font-weight': 'bold',
      color: '#14171A',
      'z-index': 10,
    },
  },
  {
    selector: 'node[nodeType = "external_paper"]',
    style: {
      shape: 'round-rectangle',
      width: 30,
      height: 26,
      'background-color': '#F6F5F1',
      'border-width': 1.5,
      'border-style': 'dashed',
      'border-color': '#5C636E',
      color: '#4B5563',
      'font-size': '9px',
    },
  },
  {
    selector: 'node[nodeType = "topic"]',
    style: {
      shape: 'round-hexagon',
      width: 34,
      height: 32,
      'background-color': 'data(topicColor)',
      'border-width': 2,
      'border-color': '#FFFFFF',
      'font-weight': '600',
      color: '#14171A',
    },
  },
  {
    selector: 'edge',
    style: {
      'curve-style': 'bezier',
      width: 1.75,
      'line-color': '#5C636E',
      'target-arrow-color': '#5C636E',
      'target-arrow-shape': 'triangle',
      'arrow-scale': 0.85,
      opacity: 0.82,
    },
  },
  {
    selector: 'edge[edgeType = "cites"][resolution = "internal"]',
    style: {
      'line-style': 'solid',
      'line-color': '#262C33',
      'target-arrow-color': '#262C33',
      'target-arrow-shape': 'triangle',
    },
  },
  {
    selector: 'edge[edgeType = "cites"][resolution = "external"]',
    style: {
      'line-style': 'dashed',
      'line-color': '#CFCAC0',
      'target-arrow-color': '#8F8A80',
      'target-arrow-shape': 'triangle',
      opacity: 0.85,
    },
  },
  {
    selector: 'edge[edgeType = "topic_membership"]',
    style: {
      'line-style': 'dotted',
      width: 1.5,
      'line-color': '#0D9488',
      'target-arrow-shape': 'none',
      opacity: 0.65,
    },
  },
  {
    selector: 'edge[edgeType = "semantic_similarity"]',
    style: {
      'line-style': 'solid',
      'line-color': '#B45309',
      'target-arrow-shape': 'none',
      width: 'data(lineWidth)',
      opacity: 'data(lineOpacity)',
    },
  },
  {
    selector: '.dimmed',
    style: {
      opacity: 0.18,
    },
  },
  {
    selector: '.highlighted',
    style: {
      opacity: 1,
      'z-index': 15,
    },
  },
  {
    selector: 'node.selected-element',
    style: {
      'border-width': 4,
      'border-color': '#1D4ED8',
      'z-index': 25,
    },
  },
  {
    selector: 'edge.selected-element',
    style: {
      width: 3.5,
      'line-color': '#1D4ED8',
      'target-arrow-color': '#1D4ED8',
      opacity: 1,
      'z-index': 25,
    },
  },
];

function buildLayoutOptions(layoutName, centerPaperId) {
  const escapedCenterId =
    centerPaperId && typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(centerPaperId)
      : centerPaperId;
  const rootSelector = escapedCenterId ? `#paper\\:${escapedCenterId}` : '[?isCenter]';

  if (layoutName === 'breadthfirst') {
    return {
      name: 'breadthfirst',
      directed: true,
      roots: rootSelector,
      spacingFactor: 1.35,
      avoidOverlap: true,
      animate: false,
      fit: true,
      padding: 40,
    };
  }

  if (layoutName === 'concentric') {
    return {
      name: 'concentric',
      fit: true,
      padding: 40,
      animate: false,
      avoidOverlap: true,
      minNodeSpacing: 44,
      concentric: (node) => {
        if (node.data('isCenter')) return 30;
        const hop = node.data('hop');
        if (hop === 1) return 20;
        if (node.data('nodeType') === 'topic') return 15;
        return 10;
      },
      levelWidth: () => 5,
    };
  }

  return {
    name: 'cose',
    animate: false,
    fit: true,
    padding: 40,
    nodeRepulsion: 5500,
    idealEdgeLength: 95,
    edgeElasticity: 90,
    numIter: 400,
  };
}

function applySelectionClasses(cy, selectedElement) {
  cy.elements().removeClass('selected-element highlighted dimmed');

  if (!selectedElement?.data?.id) {
    return;
  }

  const target = cy.getElementById(selectedElement.data.id);
  if (!target || target.length === 0) {
    return;
  }

  cy.elements().addClass('dimmed');
  if (target.isNode()) {
    target.closedNeighborhood().removeClass('dimmed').addClass('highlighted');
  } else if (target.isEdge()) {
    target.connectedNodes().add(target).removeClass('dimmed').addClass('highlighted');
  }
  target.removeClass('dimmed').addClass('selected-element');
}

export default function KnowledgeGraphCanvas({
  elements = [],
  layoutName = 'cose',
  layoutVersion = 0,
  centerPaperId = null,
  selectedElement = null,
  onSelectElement,
  onClearSelection,
}) {
  const containerRef = useRef(null);
  const cyRef = useRef(null);
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const callbacksRef = useRef({ onSelectElement, onClearSelection });

  useEffect(() => {
    callbacksRef.current = { onSelectElement, onClearSelection };
  }, [onSelectElement, onClearSelection]);

  const elementsSignature = useMemo(() => {
    return elements
      .map((el) => `${el.group}:${el.data?.id || ''}:${el.data?.isCenter ? '1' : '0'}`)
      .join('|');
  }, [elements]);

  // Initialize Cytoscape once for the component lifetime.
  useEffect(() => {
    if (!containerRef.current) {
      return undefined;
    }

    const cy = cytoscape({
      container: containerRef.current,
      elements: [],
      style: GRAPH_STYLESHEET,
      minZoom: 0.25,
      maxZoom: 2.5,
      wheelSensitivity: 0.25,
    });

    cy.on('tap', 'node', (evt) => {
      const data = evt.target.data();
      callbacksRef.current.onSelectElement?.({
        group: 'nodes',
        data,
      });
    });

    cy.on('tap', 'edge', (evt) => {
      const data = evt.target.data();
      callbacksRef.current.onSelectElement?.({
        group: 'edges',
        data,
      });
    });

    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        callbacksRef.current.onClearSelection?.();
      }
    });

    cyRef.current = cy;

    let observer;
    if (typeof ResizeObserver === 'function' && containerRef.current) {
      observer = new ResizeObserver(() => {
        if (typeof cy.resize === 'function') {
          cy.resize();
        }
      });
      observer.observe(containerRef.current);
    }

    return () => {
      if (observer) {
        observer.disconnect();
      }
      cyRef.current = null;
      cy.destroy();
    };
  }, []);

  // Update elements and run layout only when graph data or layout configuration changes.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }

    const currentElements = elementsRef.current;
    cy.batch(() => {
      cy.elements().remove();
      if (currentElements.length > 0) {
        cy.add(currentElements);
      }
    });

    if (currentElements.length > 0) {
      const layout = cy.layout(buildLayoutOptions(layoutName, centerPaperId));
      layout.run();
      if (typeof cy.fit === 'function') {
        cy.fit(undefined, 40);
      }
    }
  }, [elementsSignature, layoutName, layoutVersion, centerPaperId]);

  // Apply selection & neighborhood highlight classes without re-running layout.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    applySelectionClasses(cy, selectedElement);
  }, [selectedElement, elementsSignature]);

  const handleZoomIn = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({
      level: Math.min(2.5, cy.zoom() * 1.25),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };

  const handleZoomOut = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({
      level: Math.max(0.25, cy.zoom() * 0.8),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };

  const handleFitView = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.fit(undefined, 40);
  };

  return (
    <div className="relative h-full w-full min-h-[380px] sm:min-h-[460px] lg:min-h-[540px] rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-canvas)] overflow-hidden shadow-[var(--rf-shadow-card)]">
      <div
        ref={containerRef}
        data-testid="knowledge-graph-canvas"
        aria-label="Interactive Knowledge Graph Canvas"
        className="h-full w-full min-h-[380px] sm:min-h-[460px] lg:min-h-[540px] touch-none"
      />

      {/* Zoom & Fit Controls */}
      <div
        className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)]/95 p-1 shadow-[var(--rf-shadow-card)] backdrop-blur-xs"
        role="group"
        aria-label="Canvas viewport controls"
      >
        <button
          type="button"
          onClick={handleZoomIn}
          title="Zoom in"
          aria-label="Zoom in"
          className="rounded-[var(--rf-radius-control)] min-h-8 min-w-8 inline-flex items-center justify-center p-1.5 text-[var(--rf-text-secondary)] hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={handleZoomOut}
          title="Zoom out"
          aria-label="Zoom out"
          className="rounded-[var(--rf-radius-control)] min-h-8 min-w-8 inline-flex items-center justify-center p-1.5 text-[var(--rf-text-secondary)] hover:bg-[var(--rf-bg-subtle)] hover:text-[var(--rf-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={handleFitView}
          title="Fit graph to view"
          aria-label="Fit graph to view"
          className="inline-flex items-center gap-1 rounded-[var(--rf-radius-control)] min-h-8 px-2.5 py-1.5 text-xs font-medium text-[var(--rf-ink-primary)] hover:bg-[var(--rf-bg-subtle)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span>Fit</span>
        </button>
      </div>
    </div>
  );
}
