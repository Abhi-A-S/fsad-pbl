import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { Paper } from '../models/Paper.js';
import { PaperEmbedding } from '../models/PaperEmbedding.js';
import {
  TEMPLATE_VERSION,
  CONFIG_ERROR_DIAGNOSTIC_CODE,
  preparePaperEmbeddingContent,
  validateEmbeddingVector,
  sanitizeErrorMessage,
  formatConfigErrorDiagnostic,
} from './embeddingService.js';

export const DEFAULT_LEASE_DURATION_MS = 60000; // 60s lease (> 25s Gemini timeout)
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_CONFIG_RETRY_DELAY_MS = 300000; // 5 minutes
export const BASE_BACKOFF_MS = 2000;
export const MAX_BACKOFF_MS = 300000; // 5 minutes

/**
 * Computes exponential backoff with +/-20% jitter.
 *
 * @param {number} attemptNumber - 1-based failed attempt number
 * @param {number} [jitterFactor] - Optional deterministic factor in [-1, 1] for testing
 * @returns {number}
 */
export function calculateExponentialBackoffMs(attemptNumber, jitterFactor = undefined) {
  const exponent = Math.max(0, attemptNumber - 1);
  const rawDelay = Math.min(Math.pow(2, exponent) * BASE_BACKOFF_MS, MAX_BACKOFF_MS);
  const factor = jitterFactor !== undefined ? jitterFactor : Math.random() * 2 - 1;
  return Math.max(0, Math.round(rawDelay * (1 + factor * 0.2)));
}

/**
 * Computes the next midnight in America/Los_Angeles (Pacific Time) plus 60s-300s jitter.
 *
 * @param {Date} [now]
 * @param {number} [jitterMsOverride]
 * @returns {Date}
 */
export function calculateNextPacificMidnightWithJitter(now = new Date(), jitterMsOverride = undefined) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value])
  );
  const pacificHour = Number(parts.hour) % 24;
  const pacificMinute = Number(parts.minute);
  const pacificSecond = Number(parts.second);

  const elapsedTodayMs = ((pacificHour * 60 + pacificMinute) * 60 + pacificSecond) * 1000;
  const msUntilMidnight = 24 * 60 * 60 * 1000 - elapsedTodayMs;
  const jitterMs =
    jitterMsOverride !== undefined
      ? jitterMsOverride
      : 60000 + Math.floor(Math.random() * 240001);

  return new Date(now.getTime() + msUntilMidnight + jitterMs);
}

/**
 * Resolves active embedding configuration for queue operations.
 *
 * @param {object} [options]
 * @returns {{ provider: string, model: string, dimensions: number }}
 */
function resolveQueueConfig(options = {}) {
  return {
    provider: options.provider || config.embeddingProvider,
    model: options.model || config.embeddingModel,
    dimensions: options.dimensions ?? config.embeddingDimensions,
  };
}

/**
 * Idempotently enqueues or invalidates an embedding job for a Paper.
 *
 * @param {object} paper - Paper document or plain object with _id, owner, and metadata
 * @param {object} [options]
 * @returns {Promise<{ action: 'enqueued'|'invalidated'|'noop', contentVersion: string, contentHash: string }>}
 */
export async function enqueuePaperEmbedding(paper, options = {}) {
  if (!paper || !paper._id || !paper.owner) {
    throw new Error('enqueuePaperEmbedding requires a persisted paper with _id and owner');
  }

  const now = options.now || new Date();
  const { provider, model, dimensions } = resolveQueueConfig(options);
  const { contentVersion, contentHash } = preparePaperEmbeddingContent(
    paper,
    options.version || TEMPLATE_VERSION
  );

  const filter = {
    owner: paper.owner,
    paper: paper._id,
    provider,
    model,
    dimensions,
  };

  let existing = await PaperEmbedding.findOne(filter).select('_id contentHash contentVersion');

  if (!existing) {
    try {
      const upsertResult = await PaperEmbedding.updateOne(
        filter,
        {
          $setOnInsert: {
            ...filter,
            contentHash,
            contentVersion,
            status: 'pending',
            nextAttemptAt: now,
            attemptCount: 0,
            lockToken: null,
            lockedAt: null,
            lockedUntil: null,
            lastError: null,
          },
        },
        { upsert: true }
      );

      if (upsertResult.upsertedCount === 1) {
        return { action: 'enqueued', contentVersion, contentHash };
      }

      // Concurrent insert won the race; inspect the persisted record
      existing = await PaperEmbedding.findOne(filter).select('_id contentHash contentVersion');
      if (!existing) {
        return { action: 'noop', contentVersion, contentHash };
      }
    } catch (err) {
      if (err.code === 11000) {
        existing = await PaperEmbedding.findOne(filter).select('_id contentHash contentVersion');
        if (!existing) {
          return { action: 'noop', contentVersion, contentHash };
        }
      } else {
        throw err;
      }
    }
  }

  if (existing.contentHash === contentHash && existing.contentVersion === contentVersion) {
    return { action: 'noop', contentVersion, contentHash };
  }

  // Content or template version changed: CAS-guarded invalidation
  const updateResult = await PaperEmbedding.updateOne(
    {
      _id: existing._id,
      contentHash: existing.contentHash,
      contentVersion: existing.contentVersion,
    },
    {
      $set: {
        contentHash,
        contentVersion,
        status: 'pending',
        lockToken: null,
        lockedAt: null,
        lockedUntil: null,
        attemptCount: 0,
        nextAttemptAt: now,
        lastError: null,
      },
      $unset: {
        vector: 1,
      },
    }
  );

  return {
    action: updateResult.matchedCount === 1 ? 'invalidated' : 'noop',
    contentVersion,
    contentHash,
  };
}

/**
 * Atomically claims the next eligible embedding job using a unique UUID lockToken.
 * - Pending/outdated claims do NOT increment attemptCount.
 * - Expired processing-job reclamations DO increment attemptCount and respect maxAttempts.
 *
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
export async function claimNextEmbeddingJob(options = {}) {
  const now = options.now || new Date();
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const lockToken = crypto.randomUUID();
  const lockedUntil = new Date(now.getTime() + leaseDurationMs);

  // 1. Exhausted-crash sweep: fail only jobs still in processing with expired lease & >= maxAttempts
  await PaperEmbedding.updateMany(
    {
      status: 'processing',
      lockedUntil: { $lte: now },
      attemptCount: { $gte: maxAttempts },
    },
    {
      $set: {
        status: 'failed',
        lockToken: null,
        lockedAt: null,
        lockedUntil: null,
        nextAttemptAt: null,
        lastError: 'Max retry attempts exceeded after repeated worker lease expirations',
      },
    }
  );

  // 2. Case 1: Claim eligible pending or outdated job (does not increment attemptCount)
  const pendingJob = await PaperEmbedding.findOneAndUpdate(
    {
      status: { $in: ['pending', 'outdated'] },
      $and: [
        { $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }] },
        { $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
      ],
    },
    {
      $set: {
        status: 'processing',
        lockedAt: now,
        lockedUntil,
        lockToken,
      },
    },
    {
      sort: { createdAt: 1 },
      returnDocument: 'after',
    }
  );

  if (pendingJob) {
    return pendingJob;
  }

  // 3. Case 2: Reclaim expired processing job (counts as a crashed attempt)
  return PaperEmbedding.findOneAndUpdate(
    {
      status: 'processing',
      lockedUntil: { $lte: now },
      attemptCount: { $lt: maxAttempts },
    },
    {
      $set: {
        status: 'processing',
        lockedAt: now,
        lockedUntil,
        lockToken,
      },
      $inc: { attemptCount: 1 },
    },
    {
      sort: { createdAt: 1 },
      returnDocument: 'after',
    }
  );
}

/**
 * Extends the active lease for a job currently owned by lockToken.
 *
 * @param {string|import('mongoose').Types.ObjectId} jobId
 * @param {string} lockToken
 * @param {number} [leaseDurationMs]
 * @param {object} [options]
 * @returns {Promise<boolean>}
 */
export async function renewJobLease(
  jobId,
  lockToken,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
  options = {}
) {
  if (!jobId || !lockToken) return false;
  const now = options.now || new Date();
  const newLockedUntil = new Date(now.getTime() + leaseDurationMs);

  const result = await PaperEmbedding.updateOne(
    {
      _id: jobId,
      lockToken,
      status: 'processing',
      lockedUntil: { $gt: now },
    },
    {
      $set: {
        lockedUntil: newLockedUntil,
      },
    }
  );

  return result.matchedCount === 1;
}

/**
 * Validates the vector, verifies parent Paper ownership and current contentHash,
 * and atomically completes an active processing job.
 *
 * @param {string|import('mongoose').Types.ObjectId} jobId
 * @param {string} lockToken
 * @param {string} expectedContentHash
 * @param {number[]} vector
 * @param {object} [options]
 * @returns {Promise<boolean>}
 */
export async function completeEmbeddingJob(
  jobId,
  lockToken,
  expectedContentHash,
  vector,
  options = {}
) {
  if (!jobId || !lockToken || !expectedContentHash) return false;

  const now = options.now || new Date();
  const job = await PaperEmbedding.findById(jobId).select('paper owner dimensions');
  if (!job) return false;

  const expectedDimensions = options.dimensions ?? job.dimensions;
  validateEmbeddingVector(vector, expectedDimensions);

  const currentPaper = await Paper.findOne({ _id: job.paper, owner: job.owner });
  if (!currentPaper) {
    // Paper was deleted during processing: clean up only if still owned by this lockToken
    await PaperEmbedding.deleteOne({ _id: jobId, lockToken });
    return false;
  }

  const current = preparePaperEmbeddingContent(
    currentPaper,
    options.version || TEMPLATE_VERSION
  );
  if (current.contentHash !== expectedContentHash) {
    return false;
  }

  const result = await PaperEmbedding.updateOne(
    {
      _id: jobId,
      contentHash: expectedContentHash,
      lockToken,
      status: 'processing',
      lockedUntil: { $gt: now },
    },
    {
      $set: {
        vector,
        status: 'completed',
        lockedAt: null,
        lockedUntil: null,
        lockToken: null,
        nextAttemptAt: null,
        lastError: null,
      },
    }
  );

  return result.matchedCount === 1;
}

/**
 * Releases the worker lease immediately and applies the appropriate retry,
 * quota pause, config-error cooldown, or permanent-failure transition.
 *
 * @param {string|import('mongoose').Types.ObjectId} jobId
 * @param {string} lockToken
 * @param {Error & { isDailyQuota?: boolean, isConfigError?: boolean, isPermanent?: boolean, isTransient?: boolean, retryAfterMs?: number|null, diagnosticCode?: string|null }} error
 * @param {object} [options]
 * @returns {Promise<{ updated: boolean, status: 'pending'|'failed'|null }>}
 */
export async function handleEmbeddingJobFailure(jobId, lockToken, error, options = {}) {
  if (!jobId || !lockToken) {
    return { updated: false, status: null };
  }

  const now = options.now || new Date();
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const configRetryDelayMs = options.configRetryDelayMs ?? DEFAULT_CONFIG_RETRY_DELAY_MS;
  const sanitizedMessage = sanitizeErrorMessage(
    error?.message || 'Embedding processing failed',
    config.geminiApiKey
  );

  // 1. Daily quota exhaustion: does NOT consume retry budget
  if (error?.isDailyQuota === true) {
    const nextAttemptAt = calculateNextPacificMidnightWithJitter(now, options.jitterMs);
    const res = await PaperEmbedding.updateOne(
      { _id: jobId, lockToken, status: 'processing' },
      {
        $set: {
          status: 'pending',
          nextAttemptAt,
          lockToken: null,
          lockedAt: null,
          lockedUntil: null,
          lastError: sanitizedMessage,
        },
      }
    );
    return { updated: res.matchedCount === 1, status: res.matchedCount === 1 ? 'pending' : null };
  }

  // 2. Configuration error: does NOT consume retry budget; stores stable CONFIG_ERROR: code
  if (error?.isConfigError === true) {
    const diagnostic = error.diagnosticCode || formatConfigErrorDiagnostic('INVALID_CONFIG', sanitizedMessage);
    const nextAttemptAt = new Date(now.getTime() + configRetryDelayMs);
    const res = await PaperEmbedding.updateOne(
      { _id: jobId, lockToken, status: 'processing' },
      {
        $set: {
          status: 'pending',
          nextAttemptAt,
          lockToken: null,
          lockedAt: null,
          lockedUntil: null,
          lastError: diagnostic,
        },
      }
    );
    return { updated: res.matchedCount === 1, status: res.matchedCount === 1 ? 'pending' : null };
  }

  // 3. Permanent error: increment attemptCount and mark failed immediately
  if (error?.isPermanent === true) {
    const res = await PaperEmbedding.updateOne(
      { _id: jobId, lockToken, status: 'processing' },
      {
        $set: {
          status: 'failed',
          nextAttemptAt: null,
          lockToken: null,
          lockedAt: null,
          lockedUntil: null,
          lastError: sanitizedMessage,
        },
        $inc: { attemptCount: 1 },
      }
    );
    return { updated: res.matchedCount === 1, status: res.matchedCount === 1 ? 'failed' : null };
  }

  // 4. Ordinary transient error: consume 1 attempt, fail permanently at maxAttempts
  const currentJob = await PaperEmbedding.findOne({ _id: jobId, lockToken, status: 'processing' })
    .select('attemptCount');
  if (!currentJob) {
    return { updated: false, status: null };
  }

  const nextAttemptNumber = currentJob.attemptCount + 1;
  if (nextAttemptNumber < maxAttempts) {
    const backoffMs = Math.max(
      error?.retryAfterMs || 0,
      calculateExponentialBackoffMs(nextAttemptNumber, options.jitterFactor)
    );
    const res = await PaperEmbedding.updateOne(
      {
        _id: jobId,
        lockToken,
        status: 'processing',
        attemptCount: { $lt: maxAttempts - 1 },
      },
      {
        $set: {
          status: 'pending',
          nextAttemptAt: new Date(now.getTime() + backoffMs),
          lockToken: null,
          lockedAt: null,
          lockedUntil: null,
          lastError: sanitizedMessage,
        },
        $inc: { attemptCount: 1 },
      }
    );
    if (res.matchedCount === 1) {
      return { updated: true, status: 'pending' };
    }
  }

  // Attempt budget exhausted -> permanent failure
  const failRes = await PaperEmbedding.updateOne(
    {
      _id: jobId,
      lockToken,
      status: 'processing',
      attemptCount: { $gte: maxAttempts - 1 },
    },
    {
      $set: {
        status: 'failed',
        nextAttemptAt: null,
        lockToken: null,
        lockedAt: null,
        lockedUntil: null,
        lastError: sanitizedMessage,
      },
      $inc: { attemptCount: 1 },
    }
  );

  return { updated: failRes.matchedCount === 1, status: failRes.matchedCount === 1 ? 'failed' : null };
}

/**
 * Normalizes an optional ownerId into a Mongoose ObjectId for aggregation $match stages.
 *
 * @param {string|import('mongoose').Types.ObjectId|null|undefined} ownerId
 * @returns {import('mongoose').Types.ObjectId|null}
 */
function normalizeOwnerObjectId(ownerId) {
  if (!ownerId) return null;
  if (ownerId instanceof mongoose.Types.ObjectId) return ownerId;
  return new mongoose.Types.ObjectId(String(ownerId));
}

/**
 * Escapes special regex characters in a literal string.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Two-phase standalone MongoDB reconciliation:
 * - Phase 1: Finds Paper records lacking an embedding job for active config and enqueues idempotently.
 * - Phase 2: Computes expected contentHash in Node.js and CAS-resets stale records across all states,
 *   while preserving unchanged completed/failed/pending/processing records and optionally recovering
 *   pending jobs paused due to CONFIG_ERROR:.
 *
 * @param {object} [options]
 * @returns {Promise<{ missingCount: number, missingEnqueued: number, missingErrors: number, staleReconciled: number, configRecovered: number }>}
 */
export async function reconcileEmbeddingState(options = {}) {
  const now = options.now || new Date();
  const version = options.version || TEMPLATE_VERSION;
  const recoverConfigErrors = options.recoverConfigErrors === true;
  const ownerObjectId = normalizeOwnerObjectId(options.ownerId);
  const { provider, model, dimensions } = resolveQueueConfig(options);

  const ownerMatch = ownerObjectId ? { owner: ownerObjectId } : {};

  // Phase 1: Missing embedding jobs
  const missingPapers = await Paper.aggregate([
    { $match: ownerMatch },
    {
      $lookup: {
        from: PaperEmbedding.collection.name,
        let: { paperId: '$_id', paperOwner: '$owner' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$paper', '$$paperId'] },
                  { $eq: ['$owner', '$$paperOwner'] },
                  { $eq: ['$provider', provider] },
                  { $eq: ['$model', model] },
                  { $eq: ['$dimensions', dimensions] },
                ],
              },
            },
          },
        ],
        as: 'embedding',
      },
    },
    { $match: { 'embedding.0': { $exists: false } } },
  ]);

  let missingEnqueued = 0;
  let missingErrors = 0;
  for (const paper of missingPapers) {
    try {
      const res = await enqueuePaperEmbedding(paper, {
        provider,
        model,
        dimensions,
        version,
        now,
      });
      if (res.action === 'enqueued') {
        missingEnqueued++;
      }
    } catch {
      missingErrors++;
    }
  }

  // Phase 2: Stale content & optional CONFIG_ERROR: recovery
  const existingEmbeddings = await PaperEmbedding.aggregate([
    {
      $match: {
        ...ownerMatch,
        provider,
        model,
        dimensions,
      },
    },
    {
      $lookup: {
        from: Paper.collection.name,
        localField: 'paper',
        foreignField: '_id',
        as: 'paperDoc',
      },
    },
    { $match: { 'paperDoc.0': { $exists: true } } },
    {
      $project: {
        _id: 1,
        owner: 1,
        paper: 1,
        status: 1,
        contentHash: 1,
        contentVersion: 1,
        lastError: 1,
        paperData: { $arrayElemAt: ['$paperDoc', 0] },
      },
    },
  ]);

  const configDiagnosticRegex = new RegExp(`^${escapeRegex(CONFIG_ERROR_DIAGNOSTIC_CODE)}`);
  let staleReconciled = 0;
  let configRecovered = 0;

  for (const item of existingEmbeddings) {
    if (!item.paperData || item.paperData.owner?.toString() !== item.owner?.toString()) {
      continue;
    }

    const expected = preparePaperEmbeddingContent(item.paperData, version);
    const isContentStale =
      item.contentHash !== expected.contentHash ||
      item.contentVersion !== expected.contentVersion;

    if (isContentStale) {
      // Optional test hook/callback can run right before CAS write if needed,
      // while CAS filter guarantees newer content/leases are never overwritten.
      if (typeof options.onBeforeStaleReset === 'function') {
        await options.onBeforeStaleReset(item);
      }

      const res = await PaperEmbedding.updateOne(
        {
          _id: item._id,
          contentHash: item.contentHash,
          contentVersion: item.contentVersion,
        },
        {
          $set: {
            contentHash: expected.contentHash,
            contentVersion: expected.contentVersion,
            status: 'pending',
            lockToken: null,
            lockedAt: null,
            lockedUntil: null,
            attemptCount: 0,
            nextAttemptAt: now,
            lastError: null,
          },
          $unset: {
            vector: 1,
          },
        }
      );
      if (res.matchedCount === 1) {
        staleReconciled++;
      }
      continue;
    }

    // Content is unchanged:
    // - Unchanged completed, failed, pending retry schedules, and valid/expired processing leases stay untouched.
    // - Pending jobs paused with CONFIG_ERROR: become eligible immediately when recoverConfigErrors is true.
    if (
      recoverConfigErrors &&
      item.status === 'pending' &&
      typeof item.lastError === 'string' &&
      configDiagnosticRegex.test(item.lastError)
    ) {
      const res = await PaperEmbedding.updateOne(
        {
          _id: item._id,
          status: 'pending',
          contentHash: item.contentHash,
          contentVersion: item.contentVersion,
          lastError: { $regex: configDiagnosticRegex },
        },
        {
          $set: {
            nextAttemptAt: now,
          },
        }
      );
      if (res.matchedCount === 1) {
        configRecovered++;
      }
    }
  }

  return {
    missingCount: missingPapers.length,
    missingEnqueued,
    missingErrors,
    staleReconciled,
    configRecovered,
  };
}

/**
 * Idempotently removes PaperEmbedding records whose parent Paper no longer exists.
 * Strictly scoped to ownerId when provided.
 *
 * @param {string|import('mongoose').Types.ObjectId|null} [ownerId]
 * @returns {Promise<{ orphanedCount: number, deletedCount: number }>}
 */
export async function cleanupOrphanedEmbeddings(ownerId = null) {
  const ownerObjectId = normalizeOwnerObjectId(ownerId);
  const ownerMatch = ownerObjectId ? { owner: ownerObjectId } : {};

  const orphaned = await PaperEmbedding.aggregate([
    { $match: ownerMatch },
    {
      $lookup: {
        from: Paper.collection.name,
        localField: 'paper',
        foreignField: '_id',
        as: 'p',
      },
    },
    { $match: { 'p.0': { $exists: false } } },
    { $project: { _id: 1 } },
  ]);

  if (orphaned.length === 0) {
    return { orphanedCount: 0, deletedCount: 0 };
  }

  const ids = orphaned.map((doc) => doc._id);
  const deleteFilter = ownerObjectId
    ? { _id: { $in: ids }, owner: ownerObjectId }
    : { _id: { $in: ids } };

  const delRes = await PaperEmbedding.deleteMany(deleteFilter);

  return {
    orphanedCount: orphaned.length,
    deletedCount: delRes.deletedCount ?? 0,
  };
}

/**
 * Atomically releases a claimed processing job back to pending during graceful shutdown
 * before any outbound Gemini API invocation has started, without incrementing attemptCount.
 *
 * @param {string|import('mongoose').Types.ObjectId} jobId
 * @param {string} lockToken
 * @returns {Promise<boolean>}
 */
export async function releaseClaimedJobOnShutdown(jobId, lockToken) {
  if (!jobId || !lockToken) return false;

  const result = await PaperEmbedding.updateOne(
    {
      _id: jobId,
      lockToken,
      status: 'processing',
    },
    {
      $set: {
        status: 'pending',
        lockToken: null,
        lockedAt: null,
        lockedUntil: null,
      },
    }
  );

  return result.matchedCount === 1;
}
