export const NODE_TYPES = Object.freeze({
  PAPER: 'paper',
  EXTERNAL_PAPER: 'external_paper',
  TOPIC: 'topic',
});

export const EDGE_TYPES = Object.freeze({
  CITES: 'cites',
  TOPIC_MEMBERSHIP: 'topic_membership',
  SEMANTIC_SIMILARITY: 'semantic_similarity',
});

/**
 * Truncates long canvas labels cleanly while preserving full text for tooltips/inspectors.
 */
export function truncateLabel(value, maxLength = 38) {
  if (typeof value !== 'string') {
    return '';
  }
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

/**
 * Maps cosine similarity score in [-1, 1] into visual stroke width [1.5, 4.5] and opacity [0.45, 0.95].
 */
export function mapSimilarityVisualMetrics(score) {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return { width: 2, opacity: 0.75, scorePercent: null };
  }
  const clamped = Math.max(0, Math.min(1, score));
  const width = Number((1.5 + clamped * 3).toFixed(2));
  const opacity = Number((0.45 + clamped * 0.5).toFixed(2));
  const scorePercent = `${Math.round(score * 100)}%`;
  return { width, opacity, scorePercent };
}

/**
 * Builds a deterministic client-side edge identifier whenever the backend omits edge.id.
 */
export function buildDeterministicEdgeId(edge, index = 0) {
  if (edge && typeof edge.id === 'string' && edge.id.trim()) {
    return edge.id.trim();
  }
  const type = edge?.type ? String(edge.type).trim() : 'edge';
  const source = edge?.source ? String(edge.source).trim() : 'unknown_source';
  const target = edge?.target ? String(edge.target).trim() : 'unknown_target';
  const resolution = edge?.resolution ? String(edge.resolution).trim() : 'default';
  return `client-edge:${type}:${source}:${target}:${resolution}:${index}`;
}

function normalizeNodeType(rawType) {
  if (
    rawType === NODE_TYPES.PAPER ||
    rawType === NODE_TYPES.EXTERNAL_PAPER ||
    rawType === NODE_TYPES.TOPIC
  ) {
    return rawType;
  }
  return NODE_TYPES.PAPER;
}

function normalizeEdgeType(rawType) {
  if (
    rawType === EDGE_TYPES.CITES ||
    rawType === EDGE_TYPES.TOPIC_MEMBERSHIP ||
    rawType === EDGE_TYPES.SEMANTIC_SIMILARITY
  ) {
    return rawType;
  }
  return EDGE_TYPES.CITES;
}

function buildNodeDisplayLabel(node, nodeType) {
  const data = node?.data && typeof node.data === 'object' ? node.data : {};
  if (nodeType === NODE_TYPES.TOPIC) {
    const rawName = data.name || data.slug || 'Untitled Topic';
    return {
      label: `#${truncateLabel(rawName, 28)}`,
      fullLabel: String(rawName),
    };
  }

  const rawTitle =
    data.title ||
    (data.doi ? `DOI: ${data.doi}` : '') ||
    data.externalId ||
    data.externalKey ||
    'Untitled Paper';
  const truncatedTitle = truncateLabel(rawTitle, node?.isCenter ? 42 : 34);
  const yearSuffix =
    typeof data.year === 'number' && Number.isFinite(data.year) ? ` (${data.year})` : '';

  return {
    label: `${truncatedTitle}${yearSuffix}`,
    fullLabel: String(rawTitle),
  };
}

/**
 * Transforms a P8-05D graph API response payload into Cytoscape elements and summary metadata.
 * Gracefully tolerates null, partial, or malformed API responses without throwing.
 */
export function transformGraphResponse(payload) {
  if (!payload || typeof payload !== 'object') {
    return {
      elements: [],
      nodes: [],
      edges: [],
      stats: {
        totalNodes: 0,
        paperNodes: 0,
        externalNodes: 0,
        topicNodes: 0,
        totalEdges: 0,
        citationEdges: 0,
        topicEdges: 0,
        semanticEdges: 0,
      },
      meta: null,
      centerPaperId: null,
    };
  }

  const rawNodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  const rawEdges = Array.isArray(payload.edges) ? payload.edges : [];

  const nodesById = new Map();
  let paperNodes = 0;
  let externalNodes = 0;
  let topicNodes = 0;

  for (const rawNode of rawNodes) {
    if (!rawNode || typeof rawNode !== 'object' || !rawNode.id) {
      continue;
    }
    const id = String(rawNode.id).trim();
    if (!id || nodesById.has(id)) {
      continue;
    }

    const nodeType = normalizeNodeType(rawNode.type);
    const data = rawNode.data && typeof rawNode.data === 'object' ? rawNode.data : {};
    const { label, fullLabel } = buildNodeDisplayLabel(rawNode, nodeType);

    if (nodeType === NODE_TYPES.PAPER) paperNodes += 1;
    else if (nodeType === NODE_TYPES.EXTERNAL_PAPER) externalNodes += 1;
    else if (nodeType === NODE_TYPES.TOPIC) topicNodes += 1;

    nodesById.set(id, {
      group: 'nodes',
      data: {
        id,
        label,
        fullLabel,
        nodeType,
        entityId: rawNode.entityId ?? data.id ?? null,
        isCenter: Boolean(rawNode.isCenter),
        hop: typeof rawNode.hop === 'number' ? rawNode.hop : null,
        relationsPresent: Array.isArray(rawNode.relationsPresent) ? rawNode.relationsPresent : [],
        sharedTopicCount:
          typeof rawNode.sharedTopicCount === 'number' ? rawNode.sharedTopicCount : 0,
        similarityScore:
          typeof rawNode.similarityScore === 'number' ? rawNode.similarityScore : null,
        topicColor:
          nodeType === NODE_TYPES.TOPIC && typeof data.color === 'string' && data.color.trim()
            ? data.color.trim()
            : '#0f766e',
        raw: rawNode,
      },
    });
  }

  const edgesById = new Map();
  let citationEdges = 0;
  let topicEdges = 0;
  let semanticEdges = 0;

  rawEdges.forEach((rawEdge, index) => {
    if (!rawEdge || typeof rawEdge !== 'object') {
      return;
    }
    const source = rawEdge.source ? String(rawEdge.source).trim() : '';
    const target = rawEdge.target ? String(rawEdge.target).trim() : '';
    if (!source || !target || !nodesById.has(source) || !nodesById.has(target)) {
      return;
    }

    const id = buildDeterministicEdgeId(rawEdge, index);
    if (edgesById.has(id)) {
      return;
    }

    const edgeType = normalizeEdgeType(rawEdge.type);
    const direction =
      rawEdge.direction ||
      (edgeType === EDGE_TYPES.SEMANTIC_SIMILARITY ? 'undirected' : 'directed');
    const score =
      typeof rawEdge.score === 'number' && Number.isFinite(rawEdge.score) ? rawEdge.score : null;
    const visual = mapSimilarityVisualMetrics(score);

    if (edgeType === EDGE_TYPES.CITES) citationEdges += 1;
    else if (edgeType === EDGE_TYPES.TOPIC_MEMBERSHIP) topicEdges += 1;
    else if (edgeType === EDGE_TYPES.SEMANTIC_SIMILARITY) semanticEdges += 1;

    edgesById.set(id, {
      group: 'edges',
      data: {
        id,
        source,
        target,
        edgeType,
        direction,
        resolution: rawEdge.resolution || (edgeType === EDGE_TYPES.SEMANTIC_SIMILARITY ? 'computed' : 'internal'),
        persisted: Boolean(rawEdge.persisted),
        score,
        scorePercent: visual.scorePercent,
        lineWidth: edgeType === EDGE_TYPES.SEMANTIC_SIMILARITY ? visual.width : 1.75,
        lineOpacity: edgeType === EDGE_TYPES.SEMANTIC_SIMILARITY ? visual.opacity : 0.8,
        provenance: rawEdge.provenance && typeof rawEdge.provenance === 'object' ? rawEdge.provenance : null,
        raw: rawEdge,
      },
    });
  });

  const nodes = Array.from(nodesById.values());
  const edges = Array.from(edgesById.values());

  return {
    elements: [...nodes, ...edges],
    nodes,
    edges,
    stats: {
      totalNodes: nodes.length,
      paperNodes,
      externalNodes,
      topicNodes,
      totalEdges: edges.length,
      citationEdges,
      topicEdges,
      semanticEdges,
    },
    meta: payload.meta && typeof payload.meta === 'object' ? payload.meta : null,
    centerPaperId: payload.centerPaperId ? String(payload.centerPaperId) : null,
  };
}
