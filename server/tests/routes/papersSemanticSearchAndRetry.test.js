import { stopMongodProcess, closeHttpServer } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { PaperEmbedding } from '../../src/models/PaperEmbedding.js';
import { generateToken } from '../../src/utils/token.js';
import { config } from '../../src/config/env.js';
import { normalizeVector, preparePaperEmbeddingContent } from '../../src/services/embeddingService.js';
import { claimNextEmbeddingJob } from '../../src/services/embeddingQueueService.js';

const TEST_DB_PATH = '/tmp/rf-semantic-search-retry-test-db';
const TEST_PORT = 27032;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_semantic_search_retry_test`;
const DEFAULT_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_semantic_search_retry_test';

let mongodProcess = null;
let serverInstance = null;
let baseUrl = '';
let userA = null;
let userB = null;
let cookieA = '';
let cookieB = '';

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
      throw new Error('Unable to establish MongoDB connection for semantic search/retry tests.');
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

function makeBasisVector(index, weight = 1, secondIndex = null, secondWeight = 0, dimensions = 768) {
  const raw = new Array(dimensions).fill(0);
  raw[index] = weight;
  if (secondIndex !== null) {
    raw[secondIndex] = secondWeight;
  }
  return normalizeVector(raw, dimensions);
}

describe('Semantic Search & Manual Retry Integration Tests', () => {
  const originalFetch = globalThis.fetch;
  const originalGeminiKey = config.geminiApiKey;

  before(async () => {
    await setupDatabaseConnection();
    await User.syncIndexes();
    await Paper.syncIndexes();
    await PaperEmbedding.syncIndexes();

    await new Promise((resolve) => {
      serverInstance = app.listen(0, '127.0.0.1', () => {
        const { port } = serverInstance.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await closeHttpServer(serverInstance);
    serverInstance = null;
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await User.deleteMany({});
    await Paper.deleteMany({});
    await PaperEmbedding.deleteMany({});
    config.geminiApiKey = 'AIzaSyFakeTestKeyForMockedGeminiOnly';

    userA = await User.create({
      email: 'alice@example.com',
      passwordHash: await User.hashPassword('Password123!'),
      displayName: 'Alice',
    });
    userB = await User.create({
      email: 'bob@example.com',
      passwordHash: await User.hashPassword('Password123!'),
      displayName: 'Bob',
    });

    cookieA = `${config.cookieName}=${generateToken({ id: userA._id.toString(), email: userA.email })}`;
    cookieB = `${config.cookieName}=${generateToken({ id: userB._id.toString(), email: userB.email })}`;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    config.geminiApiKey = originalGeminiKey;
  });

  describe('GET /api/papers/search/semantic', () => {
    it('ranks papers by numeric cosine similarity, isolates by owner, and never exposes vectors', async () => {
      const pBest = await Paper.create({ title: 'Quantum Entanglement', authors: ['A'], owner: userA._id });
      const pMid = await Paper.create({ title: 'Optical Lattices', authors: ['A'], owner: userA._id });
      const pLow = await Paper.create({ title: 'Classical Mechanics', authors: ['A'], owner: userA._id });
      const pUserB = await Paper.create({ title: 'User B Quantum', authors: ['B'], owner: userB._id });

      await PaperEmbedding.create([
        {
          owner: userA._id,
          paper: pBest._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pBest).contentHash,
          status: 'completed',
          vector: makeBasisVector(0, 1), // cos = 1.0 with [1, 0, ...]
        },
        {
          owner: userA._id,
          paper: pMid._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pMid).contentHash,
          status: 'completed',
          vector: makeBasisVector(0, 1, 1, 1), // cos = 1/sqrt(2) ≈ 0.7071
        },
        {
          owner: userA._id,
          paper: pLow._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pLow).contentHash,
          status: 'completed',
          vector: makeBasisVector(2, 1), // cos = 0
        },
        {
          owner: userB._id,
          paper: pUserB._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(pUserB).contentHash,
          status: 'completed',
          vector: makeBasisVector(0, 1),
        },
      ]);

      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(baseUrl)) {
          return originalFetch(url, init);
        }
        return new Response(
          JSON.stringify({ embedding: { values: makeBasisVector(0, 1) } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const res = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum+optics&page=1&limit=2`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();

      assert.strictEqual(body.papers.length, 2);
      assert.strictEqual(body.papers[0].id, pBest._id.toString());
      assert.strictEqual(body.papers[1].id, pMid._id.toString());
      assert.strictEqual(typeof body.papers[0].similarityScore, 'number');
      assert.ok(body.papers[0].similarityScore > body.papers[1].similarityScore);
      assert.strictEqual(body.papers[0].vector, undefined);

      assert.deepStrictEqual(body.pagination, {
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
      assert.deepStrictEqual(body.meta, {
        libraryState: 'ready',
        totalPapers: 3,
        usableEmbeddings: 3,
      });

      // Page 2 returns pLow
      const page2Res = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum+optics&page=2&limit=2`, {
        headers: { Cookie: cookieA },
      });
      const page2 = await page2Res.json();
      assert.strictEqual(page2.papers.length, 1);
      assert.strictEqual(page2.papers[0].id, pLow._id.toString());
    });

    it('distinguishes empty_library from no_usable_embeddings and excludes stale/orphaned records without calling Gemini', async () => {
      let geminiCalled = false;
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(baseUrl)) {
          return originalFetch(url, init);
        }
        geminiCalled = true;
        return new Response(JSON.stringify({ embedding: { values: makeBasisVector(0, 1) } }), { status: 200 });
      };

      // 1. Empty library
      const emptyRes = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(emptyRes.status, 200);
      const emptyBody = await emptyRes.json();
      assert.deepStrictEqual(emptyBody.papers, []);
      assert.deepStrictEqual(emptyBody.meta, {
        libraryState: 'empty_library',
        totalPapers: 0,
        usableEmbeddings: 0,
      });
      assert.strictEqual(geminiCalled, false);

      // 2. Library with stale & orphaned completed embeddings only
      const stalePaper = await Paper.create({ title: 'Updated Title', authors: ['A'], owner: userA._id });
      const deletedPaperId = new mongoose.Types.ObjectId();

      await PaperEmbedding.create([
        {
          owner: userA._id,
          paper: stalePaper._id,
          contentVersion: 'v1',
          contentHash: '0'.repeat(64), // stale hash
          status: 'completed',
          vector: makeBasisVector(0, 1),
        },
        {
          owner: userA._id,
          paper: deletedPaperId,
          contentVersion: 'v1',
          contentHash: '1'.repeat(64),
          status: 'completed',
          vector: makeBasisVector(0, 1),
        },
      ]);

      const noUsableRes = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(noUsableRes.status, 200);
      const noUsableBody = await noUsableRes.json();
      assert.deepStrictEqual(noUsableBody.papers, []);
      assert.deepStrictEqual(noUsableBody.meta, {
        libraryState: 'no_usable_embeddings',
        totalPapers: 1,
        usableEmbeddings: 0,
      });
      assert.strictEqual(geminiCalled, false);
    });

    it('validates q (min 2, max 500), page, limit, and auth', async () => {
      const unauth = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`);
      assert.strictEqual(unauth.status, 401);

      for (const badQuery of ['', '?q=', '?q=a', `?q=${'x'.repeat(501)}`, '?q=ok&page=0', '?q=ok&limit=51']) {
        const res = await fetch(`${baseUrl}/api/papers/search/semantic${badQuery}`, {
          headers: { Cookie: cookieA },
        });
        assert.strictEqual(res.status, 400, `Expected 400 for query "${badQuery}"`);
      }
    });

    it('maps Gemini config, quota, rate-limit, timeout, and upstream errors without leaking keys or internal details', async () => {
      const p = await Paper.create({ title: 'Valid Paper', authors: ['A'], owner: userA._id });
      await PaperEmbedding.create({
        owner: userA._id,
        paper: p._id,
        contentVersion: 'v1',
        contentHash: preparePaperEmbeddingContent(p).contentHash,
        status: 'completed',
        vector: makeBasisVector(0, 1),
      });

      // 1. Config error (missing API key) -> 503
      config.geminiApiKey = '';
      const cfgRes = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(cfgRes.status, 503);
      const cfgBody = await cfgRes.json();
      assert.strictEqual(cfgBody.error.code, 'EMBEDDING_CONFIG_ERROR');

      // 2. Daily quota exhaustion -> 429
      config.geminiApiKey = 'AIzaSySecretKeyNeverLeak12345';
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(baseUrl)) return originalFetch(url, init);
        return new Response(
          JSON.stringify({
            error: {
              status: 'RESOURCE_EXHAUSTED',
              message: `Daily limit exceeded for ${config.geminiApiKey}`,
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
                },
              ],
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      };
      const quotaRes = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(quotaRes.status, 429);
      const quotaBody = await quotaRes.json();
      assert.strictEqual(quotaBody.error.code, 'EMBEDDING_QUOTA_EXHAUSTED');
      assert.ok(!JSON.stringify(quotaBody).includes('AIzaSySecretKeyNeverLeak12345'));

      // 3. Timeout -> 504
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(baseUrl)) return originalFetch(url, init);
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      };
      const timeoutRes = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(timeoutRes.status, 504);

      // 4. Upstream 503 -> 502
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(baseUrl)) return originalFetch(url, init);
        return new Response(JSON.stringify({ error: { message: 'Unavailable' } }), { status: 503 });
      };
      const upstreamRes = await fetch(`${baseUrl}/api/papers/search/semantic?q=quantum`, {
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(upstreamRes.status, 502);
    });
  });

  describe('POST /api/papers/:id/embedding/retry', () => {
    it('enforces authentication, ID validation, and owner-only authorization', async () => {
      const pA = await Paper.create({ title: 'Alice Paper', authors: ['A'], owner: userA._id });

      const unauth = await fetch(`${baseUrl}/api/papers/${pA._id}/embedding/retry`, { method: 'POST' });
      assert.strictEqual(unauth.status, 401);

      const badId = await fetch(`${baseUrl}/api/papers/not-an-id/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(badId.status, 400);

      const crossUser = await fetch(`${baseUrl}/api/papers/${pA._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieB },
      });
      assert.strictEqual(crossUser.status, 404);
    });

    it('handles missing, failed, outdated, pending, processing, fresh completed, and stale completed transitions', async () => {
      const paper = await Paper.create({ title: 'Retry Lifecycle', authors: ['A'], owner: userA._id });
      const { contentHash } = preparePaperEmbeddingContent(paper);

      // 1. Missing record -> 202 enqueued
      const rMissing = await fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(rMissing.status, 202);
      assert.strictEqual((await rMissing.json()).embedding.action, 'enqueued');

      // 2. Failed record -> 202 retried & attemptCount reset
      await PaperEmbedding.updateOne(
        { paper: paper._id },
        { $set: { status: 'failed', attemptCount: 5, lastError: 'Permanent error' } }
      );
      const rFailed = await fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(rFailed.status, 202);
      assert.strictEqual((await rFailed.json()).embedding.action, 'retried');
      const afterFailed = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(afterFailed.status, 'pending');
      assert.strictEqual(afterFailed.attemptCount, 0);
      assert.strictEqual(afterFailed.lastError, null);

      // 3. Pending with future cooldown -> 202 already_pending & nextAttemptAt reset
      const future = new Date(Date.now() + 300000);
      await PaperEmbedding.updateOne(
        { paper: paper._id },
        { $set: { status: 'pending', nextAttemptAt: future, lastError: 'CONFIG_ERROR:MISSING_API_KEY' } }
      );
      const rPending = await fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(rPending.status, 202);
      assert.strictEqual((await rPending.json()).embedding.action, 'already_pending');
      const afterPending = await PaperEmbedding.findOne({ paper: paper._id });
      assert.ok(afterPending.nextAttemptAt <= new Date());
      assert.strictEqual(afterPending.lastError, null);

      // 4. Processing -> 200 already_processing without clobbering active worker lease
      const claimed = await claimNextEmbeddingJob();
      const rProc = await fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(rProc.status, 200);
      assert.strictEqual((await rProc.json()).embedding.action, 'already_processing');
      const stillProcessing = await PaperEmbedding.findById(claimed._id);
      assert.strictEqual(stillProcessing.status, 'processing');
      assert.strictEqual(stillProcessing.lockToken, claimed.lockToken);

      // 5. Fresh completed -> 200 already_completed
      await PaperEmbedding.updateOne(
        { _id: claimed._id },
        {
          $set: {
            status: 'completed',
            contentHash,
            contentVersion: 'v1',
            vector: makeBasisVector(0, 1),
            lockToken: null,
          },
        }
      );
      const rFresh = await fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(rFresh.status, 200);
      assert.strictEqual((await rFresh.json()).embedding.action, 'already_completed');

      // 6. Stale completed -> 202 requeued_stale & vector cleared
      await PaperEmbedding.updateOne(
        { _id: claimed._id },
        { $set: { contentHash: '0'.repeat(64) } }
      );
      const rStale = await fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
        method: 'POST',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(rStale.status, 202);
      assert.strictEqual((await rStale.json()).embedding.action, 'requeued_stale');
      const requeued = await PaperEmbedding.findById(claimed._id);
      assert.strictEqual(requeued.status, 'pending');
      assert.strictEqual(requeued.vector, undefined);
    });

    it('handles concurrent retry and worker claim safely without corrupting lease', async () => {
      const paper = await Paper.create({ title: 'Concurrent Retry', authors: ['A'], owner: userA });
      await PaperEmbedding.create({
        owner: userA._id,
        paper: paper._id,
        contentVersion: 'v1',
        contentHash: preparePaperEmbeddingContent(paper).contentHash,
        status: 'pending',
      });

      const [retryRes, claimed] = await Promise.all([
        fetch(`${baseUrl}/api/papers/${paper._id}/embedding/retry`, {
          method: 'POST',
          headers: { Cookie: cookieA },
        }),
        claimNextEmbeddingJob(),
      ]);

      assert.ok(retryRes.status === 200 || retryRes.status === 202);
      assert.ok(claimed);
      const finalDoc = await PaperEmbedding.findById(claimed._id);
      assert.strictEqual(finalDoc.status, 'processing');
      assert.strictEqual(finalDoc.lockToken, claimed.lockToken);
    });
  });
});
