import mongoose from 'mongoose';
import { fetchCrossrefMetadata, CrossrefError } from '../services/crossrefService.js';
import { OpenAlexError } from '../services/openAlexService.js';
import {
  enrichDoiLookup,
  getPaperEnrichmentSuggestions as getPaperEnrichmentSuggestionsService,
} from '../services/metadataEnrichmentService.js';
import { Paper } from '../models/Paper.js';
import { Collection } from '../models/Collection.js';
import { PaperEmbedding } from '../models/PaperEmbedding.js';
import { GraphEdge } from '../models/GraphEdge.js';
import { config } from '../config/env.js';
import {
  TEMPLATE_VERSION,
  EmbeddingError,
  embedQuery,
  preparePaperEmbeddingContent,
  sanitizeErrorMessage,
} from '../services/embeddingService.js';
import { enqueuePaperEmbedding } from '../services/embeddingQueueService.js';
import {
  GraphEdgeError,
  promoteExternalCitations,
  removeEdgesForPaper,
  deleteEdge,
} from '../services/graphEdgeService.js';
import {
  CitationExtractionError,
  extractCitationsForPaper as extractCitationsForPaperService,
  listPaperCitations,
  addManualCitationForPaper,
} from '../services/citationExtractionService.js';

/**
 * Controller to look up paper metadata by DOI from Crossref (primary)
 * and automatically enrich missing metadata with OpenAlex (secondary).
 * This is a read-only metadata resolution endpoint; no Paper documents are saved.
 *
 * GET /api/papers/lookup?doi=...
 */
export async function lookupPaperByDoi(req, res, next) {
  try {
    const { doi } = req.query;

    if (!doi || typeof doi !== 'string' || !doi.trim()) {
      return res.status(400).json({
        error: {
          message: 'The "doi" query parameter is required',
        },
      });
    }

    const { paper, enrichment } = await enrichDoiLookup(doi);

    return res.status(200).json({
      paper,
      enrichment,
    });
  } catch (error) {
    if (error instanceof CrossrefError) {
      return res.status(error.statusCode).json({
        error: {
          message: error.message,
        },
      });
    }

    next(error);
  }
}

/**
 * Controller to list papers belonging to the authenticated user.
 * Supports pagination via "page" and "limit" query parameters.
 * Papers are sorted by createdAt descending (newest first).
 *
 * GET /api/papers?page=1&limit=10
 */
export async function listPapers(req, res, next) {
  try {
    let page = 1;
    let limit = 10;

    // Validate page parameter if provided
    if (req.query.page !== undefined) {
      const parsedPage = Number(req.query.page);
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        return res.status(400).json({
          error: {
            message: 'Page parameter must be a positive integer greater than or equal to 1',
          },
        });
      }
      page = parsedPage;
    }

    // Validate limit parameter if provided
    if (req.query.limit !== undefined) {
      const parsedLimit = Number(req.query.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        return res.status(400).json({
          error: {
            message: 'Limit parameter must be a positive integer greater than or equal to 1',
          },
        });
      }
      if (parsedLimit > 50) {
        return res.status(400).json({
          error: {
            message: 'Limit parameter cannot exceed 50 items per page',
          },
        });
      }
      limit = parsedLimit;
    }

    const skip = (page - 1) * limit;

    // Strictly filter by authenticated owner; ignore any client-supplied owner query
    const ownerFilter = { owner: req.user._id };

    const [papers, total] = await Promise.all([
      Paper.find(ownerFilter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Paper.countDocuments(ownerFilter),
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return res.status(200).json({
      papers,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Controller to get OpenAlex metadata enrichment suggestions for an existing paper.
 * Read-only operation: Paper document is never modified in MongoDB.
 *
 * GET /api/papers/:id/enrich-suggestions
 */
export async function getPaperEnrichmentSuggestions(req, res, next) {
  try {
    const { id } = req.params;

    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: {
          message: 'Invalid paper ID format',
        },
      });
    }

    const paper = await Paper.findOne({
      _id: id,
      owner: req.user._id,
    });

    if (!paper) {
      return res.status(404).json({
        error: {
          message: 'Paper not found',
        },
      });
    }

    const { openAlexId } = req.query;

    const result = await getPaperEnrichmentSuggestionsService(paper, { openAlexId });

    return res.status(200).json(result);
  } catch (error) {
    if (error instanceof OpenAlexError) {
      return res.status(error.statusCode).json({
        error: {
          message: error.message,
        },
      });
    }

    next(error);
  }
}

/**
 * Controller to retrieve a single paper by ID belonging to the authenticated user.
 *
 * GET /api/papers/:id
 */
export async function getPaperById(req, res, next) {
  try {
    const { id } = req.params;

    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: {
          message: 'Invalid paper ID format',
        },
      });
    }

    const paper = await Paper.findOne({
      _id: id,
      owner: req.user._id,
    });

    if (!paper) {
      return res.status(404).json({
        error: {
          message: 'Paper not found',
        },
      });
    }

    const embeddingDoc = await PaperEmbedding.findOne({
      owner: req.user._id,
      paper: paper._id,
      provider: config.embeddingProvider,
      model: config.embeddingModel,
      dimensions: config.embeddingDimensions,
    })
      .select('status updatedAt')
      .lean();

    const paperPayload = paper.toJSON();
    paperPayload.embedding = embeddingDoc
      ? {
          status: embeddingDoc.status,
          updatedAt: embeddingDoc.updatedAt,
        }
      : null;

    return res.status(200).json({
      paper: paperPayload,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Controller to create and save a new paper in the authenticated user's library.
 *
 * POST /api/papers
 */
export async function createPaper(req, res, next) {
  try {
    const {
      title,
      authors,
      abstract,
      doi,
      year,
      publicationDate,
      venue,
      publisher,
      url,
      tags,
    } = req.body || {};

    // Pre-check for duplicate DOI within the authenticated user's library
    if (doi && typeof doi === 'string') {
      const normalizedDoi = doi
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
        .replace(/^doi:\s*/i, '');

      if (normalizedDoi) {
        const existing = await Paper.findOne({
          owner: req.user._id,
          doi: normalizedDoi,
        });

        if (existing) {
          return res.status(409).json({
            error: {
              message: 'A paper with this DOI already exists in your library',
            },
          });
        }
      }
    }

    // Explicitly enforce authenticated owner; client-supplied owner is never accepted
    const paper = new Paper({
      title,
      authors,
      abstract,
      doi,
      year,
      publicationDate,
      venue,
      publisher,
      url,
      tags,
      owner: req.user._id,
    });

    await paper.save();

    // Non-blocking embedding queue record creation; failures must never break paper creation
    try {
      await enqueuePaperEmbedding(paper);
    } catch (enqueueError) {
      console.warn(
        `Embedding enqueue failed after paper creation (${paper._id}): ${sanitizeErrorMessage(
          enqueueError?.message || 'Unknown error',
          config.geminiApiKey
        )}`
      );
    }

    // Non-blocking external citation promotion; failures must never break paper creation
    let citationPromotion = null;
    try {
      citationPromotion = await promoteExternalCitations(paper);
    } catch (promotionError) {
      console.warn(
        `External citation promotion failed after paper creation (${paper._id}): ${sanitizeErrorMessage(
          promotionError?.message || 'Unknown error',
          config.geminiApiKey
        )}`
      );
    }

    return res.status(201).json({
      paper,
      ...(citationPromotion ? { citationPromotion } : {}),
    });
  } catch (error) {
    // Handle duplicate key error from partial unique compound index
    if (error.code === 11000) {
      return res.status(409).json({
        error: {
          message: 'A paper with this DOI already exists in your library',
        },
      });
    }

    // Handle Mongoose validation errors
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map((err) => err.message);
      return res.status(400).json({
        error: {
          message: messages[0] || 'Validation failed',
          details: messages,
        },
      });
    }

    // Handle Mongoose casting errors (e.g. malformed ObjectId, date, number)
    if (error.name === 'CastError') {
      return res.status(400).json({
        error: {
          message: `Invalid format for field "${error.path}": ${error.value}`,
        },
      });
    }

    next(error);
  }
}

/**
 * Controller to update metadata of an existing paper belonging to the authenticated user.
 * PUT /api/papers/:id
 *
 * Partial metadata update: omitted fields retain their existing values.
 * Only editable metadata fields can be updated; owner, _id, and internal fields cannot be modified.
 */
export async function updatePaper(req, res, next) {
  try {
    const { id } = req.params;

    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: {
          message: 'Invalid paper ID format',
        },
      });
    }

    const paper = await Paper.findOne({
      _id: id,
      owner: req.user._id,
    });

    if (!paper) {
      return res.status(404).json({
        error: {
          message: 'Paper not found',
        },
      });
    }

    // Pre-check for duplicate DOI within the authenticated user's library if DOI is being updated
    if (req.body && req.body.doi !== undefined) {
      const rawDoi = req.body.doi;
      if (rawDoi && typeof rawDoi === 'string') {
        const normalizedDoi = rawDoi
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
          .replace(/^doi:\s*/i, '');

        if (normalizedDoi) {
          const existing = await Paper.findOne({
            owner: req.user._id,
            doi: normalizedDoi,
            _id: { $ne: paper._id },
          });

          if (existing) {
            return res.status(409).json({
              error: {
                message: 'A paper with this DOI already exists in your library',
              },
            });
          }
        }
      }
    }

    // Editable metadata fields only (owner, _id, createdAt, updatedAt, etc. cannot be modified)
    const editableFields = [
      'title',
      'authors',
      'abstract',
      'doi',
      'year',
      'publicationDate',
      'venue',
      'publisher',
      'url',
      'tags',
    ];

    if (req.body && typeof req.body === 'object') {
      for (const field of editableFields) {
        if (req.body[field] !== undefined) {
          paper[field] = req.body[field];
        }
      }
    }

    await paper.save();

    // Recompute content hash and invalidate stale embeddings if relevant content changed;
    // unchanged completed embeddings are preserved and enqueue failures never fail updates.
    try {
      await enqueuePaperEmbedding(paper);
    } catch (enqueueError) {
      console.warn(
        `Embedding enqueue failed after paper update (${paper._id}): ${sanitizeErrorMessage(
          enqueueError?.message || 'Unknown error',
          config.geminiApiKey
        )}`
      );
    }

    return res.status(200).json({
      paper,
    });
  } catch (error) {
    // Handle duplicate key error from partial unique compound index (race condition)
    if (error.code === 11000) {
      return res.status(409).json({
        error: {
          message: 'A paper with this DOI already exists in your library',
        },
      });
    }

    // Handle Mongoose validation errors
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map((err) => err.message);
      return res.status(400).json({
        error: {
          message: messages[0] || 'Validation failed',
          details: messages,
        },
      });
    }

    // Handle Mongoose casting errors (e.g. malformed date, number)
    if (error.name === 'CastError') {
      return res.status(400).json({
        error: {
          message: `Invalid format for field "${error.path}": ${error.value}`,
        },
      });
    }

    next(error);
  }
}

/**
 * Controller to delete a paper from the authenticated user's library.
 * DELETE /api/papers/:id
 *
 * Scoped strictly to the authenticated user (_id and owner: req.user._id).
 * Returns HTTP 404 if the paper does not exist or belongs to another user.
 */
export async function deletePaper(req, res, next) {
  try {
    const { id } = req.params;

    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: {
          message: 'Invalid paper ID format',
        },
      });
    }

    // 1. Verify paper exists and belongs to the authenticated user
    const paper = await Paper.findOne({
      _id: id,
      owner: req.user._id,
    });

    if (!paper) {
      return res.status(404).json({
        error: {
          message: 'Paper not found',
        },
      });
    }

    // 2. Demote incoming citations and remove outgoing/topic/similarity edges FIRST.
    // If incoming demotion cannot preserve external identity (409) or fails mid-way (500),
    // Paper, collections, and embeddings remain intact so the user can fix or retry safely.
    let edgeCleanup;
    try {
      edgeCleanup = await removeEdgesForPaper(paper);
    } catch (edgeErr) {
      if (edgeErr instanceof GraphEdgeError) {
        const isIdentityAbort = edgeErr.code === 'DEMOTION_IDENTITY_UNAVAILABLE';
        return res.status(edgeErr.statusCode || (isIdentityAbort ? 409 : 500)).json({
          error: {
            message: edgeErr.message,
            code: edgeErr.code || 'PAPER_DELETE_PARTIAL_FAILURE',
            paperRetained: true,
            ...(isIdentityAbort ? { retryableAfterFix: true } : { retryable: true }),
            ...(edgeErr.details ? { details: edgeErr.details } : {}),
          },
        });
      }
      return res.status(500).json({
        error: {
          message: 'Graph edge cleanup failed; the paper was retained and deletion can be safely retried.',
          code: 'PAPER_DELETE_PARTIAL_FAILURE',
          paperRetained: true,
          retryable: true,
        },
      });
    }

    // 3. Clean up collection references before deleting the paper.
    // This ensures that if collection cleanup fails, we do not leave orphaned references
    // and the operation can be retried because the paper is not prematurely removed.
    let cleanupResult;
    try {
      cleanupResult = await Collection.updateMany(
        { owner: req.user._id, papers: id },
        { $pull: { papers: id } }
      );
      if (cleanupResult && cleanupResult.acknowledged === false) {
        throw new Error('Collection cleanup was unacknowledged by the database');
      }

      // 4. Delete matching embedding records before removing the Paper document.
      const embeddingCleanup = await PaperEmbedding.deleteMany({
        owner: req.user._id,
        paper: id,
      });
      if (embeddingCleanup && embeddingCleanup.acknowledged === false) {
        throw new Error('Embedding cleanup was unacknowledged by the database');
      }

      // 5. Delete the paper document
      const deleteResult = await Paper.deleteOne({
        _id: id,
        owner: req.user._id,
      });
      if (deleteResult && deleteResult.acknowledged === false) {
        throw new Error('Paper deletion was unacknowledged by the database');
      }
    } catch (cleanupErr) {
      return res.status(500).json({
        error: {
          message:
            cleanupErr?.message ||
            'Paper deletion could not be completed; the paper was retained and deletion can be safely retried.',
          code: 'PAPER_DELETE_PARTIAL_FAILURE',
          paperRetained: true,
          retryable: true,
        },
      });
    }

    return res.status(200).json({
      message: 'Paper deleted successfully',
      id: paper._id.toString(),
      edgeCleanup,
    });
  } catch (error) {
    next(error);
  }
}

const MAX_SEARCH_QUERY_LENGTH = 500;

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Controller to search the authenticated user's papers by keyword.
 * Searches across title, authors, tags, venue (via compound text index) and DOI (via indexed regex).
 *
 * GET /api/papers/search?q=...
 */
export async function searchPapers(req, res, next) {
  try {
    const { q } = req.query;

    if (!q || typeof q !== 'string' || !q.trim()) {
      return res.status(400).json({
        error: {
          message: 'Search query parameter "q" is required',
        },
      });
    }

    const trimmedQuery = q.trim();

    if (trimmedQuery.length > MAX_SEARCH_QUERY_LENGTH) {
      return res.status(400).json({
        error: {
          message: `Search query cannot exceed ${MAX_SEARCH_QUERY_LENGTH} characters`,
        },
      });
    }

    let page = 1;
    let limit = 10;

    // Validate page parameter if provided
    if (req.query.page !== undefined) {
      const parsedPage = Number(req.query.page);
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        return res.status(400).json({
          error: {
            message: 'Page parameter must be a positive integer greater than or equal to 1',
          },
        });
      }
      page = parsedPage;
    }

    // Validate limit parameter if provided
    if (req.query.limit !== undefined) {
      const parsedLimit = Number(req.query.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        return res.status(400).json({
          error: {
            message: 'Limit parameter must be a positive integer greater than or equal to 1',
          },
        });
      }
      if (parsedLimit > 50) {
        return res.status(400).json({
          error: {
            message: 'Limit parameter cannot exceed 50 items per page',
          },
        });
      }
      limit = parsedLimit;
    }

    // Normalize potential DOI input (strip URL prefixes and leading "doi:" prefix)
    const cleanedDoi = trimmedQuery
      .toLowerCase()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
      .replace(/^doi:\s*/i, '')
      .trim();

    const hasDoiQuery = cleanedDoi.length > 0;
    const doiRegex = hasDoiQuery ? new RegExp(escapeRegex(cleanedDoi), 'i') : null;

    const doiFilter = hasDoiQuery
      ? {
          owner: req.user._id,
          doi: doiRegex,
        }
      : null;

    const textFilter = {
      owner: req.user._id,
      $text: { $search: trimmedQuery },
    };

    // Exclude papers that match the DOI filter from text search results to prevent
    // duplicate documents across streams and ensure accurate disjoint counts.
    if (hasDoiQuery) {
      textFilter.doi = { $not: doiRegex };
    }

    // Step 1: Count matching documents in each prioritized stream
    const [doiCount, textCount] = await Promise.all([
      hasDoiQuery ? Paper.countDocuments(doiFilter) : 0,
      Paper.countDocuments(textFilter),
    ]);

    const total = doiCount + textCount;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const skip = (page - 1) * limit;

    let paginatedPapers = [];

    if (total > 0 && skip < total) {
      // Step 2: Compute database-level slice limits for each stream
      let doiSkip = 0;
      let doiTake = 0;
      let textSkip = 0;
      let textTake = 0;

      if (skip < doiCount) {
        // Page begins in the DOI matches stream
        doiSkip = skip;
        doiTake = Math.min(limit, doiCount - skip);
        textSkip = 0;
        textTake = limit - doiTake;
      } else {
        // Page falls entirely within the text matches stream
        doiSkip = 0;
        doiTake = 0;
        textSkip = skip - doiCount;
        textTake = limit;
      }

      // Step 3: Fetch at most `limit` documents directly from MongoDB using skip and limit
      const [doiDocs, textDocs] = await Promise.all([
        doiTake > 0
          ? Paper.find(doiFilter)
              .sort({ createdAt: -1, _id: -1 })
              .skip(doiSkip)
              .limit(doiTake)
          : Promise.resolve([]),
        textTake > 0
          ? Paper.find(
              textFilter,
              { score: { $meta: 'textScore' } }
            )
              .sort({ score: { $meta: 'textScore' }, createdAt: -1, _id: -1 })
              .skip(textSkip)
              .limit(textTake)
          : Promise.resolve([]),
      ]);

      paginatedPapers = [...doiDocs, ...textDocs];
    }

    return res.status(200).json({
      papers: paginatedPapers,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    next(error);
  }
}

const MIN_SEMANTIC_QUERY_LENGTH = 2;

/**
 * Computes cosine similarity dot product for L2-normalized vectors.
 *
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
function computeCosineSimilarity(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  if (!Number.isFinite(dot)) return 0;
  return Math.max(-1, Math.min(1, dot));
}

/**
 * Maps internal EmbeddingError classifications to safe, non-sensitive HTTP responses.
 * Never exposes API keys, vectors, or internal error stack details.
 *
 * @param {EmbeddingError} error
 * @returns {{ status: number, body: { error: { message: string, code: string } } }}
 */
function mapSemanticSearchError(error) {
  if (error.isConfigError || error.code === 'CONFIG_ERROR') {
    return {
      status: 503,
      body: {
        error: {
          message: 'Semantic search is temporarily unavailable due to embedding service configuration.',
          code: 'EMBEDDING_CONFIG_ERROR',
        },
      },
    };
  }
  if (error.isDailyQuota || error.code === 'DAILY_QUOTA_EXHAUSTED') {
    return {
      status: 429,
      body: {
        error: {
          message:
            'Semantic search is temporarily paused because the daily free-tier embedding quota has been reached. Please try again later or use keyword search.',
          code: 'EMBEDDING_QUOTA_EXHAUSTED',
        },
      },
    };
  }
  if (error.code === 'RATE_LIMITED') {
    return {
      status: 429,
      body: {
        error: {
          message: 'Embedding service rate limit exceeded. Please try again shortly.',
          code: 'EMBEDDING_RATE_LIMITED',
        },
      },
    };
  }
  if (error.code === 'TIMEOUT') {
    return {
      status: 504,
      body: {
        error: {
          message: 'Semantic search timed out while generating the query embedding.',
          code: 'EMBEDDING_TIMEOUT',
        },
      },
    };
  }
  if (error.isPermanent && error.statusCode === 400) {
    return {
      status: 400,
      body: {
        error: {
          message: 'Invalid semantic search query.',
          code: 'EMBEDDING_INVALID_REQUEST',
        },
      },
    };
  }
  return {
    status: 502,
    body: {
      error: {
        message: 'Semantic search is temporarily unavailable due to an upstream embedding service error.',
        code: 'EMBEDDING_UPSTREAM_ERROR',
      },
    },
  };
}

/**
 * Controller for semantic search across the authenticated user's library.
 * GET /api/papers/search/semantic?q=...&page=1&limit=10
 */
export async function semanticSearchPapers(req, res, next) {
  try {
    const { q } = req.query;

    if (!q || typeof q !== 'string' || !q.trim()) {
      return res.status(400).json({
        error: {
          message: 'Search query parameter "q" is required',
        },
      });
    }

    const normalizedQuery = q.trim().replace(/\s+/g, ' ');
    if (normalizedQuery.length < MIN_SEMANTIC_QUERY_LENGTH) {
      return res.status(400).json({
        error: {
          message: `Semantic search query must be at least ${MIN_SEMANTIC_QUERY_LENGTH} characters`,
        },
      });
    }
    if (normalizedQuery.length > MAX_SEARCH_QUERY_LENGTH) {
      return res.status(400).json({
        error: {
          message: `Search query cannot exceed ${MAX_SEARCH_QUERY_LENGTH} characters`,
        },
      });
    }

    let page = 1;
    let limit = 10;

    if (req.query.page !== undefined) {
      const parsedPage = Number(req.query.page);
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        return res.status(400).json({
          error: {
            message: 'Page parameter must be a positive integer greater than or equal to 1',
          },
        });
      }
      page = parsedPage;
    }

    if (req.query.limit !== undefined) {
      const parsedLimit = Number(req.query.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        return res.status(400).json({
          error: {
            message: 'Limit parameter must be a positive integer greater than or equal to 1',
          },
        });
      }
      if (parsedLimit > 50) {
        return res.status(400).json({
          error: {
            message: 'Limit parameter cannot exceed 50 items per page',
          },
        });
      }
      limit = parsedLimit;
    }

    const [candidates, totalPapers] = await Promise.all([
      PaperEmbedding.find({
        owner: req.user._id,
        status: 'completed',
        provider: config.embeddingProvider,
        model: config.embeddingModel,
        dimensions: config.embeddingDimensions,
      })
        .select('paper vector contentHash contentVersion')
        .lean(),
      Paper.countDocuments({ owner: req.user._id }),
    ]);

    if (candidates.length === 0) {
      return res.status(200).json({
        papers: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
        meta: {
          libraryState: totalPapers === 0 ? 'empty_library' : 'no_usable_embeddings',
          totalPapers,
          usableEmbeddings: 0,
        },
      });
    }

    const candidatePaperIds = candidates.map((c) => c.paper);
    const ownedPapers = await Paper.find({
      _id: { $in: candidatePaperIds },
      owner: req.user._id,
    });
    const paperMap = new Map(ownedPapers.map((p) => [p._id.toString(), p]));

    const validCandidates = [];
    for (const candidate of candidates) {
      const paperDoc = paperMap.get(candidate.paper?.toString());
      if (!paperDoc) continue;
      if (!Array.isArray(candidate.vector) || candidate.vector.length !== config.embeddingDimensions) {
        continue;
      }

      const expected = preparePaperEmbeddingContent(paperDoc, TEMPLATE_VERSION);
      if (
        candidate.contentHash !== expected.contentHash ||
        candidate.contentVersion !== TEMPLATE_VERSION
      ) {
        continue;
      }

      validCandidates.push({ paperDoc, vector: candidate.vector });
    }

    if (validCandidates.length === 0) {
      return res.status(200).json({
        papers: [],
        pagination: { page, limit, total: 0, totalPages: 0 },
        meta: {
          libraryState: totalPapers === 0 ? 'empty_library' : 'no_usable_embeddings',
          totalPapers,
          usableEmbeddings: 0,
        },
      });
    }

    let queryResult;
    try {
      queryResult = await embedQuery(normalizedQuery);
    } catch (err) {
      if (err instanceof EmbeddingError) {
        const mapped = mapSemanticSearchError(err);
        return res.status(mapped.status).json(mapped.body);
      }
      throw err;
    }

    const queryVector = queryResult.vector;
    const scored = validCandidates.map(({ paperDoc, vector }) => {
      const similarityScore = computeCosineSimilarity(queryVector, vector);
      return {
        paperDoc,
        similarityScore,
      };
    });

    scored.sort((a, b) => {
      if (b.similarityScore !== a.similarityScore) {
        return b.similarityScore - a.similarityScore;
      }
      const timeDiff =
        new Date(b.paperDoc.createdAt).getTime() - new Date(a.paperDoc.createdAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      return b.paperDoc._id.toString().localeCompare(a.paperDoc._id.toString());
    });

    const total = scored.length;
    const totalPages = Math.ceil(total / limit);
    const skip = (page - 1) * limit;
    const sliced = scored.slice(skip, skip + limit).map(({ paperDoc, similarityScore }) => ({
      ...paperDoc.toJSON(),
      similarityScore,
    }));

    return res.status(200).json({
      papers: sliced,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      meta: {
        libraryState: 'ready',
        totalPapers,
        usableEmbeddings: total,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Controller to manually retry or enqueue embedding generation for an owned paper.
 * Owner-only authorization (no admin role or RBAC).
 * POST /api/papers/:id/embedding/retry
 */
export async function retryPaperEmbedding(req, res, next) {
  try {
    const { id } = req.params;

    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: {
          message: 'Invalid paper ID format',
        },
      });
    }

    const paper = await Paper.findOne({
      _id: id,
      owner: req.user._id,
    });

    if (!paper) {
      return res.status(404).json({
        error: {
          message: 'Paper not found',
        },
      });
    }

    const now = new Date();
    const { contentVersion, contentHash } = preparePaperEmbeddingContent(paper, TEMPLATE_VERSION);
    const filter = {
      owner: req.user._id,
      paper: paper._id,
      provider: config.embeddingProvider,
      model: config.embeddingModel,
      dimensions: config.embeddingDimensions,
    };

    const existing = await PaperEmbedding.findOne(filter).select(
      '_id status contentHash contentVersion'
    );

    if (!existing) {
      await enqueuePaperEmbedding(paper, { now });
      return res.status(202).json({
        embedding: {
          status: 'pending',
          action: 'enqueued',
          paperId: paper._id.toString(),
        },
      });
    }

    if (existing.status === 'processing') {
      return res.status(200).json({
        embedding: {
          status: 'processing',
          action: 'already_processing',
          paperId: paper._id.toString(),
        },
      });
    }

    if (existing.status === 'failed' || existing.status === 'outdated') {
      const updateRes = await PaperEmbedding.updateOne(
        {
          _id: existing._id,
          status: { $in: ['failed', 'outdated'] },
        },
        {
          $set: {
            status: 'pending',
            contentVersion,
            contentHash,
            attemptCount: 0,
            nextAttemptAt: now,
            lastError: null,
            lockToken: null,
            lockedAt: null,
            lockedUntil: null,
          },
          $unset: {
            vector: 1,
          },
        }
      );

      if (updateRes.matchedCount === 1) {
        return res.status(202).json({
          embedding: {
            status: 'pending',
            action: 'retried',
            paperId: paper._id.toString(),
          },
        });
      }
    } else if (existing.status === 'pending') {
      const updateRes = await PaperEmbedding.updateOne(
        {
          _id: existing._id,
          status: 'pending',
          contentHash: existing.contentHash,
          contentVersion: existing.contentVersion,
        },
        {
          $set: {
            contentVersion,
            contentHash,
            attemptCount: 0,
            nextAttemptAt: now,
            lastError: null,
          },
          $unset: {
            vector: 1,
          },
        }
      );

      if (updateRes.matchedCount === 1) {
        return res.status(202).json({
          embedding: {
            status: 'pending',
            action: 'already_pending',
            paperId: paper._id.toString(),
          },
        });
      }
    } else if (existing.status === 'completed') {
      if (existing.contentHash === contentHash && existing.contentVersion === contentVersion) {
        return res.status(200).json({
          embedding: {
            status: 'completed',
            action: 'already_completed',
            paperId: paper._id.toString(),
          },
        });
      }

      const updateRes = await PaperEmbedding.updateOne(
        {
          _id: existing._id,
          status: 'completed',
          contentHash: existing.contentHash,
          contentVersion: existing.contentVersion,
        },
        {
          $set: {
            status: 'pending',
            contentVersion,
            contentHash,
            attemptCount: 0,
            nextAttemptAt: now,
            lastError: null,
            lockToken: null,
            lockedAt: null,
            lockedUntil: null,
          },
          $unset: {
            vector: 1,
          },
        }
      );

      if (updateRes.matchedCount === 1) {
        return res.status(202).json({
          embedding: {
            status: 'pending',
            action: 'requeued_stale',
            paperId: paper._id.toString(),
          },
        });
      }
    }

    // Concurrent worker transition occurred between read and conditional update
    const latest = await PaperEmbedding.findOne(filter).select('status');
    if (latest?.status === 'processing') {
      return res.status(200).json({
        embedding: {
          status: 'processing',
          action: 'already_processing',
          paperId: paper._id.toString(),
        },
      });
    }

    return res.status(202).json({
      embedding: {
        status: latest?.status || 'pending',
        action: 'retried',
        paperId: paper._id.toString(),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Controller to list all topics associated with an owned paper via GraphEdge topic_membership.
 * GET /api/papers/:id/topics
 */
export async function getPaperTopics(req, res, next) {
  try {
    const { id } = req.params;

    if (!id || typeof id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(id) || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        error: {
          message: 'Invalid paper ID format',
        },
      });
    }

    const paper = await Paper.findOne({
      _id: id,
      owner: req.user._id,
    }).select('_id');

    if (!paper) {
      return res.status(404).json({
        error: {
          message: 'Paper not found',
        },
      });
    }

    const edges = await GraphEdge.find({
      owner: req.user._id,
      type: 'topic_membership',
      sourcePaper: paper._id,
    })
      .sort({ createdAt: -1, _id: -1 })
      .populate({
        path: 'targetTopic',
        match: { owner: req.user._id },
      });

    const topics = edges
      .map((edge) => edge.targetTopic)
      .filter((topic) => Boolean(topic))
      .map((topic) => topic.toJSON());

    return res.status(200).json({
      topics,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Helper to map citation controller errors consistently.
 */
function handleCitationControllerError(error, res, next) {
  if (
    error instanceof CitationExtractionError ||
    error instanceof GraphEdgeError ||
    error instanceof OpenAlexError ||
    error instanceof CrossrefError
  ) {
    return res.status(error.statusCode || 500).json({
      error: {
        message: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.details ? { details: error.details } : {}),
      },
    });
  }
  return next(error);
}

/**
 * Controller to list outgoing and/or incoming citations for an owned paper.
 *
 * GET /api/papers/:id/citations?direction=all|outgoing|incoming&source=all|user_manual|crossref|openalex&targetType=all|internal|external&page=1&limit=20
 */
export async function getPaperCitations(req, res, next) {
  try {
    const { id } = req.params;
    const {
      direction = 'all',
      source = 'all',
      targetType = 'all',
    } = req.query;

    let page = 1;
    let limit = 20;

    if (req.query.page !== undefined) {
      const parsedPage = Number(req.query.page);
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        return res.status(400).json({
          error: { message: 'Page parameter must be a positive integer greater than or equal to 1' },
        });
      }
      page = parsedPage;
    }

    if (req.query.limit !== undefined) {
      const parsedLimit = Number(req.query.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
        return res.status(400).json({
          error: { message: 'Limit parameter must be an integer between 1 and 50' },
        });
      }
      limit = parsedLimit;
    }

    const result = await listPaperCitations({
      ownerId: req.user._id,
      paperId: id,
      direction: String(direction),
      source: String(source),
      targetType: String(targetType),
      page,
      limit,
    });

    return res.status(200).json(result);
  } catch (error) {
    return handleCitationControllerError(error, res, next);
  }
}

/**
 * Controller for explicit user-triggered citation extraction (max 100 references).
 *
 * POST /api/papers/:id/citations/extract
 */
export async function extractPaperCitations(req, res, next) {
  try {
    const { id } = req.params;
    const {
      provider = 'auto',
      openAlexId = null,
      dryRun = false,
    } = req.body || {};

    const result = await extractCitationsForPaperService({
      ownerId: req.user._id,
      paperId: id,
      provider,
      openAlexId,
      dryRun,
    });

    return res.status(200).json(result);
  } catch (error) {
    return handleCitationControllerError(error, res, next);
  }
}

/**
 * Controller to manually add an outgoing citation edge (provenance.source = 'user_manual').
 *
 * POST /api/papers/:id/citations
 */
export async function addPaperCitation(req, res, next) {
  try {
    const { id } = req.params;
    const result = await addManualCitationForPaper({
      ownerId: req.user._id,
      paperId: id,
      payload: req.body || {},
    });

    return res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    return handleCitationControllerError(error, res, next);
  }
}

/**
 * Controller to remove a single outgoing or incoming citation edge for an owned paper.
 *
 * DELETE /api/papers/:id/citations/:edgeId
 */
export async function removePaperCitation(req, res, next) {
  try {
    const { id, edgeId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: { message: 'Invalid paper ID format' } });
    }
    if (!mongoose.Types.ObjectId.isValid(edgeId)) {
      return res.status(400).json({ error: { message: 'Invalid citation edge ID format' } });
    }

    const paper = await Paper.findOne({ _id: id, owner: req.user._id }).select('_id');
    if (!paper) {
      return res.status(404).json({ error: { message: 'Paper not found' } });
    }

    const edge = await GraphEdge.findOne({
      _id: edgeId,
      owner: req.user._id,
      type: 'cites',
      $or: [{ sourcePaper: paper._id }, { targetPaper: paper._id }],
    }).select('_id sourcePaper targetPaper');

    if (!edge) {
      return res.status(404).json({ error: { message: 'Citation not found for this paper' } });
    }

    const direction = edge.sourcePaper.toString() === paper._id.toString() ? 'outgoing' : 'incoming';
    await deleteEdge({ ownerId: req.user._id, edgeId: edge._id });

    return res.status(200).json({
      message: 'Citation removed successfully',
      edgeId: edge._id.toString(),
      paperId: paper._id.toString(),
      direction,
    });
  } catch (error) {
    return handleCitationControllerError(error, res, next);
  }
}
