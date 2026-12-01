import mongoose from 'mongoose';
import { Paper } from '../models/Paper.js';
import {
  GraphEdge,
  normalizeDoi,
  extractOpenAlexIdFromUrl,
  generateCitationHash,
} from '../models/GraphEdge.js';
import {
  GraphEdgeError,
  createInternalCitation,
  createExternalCitation,
} from './graphEdgeService.js';
import {
  fetchCrossrefReferences,
  validateDoi,
  CrossrefError,
} from './crossrefService.js';
import {
  fetchOpenAlexWorkReferencesByDoi,
  fetchOpenAlexWorkReferencesById,
  fetchOpenAlexWorksBatch,
  searchOpenAlexCandidates,
  normalizeOpenAlexId,
  OpenAlexError,
} from './openAlexService.js';

export const MAX_EXTRACTED_REFERENCES = 100;
export const EXTRACTION_PROVIDERS = Object.freeze(['auto', 'openalex', 'crossref']);
export const CITATION_DIRECTIONS = Object.freeze(['outgoing', 'incoming', 'all']);
export const CITATION_SOURCES = Object.freeze(['all', 'user_manual', 'crossref', 'openalex']);
export const CITATION_TARGET_TYPES = Object.freeze(['all', 'internal', 'external']);

/**
 * Custom error for citation extraction and management validation/service errors.
 */
export class CitationExtractionError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   * @param {number} [options.statusCode=400]
   * @param {string} [options.code='CITATION_EXTRACTION_ERROR']
   * @param {any} [options.details=null]
   */
  constructor(message, { statusCode = 400, code = 'CITATION_EXTRACTION_ERROR', details = null } = {}) {
    super(message);
    this.name = 'CitationExtractionError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function assertValidObjectId(id, fieldName) {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) {
    throw new CitationExtractionError(`Invalid ${fieldName}`, {
      statusCode: 400,
      code: 'INVALID_ID',
    });
  }
  return new mongoose.Types.ObjectId(id);
}

function sanitizeMetadataSnapshot(ref = {}) {
  const title = typeof ref.title === 'string' ? ref.title.trim().slice(0, 500) : '';
  const authors = Array.isArray(ref.authors)
    ? ref.authors
        .filter((a) => typeof a === 'string' && a.trim())
        .map((a) => a.trim().slice(0, 200))
    : [];
  const year = Number.isInteger(ref.year) ? ref.year : null;
  const venue = typeof ref.venue === 'string' ? ref.venue.trim().slice(0, 300) : '';
  return { title, authors, year, venue };
}

/**
 * Builds in-memory lookup indexes over an owner's Paper library for deterministic matching.
 *
 * @param {Array<object>} ownedPapers
 * @returns {{ byDoi: Map<string, Array<object>>, byOpenAlexId: Map<string, Array<object>>, byMetaHash: Map<string, Array<object>> }}
 */
export function buildLibraryLookupIndex(ownedPapers = []) {
  const byDoi = new Map();
  const byOpenAlexId = new Map();
  const byMetaHash = new Map();

  for (const paper of ownedPapers) {
    const doi = normalizeDoi(paper.doi);
    if (doi) {
      const list = byDoi.get(doi) || [];
      list.push(paper);
      byDoi.set(doi, list);
    }

    const oaId = extractOpenAlexIdFromUrl(paper.url);
    if (oaId) {
      const list = byOpenAlexId.get(oaId) || [];
      list.push(paper);
      byOpenAlexId.set(oaId, list);
    }

    const metaHash = generateCitationHash(paper.title, paper.authors, paper.year);
    if (metaHash) {
      const list = byMetaHash.get(metaHash) || [];
      list.push(paper);
      byMetaHash.set(metaHash, list);
    }
  }

  return { byDoi, byOpenAlexId, byMetaHash };
}

/**
 * Resolves a single candidate citation against the owner's library using
 * strict P8-02 / P8-05A priority: DOI -> OpenAlex ID -> 3-part Metadata Hash.
 * Ambiguous or conflicting matches stay external and are never arbitrarily promoted.
 *
 * @param {object} reference
 * @param {{ byDoi: Map, byOpenAlexId: Map, byMetaHash: Map }} libraryIndex
 * @param {string|mongoose.Types.ObjectId} sourcePaperId
 * @returns {object}
 */
export function resolveReferenceTarget(reference, libraryIndex, sourcePaperId) {
  const sourceIdStr = sourcePaperId.toString();
  const snapshot = sanitizeMetadataSnapshot(reference);

  const rawDoi = typeof reference.doi === 'string' ? normalizeDoi(reference.doi) : '';
  const refDoi = rawDoi && validateDoi(rawDoi) ? rawDoi : null;
  const refOpenAlexId = reference.openAlexId ? normalizeOpenAlexId(reference.openAlexId) : '';

  // Priority 1: DOI
  if (refDoi) {
    const matches = libraryIndex.byDoi.get(refDoi) || [];
    if (matches.length === 1) {
      const match = matches[0];
      if (match._id.toString() === sourceIdStr) {
        return { resolution: 'skipped_self', snapshot, refDoi, refOpenAlexId: refOpenAlexId || null };
      }

      const matchOaId = extractOpenAlexIdFromUrl(match.url);
      if (refOpenAlexId && matchOaId && refOpenAlexId !== matchOaId) {
        return {
          resolution: 'external',
          targetExternalKey: `doi:${refDoi}`,
          targetDoi: refDoi,
          targetExternalId: null,
          snapshot,
          ambiguous: true,
          ambiguity: {
            title: snapshot.title || refDoi,
            authors: snapshot.authors,
            year: snapshot.year,
            doi: refDoi,
            openAlexId: refOpenAlexId,
            reason: 'conflicting_identifier',
            tier: 'doi',
            candidatePaperIds: [match._id.toString()],
          },
        };
      }

      return {
        resolution: 'internal',
        targetPaper: match,
        matchedBy: 'doi',
        snapshot,
        refDoi,
        refOpenAlexId: refOpenAlexId || null,
      };
    }

    if (matches.length > 1) {
      return {
        resolution: 'external',
        targetExternalKey: `doi:${refDoi}`,
        targetDoi: refDoi,
        targetExternalId: null,
        snapshot,
        ambiguous: true,
        ambiguity: {
          title: snapshot.title || refDoi,
          authors: snapshot.authors,
          year: snapshot.year,
          doi: refDoi,
          openAlexId: refOpenAlexId || null,
          reason: 'multiple_matching_papers',
          tier: 'doi',
          candidatePaperIds: matches.map((m) => m._id.toString()),
        },
      };
    }

    return {
      resolution: 'external',
      targetExternalKey: `doi:${refDoi}`,
      targetDoi: refDoi,
      targetExternalId: null,
      snapshot,
      ambiguous: false,
      refOpenAlexId: refOpenAlexId || null,
    };
  }

  // Priority 2: OpenAlex ID
  if (refOpenAlexId) {
    const matches = libraryIndex.byOpenAlexId.get(refOpenAlexId) || [];
    const extKey = `openalex:${refOpenAlexId.toLowerCase()}`;

    if (matches.length === 1) {
      const match = matches[0];
      if (match._id.toString() === sourceIdStr) {
        return { resolution: 'skipped_self', snapshot, refDoi: null, refOpenAlexId };
      }
      return {
        resolution: 'internal',
        targetPaper: match,
        matchedBy: 'openalex',
        snapshot,
        refDoi: null,
        refOpenAlexId,
      };
    }

    if (matches.length > 1) {
      return {
        resolution: 'external',
        targetExternalKey: extKey,
        targetDoi: null,
        targetExternalId: refOpenAlexId,
        snapshot,
        ambiguous: true,
        ambiguity: {
          title: snapshot.title || refOpenAlexId,
          authors: snapshot.authors,
          year: snapshot.year,
          doi: null,
          openAlexId: refOpenAlexId,
          reason: 'multiple_matching_papers',
          tier: 'openalex',
          candidatePaperIds: matches.map((m) => m._id.toString()),
        },
      };
    }

    return {
      resolution: 'external',
      targetExternalKey: extKey,
      targetDoi: null,
      targetExternalId: refOpenAlexId,
      snapshot,
      ambiguous: false,
      refOpenAlexId,
    };
  }

  // Priority 3: Deterministic 3-part Metadata Hash
  const metaHash = generateCitationHash(snapshot.title, snapshot.authors, snapshot.year);
  if (!metaHash) {
    return {
      resolution: 'skipped_incomplete',
      snapshot,
      unstructured: typeof reference.unstructured === 'string' ? reference.unstructured : '',
      reason: 'missing_required_citation_identity',
    };
  }

  const matches = libraryIndex.byMetaHash.get(metaHash) || [];
  if (matches.length === 1) {
    const match = matches[0];
    if (match._id.toString() === sourceIdStr) {
      return { resolution: 'skipped_self', snapshot, refDoi: null, refOpenAlexId: null };
    }
    return {
      resolution: 'internal',
      targetPaper: match,
      matchedBy: 'meta',
      snapshot,
      refDoi: null,
      refOpenAlexId: null,
    };
  }

  if (matches.length > 1) {
    return {
      resolution: 'external',
      targetExternalKey: metaHash,
      targetDoi: null,
      targetExternalId: null,
      snapshot,
      ambiguous: true,
      ambiguity: {
        title: snapshot.title,
        authors: snapshot.authors,
        year: snapshot.year,
        doi: null,
        openAlexId: null,
        reason: 'multiple_matching_papers',
        tier: 'meta',
        candidatePaperIds: matches.map((m) => m._id.toString()),
      },
    };
  }

  return {
    resolution: 'external',
    targetExternalKey: metaHash,
    targetDoi: null,
    targetExternalId: null,
    snapshot,
    ambiguous: false,
    refOpenAlexId: null,
  };
}

function sanitizeWriteFailure(err, index, resolved) {
  let errorCode = 'DATABASE_WRITE_FAILED';
  let reason = 'Failed to persist citation edge';

  if (err instanceof GraphEdgeError) {
    errorCode = err.code || 'GRAPH_EDGE_ERROR';
    reason = err.message;
  } else if (err?.name === 'ValidationError') {
    errorCode = 'VALIDATION_ERROR';
    reason = 'Citation failed schema validation';
  }

  return {
    index,
    title: resolved.snapshot?.title || resolved.targetPaper?.title || '',
    doi: resolved.targetDoi || resolved.refDoi || null,
    openAlexId: resolved.targetExternalId || resolved.refOpenAlexId || null,
    targetKey:
      resolved.resolution === 'internal'
        ? `internal:${resolved.targetPaper._id.toString()}`
        : resolved.targetExternalKey || null,
    reason,
    errorCode,
  };
}

/**
 * Fetches upstream references according to strict P8-05C provider & fallback rules.
 */
async function fetchUpstreamReferences(paper, { provider, openAlexId }, deps) {
  const paperDoi = normalizeDoi(paper.doi);
  const hasValidPaperDoi = Boolean(paperDoi && validateDoi(paperDoi));

  if (provider === 'crossref') {
    if (!hasValidPaperDoi) {
      throw new CitationExtractionError(
        'Paper must have a valid DOI to extract references from Crossref',
        { statusCode: 400, code: 'DOI_REQUIRED_FOR_CROSSREF' }
      );
    }

    try {
      const crossrefRes = await deps.fetchCrossrefReferences(paperDoi, {
        maxReferences: MAX_EXTRACTED_REFERENCES,
      });
      return {
        status: crossrefRes.references.length > 0 ? 'fetched' : 'no_references',
        providerUsed: 'crossref',
        sourceWork: {
          doi: paperDoi,
          openAlexId: null,
          title: crossrefRes.sourceWork?.title || paper.title,
        },
        totalReferencesAvailable: crossrefRes.totalReferencesAvailable,
        references: crossrefRes.references,
        unhydratedMetadataCount: 0,
      };
    } catch (err) {
      if (err instanceof CrossrefError && err.statusCode === 404) {
        return {
          status: 'no_references',
          providerUsed: 'crossref',
          sourceWork: { doi: paperDoi, openAlexId: null, title: paper.title },
          totalReferencesAvailable: 0,
          references: [],
          unhydratedMetadataCount: 0,
        };
      }
      throw err;
    }
  }

  // provider === 'openalex' or 'auto'
  const paperUrlOaId = extractOpenAlexIdFromUrl(paper.url);
  let oaPayload = null;
  let oaNotFound = false;

  try {
    if (openAlexId) {
      oaPayload = await deps.fetchOpenAlexWorkReferencesById(openAlexId, {
        maxReferences: MAX_EXTRACTED_REFERENCES,
      });
    } else if (hasValidPaperDoi) {
      oaPayload = await deps.fetchOpenAlexWorkReferencesByDoi(paperDoi, {
        maxReferences: MAX_EXTRACTED_REFERENCES,
      });
    } else if (paperUrlOaId) {
      oaPayload = await deps.fetchOpenAlexWorkReferencesById(paperUrlOaId, {
        maxReferences: MAX_EXTRACTED_REFERENCES,
      });
    } else {
      const candidates = await deps.searchOpenAlexCandidates({
        title: paper.title,
        author: Array.isArray(paper.authors) && paper.authors.length > 0 ? paper.authors[0] : '',
        year: paper.year,
      });

      if (candidates.length === 0) {
        return {
          status: 'no_references',
          providerUsed: 'openalex',
          sourceWork: { doi: null, openAlexId: null, title: paper.title },
          totalReferencesAvailable: 0,
          references: [],
          unhydratedMetadataCount: 0,
        };
      }

      return {
        status: 'ambiguous_source',
        providerUsed: 'openalex',
        candidates,
      };
    }
  } catch (err) {
    if (err instanceof OpenAlexError && err.statusCode === 404) {
      oaNotFound = true;
    } else {
      // Never mask 429, 5xx, timeout, network, or malformed responses as empty or fallback
      throw err;
    }
  }

  const oaEmpty = Boolean(oaPayload && oaPayload.referencedWorkIds.length === 0);

  // Permitted Crossref fallback in 'auto' mode ONLY on OpenAlex 404 or 0 references (with valid DOI)
  if (oaNotFound || oaEmpty) {
    if (provider === 'auto' && hasValidPaperDoi) {
      try {
        const crossrefRes = await deps.fetchCrossrefReferences(paperDoi, {
          maxReferences: MAX_EXTRACTED_REFERENCES,
        });
        return {
          status: crossrefRes.references.length > 0 ? 'fetched' : 'no_references',
          providerUsed: 'crossref',
          sourceWork: {
            doi: paperDoi,
            openAlexId: oaPayload?.openAlexId || null,
            title: crossrefRes.sourceWork?.title || oaPayload?.title || paper.title,
          },
          totalReferencesAvailable: crossrefRes.totalReferencesAvailable,
          references: crossrefRes.references,
          unhydratedMetadataCount: 0,
        };
      } catch (err) {
        if (err instanceof CrossrefError && err.statusCode === 404) {
          return {
            status: 'no_references',
            providerUsed: 'crossref',
            sourceWork: { doi: paperDoi, openAlexId: oaPayload?.openAlexId || null, title: paper.title },
            totalReferencesAvailable: 0,
            references: [],
            unhydratedMetadataCount: 0,
          };
        }
        throw err;
      }
    }

    return {
      status: 'no_references',
      providerUsed: 'openalex',
      sourceWork: {
        doi: oaPayload?.doi || (hasValidPaperDoi ? paperDoi : null),
        openAlexId: oaPayload?.openAlexId || null,
        title: oaPayload?.title || paper.title,
      },
      totalReferencesAvailable: 0,
      references: [],
      unhydratedMetadataCount: 0,
    };
  }

  // Hydrate sliced OpenAlex referenced work IDs (<= 100, in 50-ID batches)
  const hydratedMap = await deps.fetchOpenAlexWorksBatch(oaPayload.referencedWorkIds);
  let unhydratedMetadataCount = 0;

  const references = oaPayload.referencedWorkIds.map((oaId, index) => {
    const hydrated = hydratedMap.get(oaId);
    if (!hydrated) {
      unhydratedMetadataCount++;
      return {
        rawIndex: index,
        doi: null,
        openAlexId: oaId,
        title: '',
        authors: [],
        year: null,
        venue: '',
        unstructured: '',
      };
    }
    return {
      rawIndex: index,
      doi: hydrated.doi,
      openAlexId: hydrated.openAlexId || oaId,
      title: hydrated.title,
      authors: hydrated.authors,
      year: hydrated.year,
      venue: hydrated.venue,
      unstructured: '',
    };
  });

  return {
    status: 'fetched',
    providerUsed: 'openalex',
    sourceWork: {
      doi: oaPayload.doi || (hasValidPaperDoi ? paperDoi : null),
      openAlexId: oaPayload.openAlexId || null,
      title: oaPayload.title || paper.title,
    },
    totalReferencesAvailable: oaPayload.totalReferencesAvailable,
    references,
    unhydratedMetadataCount,
  };
}

/**
 * Explicit user-triggered citation extraction for an owned paper.
 * Enforces 100-reference cap, strict provider fallback rules, dry-run zero-write,
 * and structured partial-failure reporting.
 */
export async function extractCitationsForPaper(
  {
    ownerId,
    paperId,
    provider = 'auto',
    openAlexId = null,
    dryRun = false,
  },
  options = {}
) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const paperObjectId = assertValidObjectId(paperId, 'paperId');

  if (typeof provider !== 'string' || !EXTRACTION_PROVIDERS.includes(provider)) {
    throw new CitationExtractionError(
      'provider must be one of: auto, openalex, crossref',
      { statusCode: 400, code: 'INVALID_PROVIDER' }
    );
  }

  if (typeof dryRun !== 'boolean') {
    throw new CitationExtractionError('dryRun must be a boolean', {
      statusCode: 400,
      code: 'INVALID_DRY_RUN',
    });
  }

  let normalizedOpenAlexId = null;
  if (openAlexId !== null && openAlexId !== undefined && String(openAlexId).trim() !== '') {
    normalizedOpenAlexId = normalizeOpenAlexId(String(openAlexId));
    if (!normalizedOpenAlexId) {
      throw new CitationExtractionError('Invalid OpenAlex ID format (expected e.g. W2741809807)', {
        statusCode: 400,
        code: 'INVALID_OPENALEX_ID',
      });
    }
  }

  const paper = await Paper.findOne({ _id: paperObjectId, owner: ownerObjectId }).lean();
  if (!paper) {
    throw new CitationExtractionError('Paper not found', {
      statusCode: 404,
      code: 'PAPER_NOT_FOUND',
    });
  }

  const deps = {
    fetchCrossrefReferences,
    fetchOpenAlexWorkReferencesByDoi,
    fetchOpenAlexWorkReferencesById,
    fetchOpenAlexWorksBatch,
    searchOpenAlexCandidates,
    createInternalCitation,
    createExternalCitation,
    ...(options.deps || {}),
  };

  const upstream = await fetchUpstreamReferences(
    paper,
    { provider, openAlexId: normalizedOpenAlexId },
    deps
  );

  if (upstream.status === 'ambiguous_source') {
    return {
      status: 'ambiguous_source',
      paperId: paperObjectId.toString(),
      providerUsed: upstream.providerUsed,
      dryRun,
      candidates: upstream.candidates,
      maxReferencesLimit: MAX_EXTRACTED_REFERENCES,
    };
  }

  if (upstream.status === 'no_references') {
    return {
      status: dryRun ? 'preview' : 'no_references',
      paperId: paperObjectId.toString(),
      providerUsed: upstream.providerUsed,
      sourceWork: upstream.sourceWork,
      dryRun,
      maxReferencesLimit: MAX_EXTRACTED_REFERENCES,
      totalReferencesAvailable: 0,
      processedCount: 0,
      truncated: false,
      unhydratedMetadataCount: 0,
      createdInternalCount: 0,
      createdExternalCount: 0,
      alreadyExistsCount: 0,
      inBatchDuplicateCount: 0,
      ambiguousCount: 0,
      ambiguousMatches: [],
      skippedIncompleteCount: 0,
      skippedIncompleteReferences: [],
      skippedSelfCount: 0,
      failedCount: 0,
      partialFailure: false,
      failedReferences: [],
      items: [],
    };
  }

  const ownedPapers = await Paper.find({ owner: ownerObjectId })
    .select('_id title authors year doi url')
    .lean();
  const libraryIndex = buildLibraryLookupIndex(ownedPapers);

  const seenBatchKeys = new Set();
  const ambiguousMatches = [];
  const skippedIncompleteReferences = [];
  const failedReferences = [];
  const items = [];

  let inBatchDuplicateCount = 0;
  let skippedSelfCount = 0;
  let skippedIncompleteCount = 0;
  let ambiguousCount = 0;
  let createdInternalCount = 0;
  let createdExternalCount = 0;
  let alreadyExistsCount = 0;
  let failedCount = 0;

  // For dry-run preview, read existing outgoing edges once to report alreadyExists accurately
  let existingInternalTargets = null;
  let existingExternalKeys = null;
  if (dryRun) {
    const existingOutgoing = await GraphEdge.find({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: paperObjectId,
    })
      .select('targetPaper targetExternalKey')
      .lean();

    existingInternalTargets = new Set(
      existingOutgoing.filter((e) => e.targetPaper).map((e) => e.targetPaper.toString())
    );
    existingExternalKeys = new Set(
      existingOutgoing.filter((e) => e.targetExternalKey).map((e) => e.targetExternalKey)
    );
  }

  const generatedAt = new Date();

  for (let i = 0; i < upstream.references.length; i++) {
    const ref = upstream.references[i];
    const resolved = resolveReferenceTarget(ref, libraryIndex, paperObjectId);

    if (resolved.resolution === 'skipped_self') {
      skippedSelfCount++;
      items.push({
        index: i,
        resolution: 'skipped_self',
        title: resolved.snapshot.title || paper.title,
        authors: resolved.snapshot.authors,
        year: resolved.snapshot.year,
        created: false,
      });
      continue;
    }

    if (resolved.resolution === 'skipped_incomplete') {
      skippedIncompleteCount++;
      if (skippedIncompleteReferences.length < 25) {
        skippedIncompleteReferences.push({
          index: i,
          title: resolved.snapshot.title || '',
          authors: resolved.snapshot.authors,
          year: resolved.snapshot.year,
          unstructured: resolved.unstructured || '',
          reason: resolved.reason,
        });
      }
      items.push({
        index: i,
        resolution: 'skipped_incomplete',
        title: resolved.snapshot.title || resolved.unstructured || 'Incomplete reference',
        authors: resolved.snapshot.authors,
        year: resolved.snapshot.year,
        created: false,
      });
      continue;
    }

    const batchKey =
      resolved.resolution === 'internal'
        ? `internal:${resolved.targetPaper._id.toString()}`
        : `external:${resolved.targetExternalKey}`;

    if (seenBatchKeys.has(batchKey)) {
      inBatchDuplicateCount++;
      items.push({
        index: i,
        resolution: 'duplicate',
        targetPaperId: resolved.targetPaper?._id?.toString() || null,
        targetExternalKey: resolved.targetExternalKey || null,
        title: resolved.snapshot.title || resolved.targetPaper?.title || '',
        authors: resolved.snapshot.authors,
        year: resolved.snapshot.year,
        created: false,
      });
      continue;
    }
    seenBatchKeys.add(batchKey);

    if (resolved.ambiguous) {
      ambiguousCount++;
      ambiguousMatches.push(resolved.ambiguity);
    }

    if (dryRun) {
      const exists =
        resolved.resolution === 'internal'
          ? existingInternalTargets.has(resolved.targetPaper._id.toString())
          : existingExternalKeys.has(resolved.targetExternalKey);

      if (exists) {
        alreadyExistsCount++;
      } else if (resolved.resolution === 'internal') {
        createdInternalCount++;
      } else {
        createdExternalCount++;
      }

      items.push({
        index: i,
        resolution: resolved.resolution,
        ambiguous: Boolean(resolved.ambiguous),
        targetPaperId: resolved.targetPaper?._id?.toString() || null,
        targetExternalKey: resolved.targetExternalKey || null,
        title: resolved.snapshot.title || resolved.targetPaper?.title || resolved.targetExternalKey,
        authors: resolved.snapshot.authors,
        year: resolved.snapshot.year,
        alreadyExists: exists,
        created: false,
      });
      continue;
    }

    // Persist edge inside per-reference try/catch for partial-failure resilience
    try {
      const provenance = {
        source: upstream.providerUsed,
        confidence: null,
        externalId: ref.openAlexId || null,
        generatedAt,
      };

      if (resolved.resolution === 'internal') {
        const writeRes = await deps.createInternalCitation({
          ownerId: ownerObjectId,
          sourcePaperId: paperObjectId,
          targetPaperId: resolved.targetPaper._id,
          provenance,
        });
        if (writeRes.created) {
          createdInternalCount++;
        } else {
          alreadyExistsCount++;
        }
        items.push({
          index: i,
          resolution: 'internal',
          ambiguous: false,
          targetPaperId: resolved.targetPaper._id.toString(),
          targetExternalKey: null,
          title: resolved.targetPaper.title,
          authors: resolved.targetPaper.authors,
          year: resolved.targetPaper.year,
          created: Boolean(writeRes.created),
        });
      } else {
        const writeRes = await deps.createExternalCitation({
          ownerId: ownerObjectId,
          sourcePaperId: paperObjectId,
          targetExternalKey: resolved.targetExternalKey,
          targetDoi: resolved.targetDoi,
          targetExternalId: resolved.targetExternalId,
          targetMetadata: resolved.snapshot,
          provenance,
        });
        if (writeRes.created) {
          createdExternalCount++;
        } else {
          alreadyExistsCount++;
        }
        items.push({
          index: i,
          resolution: 'external',
          ambiguous: Boolean(resolved.ambiguous),
          targetPaperId: null,
          targetExternalKey: resolved.targetExternalKey,
          title: resolved.snapshot.title || resolved.targetExternalKey,
          authors: resolved.snapshot.authors,
          year: resolved.snapshot.year,
          created: Boolean(writeRes.created),
        });
      }
    } catch (err) {
      failedCount++;
      failedReferences.push(sanitizeWriteFailure(err, i, resolved));
    }
  }

  let status = 'completed';
  if (dryRun) {
    status = 'preview';
  } else if (failedCount > 0) {
    status = 'partial_failure';
  }

  return {
    status,
    paperId: paperObjectId.toString(),
    providerUsed: upstream.providerUsed,
    sourceWork: upstream.sourceWork,
    dryRun,
    maxReferencesLimit: MAX_EXTRACTED_REFERENCES,
    totalReferencesAvailable: upstream.totalReferencesAvailable,
    processedCount: upstream.references.length,
    truncated: upstream.totalReferencesAvailable > MAX_EXTRACTED_REFERENCES,
    unhydratedMetadataCount: upstream.unhydratedMetadataCount,
    createdInternalCount,
    createdExternalCount,
    alreadyExistsCount,
    inBatchDuplicateCount,
    ambiguousCount,
    ambiguousMatches,
    skippedIncompleteCount,
    skippedIncompleteReferences,
    skippedSelfCount,
    failedCount,
    partialFailure: !dryRun && failedCount > 0,
    failedReferences,
    items,
  };
}

/**
 * Serializes a populated GraphEdge citation into a consistent API representation.
 */
export function serializeCitationEdge(edge, direction) {
  const isInternal = Boolean(edge.targetPaper);
  const sourcePaper =
    edge.sourcePaper && typeof edge.sourcePaper === 'object' && edge.sourcePaper._id
      ? {
          id: edge.sourcePaper._id.toString(),
          title: edge.sourcePaper.title,
          authors: edge.sourcePaper.authors || [],
          year: edge.sourcePaper.year ?? null,
          doi: edge.sourcePaper.doi ?? null,
          venue: edge.sourcePaper.venue || '',
          url: edge.sourcePaper.url || '',
        }
      : edge.sourcePaper
        ? { id: edge.sourcePaper.toString() }
        : null;

  const targetPaper =
    edge.targetPaper && typeof edge.targetPaper === 'object' && edge.targetPaper._id
      ? {
          id: edge.targetPaper._id.toString(),
          title: edge.targetPaper.title,
          authors: edge.targetPaper.authors || [],
          year: edge.targetPaper.year ?? null,
          doi: edge.targetPaper.doi ?? null,
          venue: edge.targetPaper.venue || '',
          url: edge.targetPaper.url || '',
        }
      : edge.targetPaper
        ? { id: edge.targetPaper.toString() }
        : null;

  return {
    id: edge._id.toString(),
    direction,
    resolution: isInternal ? 'internal' : 'external',
    isManual: edge.provenance?.source === 'user_manual',
    provenance: {
      source: edge.provenance?.source || 'user_manual',
      confidence: edge.provenance?.confidence ?? null,
      externalId: edge.provenance?.externalId ?? null,
      generatedAt: edge.provenance?.generatedAt ?? edge.createdAt ?? null,
    },
    sourcePaper,
    targetPaper,
    targetExternalKey: edge.targetExternalKey ?? null,
    targetDoi: edge.targetDoi ?? null,
    targetExternalId: edge.targetExternalId ?? null,
    targetMetadata: edge.targetMetadata || { title: '', authors: [], year: null, venue: '' },
    createdAt: edge.createdAt ?? null,
    updatedAt: edge.updatedAt ?? null,
  };
}

/**
 * Lists outgoing and/or incoming citations for an owned paper with pagination and filters.
 */
export async function listPaperCitations({
  ownerId,
  paperId,
  direction = 'all',
  source = 'all',
  targetType = 'all',
  page = 1,
  limit = 20,
}) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const paperObjectId = assertValidObjectId(paperId, 'paperId');

  if (!CITATION_DIRECTIONS.includes(direction)) {
    throw new CitationExtractionError('direction must be outgoing, incoming, or all', {
      statusCode: 400,
      code: 'INVALID_DIRECTION',
    });
  }
  if (!CITATION_SOURCES.includes(source)) {
    throw new CitationExtractionError('source must be all, user_manual, crossref, or openalex', {
      statusCode: 400,
      code: 'INVALID_SOURCE_FILTER',
    });
  }
  if (!CITATION_TARGET_TYPES.includes(targetType)) {
    throw new CitationExtractionError('targetType must be all, internal, or external', {
      statusCode: 400,
      code: 'INVALID_TARGET_TYPE',
    });
  }

  const paperExists = await Paper.exists({ _id: paperObjectId, owner: ownerObjectId });
  if (!paperExists) {
    throw new CitationExtractionError('Paper not found', {
      statusCode: 404,
      code: 'PAPER_NOT_FOUND',
    });
  }

  const skip = (page - 1) * limit;
  const sourceFilter = source !== 'all' ? { 'provenance.source': source } : {};

  async function queryOutgoing() {
    const filter = {
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: paperObjectId,
      ...sourceFilter,
    };
    if (targetType === 'internal') {
      filter.targetPaper = { $ne: null };
    } else if (targetType === 'external') {
      filter.targetPaper = null;
    }

    const [edges, total] = await Promise.all([
      GraphEdge.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate('targetPaper', 'title authors year doi venue url')
        .lean(),
      GraphEdge.countDocuments(filter),
    ]);

    return {
      citations: edges.map((e) => serializeCitationEdge(e, 'outgoing')),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async function queryIncoming() {
    if (targetType === 'external') {
      return {
        citations: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
      };
    }

    const filter = {
      owner: ownerObjectId,
      type: 'cites',
      targetPaper: paperObjectId,
      ...sourceFilter,
    };

    const [edges, total] = await Promise.all([
      GraphEdge.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate('sourcePaper', 'title authors year doi venue url')
        .lean(),
      GraphEdge.countDocuments(filter),
    ]);

    return {
      citations: edges.map((e) => serializeCitationEdge(e, 'incoming')),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  const [outgoingTotal, incomingTotal, internalOutgoingTotal, externalOutgoingTotal] = await Promise.all([
    GraphEdge.countDocuments({ owner: ownerObjectId, type: 'cites', sourcePaper: paperObjectId }),
    GraphEdge.countDocuments({ owner: ownerObjectId, type: 'cites', targetPaper: paperObjectId }),
    GraphEdge.countDocuments({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: paperObjectId,
      targetPaper: { $ne: null },
    }),
    GraphEdge.countDocuments({
      owner: ownerObjectId,
      type: 'cites',
      sourcePaper: paperObjectId,
      targetPaper: null,
    }),
  ]);

  const summary = {
    outgoingTotal,
    incomingTotal,
    internalOutgoingTotal,
    externalOutgoingTotal,
  };

  if (direction === 'outgoing') {
    const outgoing = await queryOutgoing();
    return {
      paperId: paperObjectId.toString(),
      direction: 'outgoing',
      citations: outgoing.citations,
      pagination: outgoing.pagination,
      summary,
    };
  }

  if (direction === 'incoming') {
    const incoming = await queryIncoming();
    return {
      paperId: paperObjectId.toString(),
      direction: 'incoming',
      citations: incoming.citations,
      pagination: incoming.pagination,
      summary,
    };
  }

  const [outgoing, incoming] = await Promise.all([queryOutgoing(), queryIncoming()]);
  return {
    paperId: paperObjectId.toString(),
    direction: 'all',
    outgoing,
    incoming,
    summary,
  };
}

/**
 * Manually creates an outgoing citation from an owned paper (provenance.source = 'user_manual').
 * Accepts either { targetPaperId } or external identifier/metadata fields.
 */
export async function addManualCitationForPaper({ ownerId, paperId, payload = {} }) {
  const ownerObjectId = assertValidObjectId(ownerId, 'ownerId');
  const sourceObjectId = assertValidObjectId(paperId, 'paperId');

  const sourceExists = await Paper.exists({ _id: sourceObjectId, owner: ownerObjectId });
  if (!sourceExists) {
    throw new CitationExtractionError('Paper not found', {
      statusCode: 404,
      code: 'PAPER_NOT_FOUND',
    });
  }

  const {
    targetPaperId,
    doi,
    openAlexId,
    title,
    authors,
    year,
    venue,
  } = payload || {};

  const hasTargetPaperId = targetPaperId !== undefined && targetPaperId !== null && String(targetPaperId).trim() !== '';
  const hasExternalInputs = Boolean(
    (doi && String(doi).trim()) ||
      (openAlexId && String(openAlexId).trim()) ||
      (title && String(title).trim()) ||
      (Array.isArray(authors) && authors.length > 0) ||
      (year !== undefined && year !== null && String(year).trim() !== '') ||
      (venue && String(venue).trim())
  );

  if (hasTargetPaperId && hasExternalInputs) {
    throw new CitationExtractionError(
      'Provide either targetPaperId or external citation fields, not both',
      { statusCode: 400, code: 'CONFLICTING_TARGET_INPUT' }
    );
  }

  if (!hasTargetPaperId && !hasExternalInputs) {
    throw new CitationExtractionError(
      'Provide targetPaperId or valid external citation details (DOI, OpenAlex ID, or title + first author + year)',
      { statusCode: 400, code: 'MISSING_CITATION_TARGET' }
    );
  }

  const provenance = {
    source: 'user_manual',
    confidence: null,
    externalId: null,
    generatedAt: new Date(),
  };

  if (hasTargetPaperId) {
    const targetObjectId = assertValidObjectId(targetPaperId, 'targetPaperId');
    const writeRes = await createInternalCitation({
      ownerId: ownerObjectId,
      sourcePaperId: sourceObjectId,
      targetPaperId: targetObjectId,
      provenance,
    });

    const populated = await GraphEdge.findById(writeRes.edge._id)
      .populate('targetPaper', 'title authors year doi venue url')
      .lean();

    return {
      citation: serializeCitationEdge(populated, 'outgoing'),
      created: writeRes.created,
      resolvedAs: 'internal',
      ambiguousMatch: null,
    };
  }

  // Validate explicit doi/openAlexId formats if provided
  let parsedDoi = null;
  if (doi !== undefined && doi !== null && String(doi).trim() !== '') {
    const normalized = normalizeDoi(String(doi));
    if (!normalized || !validateDoi(normalized)) {
      throw new CitationExtractionError('Please provide a valid DOI (e.g., 10.1038/nature14539)', {
        statusCode: 400,
        code: 'INVALID_DOI',
      });
    }
    parsedDoi = normalized;
  }

  let parsedOpenAlexId = null;
  if (openAlexId !== undefined && openAlexId !== null && String(openAlexId).trim() !== '') {
    const normalizedOa = normalizeOpenAlexId(String(openAlexId));
    if (!normalizedOa) {
      throw new CitationExtractionError('Please provide a valid OpenAlex ID (e.g., W2741809807)', {
        statusCode: 400,
        code: 'INVALID_OPENALEX_ID',
      });
    }
    parsedOpenAlexId = normalizedOa;
  }

  let parsedYear = null;
  if (year !== undefined && year !== null && String(year).trim() !== '') {
    const nYear = Number(String(year).trim());
    const maxYear = new Date().getFullYear() + 2;
    if (!Number.isInteger(nYear) || nYear < 1000 || nYear > maxYear) {
      throw new CitationExtractionError(`Year must be an integer between 1000 and ${maxYear}`, {
        statusCode: 400,
        code: 'INVALID_YEAR',
      });
    }
    parsedYear = nYear;
  }

  const normalizedAuthors = Array.isArray(authors)
    ? authors.map((a) => (typeof a === 'string' ? a.trim() : '')).filter(Boolean)
    : typeof authors === 'string' && authors.trim()
      ? authors.split(',').map((a) => a.trim()).filter(Boolean)
      : [];

  const ownedPapers = await Paper.find({ owner: ownerObjectId })
    .select('_id title authors year doi url')
    .lean();
  const libraryIndex = buildLibraryLookupIndex(ownedPapers);

  const resolved = resolveReferenceTarget(
    {
      doi: parsedDoi,
      openAlexId: parsedOpenAlexId,
      title: typeof title === 'string' ? title.trim() : '',
      authors: normalizedAuthors,
      year: parsedYear,
      venue: typeof venue === 'string' ? venue.trim() : '',
    },
    libraryIndex,
    sourceObjectId
  );

  if (resolved.resolution === 'skipped_self') {
    throw new CitationExtractionError('Paper cannot cite itself', {
      statusCode: 400,
      code: 'SELF_LINK_NOT_ALLOWED',
    });
  }

  if (resolved.resolution === 'skipped_incomplete') {
    throw new CitationExtractionError(
      'External citation requires a DOI, an OpenAlex ID, or all three of title, first author, and year',
      { statusCode: 400, code: 'INCOMPLETE_CITATION_IDENTITY' }
    );
  }

  if (resolved.resolution === 'internal') {
    const writeRes = await createInternalCitation({
      ownerId: ownerObjectId,
      sourcePaperId: sourceObjectId,
      targetPaperId: resolved.targetPaper._id,
      provenance,
    });
    const populated = await GraphEdge.findById(writeRes.edge._id)
      .populate('targetPaper', 'title authors year doi venue url')
      .lean();
    return {
      citation: serializeCitationEdge(populated, 'outgoing'),
      created: writeRes.created,
      resolvedAs: 'internal',
      ambiguousMatch: null,
    };
  }

  const writeRes = await createExternalCitation({
    ownerId: ownerObjectId,
    sourcePaperId: sourceObjectId,
    targetExternalKey: resolved.targetExternalKey,
    targetDoi: resolved.targetDoi,
    targetExternalId: resolved.targetExternalId,
    targetMetadata: resolved.snapshot,
    provenance: {
      ...provenance,
      externalId: parsedOpenAlexId || null,
    },
  });

  const savedEdge = await GraphEdge.findById(writeRes.edge._id).lean();
  return {
    citation: serializeCitationEdge(savedEdge, 'outgoing'),
    created: writeRes.created,
    resolvedAs: 'external',
    ambiguousMatch: resolved.ambiguous ? resolved.ambiguity : null,
  };
}
