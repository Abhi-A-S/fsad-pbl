import { config } from '../config/env.js';
import { Paper } from '../models/Paper.js';
import { PaperEmbedding } from '../models/PaperEmbedding.js';
import {
  TEMPLATE_VERSION,
  embedDocument,
  preparePaperEmbeddingContent,
  sanitizeErrorMessage,
} from '../services/embeddingService.js';
import {
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_MAX_ATTEMPTS,
  enqueuePaperEmbedding,
  claimNextEmbeddingJob,
  renewJobLease,
  completeEmbeddingJob,
  handleEmbeddingJobFailure,
  reconcileEmbeddingState,
  cleanupOrphanedEmbeddings,
  releaseClaimedJobOnShutdown,
} from '../services/embeddingQueueService.js';

export const DEFAULT_WORKER_POLL_MS = 5000;
export const DEFAULT_WORKER_DRAIN_DELAY_MS = 50;
export const DEFAULT_WORKER_RECONCILE_MS = 900000; // 15 minutes
export const DEFAULT_WORKER_CONCURRENCY = 1;
export const MAX_WORKER_CONCURRENCY = 3;
export const DEFAULT_LEASE_HEARTBEAT_MS = 20000; // 20s heartbeat inside 60s lease
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30000;

/**
 * Validates background embedding worker configuration.
 *
 * @param {object} [overrides]
 * @returns {{ enabled: boolean, pollIntervalMs: number, drainDelayMs: number, reconcileIntervalMs: number, concurrency: number, leaseDurationMs: number, leaseHeartbeatMs: number, maxAttempts: number }}
 */
export function validateWorkerConfig(overrides = {}) {
  const enabled =
    overrides.enabled !== undefined ? overrides.enabled : config.embeddingWorkerEnabled;
  if (typeof enabled !== 'boolean') {
    throw new Error(
      `Invalid EMBEDDING_WORKER_ENABLED value "${String(enabled)}": must be "true" or "false".`
    );
  }

  const pollIntervalMs =
    overrides.pollIntervalMs !== undefined
      ? overrides.pollIntervalMs
      : config.embeddingWorkerPollMs;
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 100) {
    throw new Error(
      `Invalid EMBEDDING_WORKER_POLL_MS value "${String(pollIntervalMs)}": must be an integer >= 100.`
    );
  }

  const drainDelayMs =
    overrides.drainDelayMs !== undefined ? overrides.drainDelayMs : DEFAULT_WORKER_DRAIN_DELAY_MS;
  if (!Number.isInteger(drainDelayMs) || drainDelayMs < 0) {
    throw new Error(
      `Invalid worker drainDelayMs "${String(drainDelayMs)}": must be a non-negative integer.`
    );
  }

  const reconcileIntervalMs =
    overrides.reconcileIntervalMs !== undefined
      ? overrides.reconcileIntervalMs
      : config.embeddingWorkerReconcileMs;
  if (!Number.isInteger(reconcileIntervalMs) || reconcileIntervalMs < 1000) {
    throw new Error(
      `Invalid EMBEDDING_WORKER_RECONCILE_MS value "${String(reconcileIntervalMs)}": must be an integer >= 1000.`
    );
  }

  const concurrency =
    overrides.concurrency !== undefined
      ? overrides.concurrency
      : config.embeddingWorkerConcurrency;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_WORKER_CONCURRENCY) {
    throw new Error(
      `Invalid EMBEDDING_WORKER_CONCURRENCY value "${String(concurrency)}": must be an integer between 1 and ${MAX_WORKER_CONCURRENCY}.`
    );
  }

  const leaseDurationMs =
    overrides.leaseDurationMs !== undefined ? overrides.leaseDurationMs : DEFAULT_LEASE_DURATION_MS;
  if (!Number.isInteger(leaseDurationMs) || leaseDurationMs < 1000) {
    throw new Error(
      `Invalid leaseDurationMs "${String(leaseDurationMs)}": must be an integer >= 1000.`
    );
  }

  const leaseHeartbeatMs =
    overrides.leaseHeartbeatMs !== undefined
      ? overrides.leaseHeartbeatMs
      : DEFAULT_LEASE_HEARTBEAT_MS;
  if (
    !Number.isInteger(leaseHeartbeatMs) ||
    leaseHeartbeatMs < 50 ||
    leaseHeartbeatMs >= leaseDurationMs
  ) {
    throw new Error(
      `Invalid leaseHeartbeatMs "${String(leaseHeartbeatMs)}": must be an integer >= 50 and < leaseDurationMs (${leaseDurationMs}).`
    );
  }

  const maxAttempts =
    overrides.maxAttempts !== undefined ? overrides.maxAttempts : DEFAULT_MAX_ATTEMPTS;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error(`Invalid maxAttempts "${String(maxAttempts)}": must be an integer >= 1.`);
  }

  return {
    enabled,
    pollIntervalMs,
    drainDelayMs,
    reconcileIntervalMs,
    concurrency,
    leaseDurationMs,
    leaseHeartbeatMs,
    maxAttempts,
  };
}

/**
 * Creates a controllable background embedding worker with dependency injection support.
 *
 * @param {object} [options]
 * @returns {{ start: Function, stop: Function, runOnce: Function, runReconciliation: Function, getStatus: Function }}
 */
export function createEmbeddingWorker(options = {}) {
  const cfg = validateWorkerConfig(options);

  const deps = {
    PaperModel: options.PaperModel || Paper,
    PaperEmbeddingModel: options.PaperEmbeddingModel || PaperEmbedding,
    claimNextJob: options.claimNextJob || claimNextEmbeddingJob,
    renewLease: options.renewLease || renewJobLease,
    completeJob: options.completeJob || completeEmbeddingJob,
    failJob: options.failJob || handleEmbeddingJobFailure,
    releaseOnShutdown: options.releaseOnShutdown || releaseClaimedJobOnShutdown,
    enqueuePaper: options.enqueuePaper || enqueuePaperEmbedding,
    reconcileState: options.reconcileState || reconcileEmbeddingState,
    cleanupOrphans: options.cleanupOrphans || cleanupOrphanedEmbeddings,
    embedPaper: options.embedPaper || embedDocument,
    prepareContent: options.prepareContent || preparePaperEmbeddingContent,
    logger: options.logger || {
      info: console.log,
      warn: console.warn,
      error: console.error,
    },
  };

  let running = false;
  let isStopping = false;
  let isTickRunning = false;
  let isReconciling = false;
  let activeJobsCount = 0;

  let pollTimer = null;
  let reconcileTimer = null;
  let activeTickPromise = null;
  let activeReconcilePromise = null;

  const stats = {
    processedCount: 0,
    completedCount: 0,
    failedCount: 0,
    staleSkippedCount: 0,
    orphanedCount: 0,
    leaseLostCount: 0,
    shutdownReleasedCount: 0,
    reconcileRuns: 0,
    lastPollAt: null,
    lastReconcileAt: null,
    lastError: null,
  };

  function logEvent(level, event, meta = {}) {
    const safeMeta = { ...meta };
    if (typeof safeMeta.error === 'string') {
      safeMeta.error = sanitizeErrorMessage(safeMeta.error, config.geminiApiKey);
    }
    const line = `[EmbeddingWorker] ${event} ${JSON.stringify(safeMeta)}`;
    const logFn = deps.logger?.[level] || console.log;
    logFn(line);
  }

  async function processSingleJob(job) {
    const startedAt = Date.now();
    activeJobsCount++;
    stats.processedCount++;

    let heartbeatTimer = null;
    let leaseLost = false;

    const clearHeartbeat = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    try {
      // 1. Shutdown before Gemini invocation: atomically release claimed job back to pending
      if (isStopping) {
        await deps.releaseOnShutdown(job._id, job.lockToken);
        stats.shutdownReleasedCount++;
        logEvent('info', 'job_shutdown_released', {
          jobId: String(job._id),
          paperId: String(job.paper),
          ownerId: String(job.owner),
          durationMs: Date.now() - startedAt,
        });
        return { processed: true, outcome: 'shutdown_released' };
      }

      // 2. Load and verify owned Paper
      const paper = await deps.PaperModel.findOne({ _id: job.paper, owner: job.owner });
      if (!paper) {
        await deps.PaperEmbeddingModel.deleteOne({ _id: job._id, lockToken: job.lockToken });
        stats.orphanedCount++;
        logEvent('info', 'job_orphaned', {
          jobId: String(job._id),
          paperId: String(job.paper),
          ownerId: String(job.owner),
          durationMs: Date.now() - startedAt,
        });
        return { processed: true, outcome: 'orphaned' };
      }

      // 3. Recompute and verify canonical content hash before calling Gemini
      const current = deps.prepareContent(paper, TEMPLATE_VERSION);
      if (
        current.contentHash !== job.contentHash ||
        current.contentVersion !== job.contentVersion
      ) {
        await deps.enqueuePaper(paper);
        stats.staleSkippedCount++;
        logEvent('info', 'job_stale_skipped', {
          jobId: String(job._id),
          paperId: String(job.paper),
          ownerId: String(job.owner),
          durationMs: Date.now() - startedAt,
        });
        return { processed: true, outcome: 'stale_skipped' };
      }

      // 4. Re-check shutdown immediately prior to outbound Gemini call
      if (isStopping) {
        await deps.releaseOnShutdown(job._id, job.lockToken);
        stats.shutdownReleasedCount++;
        logEvent('info', 'job_shutdown_released', {
          jobId: String(job._id),
          paperId: String(job.paper),
          ownerId: String(job.owner),
          durationMs: Date.now() - startedAt,
        });
        return { processed: true, outcome: 'shutdown_released' };
      }

      // 5. Start 20s heartbeat lease renewal
      heartbeatTimer = setInterval(async () => {
        try {
          const renewed = await deps.renewLease(job._id, job.lockToken, cfg.leaseDurationMs);
          if (!renewed) {
            leaseLost = true;
            clearHeartbeat();
            logEvent('warn', 'job_lease_lost', {
              jobId: String(job._id),
              paperId: String(job.paper),
              reason: 'renew_returned_false',
            });
          }
        } catch (err) {
          leaseLost = true;
          clearHeartbeat();
          logEvent('warn', 'job_lease_lost', {
            jobId: String(job._id),
            paperId: String(job.paper),
            error: err?.message || 'Lease renewal error',
          });
        }
      }, cfg.leaseHeartbeatMs);
      if (typeof heartbeatTimer.unref === 'function') {
        heartbeatTimer.unref();
      }

      // 6. Generate embedding via Gemini client
      const embeddingResult = await deps.embedPaper(paper);
      clearHeartbeat();

      // 7. If lease was lost during the API call, discard without modifying reclaimed job
      if (leaseLost) {
        stats.leaseLostCount++;
        return { processed: true, outcome: 'lease_lost' };
      }

      // 8. Complete job atomically
      const completed = await deps.completeJob(
        job._id,
        job.lockToken,
        job.contentHash,
        embeddingResult.vector
      );

      if (completed) {
        stats.completedCount++;
        logEvent('info', 'job_completed', {
          jobId: String(job._id),
          paperId: String(job.paper),
          ownerId: String(job.owner),
          attemptCount: job.attemptCount,
          durationMs: Date.now() - startedAt,
        });
        return { processed: true, outcome: 'completed' };
      }

      stats.staleSkippedCount++;
      logEvent('warn', 'job_completion_rejected', {
        jobId: String(job._id),
        paperId: String(job.paper),
        durationMs: Date.now() - startedAt,
      });
      return { processed: true, outcome: 'stale_skipped' };
    } catch (err) {
      clearHeartbeat();

      if (leaseLost) {
        stats.leaseLostCount++;
        return { processed: true, outcome: 'lease_lost' };
      }

      const sanitized = sanitizeErrorMessage(
        err?.message || 'Embedding processing failed',
        config.geminiApiKey
      );
      stats.lastError = sanitized;

      try {
        const failOutcome = await deps.failJob(job._id, job.lockToken, err, {
          maxAttempts: cfg.maxAttempts,
        });
        if (failOutcome?.status === 'failed') {
          stats.failedCount++;
        }
        logEvent('warn', 'job_failed', {
          jobId: String(job._id),
          paperId: String(job.paper),
          ownerId: String(job.owner),
          code: err?.code || 'EMBEDDING_ERROR',
          nextStatus: failOutcome?.status || null,
          attemptCount: job.attemptCount,
          durationMs: Date.now() - startedAt,
          error: sanitized,
        });
      } catch (failHandlerErr) {
        logEvent('error', 'job_failure_handler_error', {
          jobId: String(job._id),
          error: failHandlerErr?.message || 'Failure handler error',
        });
      }

      return { processed: true, outcome: 'failed' };
    } finally {
      clearHeartbeat();
      activeJobsCount--;
    }
  }

  /**
   * Executes a single non-overlapping worker poll tick.
   *
   * @returns {Promise<{ processed: boolean, skippedOverlap?: boolean, outcome?: string, processedCount?: number }>}
   */
  async function runOnce() {
    if (isTickRunning) {
      return { processed: false, skippedOverlap: true };
    }

    isTickRunning = true;
    const tickPromise = (async () => {
      stats.lastPollAt = new Date();
      let tickProcessed = 0;
      let lastOutcome = 'idle';

      const jobPromises = [];
      for (let i = 0; i < cfg.concurrency; i++) {
        if (isStopping) break;
        const job = await deps.claimNextJob({
          leaseDurationMs: cfg.leaseDurationMs,
          maxAttempts: cfg.maxAttempts,
        });
        if (!job) break;
        tickProcessed++;
        jobPromises.push(
          processSingleJob(job).then((res) => {
            lastOutcome = res.outcome;
            return res;
          })
        );
      }

      if (jobPromises.length > 0) {
        await Promise.all(jobPromises);
        return { processed: true, processedCount: tickProcessed, outcome: lastOutcome };
      }

      return { processed: false, processedCount: 0, outcome: 'idle' };
    })();

    activeTickPromise = tickPromise;
    try {
      return await tickPromise;
    } finally {
      isTickRunning = false;
      activeTickPromise = null;
    }
  }

  /**
   * Executes reconciliation and orphan cleanup without overlapping runs or crashing the worker.
   *
   * @param {{ recoverConfigErrors?: boolean }} [reconcileOptions]
   * @returns {Promise<{ skipped?: boolean, reconciliation?: object, cleanup?: object, error?: string }>}
   */
  async function runReconciliation(reconcileOptions = {}) {
    if (isReconciling) {
      return { skipped: true };
    }

    isReconciling = true;
    const recPromise = (async () => {
      try {
        const reconciliation = await deps.reconcileState({
          recoverConfigErrors: reconcileOptions.recoverConfigErrors === true,
        });
        const cleanup = await deps.cleanupOrphans();
        stats.reconcileRuns++;
        stats.lastReconcileAt = new Date();
        logEvent('info', 'reconciliation_complete', {
          ...reconciliation,
          ...cleanup,
        });
        return { skipped: false, reconciliation, cleanup };
      } catch (err) {
        const sanitized = sanitizeErrorMessage(
          err?.message || 'Reconciliation failed',
          config.geminiApiKey
        );
        stats.lastError = sanitized;
        logEvent('error', 'reconciliation_error', { error: sanitized });
        return { skipped: false, error: sanitized };
      }
    })();

    activeReconcilePromise = recPromise;
    try {
      return await recPromise;
    } finally {
      isReconciling = false;
      activeReconcilePromise = null;
    }
  }

  function scheduleNextPoll(delayMs) {
    if (!running || isStopping) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (!running || isStopping) return;
      let nextDelay = cfg.pollIntervalMs;
      try {
        const res = await runOnce();
        if (res.processed && !isStopping) {
          nextDelay = cfg.drainDelayMs;
        }
      } catch (err) {
        const sanitized = sanitizeErrorMessage(
          err?.message || 'Worker poll error',
          config.geminiApiKey
        );
        stats.lastError = sanitized;
        logEvent('error', 'poll_error', { error: sanitized });
      }
      scheduleNextPoll(nextDelay);
    }, delayMs);

    if (typeof pollTimer.unref === 'function') {
      pollTimer.unref();
    }
  }

  function scheduleNextReconcile() {
    if (!running || isStopping) return;
    reconcileTimer = setTimeout(async () => {
      reconcileTimer = null;
      if (!running || isStopping) return;
      await runReconciliation({ recoverConfigErrors: false });
      scheduleNextReconcile();
    }, cfg.reconcileIntervalMs);

    if (typeof reconcileTimer.unref === 'function') {
      reconcileTimer.unref();
    }
  }

  /**
   * Starts the background embedding worker (idempotent).
   *
   * @returns {Promise<{ started: boolean }>}
   */
  async function start() {
    if (running) {
      return { started: false };
    }
    running = true;
    isStopping = false;

    logEvent('info', 'worker_started', {
      pollIntervalMs: cfg.pollIntervalMs,
      reconcileIntervalMs: cfg.reconcileIntervalMs,
      concurrency: cfg.concurrency,
      leaseDurationMs: cfg.leaseDurationMs,
      leaseHeartbeatMs: cfg.leaseHeartbeatMs,
    });

    await runReconciliation({ recoverConfigErrors: true });

    if (!isStopping && running) {
      scheduleNextReconcile();
      scheduleNextPoll(0);
    }

    return { started: true };
  }

  /**
   * Gracefully stops polling and waits for in-flight work up to timeoutMs.
   * Never disconnects MongoDB.
   *
   * @param {{ timeoutMs?: number }} [stopOptions]
   * @returns {Promise<{ stopped: boolean, timedOut: boolean, activeCount: number }>}
   */
  async function stop(stopOptions = {}) {
    const timeoutMs = stopOptions.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
    isStopping = true;

    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (reconcileTimer) {
      clearTimeout(reconcileTimer);
      reconcileTimer = null;
    }

    const pendingPromises = [activeTickPromise, activeReconcilePromise].filter(Boolean);
    if (pendingPromises.length === 0) {
      running = false;
      logEvent('info', 'worker_stopped', { timedOut: false, activeCount: 0 });
      return { stopped: true, timedOut: false, activeCount: 0 };
    }

    let timeoutHandle = null;
    let timedOut = false;

    const allDone = Promise.allSettled(pendingPromises).then(() => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    });

    const timeoutPromise = new Promise((resolve) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        resolve();
      }, timeoutMs);
      if (typeof timeoutHandle.unref === 'function') {
        timeoutHandle.unref();
      }
    });

    await Promise.race([allDone, timeoutPromise]);

    if (timedOut && (isTickRunning || isReconciling || activeJobsCount > 0)) {
      const remaining = activeJobsCount + (isReconciling ? 1 : 0);
      logEvent('error', 'worker_stop_timeout', {
        timedOut: true,
        activeCount: remaining,
        timeoutMs,
      });
      return { stopped: false, timedOut: true, activeCount: remaining };
    }

    running = false;
    logEvent('info', 'worker_stopped', { timedOut: false, activeCount: 0 });
    return { stopped: true, timedOut: false, activeCount: 0 };
  }

  function getStatus() {
    return {
      running,
      isStopping,
      isTickRunning,
      isReconciling,
      activeCount: activeJobsCount,
      config: { ...cfg },
      ...stats,
    };
  }

  return {
    start,
    stop,
    runOnce,
    runReconciliation,
    getStatus,
  };
}
