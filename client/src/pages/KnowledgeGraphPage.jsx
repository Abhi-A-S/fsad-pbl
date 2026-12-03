import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Info,
  Loader2,
  Share2,
} from 'lucide-react';
import { useLibrary } from '../context/LibraryContext.jsx';
import { graphApi } from '../services/graphApi.js';
import { transformGraphResponse } from '../utils/graphTransformers.js';
import KnowledgeGraphCanvas from '../components/graph/KnowledgeGraphCanvas.jsx';
import GraphControls from '../components/graph/GraphControls.jsx';
import GraphDetailsPanel from '../components/graph/GraphDetailsPanel.jsx';
import GraphLegend from '../components/graph/GraphLegend.jsx';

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
        <div className="flex items-center gap-3 border-b border-stone-200 pb-4">
          <div className="h-9 w-9 rounded-lg bg-stone-900 text-stone-100 flex items-center justify-center">
            <Share2 className="h-4 w-4" />
          </div>
          <div>
            <h1 className="font-serif text-2xl font-semibold text-stone-900">
              Knowledge Graph
            </h1>
            <p className="text-xs text-stone-500">
              Explore citations, shared topics, and semantic similarity across your library.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white p-10 text-center space-y-4">
          <h2 className="font-serif text-lg font-semibold text-stone-900">
            No papers in your library yet
          </h2>
          <p className="text-sm text-stone-600 max-w-md mx-auto">
            Import a paper by DOI or add one manually to begin exploring its citation, topic, and semantic neighborhood.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to="/import"
              className="inline-flex items-center gap-2 rounded-md bg-stone-900 px-4 py-2 text-xs font-medium text-stone-100 hover:bg-stone-800 transition-colors"
            >
              Import Paper
            </Link>
            <Link
              to="/library"
              className="inline-flex items-center gap-2 rounded-md border border-stone-200 bg-white px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 transition-colors"
            >
              View Library
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-stone-500">
            {activePaperId && (
              <Link
                to={`/library/${activePaperId}`}
                className="inline-flex items-center gap-1 hover:text-stone-900 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Paper Dossier</span>
              </Link>
            )}
          </div>
          <h1 className="font-serif text-2xl font-semibold text-stone-900 truncate">
            {centerTitle}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-stone-500">
            <span>
              <strong className="font-mono text-stone-800">{transformed.stats.totalNodes}</strong>{' '}
              nodes
            </span>
            <span>·</span>
            <span>
              <strong className="font-mono text-stone-800">{transformed.stats.totalEdges}</strong>{' '}
              edges
            </span>
            {transformed.meta?.truncated && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200">
                <AlertTriangle className="h-3 w-3" />
                Truncated view
              </span>
            )}
          </div>
        </div>

        {/* Center Paper Quick Switcher */}
        {papers.length > 0 && (
          <div className="w-full sm:w-72">
            <label
              htmlFor="graph-center-paper-select"
              className="block text-[10px] font-mono uppercase tracking-wider text-stone-400 mb-1"
            >
              Center Paper
            </label>
            <select
              id="graph-center-paper-select"
              value={activePaperId || ''}
              onChange={(e) => {
                if (e.target.value) {
                  navigate(`/graph/${e.target.value}`);
                }
              }}
              className="w-full rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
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
            </select>
          </div>
        )}
      </header>

      {/* Contextual Status Banners */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="rounded-md bg-white px-3 py-1 font-medium text-red-700 border border-red-200 hover:bg-red-100 transition-colors"
            >
              Retry
            </button>
            <Link
              to="/library"
              className="rounded-md px-2.5 py-1 font-medium text-red-700 hover:underline"
            >
              Return to Library
            </Link>
          </div>
        </div>
      )}

      {!error && semanticNotice && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2"
        >
          <Info className="h-4 w-4 text-amber-700 shrink-0" />
          <span>{semanticNotice}</span>
        </div>
      )}

      {!error && truncationText && (
        <div
          role="status"
          className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-xs text-stone-700 flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
          <span>{truncationText}</span>
        </div>
      )}

      {/* Main Grid: Controls | Canvas + Legend | Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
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

        <div className="lg:col-span-6 space-y-3">
          <div className="relative">
            {loading && (
              <div
                role="status"
                aria-label="Loading knowledge graph"
                className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-xl bg-[#fbfbf9]/80 backdrop-blur-[1px]"
              >
                <Loader2 className="h-6 w-6 animate-spin text-stone-700 mb-2" />
                <p className="text-xs font-medium text-stone-700">Loading knowledge graph…</p>
              </div>
            )}

            {!loading && !error && graphResponse && transformed.stats.totalNodes === 0 ? (
              <div className="h-[460px] rounded-xl border border-stone-200 bg-white flex flex-col items-center justify-center p-8 text-center space-y-3">
                <p className="text-sm font-medium text-stone-900">
                  No graph elements to display
                </p>
                <p className="text-xs text-stone-500 max-w-sm">
                  The backend returned an empty graph for the current query.
                </p>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="rounded-md bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-100 hover:bg-stone-800"
                >
                  Reset Filters
                </button>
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
              <div
                role="status"
                className="rounded-lg border border-stone-200 bg-white px-3.5 py-2.5 text-xs text-stone-600 flex items-center gap-2"
              >
                <Info className="h-4 w-4 text-stone-400 shrink-0" />
                <span>
                  No connected papers or topics matched these filters yet. Try enabling all relationships, lowering the semantic threshold, or linking citations/topics on the paper dossier.
                </span>
              </div>
            )}

          <GraphLegend />
        </div>

        <div className="lg:col-span-3">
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
