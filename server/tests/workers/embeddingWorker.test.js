import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import { Paper } from '../../src/models/Paper.js';
import { PaperEmbedding } from '../../src/models/PaperEmbedding.js';
import {
  EmbeddingError,
  CONFIG_ERROR_DIAGNOSTIC_CODE,
  normalizeVector,
  preparePaperEmbeddingContent,
} from '../../src/services/embeddingService.js';
import {
  enqueuePaperEmbedding,
  claimNextEmbeddingJob,
  releaseClaimedJobOnShutdown,
} from '../../src/services/embeddingQueueService.js';
import {
  createEmbeddingWorker,
  validateWorkerConfig,
} from '../../src/workers/embeddingWorker.js';

const TEST_DB_PATH = '/tmp/rf-embedding-worker-test-db';
const TEST_PORT = 27031;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_embedding_worker_test`;
const DEFAULT_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_embedding_worker_test';

let mongodProcess = null;

async function setupDatabaseConnection() {
  try {
    await mongoose.connect(DEFAULT_URI, { serverSelectionTimeoutMS: 1000 });
  } catch {
    try {
      rmSync(TEST_DB_PATH, { recursive: true, force: true });
    } catch {}
    mkdirSync(TEST_DB_PATH, { recursive: true });

    mongodProcess = spawn('/usr/bin/mongod', [
      '--dbpath', TEST_DB_PATH,
      '--port', String(TEST_PORT),
      '--bind_ip', '127.0.0.1',
      '--nounixsocket',
    ]);

    let connected = false;
    for (let i = 0; i < 30; i++) {
      try {
        await mongoose.connect(FALLBACK_URI, { serverSelectionTimeoutMS: 500 });
        connected = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (!connected) {
      throw new Error('Unable to establish MongoDB connection for embeddingWorker test suite.');
    }
  }
}

async function teardownDatabaseConnection() {
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  } catch {}

  await stopMongodProcess(mongodProcess);
  mongodProcess = null;

  try {
    rmSync(TEST_DB_PATH, { recursive: true, force: true });
  } catch {}
}

function makeUnitVector(dimensions = 768) {
  const raw = new Array(dimensions).fill(0);
  raw[0] = 3;
  raw[1] = 4;
  return normalizeVector(raw, dimensions);
}

function createSilentLogger(captured = []) {
  return {
    info: (msg) => captured.push({ level: 'info', msg }),
    warn: (msg) => captured.push({ level: 'warn', msg }),
    error: (msg) => captured.push({ level: 'error', msg }),
  };
}

describe('Background Embedding Worker Tests', () => {
  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  before(async () => {
    await setupDatabaseConnection();
    await Paper.syncIndexes();
    await PaperEmbedding.syncIndexes();
  });

  after(async () => {
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await Paper.deleteMany({});
    await PaperEmbedding.deleteMany({});
  });

  describe('Configuration Validation', () => {
    it('rejects invalid worker configuration values clearly', () => {
      assert.throws(() => validateWorkerConfig({ enabled: 'invalid' }), /EMBEDDING_WORKER_ENABLED/);
      assert.throws(() => validateWorkerConfig({ pollIntervalMs: 50 }), /EMBEDDING_WORKER_POLL_MS/);
      assert.throws(() => validateWorkerConfig({ reconcileIntervalMs: 500 }), /EMBEDDING_WORKER_RECONCILE_MS/);
      assert.throws(() => validateWorkerConfig({ concurrency: 0 }), /EMBEDDING_WORKER_CONCURRENCY/);
      assert.throws(() => validateWorkerConfig({ concurrency: 4 }), /EMBEDDING_WORKER_CONCURRENCY/);
      assert.throws(
        () => validateWorkerConfig({ leaseDurationMs: 1000, leaseHeartbeatMs: 1000 }),
        /leaseHeartbeatMs/
      );
    });
  });

  describe('Job Processing & Failure Routing', () => {
    it('processes a pending job end-to-end with mocked Gemini client and sanitized logs', async () => {
      const paper = await Paper.create({
        title: 'Worker Success Paper',
        authors: ['Ada Lovelace'],
        abstract: 'Sensitive abstract content that should not appear in logs.',
        owner: userA,
      });
      await enqueuePaperEmbedding(paper);

      const logs = [];
      const worker = createEmbeddingWorker({
        enabled: true,
        embedPaper: async () => ({ vector: makeUnitVector() }),
        logger: createSilentLogger(logs),
      });

      const res = await worker.runOnce();
      assert.strictEqual(res.processed, true);
      assert.strictEqual(res.outcome, 'completed');

      const emb = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(emb.status, 'completed');
      assert.strictEqual(emb.vector.length, 768);
      assert.strictEqual(emb.lockToken, null);

      const status = worker.getStatus();
      assert.strictEqual(status.completedCount, 1);
      assert.strictEqual(status.processedCount, 1);
      assert.ok(logs.every((l) => !l.msg.includes('Sensitive abstract content')));
    });

    it('cleans up missing Paper orphans without calling Gemini', async () => {
      const missingPaperId = new mongoose.Types.ObjectId();
      await PaperEmbedding.create({
        owner: userA,
        paper: missingPaperId,
        contentVersion: 'v1',
        contentHash: 'a'.repeat(64),
      });

      let embedCalled = false;
      const worker = createEmbeddingWorker({
        enabled: true,
        embedPaper: async () => {
          embedCalled = true;
          return { vector: makeUnitVector() };
        },
        logger: createSilentLogger(),
      });

      const res = await worker.runOnce();
      assert.strictEqual(res.outcome, 'orphaned');
      assert.strictEqual(embedCalled, false);
      assert.strictEqual(await PaperEmbedding.findOne({ paper: missingPaperId }), null);
      assert.strictEqual(worker.getStatus().orphanedCount, 1);
    });

    it('skips Gemini and re-enqueues when Paper content changed before API invocation', async () => {
      const paper = await Paper.create({ title: 'V1 Title', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);

      // Update paper directly in DB without calling enqueuePaperEmbedding
      await Paper.updateOne({ _id: paper._id }, { $set: { title: 'V2 Title' } });

      let embedCalled = false;
      const worker = createEmbeddingWorker({
        enabled: true,
        embedPaper: async () => {
          embedCalled = true;
          return { vector: makeUnitVector() };
        },
        logger: createSilentLogger(),
      });

      const res = await worker.runOnce();
      assert.strictEqual(res.outcome, 'stale_skipped');
      assert.strictEqual(embedCalled, false);

      const emb = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(emb.status, 'pending');
      assert.strictEqual(emb.lockToken, null);
      assert.strictEqual(
        emb.contentHash,
        preparePaperEmbeddingContent({ ...paper.toObject(), title: 'V2 Title' }).contentHash
      );
    });

    it('routes daily quota, CONFIG_ERROR, transient, and permanent failures through handleEmbeddingJobFailure', async () => {
      const scenarios = [
        {
          title: 'Daily Quota Paper',
          error: new EmbeddingError('Quota hit', {
            statusCode: 429,
            code: 'DAILY_QUOTA_EXHAUSTED',
            isDailyQuota: true,
          }),
          expectedStatus: 'pending',
          expectedAttempts: 0,
        },
        {
          title: 'Config Error Paper',
          error: new EmbeddingError('Key missing', {
            statusCode: 503,
            code: 'CONFIG_ERROR',
            isConfigError: true,
            diagnosticCode: `${CONFIG_ERROR_DIAGNOSTIC_CODE}MISSING_API_KEY missing`,
          }),
          expectedStatus: 'pending',
          expectedAttempts: 0,
        },
        {
          title: 'Transient Error Paper',
          error: new EmbeddingError('Upstream 503', {
            statusCode: 503,
            code: 'UPSTREAM_ERROR',
            isTransient: true,
          }),
          expectedStatus: 'pending',
          expectedAttempts: 1,
        },
        {
          title: 'Permanent Error Paper',
          error: new EmbeddingError('Bad payload', {
            statusCode: 400,
            code: 'PERMANENT_API_ERROR',
            isPermanent: true,
          }),
          expectedStatus: 'failed',
          expectedAttempts: 1,
        },
      ];

      for (const s of scenarios) {
        await Paper.deleteMany({});
        await PaperEmbedding.deleteMany({});
        const paper = await Paper.create({ title: s.title, authors: ['A'], owner: userA });
        await enqueuePaperEmbedding(paper);

        const worker = createEmbeddingWorker({
          enabled: true,
          embedPaper: async () => {
            throw s.error;
          },
          logger: createSilentLogger(),
        });

        const res = await worker.runOnce();
        assert.strictEqual(res.outcome, 'failed');

        const emb = await PaperEmbedding.findOne({ paper: paper._id });
        assert.strictEqual(emb.status, s.expectedStatus);
        assert.strictEqual(emb.attemptCount, s.expectedAttempts);
        assert.strictEqual(emb.lockToken, null);
      }
    });
  });

  describe('Heartbeat Lease Renewal & Lease Loss', () => {
    it('renews job lease on heartbeat during slow API calls and clears timer reliably', async () => {
      const paper = await Paper.create({ title: 'Slow API Paper', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);

      let renewCalls = 0;
      const worker = createEmbeddingWorker({
        enabled: true,
        leaseDurationMs: 1000,
        leaseHeartbeatMs: 50,
        renewLease: async () => {
          renewCalls++;
          return true;
        },
        embedPaper: async () => {
          await new Promise((r) => setTimeout(r, 140));
          return { vector: makeUnitVector() };
        },
        logger: createSilentLogger(),
      });

      const res = await worker.runOnce();
      assert.strictEqual(res.outcome, 'completed');
      assert.ok(renewCalls >= 2, `Expected >= 2 lease renewals, got ${renewCalls}`);

      const callsAtFinish = renewCalls;
      await new Promise((r) => setTimeout(r, 80));
      assert.strictEqual(renewCalls, callsAtFinish, 'Heartbeat timer must be cleared after completion');
    });

    it('discards result and never completes or fails reclaimed job when lease renewal fails', async () => {
      const paper = await Paper.create({ title: 'Lease Lost Paper', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);

      let completeCalled = false;
      let failCalled = false;
      const worker = createEmbeddingWorker({
        enabled: true,
        leaseDurationMs: 1000,
        leaseHeartbeatMs: 50,
        renewLease: async () => false, // Simulate lease lost / reclaimed
        completeJob: async () => {
          completeCalled = true;
          return true;
        },
        failJob: async () => {
          failCalled = true;
          return { updated: true, status: 'pending' };
        },
        embedPaper: async () => {
          await new Promise((r) => setTimeout(r, 100));
          return { vector: makeUnitVector() };
        },
        logger: createSilentLogger(),
      });

      const res = await worker.runOnce();
      assert.strictEqual(res.outcome, 'lease_lost');
      assert.strictEqual(completeCalled, false);
      assert.strictEqual(failCalled, false);
      assert.strictEqual(worker.getStatus().leaseLostCount, 1);
    });
  });

  describe('Shutdown, Release & Concurrency Guards', () => {
    it('releaseClaimedJobOnShutdown returns job to pending without incrementing attemptCount and rejects stale lockToken', async () => {
      const paper = await Paper.create({ title: 'Release Test', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);
      const claimed = await claimNextEmbeddingJob();

      // Wrong lockToken must not release
      assert.strictEqual(await releaseClaimedJobOnShutdown(claimed._id, 'wrong-token'), false);

      // Matching lockToken releases cleanly without incrementing attemptCount
      assert.strictEqual(await releaseClaimedJobOnShutdown(claimed._id, claimed.lockToken), true);
      const doc = await PaperEmbedding.findById(claimed._id);
      assert.strictEqual(doc.status, 'pending');
      assert.strictEqual(doc.lockToken, null);
      assert.strictEqual(doc.lockedUntil, null);
      assert.strictEqual(doc.attemptCount, 0);
    });

    it('releases claimed job cleanly when stop() is called before Gemini invocation', async () => {
      const paper = await Paper.create({ title: 'Stop Before API', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);

      let embedCalled = false;
      let stopPromise = null;
      let workerRef = null;

      workerRef = createEmbeddingWorker({
        enabled: true,
        claimNextJob: async (opts) => {
          const job = await claimNextEmbeddingJob(opts);
          // Trigger stop immediately after claim before embedPaper runs
          stopPromise = workerRef.stop({ timeoutMs: 2000 });
          return job;
        },
        embedPaper: async () => {
          embedCalled = true;
          return { vector: makeUnitVector() };
        },
        logger: createSilentLogger(),
      });

      const res = await workerRef.runOnce();
      const stopRes = await stopPromise;

      assert.strictEqual(res.outcome, 'shutdown_released');
      assert.strictEqual(embedCalled, false);
      assert.deepStrictEqual(stopRes, { stopped: true, timedOut: false, activeCount: 0 });

      const doc = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(doc.status, 'pending');
      assert.strictEqual(doc.attemptCount, 0);
    });

    it('awaits active processing during stop() and reports timeout when work exceeds timeoutMs', async () => {
      const paper = await Paper.create({ title: 'Active Stop Paper', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);

      let releaseSlowApi = null;
      let resolveStart = null;
      const apiStarted = new Promise((r) => {
        resolveStart = r;
      });
      const worker = createEmbeddingWorker({
        enabled: true,
        embedPaper: async () => {
          resolveStart();
          await new Promise((resolveApi) => {
            releaseSlowApi = resolveApi;
          });
          return { vector: makeUnitVector() };
        },
        logger: createSilentLogger(),
      });

      const runPromise = worker.runOnce();
      await apiStarted;

      // 1. Timeout expires while work is still active
      const timedOutStop = await worker.stop({ timeoutMs: 30 });
      assert.strictEqual(timedOutStop.stopped, false);
      assert.strictEqual(timedOutStop.timedOut, true);
      assert.ok(timedOutStop.activeCount >= 1);

      // 2. Finish active work cleanly
      releaseSlowApi();
      await runPromise;
      const cleanStop = await worker.stop({ timeoutMs: 1000 });
      assert.deepStrictEqual(cleanStop, { stopped: true, timedOut: false, activeCount: 0 });
    });

    it('prevents overlapping ticks and idles when no jobs are available', async () => {
      let releaseFirst = null;
      let claimCalls = 0;

      const worker = createEmbeddingWorker({
        enabled: true,
        pollIntervalMs: 150,
        claimNextJob: async () => {
          claimCalls++;
          if (claimCalls === 1) {
            await new Promise((r) => {
              releaseFirst = r;
            });
          }
          return null;
        },
        logger: createSilentLogger(),
      });

      const firstRun = worker.runOnce();
      // Overlapping runOnce while firstRun is still executing must be skipped
      const overlapRun = await worker.runOnce();
      assert.deepStrictEqual(overlapRun, { processed: false, skippedOverlap: true });

      releaseFirst();
      const firstRes = await firstRun;
      assert.strictEqual(firstRes.processed, false);
      assert.strictEqual(claimCalls, 1);

      // Idle polling test: start() with no jobs should not hot-poll
      claimCalls = 0;
      await worker.start();
      await new Promise((r) => setTimeout(r, 80));
      await worker.stop({ timeoutMs: 1000 });
      assert.ok(claimCalls <= 2, `Expected idle polling (<= 2 claims in 80ms), got ${claimCalls}`);
    });
  });

  describe('Startup, Periodic Reconciliation & Failure Isolation', () => {
    it('runs startup/periodic reconciliation, prevents overlapping runs, and isolates reconciliation errors', async () => {
      const paper = await Paper.create({ title: 'Reconcile Paper', authors: ['A'], owner: userA });

      let reconcileCalls = 0;
      let shouldThrow = false;
      const worker = createEmbeddingWorker({
        enabled: true,
        pollIntervalMs: 500,
        reconcileIntervalMs: 1000,
        reconcileState: async (opts) => {
          reconcileCalls++;
          if (shouldThrow) {
            throw new Error('Simulated reconciliation failure');
          }
          assert.strictEqual(opts.recoverConfigErrors, true);
          await enqueuePaperEmbedding(paper);
          return { missingCount: 1, missingEnqueued: 1, staleReconciled: 0, configRecovered: 0 };
        },
        cleanupOrphans: async () => ({ orphanedCount: 0, deletedCount: 0 }),
        embedPaper: async () => ({ vector: makeUnitVector() }),
        logger: createSilentLogger(),
      });

      await worker.start();
      assert.strictEqual(reconcileCalls, 1);
      // Wait briefly for worker loop to process the paper enqueued by startup reconciliation
      await new Promise((r) => setTimeout(r, 120));
      await worker.stop({ timeoutMs: 2000 });

      const emb = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(emb.status, 'completed');

      // Reconciliation failure isolation
      shouldThrow = true;
      const errRec = await worker.runReconciliation();
      assert.ok(errRec.error.includes('Simulated reconciliation failure'));
      assert.strictEqual(worker.getStatus().isReconciling, false);
    });
  });
});
