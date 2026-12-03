import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { Paper } from '../models/Paper.js';
import { Topic } from '../models/Topic.js';
import { GraphEdge } from '../models/GraphEdge.js';
import { PaperEmbedding } from '../models/PaperEmbedding.js';
import {
  TEMPLATE_VERSION,
  preparePaperEmbeddingContent,
  computeCosineSimilarity,
} from './embeddingService.js';
import { normalizeSimilarityPair } from './graphEdgeService.js';

export const GRAPH_QUERY_TIMEOUT_MS = 5000;

export const GRAPH_RELATIONS = Object.freeze(['cites', 'topic', 'semantic']);
export const CITATION_DIRECTIONS = Object.freeze(['outgoing', 'incoming', 'both']);
export const SEMANTIC_META_STATUSES = Object.freeze([
  'not_requested',
  'ready',
  'missing',
  'pending',
  'processing',
  'failed',
  'outdated',
  'stale',
  'incompatible',
]);

export const DEFAULT_COMBINED_LIMITS = Object.freeze({
  depth: 1,
  maxDepth: 2,
  maxNodes: 80,
  maxEdges: 160,
  maxTopics: 20,
  maxTopicPeers: 30,
  minScore: 0.55,
  semanticLimit: 10,
});

export const DEFAULT_CITATION_LIMITS = Object.freeze({
  depth: 1,
  maxDepth: 3,
  maxNodes: 60,
  maxEdges: 120,
});

export const DEFAULT_TOPIC_LIMITS = Object.freeze({
  maxTopics: 20,
  maxPeers: 30,
});

export const DEFAULT_SEMANTIC_LIMITS = Object.freeze({
  minScore: 0.55,
  limit: 10,
});

export const HARD_CAPS = Object.freeze({
  maxNodes: 150,
  maxEdges: 300,
  maxTopics: 50,
  maxTopicPeers: 100,
  semanticLimit: 25,
  combinedMaxDepth: 2,
  citationMaxDepth: 3,
});

export const PAPER_NODE_PROJECTION = '_id title authors year doi venue url tags createdAt';
export const PAPER_SEMANTIC_PROJECTION = '_id title authors abstract year doi venue url tags createdAt';
export const TOPIC_NODE_PROJECTION = '_id name slug description color source';
export const EMBEDDING_CANDIDATE_PROJECTION = 'paper vector contentHash contentVersion status provider model dimensions';

const OBJECT_ID_HEX_RE = /^[0-9a-fA-F]{24}$/;

/**
 * Custom error class for read-only knowledge graph query failures.
 */
export class GraphQueryError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   * @param {number} [options.statusCode=400]
   * @param {string} [options.code='GRAPH_QUERY_ERROR']
   * @param {any} [options.details=null]
   */
  constructor(message, { statusCode = 400, code = 'GRAPH_QUERY_ERROR', details = null } = {}) {
    super(message);
    this.name = 'GraphQueryError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/**
 * Validates that an identifier is a strict 24-hex MongoDB ObjectId string or ObjectId instance.
 *
 * @param {string|mongoose.Types.ObjectId} id
 * @param {string} [fieldName='id']
 * @returns {mongoose.Types.ObjectId}
 */
export function assertValidObjectId(id, fieldName = 'id') {
  if (id instanceof mongoose.Types.ObjectId) {
    return id;
  }
  if (typeof id !== 'string' || !OBJECT_ID_HEX_RE.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
    throw new GraphQueryError(`Invalid ${fieldName} format`, {
      statusCode: 400,
      code: 'INVALID_ID',
    });
  }
  return new mongoose.Types.ObjectId(id);
}

/**
 * Applies a bounded maxTimeMS safeguard to a Mongoose Query or Aggregate.
 *
 * @template T
 * @param {T} queryOrAggregate
 * @param {number} [timeoutMs=GRAPH_QUERY_TIMEOUT_MS]
 * @returns {T}
 */
export function applyQueryTimeout(queryOrAggregate, timeoutMs = GRAPH_QUERY_TIMEOUT_MS) {
  if (queryOrAggregate && typeof queryOrAggregate.maxTimeMS === 'function') {
    return queryOrAggregate.maxTimeMS(timeoutMs);
  }
  return queryOrAggregate;
}

/**
 * Maps MongoDB MaxTimeMSExpired errors to a 504 GraphQueryError without masking other errors.
 *
 * @param {any} err
 * @returns {Error}
 */
export function mapGraphQueryError(err) {
  if (err instanceof GraphQueryError) {
    return err;
  }
  if (err?.code === 50 || err?.codeName === 'MaxTimeMSExpired') {
    return new GraphQueryError('Graph query timed out before completion', {
      statusCode: 504,
      code: 'GRAPH_QUERY_TIMEOUT',
    });
  }
  return err;
}

/**
 * Fetches an owned Paper document with strict owner scoping and minimal node projection.
 * Never creates or mutates database records.
 *
 * @param {object} params
 * @param {string|mongoose.Types.ObjectId} params.ownerId
 * @param {string|mongoose.Types.ObjectId} params.paperId
 * @param {string} [params.projection=PAPER_NODE_PROJECTION]
 * @param {number} [params.timeoutMs=GRAPH_QUERY_TIMEOUT_MS]
 * @returns {Promise<object>}
 */
export async function findOwnedCenterPaper({
  ownerId,
  paperId,
  projection = PAPER_NODE_PROJECTION,
  timeoutMs = GRAPH_QUERY_TIMEOUT_MS,
}) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const paperObjectId = assertValidObjectId(paperId, 'paperId');

  try {
    const query = Paper.findOne({ _id: paperObjectId, owner: ownerObjectId })
      .select(projection)
      .lean();
    const paper = await applyQueryTimeout(query, timeoutMs);

    if (!paper) {
      throw new GraphQueryError('Paper not found', {
        statusCode: 404,
        code: 'PAPER_NOT_FOUND',
      });
    }

    return paper;
  } catch (err) {
    throw mapGraphQueryError(err);
  }
}

export function buildPaperNodeId(paperId) {
  return `paper:${paperId.toString()}`;
}

export function buildExternalNodeId(targetExternalKey) {
  return `ext:${String(targetExternalKey).trim().toLowerCase()}`;
}

export function buildTopicNodeId(topicId) {
  return `topic:${topicId.toString()}`;
}

export function buildSemanticEdgeId(paperIdA, paperIdB) {
  const [sourcePaper, targetPaper] = normalizeSimilarityPair(paperIdA, paperIdB);
  return `sem:${sourcePaper.toString()}:${targetPaper.toString()}`;
}

/**
 * Serializes an owned Paper record into a safe, lean graph node (omits abstract, owner, vector).
 *
 * @param {object} paperDoc
 * @param {object} [annotations]
 * @returns {object}
 */
export function serializePaperNode(
  paperDoc,
  {
    isCenter = false,
    hop = null,
    relationsPresent = [],
    sharedTopicCount = 0,
    similarityScore = null,
  } = {}
) {
  const entityId = (paperDoc._id || paperDoc.id).toString();
  return {
    id: buildPaperNodeId(entityId),
    type: 'paper',
    entityId,
    isCenter: Boolean(isCenter),
    relationsPresent: Array.from(new Set(relationsPresent)),
    hop,
    sharedTopicCount,
    similarityScore,
    data: {
      id: entityId,
      title: paperDoc.title || '',
      authors: Array.isArray(paperDoc.authors) ? paperDoc.authors : [],
      year: paperDoc.year ?? null,
      doi: paperDoc.doi ?? null,
      venue: paperDoc.venue || '',
      url: paperDoc.url || '',
      tags: Array.isArray(paperDoc.tags) ? paperDoc.tags : [],
    },
  };
}

/**
 * Serializes an external citation target into a deduplicated external_paper node.
 *
 * @param {object} edgeOrTarget
 * @returns {object}
 */
export function serializeExternalPaperNode({
  targetExternalKey,
  targetDoi = null,
  targetExternalId = null,
  targetMetadata = {},
}) {
  const key = String(targetExternalKey).trim().toLowerCase();
  return {
    id: buildExternalNodeId(key),
    type: 'external_paper',
    entityId: null,
    data: {
      externalKey: key,
      doi: targetDoi ?? null,
      externalId: targetExternalId ?? null,
      title: targetMetadata?.title || '',
      authors: Array.isArray(targetMetadata?.authors) ? targetMetadata.authors : [],
      year: targetMetadata?.year ?? null,
      venue: targetMetadata?.venue || '',
    },
  };
}

/**
 * Serializes an owned Topic document into a topic graph node.
 *
 * @param {object} topicDoc
 * @param {object} [options]
 * @returns {object}
 */
export function serializeTopicNode(topicDoc, { linkedPaperCount = null } = {}) {
  const entityId = (topicDoc._id || topicDoc.id).toString();
  return {
    id: buildTopicNodeId(entityId),
    type: 'topic',
    entityId,
    data: {
      id: entityId,
      name: topicDoc.name || '',
      slug: topicDoc.slug || '',
      color: topicDoc.color || '#4F46E5',
      source: topicDoc.source || 'user_manual',
      description: topicDoc.description || '',
      linkedPaperCount,
    },
  };
}

/**
 * Serializes a persisted GraphEdge citation into canonical graph edge shape.
 * Preserves original directed source -> target orientation.
 *
 * @param {object} edgeDoc
 * @returns {object}
 */
export function serializeCitationEdge(edgeDoc) {
  const isInternal = Boolean(edgeDoc.targetPaper);
  const edgeId = (edgeDoc._id || edgeDoc.id).toString();
  const sourceId = buildPaperNodeId(edgeDoc.sourcePaper._id || edgeDoc.sourcePaper);
  const targetId = isInternal
    ? buildPaperNodeId(edgeDoc.targetPaper._id || edgeDoc.targetPaper)
    : buildExternalNodeId(edgeDoc.targetExternalKey);

  return {
    id: edgeId,
    type: 'cites',
    direction: 'directed',
    source: sourceId,
    target: targetId,
    resolution: isInternal ? 'internal' : 'external',
    persisted: true,
    score: null,
    provenance: {
      source: edgeDoc.provenance?.source || 'user_manual',
      externalId: edgeDoc.provenance?.externalId ?? null,
    },
  };
}

/**
 * Serializes a persisted GraphEdge topic_membership into canonical graph edge shape.
 *
 * @param {object} edgeDoc
 * @returns {object}
 */
export function serializeTopicMembershipEdge(edgeDoc) {
  const edgeId = (edgeDoc._id || edgeDoc.id).toString();
  const sourceId = buildPaperNodeId(edgeDoc.sourcePaper._id || edgeDoc.sourcePaper);
  const targetId = buildTopicNodeId(edgeDoc.targetTopic._id || edgeDoc.targetTopic);

  return {
    id: edgeId,
    type: 'topic_membership',
    direction: 'directed',
    source: sourceId,
    target: targetId,
    resolution: 'topic',
    persisted: true,
    score: null,
    provenance: {
      source: edgeDoc.provenance?.source || 'user_manual',
      externalId: null,
    },
  };
}

/**
 * Serializes an on-demand computed semantic similarity edge (non-persisted).
 * Preserves raw cosine score in [-1, 1] without clamping negative values to 0.
 *
 * @param {object} params
 * @param {string|mongoose.Types.ObjectId} params.paperIdA
 * @param {string|mongoose.Types.ObjectId} params.paperIdB
 * @param {number} params.score
 * @returns {object}
 */
export function serializeSemanticSimilarityEdge({ paperIdA, paperIdB, score }) {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < -1 || score > 1) {
    throw new GraphQueryError('Semantic similarity score must be a finite number within [-1, 1]', {
      statusCode: 500,
      code: 'INVALID_SIMILARITY_SCORE',
    });
  }

  const [minPaper, maxPaper] = normalizeSimilarityPair(paperIdA, paperIdB);
  const minId = minPaper.toString();
  const maxId = maxPaper.toString();

  return {
    id: `sem:${minId}:${maxId}`,
    type: 'semantic_similarity',
    direction: 'undirected',
    source: buildPaperNodeId(minId),
    target: buildPaperNodeId(maxId),
    resolution: 'computed',
    persisted: false,
    score,
    provenance: {
      source: 'embedding_cosine',
      externalId: null,
    },
  };
}

/**
 * Creates a deterministic graph response accumulator with node/edge deduplication,
 * referential integrity enforcement, and category-level truncation bookkeeping.
 *
 * @param {object} params
 * @param {string|mongoose.Types.ObjectId} params.centerPaperId
 * @param {object} [params.query={}]
 * @param {number} [params.maxNodes=DEFAULT_COMBINED_LIMITS.maxNodes]
 * @param {number} [params.maxEdges=DEFAULT_COMBINED_LIMITS.maxEdges]
 */
export function createGraphAccumulator({
  centerPaperId,
  query = {},
  maxNodes = DEFAULT_COMBINED_LIMITS.maxNodes,
  maxEdges = DEFAULT_COMBINED_LIMITS.maxEdges,
}) {
  const nodesMap = new Map();
  const edgesMap = new Map();
  const truncationReasons = new Set();
  const truncatedByCategory = {
    cites: false,
    topic: false,
    semantic: false,
  };

  let semanticMeta = {
    status: 'not_requested',
    embeddingStatus: null,
    computed: false,
    minScore: null,
    evaluatedCandidates: 0,
    matchedNeighbors: 0,
  };

  function markTruncated(category, reason) {
    if (category && Object.prototype.hasOwnProperty.call(truncatedByCategory, category)) {
      truncatedByCategory[category] = true;
    }
    if (reason) {
      truncationReasons.add(reason);
    }
  }

  function hasNode(nodeId) {
    return nodesMap.has(nodeId);
  }

  function canAdmitNewNode() {
    return nodesMap.size < maxNodes;
  }

  function canAdmitNewEdge() {
    return edgesMap.size < maxEdges;
  }

  /**
   * Adds or merges a node into the accumulator. Returns false if maxNodes prevented admission.
   */
  function addNode(node, category = null) {
    if (!node || !node.id) return false;
    const existing = nodesMap.get(node.id);
    if (existing) {
      if (existing.type === 'paper' && node.type === 'paper') {
        const mergedRelations = new Set([
          ...(existing.relationsPresent || []),
          ...(node.relationsPresent || []),
        ]);
        existing.relationsPresent = Array.from(mergedRelations);
        if (node.isCenter) existing.isCenter = true;
        if (node.hop !== null && node.hop !== undefined) {
          existing.hop =
            existing.hop === null || existing.hop === undefined
              ? node.hop
              : Math.min(existing.hop, node.hop);
        }
        if (typeof node.sharedTopicCount === 'number' && node.sharedTopicCount > (existing.sharedTopicCount || 0)) {
          existing.sharedTopicCount = node.sharedTopicCount;
        }
        if (typeof node.similarityScore === 'number') {
          existing.similarityScore =
            typeof existing.similarityScore === 'number'
              ? Math.max(existing.similarityScore, node.similarityScore)
              : node.similarityScore;
        }
      }
      return true;
    }

    if (!node.isCenter && nodesMap.size >= maxNodes) {
      markTruncated(category, 'MAX_NODES_REACHED');
      return false;
    }

    nodesMap.set(node.id, node);
    return true;
  }

  /**
   * Adds an edge only if both source and target nodes exist in nodesMap and maxEdges allows it.
   */
  function addEdge(edge, category = null) {
    if (!edge || !edge.id) return false;
    if (edgesMap.has(edge.id)) {
      return true;
    }
    if (!nodesMap.has(edge.source) || !nodesMap.has(edge.target)) {
      return false;
    }
    if (edgesMap.size >= maxEdges) {
      markTruncated(category, 'MAX_EDGES_REACHED');
      return false;
    }
    edgesMap.set(edge.id, edge);
    return true;
  }

  function setSemanticMeta(nextMeta) {
    semanticMeta = {
      ...semanticMeta,
      ...nextMeta,
    };
  }

  function toResponse() {
    const nodes = Array.from(nodesMap.values());
    const edges = Array.from(edgesMap.values());

    let paperNodes = 0;
    let externalNodes = 0;
    let topicNodes = 0;
    for (const node of nodes) {
      if (node.type === 'paper') paperNodes++;
      else if (node.type === 'external_paper') externalNodes++;
      else if (node.type === 'topic') topicNodes++;
    }

    let citationEdges = 0;
    let topicEdges = 0;
    let semanticEdges = 0;
    for (const edge of edges) {
      if (edge.type === 'cites') citationEdges++;
      else if (edge.type === 'topic_membership') topicEdges++;
      else if (edge.type === 'semantic_similarity') semanticEdges++;
    }

    const truncated =
      truncationReasons.size > 0 ||
      truncatedByCategory.cites ||
      truncatedByCategory.topic ||
      truncatedByCategory.semantic;

    return {
      centerPaperId: centerPaperId.toString(),
      query,
      nodes,
      edges,
      meta: {
        counts: {
          totalNodes: nodes.length,
          paperNodes,
          externalNodes,
          topicNodes,
          totalEdges: edges.length,
          citationEdges,
          topicEdges,
          semanticEdges,
        },
        truncated,
        truncationReasons: Array.from(truncationReasons),
        truncatedByCategory,
        semantic: semanticMeta,
      },
    };
  }

  return {
    hasNode,
    canAdmitNewNode,
    canAdmitNewEdge,
    addNode,
    addEdge,
    markTruncated,
    setSemanticMeta,
    toResponse,
  };
}

/**
 * Parses and validates an integer query parameter within [min, max].
 */
export function parseIntParam(rawValue, { name, defaultValue, min = 1, max }) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return defaultValue;
  }
  if (typeof rawValue === 'boolean' || typeof rawValue === 'object') {
    throw new GraphQueryError(`${name} must be an integer between ${min} and ${max}`, {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new GraphQueryError(`${name} must be an integer between ${min} and ${max}`, {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }
  return parsed;
}

/**
 * Parses and validates a boolean query parameter.
 */
export function parseBooleanParam(rawValue, { name, defaultValue }) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return defaultValue;
  }
  if (typeof rawValue === 'boolean') {
    return rawValue;
  }
  if (typeof rawValue === 'string') {
    const normalized = rawValue.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  throw new GraphQueryError(`${name} must be a boolean ("true" or "false")`, {
    statusCode: 400,
    code: 'INVALID_GRAPH_QUERY',
  });
}

const CITATION_QUERY_KEYS = ['direction', 'depth', 'includeExternal', 'maxNodes', 'maxEdges'];

/**
 * Parses and validates query parameters for GET /api/graph/papers/:id/citations.
 */
export function parseCitationQueryParams(raw = {}) {
  assertAllowedQueryKeys(raw, CITATION_QUERY_KEYS);

  const direction = raw.direction === undefined || raw.direction === ''
    ? 'both'
    : String(raw.direction).trim().toLowerCase();

  if (!CITATION_DIRECTIONS.includes(direction)) {
    throw new GraphQueryError('direction must be one of: outgoing, incoming, both', {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  return {
    direction,
    depth: parseIntParam(raw.depth, {
      name: 'depth',
      defaultValue: DEFAULT_CITATION_LIMITS.depth,
      min: 1,
      max: DEFAULT_CITATION_LIMITS.maxDepth,
    }),
    includeExternal: parseBooleanParam(raw.includeExternal, {
      name: 'includeExternal',
      defaultValue: true,
    }),
    maxNodes: parseIntParam(raw.maxNodes, {
      name: 'maxNodes',
      defaultValue: DEFAULT_CITATION_LIMITS.maxNodes,
      min: 1,
      max: HARD_CAPS.maxNodes,
    }),
    maxEdges: parseIntParam(raw.maxEdges, {
      name: 'maxEdges',
      defaultValue: DEFAULT_CITATION_LIMITS.maxEdges,
      min: 1,
      max: HARD_CAPS.maxEdges,
    }),
  };
}

/**
 * Expands citation relationships into a shared graph accumulator using iterative batched BFS.
 * Preserves canonical edge direction (sourcePaper -> target), deduplicates cycles/edges,
 * hydrates internal papers in one batched query per hop, and enforces referential integrity.
 */
export async function expandCitationNeighborhood({
  ownerObjectId,
  centerPaperId,
  accumulator,
  direction = 'both',
  depth = DEFAULT_CITATION_LIMITS.depth,
  includeExternal = true,
  timeoutMs = GRAPH_QUERY_TIMEOUT_MS,
}) {
  const visitedPaperIds = new Set([centerPaperId.toString()]);
  let frontierPaperIds = [centerPaperId];
  const seenEdgeIds = new Set();

  for (let hop = 1; hop <= depth; hop++) {
    if (frontierPaperIds.length === 0) break;
    if (!accumulator.canAdmitNewEdge()) {
      accumulator.markTruncated('cites', 'MAX_EDGES_REACHED');
      break;
    }

    const orConditions = [];
    if (direction === 'outgoing' || direction === 'both') {
      orConditions.push({
        sourcePaper: { $in: frontierPaperIds },
        ...(includeExternal ? {} : { targetPaper: { $ne: null } }),
      });
    }
    if (direction === 'incoming' || direction === 'both') {
      orConditions.push({
        targetPaper: { $in: frontierPaperIds },
      });
    }

    const edgeFilter = {
      owner: ownerObjectId,
      type: 'cites',
      ...(orConditions.length === 1 ? orConditions[0] : { $or: orConditions }),
    };

    const hopEdges = await applyQueryTimeout(
      GraphEdge.find(edgeFilter)
        .select('_id sourcePaper targetPaper targetExternalKey targetDoi targetExternalId targetMetadata provenance createdAt')
        .sort({ createdAt: -1, _id: -1 })
        .lean(),
      timeoutMs
    );

    if (hopEdges.length === 0) {
      break;
    }

    // Collect unvisited internal Paper IDs for one batched owner-scoped hydration query
    const unvisitedIdsMap = new Map();
    for (const edge of hopEdges) {
      if (edge.sourcePaper) {
        const srcStr = edge.sourcePaper.toString();
        if (!visitedPaperIds.has(srcStr) && !unvisitedIdsMap.has(srcStr)) {
          unvisitedIdsMap.set(srcStr, edge.sourcePaper);
        }
      }
      if (edge.targetPaper) {
        const tgtStr = edge.targetPaper.toString();
        if (!visitedPaperIds.has(tgtStr) && !unvisitedIdsMap.has(tgtStr)) {
          unvisitedIdsMap.set(tgtStr, edge.targetPaper);
        }
      }
    }

    const hydratedPaperMap = new Map();
    if (unvisitedIdsMap.size > 0) {
      const hydratedPapers = await applyQueryTimeout(
        Paper.find({
          _id: { $in: Array.from(unvisitedIdsMap.values()) },
          owner: ownerObjectId,
        })
          .select(PAPER_NODE_PROJECTION)
          .lean(),
        timeoutMs
      );
      for (const p of hydratedPapers) {
        hydratedPaperMap.set(p._id.toString(), p);
      }
    }

    const nextFrontierIds = [];
    const queuedNextFrontier = new Set();

    for (const edge of hopEdges) {
      const edgeIdStr = edge._id.toString();
      if (seenEdgeIds.has(edgeIdStr)) {
        continue;
      }
      seenEdgeIds.add(edgeIdStr);

      if (!accumulator.canAdmitNewEdge()) {
        accumulator.markTruncated('cites', 'MAX_EDGES_REACHED');
        break;
      }

      if (!edge.targetPaper) {
        if (!includeExternal || !edge.targetExternalKey) {
          continue;
        }
        const extNodeId = buildExternalNodeId(edge.targetExternalKey);
        if (!accumulator.hasNode(extNodeId)) {
          const addedExt = accumulator.addNode(serializeExternalPaperNode(edge), 'cites');
          if (!addedExt) {
            continue;
          }
        }
        accumulator.addEdge(serializeCitationEdge(edge), 'cites');
        continue;
      }

      const srcStr = edge.sourcePaper.toString();
      const tgtStr = edge.targetPaper.toString();

      // Verify & admit source paper if unvisited
      if (!visitedPaperIds.has(srcStr)) {
        const srcDoc = hydratedPaperMap.get(srcStr);
        if (!srcDoc) {
          // Orphan or cross-owner target: skip without inventing Paper documents
          continue;
        }
        const addedSrc = accumulator.addNode(
          serializePaperNode(srcDoc, { hop, relationsPresent: ['cites'] }),
          'cites'
        );
        if (!addedSrc) {
          continue;
        }
        visitedPaperIds.add(srcStr);
        if (!queuedNextFrontier.has(srcStr)) {
          queuedNextFrontier.add(srcStr);
          nextFrontierIds.push(srcDoc._id);
        }
      } else {
        // Ensure 'cites' is merged onto already-visited node
        const existingNodeId = buildPaperNodeId(srcStr);
        if (!accumulator.hasNode(existingNodeId)) {
          continue;
        }
      }

      // Verify & admit target paper if unvisited
      if (!visitedPaperIds.has(tgtStr)) {
        const tgtDoc = hydratedPaperMap.get(tgtStr);
        if (!tgtDoc) {
          continue;
        }
        const addedTgt = accumulator.addNode(
          serializePaperNode(tgtDoc, { hop, relationsPresent: ['cites'] }),
          'cites'
        );
        if (!addedTgt) {
          continue;
        }
        visitedPaperIds.add(tgtStr);
        if (!queuedNextFrontier.has(tgtStr)) {
          queuedNextFrontier.add(tgtStr);
          nextFrontierIds.push(tgtDoc._id);
        }
      } else {
        const existingNodeId = buildPaperNodeId(tgtStr);
        if (!accumulator.hasNode(existingNodeId)) {
          continue;
        }
      }

      accumulator.addEdge(serializeCitationEdge(edge), 'cites');
    }

    frontierPaperIds = nextFrontierIds;
  }
}

/**
 * Retrieves the read-only citation neighborhood subgraph for an owned paper
 * (service implementation for GET /api/graph/papers/:id/citations).
 */
export async function getCitationNeighborhood(
  {
    ownerId,
    paperId,
    ...rawQuery
  },
  options = {}
) {
  const timeoutMs = options.timeoutMs || GRAPH_QUERY_TIMEOUT_MS;
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const validated = parseCitationQueryParams(rawQuery);

  const centerPaper = await findOwnedCenterPaper({
    ownerId: ownerObjectId,
    paperId,
    timeoutMs,
  });

  const accumulator = createGraphAccumulator({
    centerPaperId: centerPaper._id,
    query: validated,
    maxNodes: validated.maxNodes,
    maxEdges: validated.maxEdges,
  });

  accumulator.addNode(
    serializePaperNode(centerPaper, {
      isCenter: true,
      hop: 0,
      relationsPresent: ['cites'],
    }),
    'cites'
  );

  try {
    await expandCitationNeighborhood({
      ownerObjectId,
      centerPaperId: centerPaper._id,
      accumulator,
      direction: validated.direction,
      depth: validated.depth,
      includeExternal: validated.includeExternal,
      timeoutMs,
    });
  } catch (err) {
    throw mapGraphQueryError(err);
  }

  return accumulator.toResponse();
}

/**
 * Parses and validates comma-separated or array topicIds.
 *
 * @param {string|string[]|undefined|null} rawTopicIds
 * @returns {mongoose.Types.ObjectId[]}
 */
export function parseTopicIdsParam(rawTopicIds) {
  if (rawTopicIds === undefined || rawTopicIds === null || rawTopicIds === '') {
    return [];
  }

  let rawTokens;
  if (Array.isArray(rawTopicIds)) {
    rawTokens = rawTopicIds.flatMap((v) => String(v).split(','));
  } else if (typeof rawTopicIds === 'string') {
    rawTokens = rawTopicIds.split(',');
  } else {
    throw new GraphQueryError('topicIds must be a comma-separated list of ObjectIds', {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  const trimmed = rawTokens.map((t) => t.trim());
  if (trimmed.some((t) => t.length === 0)) {
    throw new GraphQueryError('topicIds contains an empty identifier', {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  const seen = new Set();
  const objectIds = [];
  for (const token of trimmed) {
    const oid = assertValidObjectId(token, 'topicIds');
    const hex = oid.toString();
    if (!seen.has(hex)) {
      seen.add(hex);
      objectIds.push(oid);
    }
  }

  if (objectIds.length > HARD_CAPS.maxTopics) {
    throw new GraphQueryError(`topicIds cannot exceed ${HARD_CAPS.maxTopics} topics`, {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  return objectIds;
}

const TOPIC_QUERY_KEYS = ['topicIds', 'maxTopics', 'maxPeers', 'maxNodes', 'maxEdges'];

/**
 * Parses and validates query parameters for GET /api/graph/papers/:id/topics.
 */
export function parseTopicQueryParams(raw = {}) {
  assertAllowedQueryKeys(raw, TOPIC_QUERY_KEYS);

  return {
    topicIds: parseTopicIdsParam(raw.topicIds),
    maxTopics: parseIntParam(raw.maxTopics, {
      name: 'maxTopics',
      defaultValue: DEFAULT_TOPIC_LIMITS.maxTopics,
      min: 1,
      max: HARD_CAPS.maxTopics,
    }),
    maxPeers: parseIntParam(raw.maxPeers, {
      name: 'maxPeers',
      defaultValue: DEFAULT_TOPIC_LIMITS.maxPeers,
      min: 1,
      max: HARD_CAPS.maxTopicPeers,
    }),
    maxNodes: parseIntParam(raw.maxNodes, {
      name: 'maxNodes',
      defaultValue: HARD_CAPS.maxNodes,
      min: 1,
      max: HARD_CAPS.maxNodes,
    }),
    maxEdges: parseIntParam(raw.maxEdges, {
      name: 'maxEdges',
      defaultValue: HARD_CAPS.maxEdges,
      min: 1,
      max: HARD_CAPS.maxEdges,
    }),
  };
}

/**
 * Expands shared-topic neighborhood into a shared graph accumulator.
 * Uses intersection semantics when topicIds filter is provided (only requested
 * owned topics already associated with centerPaperId contribute).
 * Ranks peer papers by sharedTopicCount DESC, latestEdgeAt DESC, _id ASC.
 */
export async function expandTopicNeighborhood({
  ownerObjectId,
  centerPaperId,
  accumulator,
  topicIds = [],
  maxTopics = DEFAULT_TOPIC_LIMITS.maxTopics,
  maxPeers = DEFAULT_TOPIC_LIMITS.maxPeers,
  timeoutMs = GRAPH_QUERY_TIMEOUT_MS,
}) {
  // Verify requested topicIds exist and belong to owner (anti-enumeration)
  if (topicIds.length > 0) {
    const ownedRequestedCount = await applyQueryTimeout(
      Topic.countDocuments({
        _id: { $in: topicIds },
        owner: ownerObjectId,
      }),
      timeoutMs
    );
    if (ownedRequestedCount !== topicIds.length) {
      throw new GraphQueryError('One or more requested topics were not found', {
        statusCode: 404,
        code: 'TOPIC_NOT_FOUND',
      });
    }
  }

  const centerEdgeFilter = {
    owner: ownerObjectId,
    type: 'topic_membership',
    sourcePaper: centerPaperId,
    ...(topicIds.length > 0 ? { targetTopic: { $in: topicIds } } : {}),
  };

  const centerTopicEdges = await applyQueryTimeout(
    GraphEdge.find(centerEdgeFilter)
      .select('_id sourcePaper targetTopic provenance createdAt')
      .lean(),
    timeoutMs
  );

  if (centerTopicEdges.length === 0) {
    return;
  }

  const anchorTopicIdMap = new Map();
  const centerEdgeByTopicId = new Map();
  for (const edge of centerTopicEdges) {
    if (!edge.targetTopic) continue;
    const tStr = edge.targetTopic.toString();
    if (!anchorTopicIdMap.has(tStr)) {
      anchorTopicIdMap.set(tStr, edge.targetTopic);
      centerEdgeByTopicId.set(tStr, edge);
    }
  }

  if (anchorTopicIdMap.size === 0) {
    return;
  }

  const ownedTopics = await applyQueryTimeout(
    Topic.find({
      _id: { $in: Array.from(anchorTopicIdMap.values()) },
      owner: ownerObjectId,
    })
      .select(TOPIC_NODE_PROJECTION)
      .sort({ name: 1, _id: 1 })
      .lean(),
    timeoutMs
  );

  if (ownedTopics.length === 0) {
    return;
  }

  let selectedTopics = ownedTopics;
  if (ownedTopics.length > maxTopics) {
    accumulator.markTruncated('topic', 'MAX_TOPICS_REACHED');
    selectedTopics = ownedTopics.slice(0, maxTopics);
  }

  // Count linked papers per selected topic in one aggregation (owner_topic_type_idx)
  const selectedTopicOids = selectedTopics.map((t) => t._id);
  const topicCountAgg = await applyQueryTimeout(
    GraphEdge.aggregate([
      {
        $match: {
          owner: ownerObjectId,
          type: 'topic_membership',
          targetTopic: { $in: selectedTopicOids },
        },
      },
      {
        $group: {
          _id: '$targetTopic',
          count: { $sum: 1 },
        },
      },
    ]),
    timeoutMs
  );
  const topicCountMap = new Map(topicCountAgg.map((row) => [row._id.toString(), row.count]));

  const admittedTopicOids = [];
  for (const topicDoc of selectedTopics) {
    if (!accumulator.canAdmitNewEdge()) {
      accumulator.markTruncated('topic', 'MAX_EDGES_REACHED');
      break;
    }
    const tStr = topicDoc._id.toString();
    const added = accumulator.addNode(
      serializeTopicNode(topicDoc, { linkedPaperCount: topicCountMap.get(tStr) || 1 }),
      'topic'
    );
    if (!added) {
      continue;
    }
    admittedTopicOids.push(topicDoc._id);
    const centerEdge = centerEdgeByTopicId.get(tStr);
    if (centerEdge) {
      accumulator.addEdge(serializeTopicMembershipEdge(centerEdge), 'topic');
    }
  }

  if (admittedTopicOids.length === 0) {
    return;
  }

  // Rank peer papers sharing admitted topics via indexed aggregation
  const peerAgg = await applyQueryTimeout(
    GraphEdge.aggregate([
      {
        $match: {
          owner: ownerObjectId,
          type: 'topic_membership',
          targetTopic: { $in: admittedTopicOids },
          sourcePaper: { $ne: centerPaperId },
        },
      },
      {
        $group: {
          _id: '$sourcePaper',
          sharedTopicIds: { $addToSet: '$targetTopic' },
          latestEdgeAt: { $max: '$createdAt' },
        },
      },
      {
        $addFields: {
          sharedTopicCount: { $size: '$sharedTopicIds' },
        },
      },
      {
        $sort: {
          sharedTopicCount: -1,
          latestEdgeAt: -1,
          _id: 1,
        },
      },
      {
        $limit: maxPeers + 1,
      },
    ]),
    timeoutMs
  );

  if (peerAgg.length === 0) {
    return;
  }

  let rankedPeers = peerAgg;
  if (peerAgg.length > maxPeers) {
    accumulator.markTruncated('topic', 'MAX_TOPIC_PEERS_REACHED');
    rankedPeers = peerAgg.slice(0, maxPeers);
  }

  const peerOids = rankedPeers.map((row) => row._id);
  const [peerPapers, peerMembershipEdges] = await Promise.all([
    applyQueryTimeout(
      Paper.find({ _id: { $in: peerOids }, owner: ownerObjectId })
        .select(PAPER_NODE_PROJECTION)
        .lean(),
      timeoutMs
    ),
    applyQueryTimeout(
      GraphEdge.find({
        owner: ownerObjectId,
        type: 'topic_membership',
        sourcePaper: { $in: peerOids },
        targetTopic: { $in: admittedTopicOids },
      })
        .select('_id sourcePaper targetTopic provenance createdAt')
        .sort({ createdAt: -1, _id: -1 })
        .lean(),
      timeoutMs
    ),
  ]);

  const peerPaperMap = new Map(peerPapers.map((p) => [p._id.toString(), p]));
  const edgesByPeerMap = new Map();
  for (const edge of peerMembershipEdges) {
    const pStr = edge.sourcePaper.toString();
    const tStr = edge.targetTopic.toString();
    if (!edgesByPeerMap.has(pStr)) {
      edgesByPeerMap.set(pStr, new Map());
    }
    // Defensive deduplication per (peer, topic) pair
    if (!edgesByPeerMap.get(pStr).has(tStr)) {
      edgesByPeerMap.get(pStr).set(tStr, edge);
    }
  }

  for (const row of rankedPeers) {
    const pStr = row._id.toString();
    const peerDoc = peerPaperMap.get(pStr);
    if (!peerDoc) {
      // Missing/deleted Paper reference: skip without inventing Paper documents
      continue;
    }

    const addedPeer = accumulator.addNode(
      serializePaperNode(peerDoc, {
        hop: 1,
        relationsPresent: ['topic'],
        sharedTopicCount: row.sharedTopicCount,
      }),
      'topic'
    );
    if (!addedPeer) {
      continue;
    }

    const peerEdgesMap = edgesByPeerMap.get(pStr);
    if (peerEdgesMap) {
      for (const edge of peerEdgesMap.values()) {
        if (!accumulator.canAdmitNewEdge()) {
          accumulator.markTruncated('topic', 'MAX_EDGES_REACHED');
          break;
        }
        accumulator.addEdge(serializeTopicMembershipEdge(edge), 'topic');
      }
    }
  }
}

/**
 * Retrieves the read-only shared-topic neighborhood for an owned paper
 * (service implementation for GET /api/graph/papers/:id/topics).
 */
export async function getTopicNeighborhood(
  {
    ownerId,
    paperId,
    ...rawQuery
  },
  options = {}
) {
  const timeoutMs = options.timeoutMs || GRAPH_QUERY_TIMEOUT_MS;
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const validated = parseTopicQueryParams(rawQuery);

  const centerPaper = await findOwnedCenterPaper({
    ownerId: ownerObjectId,
    paperId,
    timeoutMs,
  });

  const accumulator = createGraphAccumulator({
    centerPaperId: centerPaper._id,
    query: {
      topicIds: validated.topicIds.map((id) => id.toString()),
      maxTopics: validated.maxTopics,
      maxPeers: validated.maxPeers,
      maxNodes: validated.maxNodes,
      maxEdges: validated.maxEdges,
    },
    maxNodes: validated.maxNodes,
    maxEdges: validated.maxEdges,
  });

  accumulator.addNode(
    serializePaperNode(centerPaper, {
      isCenter: true,
      hop: 0,
      relationsPresent: ['topic'],
    }),
    'topic'
  );

  try {
    await expandTopicNeighborhood({
      ownerObjectId,
      centerPaperId: centerPaper._id,
      accumulator,
      topicIds: validated.topicIds,
      maxTopics: validated.maxTopics,
      maxPeers: validated.maxPeers,
      timeoutMs,
    });
  } catch (err) {
    throw mapGraphQueryError(err);
  }

  return accumulator.toResponse();
}

/**
 * Parses and validates a finite floating-point query parameter within [min, max].
 */
export function parseFloatParam(rawValue, { name, defaultValue, min, max }) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return defaultValue;
  }
  if (typeof rawValue === 'boolean' || typeof rawValue === 'object') {
    throw new GraphQueryError(`${name} must be a finite number between ${min} and ${max}`, {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new GraphQueryError(`${name} must be a finite number between ${min} and ${max}`, {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }
  return parsed;
}

const SEMANTIC_QUERY_KEYS = ['minScore', 'limit', 'maxNodes', 'maxEdges'];

/**
 * Parses and validates query parameters for GET /api/graph/papers/:id/semantic.
 */
export function parseSemanticQueryParams(raw = {}) {
  assertAllowedQueryKeys(raw, SEMANTIC_QUERY_KEYS);

  return {
    minScore: parseFloatParam(raw.minScore, {
      name: 'minScore',
      defaultValue: DEFAULT_SEMANTIC_LIMITS.minScore,
      min: -1,
      max: 1,
    }),
    limit: parseIntParam(raw.limit, {
      name: 'limit',
      defaultValue: DEFAULT_SEMANTIC_LIMITS.limit,
      min: 1,
      max: HARD_CAPS.semanticLimit,
    }),
    maxNodes: parseIntParam(raw.maxNodes, {
      name: 'maxNodes',
      defaultValue: HARD_CAPS.maxNodes,
      min: 1,
      max: HARD_CAPS.maxNodes,
    }),
    maxEdges: parseIntParam(raw.maxEdges, {
      name: 'maxEdges',
      defaultValue: HARD_CAPS.maxEdges,
      min: 1,
      max: HARD_CAPS.maxEdges,
    }),
  };
}

function isValidFiniteVector(vector, expectedDimensions) {
  return (
    Array.isArray(vector) &&
    vector.length === expectedDimensions &&
    vector.every((el) => typeof el === 'number' && Number.isFinite(el))
  );
}

/**
 * Computes on-demand semantic similarity neighbors for an owned center paper
 * using existing MongoDB PaperEmbedding vectors without calling Gemini, enqueueing jobs,
 * or writing any database records.
 */
export async function expandSemanticNeighborhood({
  ownerObjectId,
  centerPaper,
  accumulator,
  minScore = DEFAULT_SEMANTIC_LIMITS.minScore,
  limit = DEFAULT_SEMANTIC_LIMITS.limit,
  timeoutMs = GRAPH_QUERY_TIMEOUT_MS,
}) {
  const provider = config.embeddingProvider;
  const model = config.embeddingModel;
  const dimensions = config.embeddingDimensions;

  const centerEmbedding = await applyQueryTimeout(
    PaperEmbedding.findOne({
      owner: ownerObjectId,
      paper: centerPaper._id,
      provider,
      model,
      dimensions,
    })
      .select(EMBEDDING_CANDIDATE_PROJECTION)
      .lean(),
    timeoutMs
  );

  if (!centerEmbedding) {
    const hasIncompatible = await applyQueryTimeout(
      PaperEmbedding.exists({ owner: ownerObjectId, paper: centerPaper._id }),
      timeoutMs
    );
    accumulator.setSemanticMeta({
      status: hasIncompatible ? 'incompatible' : 'missing',
      embeddingStatus: null,
      computed: false,
      minScore,
      evaluatedCandidates: 0,
      matchedNeighbors: 0,
      skippedCandidates: 0,
    });
    return;
  }

  if (centerEmbedding.status !== 'completed') {
    accumulator.setSemanticMeta({
      status: centerEmbedding.status,
      embeddingStatus: centerEmbedding.status,
      computed: false,
      minScore,
      evaluatedCandidates: 0,
      matchedNeighbors: 0,
      skippedCandidates: 0,
    });
    return;
  }

  if (!isValidFiniteVector(centerEmbedding.vector, dimensions)) {
    accumulator.setSemanticMeta({
      status: 'incompatible',
      embeddingStatus: 'completed',
      computed: false,
      minScore,
      evaluatedCandidates: 0,
      matchedNeighbors: 0,
      skippedCandidates: 0,
    });
    return;
  }

  let centerExpected;
  try {
    centerExpected = preparePaperEmbeddingContent(centerPaper, TEMPLATE_VERSION);
  } catch {
    centerExpected = null;
  }

  if (
    !centerExpected ||
    centerEmbedding.contentHash !== centerExpected.contentHash ||
    centerEmbedding.contentVersion !== TEMPLATE_VERSION
  ) {
    accumulator.setSemanticMeta({
      status: 'stale',
      embeddingStatus: 'completed',
      computed: false,
      minScore,
      evaluatedCandidates: 0,
      matchedNeighbors: 0,
      skippedCandidates: 0,
    });
    return;
  }

  const candidates = await applyQueryTimeout(
    PaperEmbedding.find({
      owner: ownerObjectId,
      paper: { $ne: centerPaper._id },
      status: 'completed',
      provider,
      model,
      dimensions,
    })
      .select('paper vector contentHash contentVersion')
      .lean(),
    timeoutMs
  );

  if (candidates.length === 0) {
    accumulator.setSemanticMeta({
      status: 'ready',
      embeddingStatus: 'completed',
      computed: true,
      minScore,
      evaluatedCandidates: 0,
      matchedNeighbors: 0,
      skippedCandidates: 0,
    });
    return;
  }

  const candidatePaperIds = candidates.map((c) => c.paper).filter(Boolean);
  const ownedCandidatePapers = await applyQueryTimeout(
    Paper.find({
      _id: { $in: candidatePaperIds },
      owner: ownerObjectId,
    })
      .select(PAPER_SEMANTIC_PROJECTION)
      .lean(),
    timeoutMs
  );
  const paperMap = new Map(ownedCandidatePapers.map((p) => [p._id.toString(), p]));

  let evaluatedCandidates = 0;
  let skippedCandidates = 0;
  const matched = [];

  for (const candidate of candidates) {
    const candidatePaperIdStr = candidate.paper?.toString();
    const candidatePaper = candidatePaperIdStr ? paperMap.get(candidatePaperIdStr) : null;
    if (!candidatePaper) {
      skippedCandidates++;
      continue;
    }

    if (!isValidFiniteVector(candidate.vector, dimensions)) {
      skippedCandidates++;
      continue;
    }

    let expectedCandidate;
    try {
      expectedCandidate = preparePaperEmbeddingContent(candidatePaper, TEMPLATE_VERSION);
    } catch {
      skippedCandidates++;
      continue;
    }

    if (
      candidate.contentHash !== expectedCandidate.contentHash ||
      candidate.contentVersion !== TEMPLATE_VERSION
    ) {
      skippedCandidates++;
      continue;
    }

    const score = computeCosineSimilarity(centerEmbedding.vector, candidate.vector);
    evaluatedCandidates++;
    if (score >= minScore) {
      matched.push({ paperDoc: candidatePaper, score });
    }
  }

  matched.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const timeDiff =
      new Date(b.paperDoc.createdAt || 0).getTime() -
      new Date(a.paperDoc.createdAt || 0).getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.paperDoc._id.toString().localeCompare(b.paperDoc._id.toString());
  });

  let topNeighbors = matched;
  if (matched.length > limit) {
    accumulator.markTruncated('semantic', 'SEMANTIC_LIMIT_APPLIED');
    topNeighbors = matched.slice(0, limit);
  }

  for (const { paperDoc, score } of topNeighbors) {
    if (!accumulator.canAdmitNewEdge()) {
      accumulator.markTruncated('semantic', 'MAX_EDGES_REACHED');
      break;
    }
    const addedNode = accumulator.addNode(
      serializePaperNode(paperDoc, {
        hop: 1,
        relationsPresent: ['semantic'],
        similarityScore: score,
      }),
      'semantic'
    );
    if (!addedNode) {
      continue;
    }

    const edge = serializeSemanticSimilarityEdge({
      paperIdA: centerPaper._id,
      paperIdB: paperDoc._id,
      score,
    });
    accumulator.addEdge(edge, 'semantic');
  }

  accumulator.setSemanticMeta({
    status: 'ready',
    embeddingStatus: 'completed',
    computed: true,
    minScore,
    evaluatedCandidates,
    matchedNeighbors: matched.length,
    skippedCandidates,
  });
}

/**
 * Retrieves the read-only on-demand semantic similarity neighborhood for an owned paper
 * (service implementation for GET /api/graph/papers/:id/semantic).
 */
export async function getSemanticNeighborhood(
  {
    ownerId,
    paperId,
    ...rawQuery
  },
  options = {}
) {
  const timeoutMs = options.timeoutMs || GRAPH_QUERY_TIMEOUT_MS;
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const validated = parseSemanticQueryParams(rawQuery);

  const centerPaper = await findOwnedCenterPaper({
    ownerId: ownerObjectId,
    paperId,
    projection: PAPER_SEMANTIC_PROJECTION,
    timeoutMs,
  });

  const accumulator = createGraphAccumulator({
    centerPaperId: centerPaper._id,
    query: {
      minScore: validated.minScore,
      limit: validated.limit,
      maxNodes: validated.maxNodes,
      maxEdges: validated.maxEdges,
    },
    maxNodes: validated.maxNodes,
    maxEdges: validated.maxEdges,
  });

  accumulator.addNode(
    serializePaperNode(centerPaper, {
      isCenter: true,
      hop: 0,
      relationsPresent: ['semantic'],
    }),
    'semantic'
  );

  try {
    await expandSemanticNeighborhood({
      ownerObjectId,
      centerPaper,
      accumulator,
      minScore: validated.minScore,
      limit: validated.limit,
      timeoutMs,
    });
  } catch (err) {
    throw mapGraphQueryError(err);
  }

  return accumulator.toResponse();
}

/**
 * Rejects unknown query parameters consistently across graph endpoints.
 */
export function assertAllowedQueryKeys(raw, allowedKeys) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const allowed = new Set(allowedKeys);
  const unknown = Object.keys(raw).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    throw new GraphQueryError(`Unsupported query parameter(s): ${unknown.join(', ')}`, {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }
}

/**
 * Parses and validates comma-separated graph relations.
 * Rejects unknown relation names, empty tokens, and duplicate tokens.
 */
export function parseRelationsParam(rawRelations) {
  if (rawRelations === undefined || rawRelations === null || rawRelations === '') {
    return [...GRAPH_RELATIONS];
  }

  if (typeof rawRelations !== 'string') {
    throw new GraphQueryError('relations must be a comma-separated subset of: cites, topic, semantic', {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  const tokens = rawRelations.split(',').map((t) => t.trim().toLowerCase());
  if (tokens.some((t) => t.length === 0)) {
    throw new GraphQueryError('relations contains an empty relation token', {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  const seen = new Set();
  const relations = [];
  for (const token of tokens) {
    if (!GRAPH_RELATIONS.includes(token)) {
      throw new GraphQueryError(`Unsupported relation "${token}". Allowed: cites, topic, semantic`, {
        statusCode: 400,
        code: 'INVALID_GRAPH_QUERY',
      });
    }
    if (seen.has(token)) {
      throw new GraphQueryError(`Duplicate relation "${token}" is not allowed`, {
        statusCode: 400,
        code: 'INVALID_GRAPH_QUERY',
      });
    }
    seen.add(token);
    relations.push(token);
  }

  return relations;
}

const COMBINED_QUERY_KEYS = [
  'relations',
  'depth',
  'direction',
  'includeExternal',
  'minScore',
  'semanticLimit',
  'maxTopics',
  'maxTopicPeers',
  'maxNodes',
  'maxEdges',
];

/**
 * Parses and validates query parameters for GET /api/graph/papers/:id.
 */
export function parseCombinedGraphQueryParams(raw = {}) {
  assertAllowedQueryKeys(raw, COMBINED_QUERY_KEYS);

  const relations = parseRelationsParam(raw.relations);
  const direction =
    raw.direction === undefined || raw.direction === ''
      ? 'both'
      : String(raw.direction).trim().toLowerCase();

  if (!CITATION_DIRECTIONS.includes(direction)) {
    throw new GraphQueryError('direction must be one of: outgoing, incoming, both', {
      statusCode: 400,
      code: 'INVALID_GRAPH_QUERY',
    });
  }

  return {
    relations,
    depth: parseIntParam(raw.depth, {
      name: 'depth',
      defaultValue: DEFAULT_COMBINED_LIMITS.depth,
      min: 1,
      max: HARD_CAPS.combinedMaxDepth,
    }),
    direction,
    includeExternal: parseBooleanParam(raw.includeExternal, {
      name: 'includeExternal',
      defaultValue: true,
    }),
    minScore: parseFloatParam(raw.minScore, {
      name: 'minScore',
      defaultValue: DEFAULT_COMBINED_LIMITS.minScore,
      min: -1,
      max: 1,
    }),
    semanticLimit: parseIntParam(raw.semanticLimit, {
      name: 'semanticLimit',
      defaultValue: DEFAULT_COMBINED_LIMITS.semanticLimit,
      min: 1,
      max: HARD_CAPS.semanticLimit,
    }),
    maxTopics: parseIntParam(raw.maxTopics, {
      name: 'maxTopics',
      defaultValue: DEFAULT_COMBINED_LIMITS.maxTopics,
      min: 1,
      max: HARD_CAPS.maxTopics,
    }),
    maxTopicPeers: parseIntParam(raw.maxTopicPeers, {
      name: 'maxTopicPeers',
      defaultValue: DEFAULT_COMBINED_LIMITS.maxTopicPeers,
      min: 1,
      max: HARD_CAPS.maxTopicPeers,
    }),
    maxNodes: parseIntParam(raw.maxNodes, {
      name: 'maxNodes',
      defaultValue: DEFAULT_COMBINED_LIMITS.maxNodes,
      min: 1,
      max: HARD_CAPS.maxNodes,
    }),
    maxEdges: parseIntParam(raw.maxEdges, {
      name: 'maxEdges',
      defaultValue: DEFAULT_COMBINED_LIMITS.maxEdges,
      min: 1,
      max: HARD_CAPS.maxEdges,
    }),
  };
}

/**
 * Retrieves the combined/configurable paper-centered knowledge graph
 * (service implementation for GET /api/graph/papers/:id).
 * Deterministic allocation order: center -> cites -> topic -> semantic.
 */
export async function getPaperGraph(
  {
    ownerId,
    paperId,
    ...rawQuery
  },
  options = {}
) {
  const timeoutMs = options.timeoutMs || GRAPH_QUERY_TIMEOUT_MS;
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const validated = parseCombinedGraphQueryParams(rawQuery);
  const includesSemantic = validated.relations.includes('semantic');

  const centerPaper = await findOwnedCenterPaper({
    ownerId: ownerObjectId,
    paperId,
    projection: includesSemantic ? PAPER_SEMANTIC_PROJECTION : PAPER_NODE_PROJECTION,
    timeoutMs,
  });

  const accumulator = createGraphAccumulator({
    centerPaperId: centerPaper._id,
    query: validated,
    maxNodes: validated.maxNodes,
    maxEdges: validated.maxEdges,
  });

  accumulator.addNode(
    serializePaperNode(centerPaper, {
      isCenter: true,
      hop: 0,
      relationsPresent: validated.relations,
    })
  );

  try {
    if (validated.relations.includes('cites')) {
      await expandCitationNeighborhood({
        ownerObjectId,
        centerPaperId: centerPaper._id,
        accumulator,
        direction: validated.direction,
        depth: validated.depth,
        includeExternal: validated.includeExternal,
        timeoutMs,
      });
    }

    if (validated.relations.includes('topic')) {
      await expandTopicNeighborhood({
        ownerObjectId,
        centerPaperId: centerPaper._id,
        accumulator,
        maxTopics: validated.maxTopics,
        maxPeers: validated.maxTopicPeers,
        timeoutMs,
      });
    }

    if (includesSemantic) {
      await expandSemanticNeighborhood({
        ownerObjectId,
        centerPaper,
        accumulator,
        minScore: validated.minScore,
        limit: validated.semanticLimit,
        timeoutMs,
      });
    }
  } catch (err) {
    throw mapGraphQueryError(err);
  }

  return accumulator.toResponse();
}
