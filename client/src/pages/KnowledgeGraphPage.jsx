import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Loader2,
  Share2,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import { graphApi } from '../services/graphApi.js';
import { NODE_TYPES, transformGraphResponse } from '../utils/graphTransformers.js';
import KnowledgeGraphCanvas from '../components/graph/KnowledgeGraphCanvas.jsx';
import GraphControls from '../components/graph/GraphControls.jsx';
import GraphDetailsPanel from '../components/graph/GraphDetailsPanel.jsx';
import GraphLegend from '../components/graph/GraphLegend.jsx';
import {
  Badge,
  Button,
  EmptyState,
  Input,
  PageHeader,
  StatusBanner,
} from '../components/ui/index.js';

export const DEFAULT_GRAPH_FILTERS = Object.freeze({
  relations: ['cites', 'topic', 'semantic'],
  direction: 'both',
  depth: 1,
  includeExternal: true,
  minScore: 0.55,
});

const TRUNCATION_LABELS = {
  MAX_NODES_REACHED: 'node cap reached',
  MAX_EDGES_REACHED: 'edge cap reached',
  MAX_TOPICS_REACHED: 'topic cap reached',
  MAX_TOPIC_PEERS_REACHED: 'topic peer cap reached',
  SEMANTIC_LIMIT_APPLIED: 'top semantic neighbor cap applied',
};

function getSemanticStatusMessage(semanticMeta) {
  const status = semanticMeta?.status;
  if (!status || status === 'ready' || status === 'not_requested') {
    return null;
  }

  switch (status) {
    case 'missing':
      return 'Semantic similarity is unavailable because this paper does not have a generated embedding yet.';
    case 'pending':
    case 'processing':
      return 'Semantic similarity is unavailable while this paper’s embedding is queued or processing.';
    case 'failed':
      return 'Semantic similarity could not be computed because embedding generation failed for this paper.';
    case 'outdated':
    case 'stale':
    case 'incompatible':
      return 'Semantic similarity is unavailable because this paper’s embedding is outdated or needs regeneration.';
    default:
      return 'Semantic relationships are currently unavailable for this paper.';
  }
}

export default function KnowledgeGraphPage() {
  const { id: routePaperId } = useParams();
  const navigate = useNavigate();
  const { papers, papersLoading } = useLibrary();

  const [filters, setFilters] = useState(DEFAULT_GRAPH_FILTERS);
  const [debouncedMinScore, setDebouncedMinScore] = useState(DEFAULT_GRAPH_FILTERS.minScore);
  const [layoutName, setLayoutName] = useState('cose');
  const [layoutVersion, setLayoutVersion] = useState(0);

  const [graphResponse, setGraphResponse] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedElement, setSelectedElement] = useState(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const requestCounterRef = useRef(0);

  const activePaperId = useMemo(() => {
    if (routePaperId) return routePaperId;
    if (Array.isArray(papers) && papers.length > 0) {
      return papers[0].id || papers[0]._id || null;
    }
    return null;
  }, [routePaperId, papers]);

  // Debounce continuous semantic slider updates to avoid firing excessive API queries while dragging.
  useEffect(() => {
    if (filters.minScore === debouncedMinScore) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setDebouncedMinScore(filters.minScore);
    }, 250);
    return () => clearTimeout(timer);
  }, [filters.minScore, debouncedMinScore]);

  const queryParamsKey = useMemo(() => {
    return JSON.stringify({
      relations: filters.relations,
      direction: filters.direction,
      depth: filters.depth,
      includeExternal: filters.includeExternal,
      minScore: debouncedMinScore,
    });
  }, [
    filters.relations,
    filters.direction,
    filters.depth,
    filters.includeExternal,
    debouncedMinScore,
  ]);

  useEffect(() => {
    if (!activePaperId) {
      setGraphResponse(null);
      setError(null);
      setLoading(false);
      setSelectedElement(null);
      return undefined;
    }

    const parsedParams = JSON.parse(queryParamsKey);
    const controller = new AbortController();
    const requestId = ++requestCounterRef.current;

    setLoading(true);
    setError(null);
    setSelectedElement(null);

    const citationsOnly =
      parsedParams.relations.length === 1 && parsedParams.relations[0] === 'cites';

    const fetchPromise = citationsOnly
      ? graphApi.getCitationGraph(
          activePaperId,
          {
            direction: parsedParams.direction,
            depth: parsedParams.depth,
            includeExternal: parsedParams.includeExternal,
          },
          { signal: controller.signal }
        )
      : graphApi.getPaperGraph(
          activePaperId,
          {
            relations: parsedParams.relations,
            direction: parsedParams.direction,
            depth: Math.min(parsedParams.depth, 2),
            includeExternal: parsedParams.includeExternal,
            minScore: parsedParams.minScore,
          },
          { signal: controller.signal }
        );

    fetchPromise
      .then((payload) => {
        if (requestId !== requestCounterRef.current || controller.signal.aborted) {
          return;
        }
        setGraphResponse(payload);
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        if (requestId !== requestCounterRef.current) {
          return;
        }
        setGraphResponse(null);
        setError(err?.message || 'Failed to load knowledge graph.');
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [activePaperId, queryParamsKey, reloadNonce]);

  const transformed = useMemo(
    () => transformGraphResponse(graphResponse),
    [graphResponse]
  );

  const centerPaperNode = useMemo(
    () => transformed.nodes.find((node) => node.data.isCenter) || null,
    [transformed.nodes]
  );

  const semanticNotice = useMemo(() => {
    if (!filters.relations.includes('semantic')) {
      return null;
    }
    return getSemanticStatusMessage(transformed.meta?.semantic);
  }, [filters.relations, transformed.meta]);

  const truncationText = useMemo(() => {
    if (!transformed.meta?.truncated) {
      return null;
    }
    const reasons = Array.isArray(transformed.meta.truncationReasons)
      ? transformed.meta.truncationReasons
          .map((code) => TRUNCATION_LABELS[code] || code)
          .filter(Boolean)
      : [];
    return reasons.length > 0
      ? `Showing a bounded neighborhood (${reasons.join(', ')}).`
      : 'Showing a bounded neighborhood to keep the graph responsive.';
  }, [transformed.meta]);

  const handleResetFilters = useCallback(() => {
    setFilters(DEFAULT_GRAPH_FILTERS);
    setDebouncedMinScore(DEFAULT_GRAPH_FILTERS.minScore);
    setLayoutName('cose');
    setSelectedElement(null);
  }, []);

  const handleExplorePaper = useCallback(
    (targetPaperId) => {
      if (!targetPaperId || targetPaperId === activePaperId) {
        return;
      }
      navigate(`/graph/${targetPaperId}`);
    },
    [activePaperId, navigate]
  );

  const centerTitle =
    centerPaperNode?.data?.fullLabel ||
    papers.find((p) => (p.id || p._id) === activePaperId)?.title ||
    'Knowledge Graph Explorer';

  // Entry fallback when /graph is opened with an empty library.
  if (!activePaperId && !papersLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Knowledge Graph"
          description="Explore citations, shared topics, and semantic similarity across your library."
        />

        <EmptyState
          icon={Share2}
          title="No papers in your library yet"
          description="Import a paper by DOI or add one manually to begin exploring its citation, topic, and semantic neighborhood."
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/import"
                className="inline-flex items-center justify-center gap-1.5 rounded-[var(--rf-radius-control)] bg-[var(--rf-ink-primary)] hover:bg-[var(--rf-ink-hover)] px-4 py-2 text-xs font-medium text-white transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
              >
                Import Paper
              </Link>
              <Link
                to="/library"
                className="inline-flex items-center justify-center gap-1.5 rounded-[var(--rf-radius-control)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] hover:bg-[var(--rf-bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--rf-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)]"
              >
                View Library
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <PageHeader
        backLink={
          activePaperId
            ? { to: `/library/${activePaperId}`, label: 'Back to Paper Dossier' }
            : undefined
        }
        title={centerTitle}
        actions={
          papers.length > 0 ? (
            <div className="w-full sm:w-72">
              <label
                htmlFor="graph-center-paper-select"
                className="block text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--rf-text-muted)] font-semibold mb-1"
              >
                Center Paper
              </label>
              <Input
                as="select"
                id="graph-center-paper-select"
                value={activePaperId || ''}
                onChange={(e) => {
                  if (e.target.value) {
                    navigate(`/graph/${e.target.value}`);
                  }
                }}
                className="py-1.5 text-xs"
              >
                {!papers.some((p) => (p.id || p._id) === activePaperId) && activePaperId && (
                  <option value={activePaperId}>{centerTitle}</option>
                )}
                {papers.map((paper) => {
                  const pid = paper.id || paper._id;
                  return (
                    <option key={pid} value={pid}>
                      {paper.title || 'Untitled Paper'}
                    </option>
                  );
                })}
              </Input>
            </div>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--rf-text-secondary)]">
          <span>
            <strong className="font-mono text-[var(--rf-ink-primary)] tabular-nums">
              {transformed.stats.totalNodes}
            </strong>{' '}
            nodes
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="font-mono text-[var(--rf-ink-primary)] tabular-nums">
              {transformed.stats.totalEdges}
            </strong>{' '}
            edges
          </span>
          {transformed.meta?.truncated && (
            <Badge variant="amber" pill mono>
              Truncated view
            </Badge>
          )}
        </div>
      </PageHeader>

      {/* Contextual Status Banners */}
      {error && (
        <StatusBanner
          variant="error"
          message={error}
          action={
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setReloadNonce((n) => n + 1)}
              >
                Retry
              </Button>
              <Link
                to="/library"
                className="rounded-[var(--rf-radius-control)] px-2.5 py-1 text-xs font-medium text-[var(--rf-danger)] hover:underline"
              >
                Return to Library
              </Link>
            </div>
          }
        />
      )}

      {!error && semanticNotice && (
        <StatusBanner variant="warning" message={semanticNotice} />
      )}

      {!error && truncationText && (
        <StatusBanner variant="info" message={truncationText} />
      )}

      {/* Main Grid: Canvas first on smaller screens, 3-column workbench on lg+ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="order-3 lg:order-1 lg:col-span-3">
          <GraphControls
            filters={filters}
            layoutName={layoutName}
            onChangeFilters={setFilters}
            onChangeLayout={setLayoutName}
            onRelayout={() => setLayoutVersion((v) => v + 1)}
            onResetFilters={handleResetFilters}
            disabled={loading}
          />
        </div>

        <div className="order-1 lg:order-2 lg:col-span-6 space-y-3 min-w-0">
          <div className="relative">
            {loading && (
              <div
                role="status"
                aria-label="Loading knowledge graph"
                className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-[var(--rf-radius-card)] bg-[var(--rf-bg-canvas)]/85 backdrop-blur-[1px]"
              >
                <Loader2 className="h-6 w-6 animate-spin text-[var(--rf-ink-primary)] mb-2" aria-hidden="true" />
                <p className="text-xs font-medium text-[var(--rf-ink-primary)]">
                  Loading knowledge graph…
                </p>
              </div>
            )}

            {!loading && !error && graphResponse && transformed.stats.totalNodes === 0 ? (
              <div className="min-h-[380px] sm:min-h-[460px] flex items-center justify-center">
                <EmptyState
                  className="w-full"
                  title="No graph elements to display"
                  description="The backend returned an empty graph for the current query."
                  action={
                    <Button variant="primary" size="sm" onClick={handleResetFilters}>
                      Reset Filters
                    </Button>
                  }
                />
              </div>
            ) : (
              <KnowledgeGraphCanvas
                elements={transformed.elements}
                layoutName={layoutName}
                layoutVersion={layoutVersion}
                centerPaperId={transformed.centerPaperId}
                selectedElement={selectedElement}
                onSelectElement={setSelectedElement}
                onClearSelection={() => setSelectedElement(null)}
              />
            )}
          </div>

          {!loading &&
            !error &&
            graphResponse &&
            transformed.stats.totalNodes === 1 &&
            transformed.stats.totalEdges === 0 && (
              <StatusBanner
                variant="info"
                message="No connected papers or topics matched these filters yet. Try enabling all relationships, lowering the semantic threshold, or linking citations/topics on the paper dossier."
              />
            )}

          <GraphLegend />

          {/* Accessible Keyboard Alternative for Inspecting Nodes */}
          {transformed.nodes.length > 0 && (
            <details className="rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] bg-[var(--rf-bg-surface)] px-4 py-2.5 text-xs shadow-[var(--rf-shadow-card)]">
              <summary className="cursor-pointer font-medium text-[var(--rf-text-secondary)] hover:text-[var(--rf-ink-primary)] select-none focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] rounded-[var(--rf-radius-control)]">
                Accessible Node Index ({transformed.nodes.length})
              </summary>
              <p className="mt-1.5 text-[11px] text-[var(--rf-text-muted)]">
                Interactive pointer pan and zoom occur on the canvas above. Use this keyboard list to inspect any node in the details panel.
              </p>
              <ul className="mt-2 max-h-48 overflow-y-auto divide-y divide-[var(--rf-border)]">
                {transformed.nodes.map((node) => {
                  const isSelected = selectedElement?.data?.id === node.data.id;
                  const typeLabel =
                    node.data.isCenter
                      ? 'Center'
                      : node.data.nodeType === NODE_TYPES.TOPIC
                        ? 'Topic'
                        : node.data.nodeType === NODE_TYPES.EXTERNAL_PAPER
                          ? 'External'
                          : 'Paper';

                  return (
                    <li key={node.data.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedElement(node)}
                        aria-pressed={isSelected}
                        className={`w-full text-left py-2 px-2 flex items-center justify-between gap-2 rounded-[var(--rf-radius-control)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--rf-accent)] ${
                          isSelected
                            ? 'bg-[var(--rf-accent-soft)] text-[var(--rf-accent-deep)] font-medium'
                            : 'hover:bg-[var(--rf-bg-subtle)] text-[var(--rf-ink-primary)]'
                        }`}
                      >
                        <span className="truncate">{node.data.fullLabel || node.data.label}</span>{' '}
                        <Badge variant={isSelected ? 'accent' : 'neutral'} mono className="shrink-0">
                          {typeLabel}
                        </Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>

        <div className="order-2 lg:order-3 lg:col-span-3">
          <GraphDetailsPanel
            selectedElement={selectedElement}
            onExplorePaper={handleExplorePaper}
            onClearSelection={() => setSelectedElement(null)}
          />
        </div>
      </div>
    </div>
  );
}
