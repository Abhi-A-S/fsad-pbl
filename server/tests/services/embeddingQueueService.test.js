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
  renewJobLease,
  completeEmbeddingJob,
  handleEmbeddingJobFailure,
  reconcileEmbeddingState,
  cleanupOrphanedEmbeddings,
} from '../../src/services/embeddingQueueService.js';

const TEST_DB_PATH = '/tmp/rf-embedding-queue-test-db';
const TEST_PORT = 27029;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_embedding_queue_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_embedding_queue_test';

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
      throw new Error('Unable to establish MongoDB connection for embeddingQueueService test suite.');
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

describe('Embedding Queue Service Integration Tests', () => {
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

  describe('enqueuePaperEmbedding', () => {
    it('enqueues idempotently and handles concurrent duplicate-key races', async () => {
      const paper = await Paper.create({
        title: 'Attention Mechanisms',
        authors: ['Alice Researcher'],
        owner: userA,
      });

      const results = await Promise.all([
        enqueuePaperEmbedding(paper),
        enqueuePaperEmbedding(paper),
        enqueuePaperEmbedding(paper),
      ]);

      const docs = await PaperEmbedding.find({ owner: userA, paper: paper._id });
      assert.strictEqual(docs.length, 1);
      assert.strictEqual(docs[0].status, 'pending');
      assert.strictEqual(docs[0].attemptCount, 0);
      assert.ok(results.some((r) => r.action === 'enqueued' || r.action === 'noop'));

      // Repeat call is a strict noop
      const repeat = await enqueuePaperEmbedding(paper);
      assert.strictEqual(repeat.action, 'noop');
    });

    it('invalidates mid-flight processing job and clears vector when paper content changes', async () => {
      const paper = await Paper.create({
        title: 'Original Title',
        authors: ['Alice'],
        owner: userA,
      });
      await enqueuePaperEmbedding(paper);
      const claimed = await claimNextEmbeddingJob();
      assert.strictEqual(claimed.status, 'processing');

      // Update paper content mid-flight
      paper.title = 'Updated Title';
      await paper.save();
      const res = await enqueuePaperEmbedding(paper);
      assert.strictEqual(res.action, 'invalidated');

      const reloaded = await PaperEmbedding.findById(claimed._id);
      assert.strictEqual(reloaded.status, 'pending');
      assert.strictEqual(reloaded.lockToken, null);
      assert.strictEqual(reloaded.lockedUntil, null);
      assert.strictEqual(reloaded.attemptCount, 0);
      assert.strictEqual(reloaded.contentHash, res.contentHash);

      // Old worker cannot complete with stale lockToken or stale hash
      const completed = await completeEmbeddingJob(
        claimed._id,
        claimed.lockToken,
        claimed.contentHash,
        makeUnitVector()
      );
      assert.strictEqual(completed, false);
    });
  });

  describe('claimNextEmbeddingJob & renewJobLease', () => {
    it('claims distinct jobs concurrently without duplicate execution and preserves owner isolation', async () => {
      const paper1 = await Paper.create({ title: 'Paper One', authors: ['A'], owner: userA });
      const paper2 = await Paper.create({ title: 'Paper Two', authors: ['B'], owner: userB });

      await enqueuePaperEmbedding(paper1);
      await enqueuePaperEmbedding(paper2);

      const [job1, job2, job3] = await Promise.all([
        claimNextEmbeddingJob(),
        claimNextEmbeddingJob(),
        claimNextEmbeddingJob(),
      ]);

      const claimed = [job1, job2, job3].filter(Boolean);
      assert.strictEqual(claimed.length, 2);
      assert.notStrictEqual(claimed[0]._id.toString(), claimed[1]._id.toString());
      assert.notStrictEqual(claimed[0].lockToken, claimed[1].lockToken);
      // Initial pending claim does not increment attemptCount
      assert.strictEqual(claimed[0].attemptCount, 0);
      assert.strictEqual(claimed[1].attemptCount, 0);
    });

    it('reclaims expired processing jobs with fresh lockToken, increments attemptCount, and rejects stale worker', async () => {
      const paper = await Paper.create({ title: 'Crash Recovery', authors: ['A'], owner: userA });
      const t0 = new Date('2026-11-29T10:00:00Z');
      await enqueuePaperEmbedding(paper, { now: t0 });

      const workerA = await claimNextEmbeddingJob({ now: t0, leaseDurationMs: 60000 });
      assert.ok(workerA);
      assert.strictEqual(workerA.attemptCount, 0);

      // Lease renewal succeeds while active
      const renewed = await renewJobLease(workerA._id, workerA.lockToken, 60000, {
        now: new Date('2026-11-29T10:00:30Z'),
      });
      assert.strictEqual(renewed, true);

      // After renewed lease expires (10:01:35), Worker B reclaims
      const tExpired = new Date('2026-11-29T10:01:35Z');
      const workerB = await claimNextEmbeddingJob({ now: tExpired, leaseDurationMs: 60000 });
      assert.ok(workerB);
      assert.strictEqual(workerB._id.toString(), workerA._id.toString());
      assert.notStrictEqual(workerB.lockToken, workerA.lockToken);
      assert.strictEqual(workerB.attemptCount, 1);

      // Worker A's stale renewal and completion are rejected
      assert.strictEqual(
        await renewJobLease(workerA._id, workerA.lockToken, 60000, { now: tExpired }),
        false
      );
      assert.strictEqual(
        await completeEmbeddingJob(
          workerA._id,
          workerA.lockToken,
          workerA.contentHash,
          makeUnitVector(),
          { now: tExpired }
        ),
        false
      );
    });

    it('exhausted-crash sweep fails expired processing jobs at maxAttempts without failing renewed leases', async () => {
      const pExhausted = await Paper.create({ title: 'Exhausted', authors: ['A'], owner: userA });
      const pRenewed = await Paper.create({ title: 'Renewed', authors: ['A'], owner: userA });

      const t0 = new Date('2026-11-29T10:00:00Z');
      const tLater = new Date('2026-11-29T10:02:00Z');

      await PaperEmbedding.create({
        owner: userA,
        paper: pExhausted._id,
        contentVersion: 'v1',
        contentHash: preparePaperEmbeddingContent(pExhausted).contentHash,
        status: 'processing',
        attemptCount: 5,
        lockToken: 'expired-token',
        lockedAt: t0,
        lockedUntil: new Date('2026-11-29T10:01:00Z'),
      });

      await PaperEmbedding.create({
        owner: userA,
        paper: pRenewed._id,
        contentVersion: 'v1',
        contentHash: preparePaperEmbeddingContent(pRenewed).contentHash,
        status: 'processing',
        attemptCount: 5,
        lockToken: 'active-token',
        lockedAt: t0,
        lockedUntil: new Date('2026-11-29T10:05:00Z'),
      });

      const claimed = await claimNextEmbeddingJob({ now: tLater, maxAttempts: 5 });
      assert.strictEqual(claimed, null);

      const exhaustedDoc = await PaperEmbedding.findOne({ paper: pExhausted._id });
      assert.strictEqual(exhaustedDoc.status, 'failed');
      assert.strictEqual(exhaustedDoc.lockToken, null);

      const renewedDoc = await PaperEmbedding.findOne({ paper: pRenewed._id });
      assert.strictEqual(renewedDoc.status, 'processing');
      assert.strictEqual(renewedDoc.lockToken, 'active-token');
    });
  });

  describe('completeEmbeddingJob', () => {
    it('completes job with matching hash and valid unit vector, and rejects mismatching hash or deleted paper', async () => {
      const paper = await Paper.create({ title: 'Complete Me', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);
      const job = await claimNextEmbeddingJob();

      // Mismatching hash rejected
      const wrongHashRes = await completeEmbeddingJob(
        job._id,
        job.lockToken,
        'f'.repeat(64),
        makeUnitVector()
      );
      assert.strictEqual(wrongHashRes, false);

      // Valid completion succeeds
      const ok = await completeEmbeddingJob(job._id, job.lockToken, job.contentHash, makeUnitVector());
      assert.strictEqual(ok, true);

      const completed = await PaperEmbedding.findById(job._id);
      assert.strictEqual(completed.status, 'completed');
      assert.strictEqual(completed.lockToken, null);
      assert.strictEqual(completed.vector.length, 768);

      // Paper deleted during processing removes orphan and returns false
      const paper2 = await Paper.create({ title: 'Delete Me', authors: ['B'], owner: userB });
      await enqueuePaperEmbedding(paper2);
      const job2 = await claimNextEmbeddingJob();
      await Paper.deleteOne({ _id: paper2._id });

      const deletedRes = await completeEmbeddingJob(
        job2._id,
        job2.lockToken,
        job2.contentHash,
        makeUnitVector()
      );
      assert.strictEqual(deletedRes, false);
      assert.strictEqual(await PaperEmbedding.findById(job2._id), null);
    });
  });

  describe('handleEmbeddingJobFailure & Concurrency Races', () => {
    it('handles daily quota and CONFIG_ERROR without consuming retry budget, and enforces 5-attempt transient limit', async () => {
      const paper = await Paper.create({ title: 'Retry Policy', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(paper);

      // 1. Daily quota pause preserves attemptCount === 0
      let job = await claimNextEmbeddingJob();
      const quotaRes = await handleEmbeddingJobFailure(
        job._id,
        job.lockToken,
        new EmbeddingError('Daily limit', { statusCode: 429, code: 'DAILY_QUOTA_EXHAUSTED', isDailyQuota: true }),
        { now: new Date('2026-11-29T18:00:00Z'), jitterMs: 60000 }
      );
      assert.deepStrictEqual(quotaRes, { updated: true, status: 'pending' });
      let doc = await PaperEmbedding.findById(job._id);
      assert.strictEqual(doc.attemptCount, 0);
      assert.strictEqual(doc.lockToken, null);

      // 2. CONFIG_ERROR preserves attemptCount === 0 and stores CONFIG_ERROR: diagnostic
      await PaperEmbedding.updateOne({ _id: job._id }, { $set: { nextAttemptAt: new Date(0) } });
      job = await claimNextEmbeddingJob();
      const cfgRes = await handleEmbeddingJobFailure(
        job._id,
        job.lockToken,
        new EmbeddingError('Missing key', {
          statusCode: 503,
          code: 'CONFIG_ERROR',
          isConfigError: true,
          diagnosticCode: `${CONFIG_ERROR_DIAGNOSTIC_CODE}MISSING_API_KEY GEMINI_API_KEY missing`,
        })
      );
      assert.deepStrictEqual(cfgRes, { updated: true, status: 'pending' });
      doc = await PaperEmbedding.findById(job._id);
      assert.strictEqual(doc.attemptCount, 0);
      assert.ok(doc.lastError.startsWith(CONFIG_ERROR_DIAGNOSTIC_CODE));

      // 3. Five transient failures transition to failed
      for (let attempt = 1; attempt <= 5; attempt++) {
        await PaperEmbedding.updateOne({ _id: job._id }, { $set: { nextAttemptAt: new Date(0) } });
        job = await claimNextEmbeddingJob();
        const tRes = await handleEmbeddingJobFailure(
          job._id,
          job.lockToken,
          new EmbeddingError('Upstream 503', { statusCode: 503, code: 'UPSTREAM_ERROR', isTransient: true }),
          { jitterFactor: 0 }
        );
        doc = await PaperEmbedding.findById(job._id);
        assert.strictEqual(doc.attemptCount, attempt);
        if (attempt < 5) {
          assert.strictEqual(tRes.status, 'pending');
        } else {
          assert.strictEqual(tRes.status, 'failed');
          assert.strictEqual(doc.nextAttemptAt, null);
        }
      }
    });

    it('handles permanent errors immediately and prevents concurrent completion/failure double transition', async () => {
      const pPerm = await Paper.create({ title: 'Permanent Fail', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(pPerm);
      const jobPerm = await claimNextEmbeddingJob();
      const permRes = await handleEmbeddingJobFailure(
        jobPerm._id,
        jobPerm.lockToken,
        new EmbeddingError('Bad request', { statusCode: 400, code: 'PERMANENT_API_ERROR', isPermanent: true })
      );
      assert.deepStrictEqual(permRes, { updated: true, status: 'failed' });

      // Concurrent complete vs fail on same active job: only one wins
      const pRace = await Paper.create({ title: 'Race Condition', authors: ['A'], owner: userA });
      await enqueuePaperEmbedding(pRace);
      const jobRace = await claimNextEmbeddingJob();

      const [compWon, failRes] = await Promise.all([
        completeEmbeddingJob(jobRace._id, jobRace.lockToken, jobRace.contentHash, makeUnitVector()),
        handleEmbeddingJobFailure(
          jobRace._id,
          jobRace.lockToken,
          new EmbeddingError('Timeout', { statusCode: 504, code: 'TIMEOUT', isTransient: true })
        ),
      ]);

      assert.strictEqual(Number(compWon) + Number(failRes.updated), 1);
    });
  });

  describe('reconcileEmbeddingState', () => {
    it('discovers missing jobs, is idempotent on repeat runs, and handles concurrent reconciliation safely', async () => {
      const p1 = await Paper.create({ title: 'Missing One', authors: ['A'], owner: userA });
      const p2 = await Paper.create({ title: 'Missing Two', authors: ['B'], owner: userB });

      // Existing embedding for a different dimension should not block active 768-dim discovery
      await PaperEmbedding.create({
        owner: userA,
        paper: p1._id,
        dimensions: 1536,
        contentVersion: 'v1',
        contentHash: preparePaperEmbeddingContent(p1).contentHash,
      });

      // Concurrent reconciliation
      const [res1, res2] = await Promise.all([
        reconcileEmbeddingState(),
        reconcileEmbeddingState(),
      ]);

      assert.strictEqual(res1.missingEnqueued + res2.missingEnqueued, 2);
      assert.strictEqual(res1.missingErrors, 0);
      assert.strictEqual(res2.missingErrors, 0);

      const docs = await PaperEmbedding.find({ dimensions: 768 });
      assert.strictEqual(docs.length, 2);

      // Repeat reconciliation is a strict no-op
      const res3 = await reconcileEmbeddingState();
      assert.deepStrictEqual(res3, {
        missingCount: 0,
        missingEnqueued: 0,
        missingErrors: 0,
        staleReconciled: 0,
        configRecovered: 0,
      });
    });

    it('invalidates stale content across completed, failed, processing, and outdated records while clearing vectors and leases', async () => {
      const pComp = await Paper.create({ title: 'Old Completed', authors: ['A'], owner: userA });
      const pFail = await Paper.create({ title: 'Old Failed', authors: ['A'], owner: userA });
      const pProc = await Paper.create({ title: 'Old Processing', authors: ['A'], owner: userA });
      const pOut = await Paper.create({ title: 'Old Outdated', authors: ['A'], owner: userA });

      const staleHash = '0'.repeat(64);
      const vec = makeUnitVector();

      await PaperEmbedding.create([
        {
          owner: userA,
          paper: pComp._id,
          contentVersion: 'v1',
          contentHash: staleHash,
          status: 'completed',
          vector: vec,
        },
        {
          owner: userA,
          paper: pFail._id,
          contentVersion: 'v1',
          contentHash: staleHash,
          status: 'failed',
          attemptCount: 5,
          lastError: 'Permanent 400',
        },
        {
          owner: userA,
          paper: pProc._id,
          contentVersion: 'v1',
          contentHash: staleHash,
          status: 'processing',
          lockToken: 'active-lease-token',
          lockedAt: new Date(),
          lockedUntil: new Date(Date.now() + 60000),
        },
        {
          owner: userA,
          paper: pOut._id,
          contentVersion: 'v0',
          contentHash: preparePaperEmbeddingContent(pOut).contentHash,
          status: 'outdated',
          vector: vec,
        },
      ]);

      const res = await reconcileEmbeddingState({ ownerId: userA });
      assert.strictEqual(res.staleReconciled, 4);

      const updatedDocs = await PaperEmbedding.find({ owner: userA });
      for (const doc of updatedDocs) {
        assert.strictEqual(doc.status, 'pending');
        assert.strictEqual(doc.vector, undefined);
        assert.strictEqual(doc.lockToken, null);
        assert.strictEqual(doc.lockedAt, null);
        assert.strictEqual(doc.lockedUntil, null);
        assert.strictEqual(doc.attemptCount, 0);
        assert.strictEqual(doc.lastError, null);
        assert.strictEqual(doc.contentVersion, 'v1');
      }
    });

    it('preserves unchanged completed, failed, pending retry schedules, and valid processing leases', async () => {
      const pComp = await Paper.create({ title: 'Unchanged Completed', authors: ['A'], owner: userA });
      const pFail = await Paper.create({ title: 'Unchanged Failed', authors: ['A'], owner: userA });
      const pPend = await Paper.create({ title: 'Unchanged Pending', authors: ['A'], owner: userA });
      const pProc = await Paper.create({ title: 'Unchanged Processing', authors: ['A'], owner: userA });

      const futureRetry = new Date(Date.now() + 120000);
      const validLeaseUntil = new Date(Date.now() + 50000);

      await PaperEmbedding.create([
        {
          owner: userA,
          paper: pComp._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pComp).contentHash,
          status: 'completed',
          vector: makeUnitVector(),
        },
        {
          owner: userA,
          paper: pFail._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pFail).contentHash,
          status: 'failed',
          attemptCount: 5,
          lastError: 'Bad request',
        },
        {
          owner: userA,
          paper: pPend._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pPend).contentHash,
          status: 'pending',
          attemptCount: 2,
          nextAttemptAt: futureRetry,
          lastError: 'Transient 503',
        },
        {
          owner: userA,
          paper: pProc._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pProc).contentHash,
          status: 'processing',
          lockToken: 'valid-token-123',
          lockedAt: new Date(),
          lockedUntil: validLeaseUntil,
        },
      ]);

      const res = await reconcileEmbeddingState({ ownerId: userA, recoverConfigErrors: true });
      assert.strictEqual(res.staleReconciled, 0);
      assert.strictEqual(res.configRecovered, 0);

      assert.strictEqual((await PaperEmbedding.findOne({ paper: pComp._id })).status, 'completed');
      assert.strictEqual((await PaperEmbedding.findOne({ paper: pFail._id })).status, 'failed');

      const pendDoc = await PaperEmbedding.findOne({ paper: pPend._id });
      assert.strictEqual(pendDoc.nextAttemptAt.getTime(), futureRetry.getTime());
      assert.strictEqual(pendDoc.attemptCount, 2);

      const procDoc = await PaperEmbedding.findOne({ paper: pProc._id });
      assert.strictEqual(procDoc.lockToken, 'valid-token-123');
      assert.strictEqual(procDoc.lockedUntil.getTime(), validLeaseUntil.getTime());
    });

    it('recovers CONFIG_ERROR: pending jobs via machine-readable code without consuming retry budget', async () => {
      const pCfg = await Paper.create({ title: 'Config Paused', authors: ['A'], owner: userA });
      const pOther = await Paper.create({ title: 'Prose Only', authors: ['A'], owner: userA });

      const futureCooldown = new Date(Date.now() + 300000);
      await PaperEmbedding.create([
        {
          owner: userA,
          paper: pCfg._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pCfg).contentHash,
          status: 'pending',
          attemptCount: 0,
          nextAttemptAt: futureCooldown,
          lastError: `${CONFIG_ERROR_DIAGNOSTIC_CODE}MISSING_API_KEY GEMINI_API_KEY is not configured.`,
        },
        {
          owner: userA,
          paper: pOther._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pOther).contentHash,
          status: 'pending',
          attemptCount: 1,
          nextAttemptAt: futureCooldown,
          lastError: 'Upstream 503 configuration hiccup', // Human prose, not CONFIG_ERROR: code
        },
      ]);

      const now = new Date();
      const res = await reconcileEmbeddingState({ ownerId: userA, recoverConfigErrors: true, now });
      assert.strictEqual(res.configRecovered, 1);

      const cfgDoc = await PaperEmbedding.findOne({ paper: pCfg._id });
      assert.strictEqual(cfgDoc.nextAttemptAt.getTime(), now.getTime());
      assert.strictEqual(cfgDoc.attemptCount, 0);

      const otherDoc = await PaperEmbedding.findOne({ paper: pOther._id });
      assert.strictEqual(otherDoc.nextAttemptAt.getTime(), futureCooldown.getTime());
    });

    it('protects against concurrent updates via CAS on contentHash and contentVersion', async () => {
      const paper = await Paper.create({ title: 'V1 Title', authors: ['A'], owner: userA });
      const v1Hash = preparePaperEmbeddingContent(paper).contentHash;
      await PaperEmbedding.create({
        owner: userA,
        paper: paper._id,
        contentVersion: 'v1',
        contentHash: v1Hash,
        status: 'completed',
        vector: makeUnitVector(),
      });

      // Paper is updated to V2
      paper.title = 'V2 Title';
      await paper.save();
      const v2Hash = preparePaperEmbeddingContent(paper).contentHash;

      // Simulate a concurrent worker updating to an even newer V3 hash before reconcile writes
      let hooked = false;
      const v3Hash = 'f'.repeat(64);
      const res = await reconcileEmbeddingState({
        ownerId: userA,
        onBeforeStaleReset: async (item) => {
          if (!hooked && item.paper.toString() === paper._id.toString()) {
            hooked = true;
            await PaperEmbedding.updateOne(
              { _id: item._id },
              { $set: { contentHash: v3Hash, status: 'processing', lockToken: 'newer-lease' } }
            );
          }
        },
      });

      assert.strictEqual(hooked, true);
      assert.strictEqual(res.staleReconciled, 0);
      const finalDoc = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(finalDoc.contentHash, v3Hash);
      assert.strictEqual(finalDoc.status, 'processing');
      assert.strictEqual(finalDoc.lockToken, 'newer-lease');
      assert.notStrictEqual(finalDoc.contentHash, v2Hash);
    });
  });

  describe('cleanupOrphanedEmbeddings', () => {
    it('deletes only orphans belonging to the specified owner and handles repeated cleanup idempotently', async () => {
      const validPaperA = await Paper.create({ title: 'Valid A', authors: ['A'], owner: userA });
      const deletedIdA1 = new mongoose.Types.ObjectId();
      const deletedIdA2 = new mongoose.Types.ObjectId();
      const deletedIdB = new mongoose.Types.ObjectId();

      await PaperEmbedding.create([
        {
          owner: userA,
          paper: validPaperA._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(validPaperA).contentHash,
        },
        {
          owner: userA,
          paper: deletedIdA1,
          contentVersion: 'v1',
          contentHash: 'a'.repeat(64),
        },
        {
          owner: userA,
          paper: deletedIdA2,
          contentVersion: 'v1',
          contentHash: 'b'.repeat(64),
        },
        {
          owner: userB,
          paper: deletedIdB,
          contentVersion: 'v1',
          contentHash: 'c'.repeat(64),
        },
      ]);

      // Owner-scoped cleanup for userA leaves userB's orphan and userA's valid paper intact
      const resA = await cleanupOrphanedEmbeddings(userA);
      assert.deepStrictEqual(resA, { orphanedCount: 2, deletedCount: 2 });

      assert.ok(await PaperEmbedding.findOne({ owner: userA, paper: validPaperA._id }));
      assert.ok(await PaperEmbedding.findOne({ owner: userB, paper: deletedIdB }));
      assert.strictEqual(await PaperEmbedding.countDocuments({ owner: userA }), 1);

      // Simulate partial completion: recreate 1 orphan for userA and clean up twice
      await PaperEmbedding.create({
        owner: userA,
        paper: deletedIdA1,
        contentVersion: 'v1',
        contentHash: 'a'.repeat(64),
      });
      const resPartial = await cleanupOrphanedEmbeddings(userA);
      assert.deepStrictEqual(resPartial, { orphanedCount: 1, deletedCount: 1 });

      const resIdempotent = await cleanupOrphanedEmbeddings(userA);
      assert.deepStrictEqual(resIdempotent, { orphanedCount: 0, deletedCount: 0 });
      assert.ok(await PaperEmbedding.findOne({ owner: userB, paper: deletedIdB }));
    });
  });
});
