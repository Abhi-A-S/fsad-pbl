import mongoose from 'mongoose';
import { Paper } from '../models/Paper.js';
import { Topic } from '../models/Topic.js';
import {
  GraphEdge,
  ALLOWED_PROVENANCE_BY_TYPE,
  normalizeCitationText,
  normalizeDoi,
  extractOpenAlexIdFromUrl,
  generateCitationHash,
} from '../models/GraphEdge.js';

export {
  normalizeCitationText,
  normalizeDoi,
  extractOpenAlexIdFromUrl,
  generateCitationHash,
};

const EMPTY_METADATA = Object.freeze({
  title: '',
  authors: [],
  year: null,
  venue: '',
});

/**
 * Structured service-layer error for GraphEdge operations.
 */
export class GraphEdgeError extends Error {
  /**
   * @param {string} message
   * @param {{ statusCode?: number, code?: string, details?: any }} [options]
   */
  constructor(message, { statusCode = 400, code = 'GRAPH_EDGE_ERROR', details = undefined } = {}) {
    super(message);
    this.name = 'GraphEdgeError';
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

function assertValidObjectId(id, label = 'ID') {
  if (!id) {
    throw new GraphEdgeError(`${label} is required`, {
      statusCode: 400,
      code: 'INVALID_ID',
    });
  }
  const str = id.toString();
  if (!/^[0-9a-fA-F]{24}$/.test(str) || !mongoose.Types.ObjectId.isValid(str)) {
    throw new GraphEdgeError(`Invalid ${label} format`, {
      statusCode: 400,
      code: 'INVALID_ID',
    });
  }
  return new mongoose.Types.ObjectId(str);
}

function assertAllowedProvenance(type, provenance) {
  const source = provenance?.source;
  const allowed = ALLOWED_PROVENANCE_BY_TYPE[type] || [];
  if (!source || !allowed.includes(source)) {
    throw new GraphEdgeError(
      `Provenance source "${source || 'empty'}" is not permitted for "${type}" edges`,
      {
        statusCode: 400,
        code: 'INVALID_PROVENANCE',
      }
    );
  }

  return {
    source,
    confidence:
      provenance?.confidence !== undefined && provenance?.confidence !== null
        ? Number(provenance.confidence)
        : 1.0,
    externalId: typeof provenance?.externalId === 'string' ? provenance.externalId.trim() : '',
    generatedAt: provenance?.generatedAt ? new Date(provenance.generatedAt) : new Date(),
  };
}

async function assertOwnedPaper(ownerObjectId, paperId, label = 'Paper') {
  const paperObjectId = assertValidObjectId(paperId, label);
  const exists = await Paper.exists({ _id: paperObjectId, owner: ownerObjectId });
  if (!exists) {
    throw new GraphEdgeError(`${label} not found`, {
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  }
  return paperObjectId;
}

async function assertOwnedTopic(ownerObjectId, topicId) {
  const topicObjectId = assertValidObjectId(topicId, 'Topic');
  const exists = await Topic.exists({ _id: topicObjectId, owner: ownerObjectId });
  if (!exists) {
    throw new GraphEdgeError('Topic not found', {
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  }
  return topicObjectId;
}

function buildMetadataSnapshot(rawMeta = {}) {
  return {
    title: typeof rawMeta?.title === 'string' ? rawMeta.title.trim() : '',
    authors: Array.isArray(rawMeta?.authors)
      ? rawMeta.authors.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
      : [],
    year:
      rawMeta?.year !== null &&
      rawMeta?.year !== undefined &&
      Number.isInteger(Number(rawMeta.year))
        ? Number(rawMeta.year)
        : null,
    venue: typeof rawMeta?.venue === 'string' ? rawMeta.venue.trim() : '',
  };
}

/**
 * Normalizes an undirected paper pair lexicographically so sourcePaper < targetPaper.
 *
 * @param {string|mongoose.Types.ObjectId} paperIdA
 * @param {string|mongoose.Types.ObjectId} paperIdB
 * @returns {[mongoose.Types.ObjectId, mongoose.Types.ObjectId]}
 */
export function normalizeSimilarityPair(paperIdA, paperIdB) {
  const objA = assertValidObjectId(paperIdA, 'paperIdA');
  const objB = assertValidObjectId(paperIdB, 'paperIdB');
  const strA = objA.toString();
  const strB = objB.toString();

  if (strA === strB) {
    throw new GraphEdgeError('Self-similarity edge is not permitted', {
      statusCode: 400,
      code: 'SELF_LINK_NOT_ALLOWED',
    });
  }

  return strA < strB ? [objA, objB] : [objB, objA];
}

/**
 * Creates (idempotently) a directed internal citation edge between two owned papers.
 */
export async function createInternalCitation({
  ownerId,
  sourcePaperId,
  targetPaperId,
  provenance,
}) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const sourceObjectId = await assertOwnedPaper(ownerObjectId, sourcePaperId, 'Source paper');
  const targetObjectId = await assertOwnedPaper(ownerObjectId, targetPaperId, 'Target paper');

  if (sourceObjectId.toString() === targetObjectId.toString()) {
    throw new GraphEdgeError('Paper cannot cite itself', {
      statusCode: 400,
      code: 'SELF_LINK_NOT_ALLOWED',
    });
  }

  const validProvenance = assertAllowedProvenance('cites', provenance);

  const existing = await GraphEdge.findOne({
    owner: ownerObjectId,
    type: 'cites',
    sourcePaper: sourceObjectId,
    targetPaper: targetObjectId,
  });
  if (existing) {
    return { edge: existing, created: false };
  }

  try {
    const edge = await GraphEdge.create({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: sourceObjectId,
      targetPaper: targetObjectId,
      targetExternalKey: null,
      targetDoi: null,
      targetExternalId: null,
      targetMetadata: { ...EMPTY_METADATA },
      targetTopic: null,
      score: null,
      provenance: validProvenance,
    });
    return { edge, created: true };
  } catch (err) {
    if (err?.code === 11000) {
      const dup = await GraphEdge.findOne({
        owner: ownerObjectId,
        type: 'cites',
        sourcePaper: sourceObjectId,
        targetPaper: targetObjectId,
      });
      if (dup) return { edge: dup, created: false };
    }
    throw err;
  }
}

/**
 * Creates (idempotently) a directed external citation edge from an owned paper.
 */
export async function createExternalCitation({
  ownerId,
  sourcePaperId,
  targetExternalKey,
  targetDoi = null,
  targetExternalId = null,
  targetMetadata = {},
  provenance,
}) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const sourceObjectId = await assertOwnedPaper(ownerObjectId, sourcePaperId, 'Source paper');
  const validProvenance = assertAllowedProvenance('cites', provenance);

  if (typeof targetExternalKey !== 'string' || !targetExternalKey.trim()) {
    throw new GraphEdgeError('targetExternalKey is required for external citations', {
      statusCode: 400,
      code: 'INVALID_EXTERNAL_KEY',
    });
  }

  const key = targetExternalKey.trim().toLowerCase();
  const snapshot = buildMetadataSnapshot(targetMetadata);
  let resolvedDoi = null;
  let resolvedExternalId = null;

  if (key.startsWith('doi:')) {
    const normalized = normalizeDoi(key.slice(4));
    if (!normalized || `doi:${normalized}` !== key) {
      throw new GraphEdgeError('Invalid doi: external citation key', {
        statusCode: 400,
        code: 'INVALID_EXTERNAL_KEY',
      });
    }
    if (targetDoi && normalizeDoi(targetDoi) !== normalized) {
      throw new GraphEdgeError('targetDoi does not match targetExternalKey', {
        statusCode: 400,
        code: 'INCONSISTENT_EXTERNAL_KEY',
      });
    }
    if (targetExternalId) {
      throw new GraphEdgeError('targetExternalId must be null for doi: external citations', {
        statusCode: 400,
        code: 'INCONSISTENT_EXTERNAL_KEY',
      });
    }
    resolvedDoi = normalized;
  } else if (key.startsWith('openalex:')) {
    const suffix = key.slice(9);
    if (!/^w\d+$/.test(suffix)) {
      throw new GraphEdgeError('Invalid openalex: external citation key', {
        statusCode: 400,
        code: 'INVALID_EXTERNAL_KEY',
      });
    }
    const canonicalOa = suffix.toUpperCase();
    if (targetExternalId && targetExternalId.trim().toUpperCase() !== canonicalOa) {
      throw new GraphEdgeError('targetExternalId does not match targetExternalKey', {
        statusCode: 400,
        code: 'INCONSISTENT_EXTERNAL_KEY',
      });
    }
    if (targetDoi) {
      throw new GraphEdgeError('targetDoi must be null for openalex: external citations', {
        statusCode: 400,
        code: 'INCONSISTENT_EXTERNAL_KEY',
      });
    }
    resolvedExternalId = canonicalOa;
  } else if (key.startsWith('meta:')) {
    if (targetDoi || targetExternalId) {
      throw new GraphEdgeError(
        'targetDoi and targetExternalId must be null for meta: external citations',
        { statusCode: 400, code: 'INCONSISTENT_EXTERNAL_KEY' }
      );
    }
    const recomputed = generateCitationHash(snapshot.title, snapshot.authors, snapshot.year);
    if (!recomputed || recomputed !== key) {
      throw new GraphEdgeError(
        'meta: external citation key must match deterministic hash of targetMetadata (title, first author, year)',
        { statusCode: 400, code: 'INCONSISTENT_EXTERNAL_KEY' }
      );
    }
  } else {
    throw new GraphEdgeError('targetExternalKey must start with "doi:", "openalex:", or "meta:"', {
      statusCode: 400,
      code: 'INVALID_EXTERNAL_KEY',
    });
  }

  const existing = await GraphEdge.findOne({
    owner: ownerObjectId,
    type: 'cites',
    sourcePaper: sourceObjectId,
    targetPaper: null,
    targetExternalKey: key,
  });
  if (existing) {
    return { edge: existing, created: false };
  }

  try {
    const edge = await GraphEdge.create({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: sourceObjectId,
      targetPaper: null,
      targetExternalKey: key,
      targetDoi: resolvedDoi,
      targetExternalId: resolvedExternalId,
      targetMetadata: snapshot,
      targetTopic: null,
      score: null,
      provenance: validProvenance,
    });
    return { edge, created: true };
  } catch (err) {
    if (err?.code === 11000) {
      const dup = await GraphEdge.findOne({
        owner: ownerObjectId,
        type: 'cites',
        sourcePaper: sourceObjectId,
        targetPaper: null,
        targetExternalKey: key,
      });
      if (dup) return { edge: dup, created: false };
    }
    throw err;
  }
}

/**
 * Unambiguously promotes external citation edges targeting a newly imported/created paper.
 * Leaves ambiguous, conflicting, or multi-match citations external and reports them.
 */
export async function promoteExternalCitations(paper) {
  const result = {
    matchedCount: 0,
    promotedCount: 0,
    deduplicatedCount: 0,
    skippedAmbiguousCount: 0,
    ambiguousMatches: [],
  };

  if (!paper?._id || !paper?.owner) {
    return result;
  }

  const ownerObjectId = assertValidObjectId(paper.owner, 'paper.owner');
  const paperObjectId = assertValidObjectId(paper._id, 'paper._id');

  const stillExists = await Paper.exists({ _id: paperObjectId, owner: ownerObjectId });
  if (!stillExists) {
    return result;
  }

  const paperDoi = normalizeDoi(paper.doi);
  const paperOpenAlexId = extractOpenAlexIdFromUrl(paper.url);
  const paperMetaHash = generateCitationHash(paper.title, paper.authors, paper.year);

  const orConditions = [
    ...(paperDoi ? [{ targetDoi: paperDoi }, { targetExternalKey: `doi:${paperDoi}` }] : []),
    ...(paperOpenAlexId
      ? [
          { targetExternalId: paperOpenAlexId },
          { targetExternalKey: `openalex:${paperOpenAlexId.toLowerCase()}` },
        ]
      : []),
    ...(paperMetaHash ? [{ targetExternalKey: paperMetaHash }] : []),
  ];

  if (orConditions.length === 0) {
    return result;
  }

  const candidates = await GraphEdge.find({
    owner: ownerObjectId,
    type: 'cites',
    targetPaper: null,
    $or: orConditions,
  }).lean();

  result.matchedCount = candidates.length;
  if (candidates.length === 0) {
    return result;
  }

  // Load owned library identifiers once to verify unique eligible-paper matches per tier
  const ownedPapers = await Paper.find({ owner: ownerObjectId })
    .select('_id title authors year doi url')
    .lean();

  const doiMatches = paperDoi
    ? ownedPapers.filter((p) => normalizeDoi(p.doi) === paperDoi)
    : [];
  const openAlexMatches = paperOpenAlexId
    ? ownedPapers.filter((p) => extractOpenAlexIdFromUrl(p.url) === paperOpenAlexId)
    : [];
  const metaMatches = paperMetaHash
    ? ownedPapers.filter(
        (p) => generateCitationHash(p.title, p.authors, p.year) === paperMetaHash
      )
    : [];

  const paperPrimaryAuthor =
    Array.isArray(paper.authors) && paper.authors.length > 0
      ? normalizeCitationText(paper.authors[0])
      : '';

  for (const candidate of candidates) {
    if (candidate.sourcePaper.toString() === paperObjectId.toString()) {
      result.skippedAmbiguousCount++;
      result.ambiguousMatches.push({
        edgeId: candidate._id.toString(),
        reason: 'self_citation_not_allowed',
      });
      continue;
    }

    // Check explicit identifier/metadata contradictions before accepting any tier
    if (candidate.targetDoi && paperDoi && candidate.targetDoi !== paperDoi) {
      result.skippedAmbiguousCount++;
      result.ambiguousMatches.push({
        edgeId: candidate._id.toString(),
        reason: 'doi_conflict',
      });
      continue;
    }

    if (
      candidate.targetExternalId &&
      paperOpenAlexId &&
      candidate.targetExternalId.toUpperCase() !== paperOpenAlexId
    ) {
      result.skippedAmbiguousCount++;
      result.ambiguousMatches.push({
        edgeId: candidate._id.toString(),
        reason: 'openalex_id_conflict',
      });
      continue;
    }

    const candYear = candidate.targetMetadata?.year;
    if (
      candYear !== null &&
      candYear !== undefined &&
      paper.year !== null &&
      paper.year !== undefined &&
      Number(candYear) !== Number(paper.year)
    ) {
      result.skippedAmbiguousCount++;
      result.ambiguousMatches.push({
        edgeId: candidate._id.toString(),
        reason: 'year_conflict',
      });
      continue;
    }

    const candAuthor =
      Array.isArray(candidate.targetMetadata?.authors) &&
      candidate.targetMetadata.authors.length > 0
        ? normalizeCitationText(candidate.targetMetadata.authors[0])
        : '';
    if (candAuthor && paperPrimaryAuthor && candAuthor !== paperPrimaryAuthor) {
      result.skippedAmbiguousCount++;
      result.ambiguousMatches.push({
        edgeId: candidate._id.toString(),
        reason: 'primary_author_conflict',
      });
      continue;
    }

    // Tier priority: DOI -> OpenAlex ID -> Metadata Hash
    const matchedByDoi = Boolean(
      paperDoi &&
        (candidate.targetDoi === paperDoi || candidate.targetExternalKey === `doi:${paperDoi}`)
    );
    const matchedByOpenAlex = Boolean(
      !matchedByDoi &&
        paperOpenAlexId &&
        (candidate.targetExternalId?.toUpperCase() === paperOpenAlexId ||
          candidate.targetExternalKey === `openalex:${paperOpenAlexId.toLowerCase()}`)
    );
    const matchedByMeta = Boolean(
      !matchedByDoi &&
        !matchedByOpenAlex &&
        paperMetaHash &&
        candidate.targetExternalKey === paperMetaHash
    );

    if (matchedByDoi) {
      if (doiMatches.length !== 1 || doiMatches[0]._id.toString() !== paperObjectId.toString()) {
        result.skippedAmbiguousCount++;
        result.ambiguousMatches.push({
          edgeId: candidate._id.toString(),
          reason: 'multiple_matching_papers',
          tier: 'doi',
        });
        continue;
      }
    } else if (matchedByOpenAlex) {
      if (
        openAlexMatches.length !== 1 ||
        openAlexMatches[0]._id.toString() !== paperObjectId.toString()
      ) {
        result.skippedAmbiguousCount++;
        result.ambiguousMatches.push({
          edgeId: candidate._id.toString(),
          reason: 'multiple_matching_papers',
          tier: 'openalex',
        });
        continue;
      }
    } else if (matchedByMeta) {
      const edgeMetaHash = generateCitationHash(
        candidate.targetMetadata?.title,
        candidate.targetMetadata?.authors,
        candidate.targetMetadata?.year
      );
      if (!edgeMetaHash || edgeMetaHash !== paperMetaHash) {
        result.skippedAmbiguousCount++;
        result.ambiguousMatches.push({
          edgeId: candidate._id.toString(),
          reason: 'incomplete_or_mismatched_metadata',
          tier: 'meta',
        });
        continue;
      }
      if (
        metaMatches.length !== 1 ||
        metaMatches[0]._id.toString() !== paperObjectId.toString()
      ) {
        result.skippedAmbiguousCount++;
        result.ambiguousMatches.push({
          edgeId: candidate._id.toString(),
          reason: 'multiple_matching_papers',
          tier: 'meta',
        });
        continue;
      }
    } else {
      continue;
    }

    const existingInternal = await GraphEdge.findOne({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: candidate.sourcePaper,
      targetPaper: paperObjectId,
    }).select('_id');

    if (existingInternal) {
      await GraphEdge.deleteOne({ _id: candidate._id, owner: ownerObjectId });
      result.deduplicatedCount++;
      continue;
    }

    try {
      const updateRes = await GraphEdge.updateOne(
        {
          _id: candidate._id,
          owner: ownerObjectId,
          type: 'cites',
          targetPaper: null,
        },
        {
          $set: {
            targetPaper: paperObjectId,
            targetExternalKey: null,
            targetDoi: null,
            targetExternalId: null,
            targetMetadata: { ...EMPTY_METADATA },
            targetTopic: null,
            score: null,
          },
        }
      );
      if (updateRes.modifiedCount === 1) {
        result.promotedCount++;
      }
    } catch (err) {
      if (err?.code === 11000) {
        const dupInternal = await GraphEdge.findOne({
          owner: ownerObjectId,
          type: 'cites',
          sourcePaper: candidate.sourcePaper,
          targetPaper: paperObjectId,
        }).select('_id');
        if (dupInternal) {
          await GraphEdge.deleteOne({ _id: candidate._id, owner: ownerObjectId });
          result.deduplicatedCount++;
          continue;
        }
      }
      throw err;
    }
  }

  return result;
}

/**
 * Demotes incoming internal citations pointing to a paper into external citations
 * with a bibliographic snapshot. Fails safely without deleting edges if no valid
 * external identity can be derived for the paper.
 */
export async function demoteIncomingCitations(paper) {
  if (!paper?._id || !paper?.owner) {
    throw new GraphEdgeError('Valid paper with _id and owner is required for demotion', {
      statusCode: 400,
      code: 'INVALID_PAPER',
    });
  }

  const ownerObjectId = assertValidObjectId(paper.owner, 'paper.owner');
  const paperObjectId = assertValidObjectId(paper._id, 'paper._id');

  const incomingEdges = await GraphEdge.find({
    owner: ownerObjectId,
    type: 'cites',
    targetPaper: paperObjectId,
  })
    .select('_id sourcePaper')
    .lean();

  if (incomingEdges.length === 0) {
    return { demotedCount: 0, deduplicatedCount: 0 };
  }

  const paperDoi = normalizeDoi(paper.doi);
  const paperOpenAlexId = extractOpenAlexIdFromUrl(paper.url);
  const paperMetaHash = generateCitationHash(paper.title, paper.authors, paper.year);

  let externalKey = null;
  let targetDoi = null;
  let targetExternalId = null;

  if (paperDoi) {
    externalKey = `doi:${paperDoi}`;
    targetDoi = paperDoi;
  } else if (paperOpenAlexId) {
    externalKey = `openalex:${paperOpenAlexId.toLowerCase()}`;
    targetExternalId = paperOpenAlexId;
  } else if (paperMetaHash) {
    externalKey = paperMetaHash;
  }

  if (!externalKey) {
    throw new GraphEdgeError(
      'Cannot demote incoming citations: paper lacks DOI, OpenAlex ID, and complete bibliographic metadata (title, primary author, year)',
      {
        statusCode: 409,
        code: 'DEMOTION_IDENTITY_UNAVAILABLE',
        details: { incomingCount: incomingEdges.length },
      }
    );
  }

  const metadataSnapshot = buildMetadataSnapshot({
    title: paper.title,
    authors: paper.authors,
    year: paper.year,
    venue: paper.venue,
  });

  let demotedCount = 0;
  let deduplicatedCount = 0;

  for (const edge of incomingEdges) {
    const existingExternal = await GraphEdge.findOne({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: edge.sourcePaper,
      targetPaper: null,
      targetExternalKey: externalKey,
    }).select('_id');

    if (existingExternal) {
      await GraphEdge.deleteOne({ _id: edge._id, owner: ownerObjectId });
      deduplicatedCount++;
      continue;
    }

    try {
      const updateRes = await GraphEdge.updateOne(
        {
          _id: edge._id,
          owner: ownerObjectId,
          type: 'cites',
          targetPaper: paperObjectId,
        },
        {
          $set: {
            targetPaper: null,
            targetExternalKey: externalKey,
            targetDoi,
            targetExternalId,
            targetMetadata: metadataSnapshot,
            targetTopic: null,
            score: null,
          },
        }
      );
      if (updateRes.modifiedCount === 1) {
        demotedCount++;
      }
    } catch (err) {
      if (err?.code === 11000) {
        const dupExternal = await GraphEdge.findOne({
          owner: ownerObjectId,
          type: 'cites',
          sourcePaper: edge.sourcePaper,
          targetPaper: null,
          targetExternalKey: externalKey,
        }).select('_id');
        if (dupExternal) {
          await GraphEdge.deleteOne({ _id: edge._id, owner: ownerObjectId });
          deduplicatedCount++;
          continue;
        }
      }
      throw err;
    }
  }

  return { demotedCount, deduplicatedCount };
}

/**
 * Creates (idempotently) a paper-to-topic membership edge.
 */
export async function createTopicMembership({
  ownerId,
  sourcePaperId,
  targetTopicId,
  provenance = { source: 'user_manual' },
}) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const sourceObjectId = await assertOwnedPaper(ownerObjectId, sourcePaperId, 'Source paper');
  const topicObjectId = await assertOwnedTopic(ownerObjectId, targetTopicId);
  const validProvenance = assertAllowedProvenance('topic_membership', provenance);

  const existing = await GraphEdge.findOne({
    owner: ownerObjectId,
    type: 'topic_membership',
    sourcePaper: sourceObjectId,
    targetTopic: topicObjectId,
  });
  if (existing) {
    return { edge: existing, created: false };
  }

  try {
    const edge = await GraphEdge.create({
      owner: ownerObjectId,
      type: 'topic_membership',
      sourcePaper: sourceObjectId,
      targetPaper: null,
      targetExternalKey: null,
      targetDoi: null,
      targetExternalId: null,
      targetMetadata: { ...EMPTY_METADATA },
      targetTopic: topicObjectId,
      score: null,
      provenance: validProvenance,
    });
    return { edge, created: true };
  } catch (err) {
    if (err?.code === 11000) {
      const dup = await GraphEdge.findOne({
        owner: ownerObjectId,
        type: 'topic_membership',
        sourcePaper: sourceObjectId,
        targetTopic: topicObjectId,
      });
      if (dup) return { edge: dup, created: false };
    }
    throw err;
  }
}

/**
 * Removes a paper-to-topic membership edge.
 */
export async function removeTopicMembership({ ownerId, sourcePaperId, targetTopicId }) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const sourceObjectId = assertValidObjectId(sourcePaperId, 'sourcePaperId');
  const topicObjectId = assertValidObjectId(targetTopicId, 'targetTopicId');

  const res = await GraphEdge.deleteMany({
    owner: ownerObjectId,
    type: 'topic_membership',
    sourcePaper: sourceObjectId,
    targetTopic: topicObjectId,
  });

  return { deletedCount: res.deletedCount || 0 };
}

/**
 * Creates or updates an undirected semantic similarity edge using canonical ordering.
 */
export async function upsertSemanticSimilarityEdge({
  ownerId,
  paperIdA,
  paperIdB,
  score,
  provenance = { source: 'embedding_cosine' },
}) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const [sourceObjectId, targetObjectId] = normalizeSimilarityPair(paperIdA, paperIdB);
  await assertOwnedPaper(ownerObjectId, sourceObjectId, 'Source paper');
  await assertOwnedPaper(ownerObjectId, targetObjectId, 'Target paper');

  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
    throw new GraphEdgeError('Semantic similarity score must be a finite number between 0.0 and 1.0', {
      statusCode: 400,
      code: 'INVALID_SCORE',
    });
  }

  const validProvenance = assertAllowedProvenance('semantic_similarity', {
    ...provenance,
    confidence: provenance?.confidence ?? score,
  });

  const edge = await GraphEdge.findOneAndUpdate(
    {
      owner: ownerObjectId,
      type: 'semantic_similarity',
      sourcePaper: sourceObjectId,
      targetPaper: targetObjectId,
    },
    {
      $set: {
        targetExternalKey: null,
        targetDoi: null,
        targetExternalId: null,
        targetMetadata: { ...EMPTY_METADATA },
        targetTopic: null,
        score,
        provenance: validProvenance,
      },
      $setOnInsert: {
        owner: ownerObjectId,
        type: 'semantic_similarity',
        sourcePaper: sourceObjectId,
        targetPaper: targetObjectId,
      },
    },
    {
      upsert: true,
      returnDocument: 'after',
    }
  );

  return { edge };
}

/**
 * Safely demotes incoming citations and removes all outgoing, topic, and similarity
 * edges for a paper. Sequences demotion + post-check first so partial failures
 * cannot leave dangling references or silently discard incoming citations.
 */
export async function removeEdgesForPaper(paper) {
  const { demotedCount, deduplicatedCount } = await demoteIncomingCitations(paper);

  const ownerObjectId = assertValidObjectId(paper.owner, 'paper.owner');
  const paperObjectId = assertValidObjectId(paper._id, 'paper._id');

  const remainingIncoming = await GraphEdge.countDocuments({
    owner: ownerObjectId,
    type: 'cites',
    targetPaper: paperObjectId,
  });
  if (remainingIncoming > 0) {
    throw new GraphEdgeError('Incoming citation demotion incomplete; aborting edge cleanup', {
      statusCode: 500,
      code: 'DEMOTION_INCOMPLETE',
      details: { remainingIncoming },
    });
  }

  const [outgoingRes, topicRes, similarityRes] = await Promise.all([
    GraphEdge.deleteMany({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: paperObjectId,
    }),
    GraphEdge.deleteMany({
      owner: ownerObjectId,
      type: 'topic_membership',
      sourcePaper: paperObjectId,
    }),
    GraphEdge.deleteMany({
      owner: ownerObjectId,
      type: 'semantic_similarity',
      $or: [{ sourcePaper: paperObjectId }, { targetPaper: paperObjectId }],
    }),
  ]);

  return {
    demotedIncoming: demotedCount,
    deduplicatedIncoming: deduplicatedCount,
    deletedOutgoing: outgoingRes.deletedCount || 0,
    deletedTopics: topicRes.deletedCount || 0,
    deletedSimilarity: similarityRes.deletedCount || 0,
  };
}

/**
 * Removes all topic_membership edges targeting an owned topic.
 */
export async function removeEdgesForTopic({ ownerId, topicId }) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const topicObjectId = assertValidObjectId(topicId, 'topicId');

  const res = await GraphEdge.deleteMany({
    owner: ownerObjectId,
    type: 'topic_membership',
    targetTopic: topicObjectId,
  });

  return { deletedCount: res.deletedCount || 0 };
}

/**
 * Deletes a single graph edge owned by ownerId.
 */
export async function deleteEdge({ ownerId, edgeId }) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const edgeObjectId = assertValidObjectId(edgeId, 'edgeId');

  const res = await GraphEdge.deleteOne({
    _id: edgeObjectId,
    owner: ownerObjectId,
  });

  return { deletedCount: res.deletedCount || 0 };
}
