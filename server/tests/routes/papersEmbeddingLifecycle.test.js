import { stopMongodProcess, closeHttpServer } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { Collection } from '../../src/models/Collection.js';
import { PaperEmbedding } from '../../src/models/PaperEmbedding.js';
import { generateToken } from '../../src/utils/token.js';
import { config } from '../../src/config/env.js';
import { normalizeVector, preparePaperEmbeddingContent } from '../../src/services/embeddingService.js';

const TEST_DB_PATH = '/tmp/rf-paper-embedding-lifecycle-test-db';
const TEST_PORT = 27030;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_paper_embedding_lifecycle_test`;
const DEFAULT_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_paper_embedding_lifecycle_test';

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
      throw new Error('Unable to establish MongoDB connection for lifecycle integration tests.');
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

describe('Paper Embedding Lifecycle Integration Tests', () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleWarn = console.warn;
  const originalUpdateOne = PaperEmbedding.updateOne;
  const originalDeleteMany = PaperEmbedding.deleteMany;

  before(async () => {
    await setupDatabaseConnection();
    await User.syncIndexes();
    await Paper.syncIndexes();
    await Collection.syncIndexes();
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
    await Collection.deleteMany({});
    await PaperEmbedding.deleteMany({});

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
    console.warn = originalConsoleWarn;
    PaperEmbedding.updateOne = originalUpdateOne;
    PaperEmbedding.deleteMany = originalDeleteMany;
  });

  describe('Paper Creation & Enqueue', () => {
    it('creates a pending embedding job on manual paper creation', async () => {
      const res = await fetch(`${baseUrl}/api/papers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify({
          title: 'Manual Paper',
          authors: ['Alice Researcher'],
          abstract: 'Testing manual paper creation enqueue.',
        }),
      });

      assert.strictEqual(res.status, 201);
      const { paper } = await res.json();

      const emb = await PaperEmbedding.findOne({ owner: userA._id, paper: paper.id });
      assert.ok(emb);
      assert.strictEqual(emb.status, 'pending');
      assert.strictEqual(emb.contentVersion, 'v1');
      assert.match(emb.contentHash, /^[a-f0-9]{64}$/);
    });

    it('creates a pending embedding job on DOI import lookup followed by save', async () => {
      // Mock Crossref & OpenAlex responses so no external requests occur
      globalThis.fetch = async (url, init) => {
        if (String(url).startsWith(baseUrl)) {
          return originalFetch(url, init);
        }
        if (String(url).includes('api.crossref.org')) {
          return new Response(
            JSON.stringify({
              status: 'ok',
              message: {
                DOI: '10.1038/nature12373',
                title: ['Imported Quantum Paper'],
                author: [{ given: 'Ada', family: 'Lovelace' }],
                abstract: '<jats:p>Quantum computing foundations.</jats:p>',
                'container-title': ['Nature'],
                published: { 'date-parts': [[2024, 5, 1]] },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (String(url).includes('api.openalex.org')) {
          return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
        }
        throw new Error(`Unexpected external fetch: ${url}`);
      };

      const lookupRes = await fetch(
        `${baseUrl}/api/papers/lookup?doi=${encodeURIComponent('10.1038/nature12373')}`,
        { headers: { Cookie: cookieA } }
      );
      assert.strictEqual(lookupRes.status, 200);
      const { paper: lookedUp } = await lookupRes.json();

      const saveRes = await fetch(`${baseUrl}/api/papers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify(lookedUp),
      });
      assert.strictEqual(saveRes.status, 201);
      const { paper: saved } = await saveRes.json();

      const emb = await PaperEmbedding.findOne({ owner: userA._id, paper: saved.id });
      assert.ok(emb);
      assert.strictEqual(emb.status, 'pending');
    });

    it('succeeds paper creation even when embedding enqueueing fails and sanitizes diagnostics', async () => {
      const warnings = [];
      console.warn = (...args) => warnings.push(args.join(' '));
      PaperEmbedding.updateOne = async () => {
        throw new Error('DB enqueue failed with AIzaSySecretKeyLeak123456');
      };

      const res = await fetch(`${baseUrl}/api/papers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify({
          title: 'Resilient Creation',
          authors: ['Alice'],
        }),
      });

      assert.strictEqual(res.status, 201);
      const { paper } = await res.json();
      assert.ok(await Paper.findById(paper.id));
      assert.strictEqual(warnings.length, 1);
      assert.ok(!warnings[0].includes('AIzaSySecretKeyLeak123456'));
      assert.ok(warnings[0].includes('[REDACTED]'));
    });
  });

  describe('Paper Updates & Invalidation', () => {
    it('invalidates completed/processing embeddings on relevant content changes and preserves on non-relevant updates', async () => {
      const paper = await Paper.create({
        title: 'Initial Title',
        authors: ['Alice'],
        abstract: 'Initial abstract.',
        venue: 'NeurIPS',
        owner: userA._id,
      });
      const { contentHash } = preparePaperEmbeddingContent(paper);
      const vec = makeUnitVector();

      await PaperEmbedding.create({
        owner: userA._id,
        paper: paper._id,
        contentVersion: 'v1',
        contentHash,
        status: 'completed',
        vector: vec,
      });

      // 1. Non-relevant metadata update (doi, url, publisher) must preserve completed embedding
      const nonRelevantRes = await fetch(`${baseUrl}/api/papers/${paper._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify({
          doi: '10.1234/example.1',
          url: 'https://example.com/paper',
          publisher: 'Example Press',
        }),
      });
      assert.strictEqual(nonRelevantRes.status, 200);

      const preservedEmb = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(preservedEmb.status, 'completed');
      assert.strictEqual(preservedEmb.contentHash, contentHash);
      assert.strictEqual(preservedEmb.vector.length, 768);

      // 2. Relevant content update (title) invalidates stale vector
      const relevantRes = await fetch(`${baseUrl}/api/papers/${paper._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify({
          title: 'Revised Quantum Title',
        }),
      });
      assert.strictEqual(relevantRes.status, 200);

      const invalidatedEmb = await PaperEmbedding.findOne({ paper: paper._id });
      assert.strictEqual(invalidatedEmb.status, 'pending');
      assert.strictEqual(invalidatedEmb.vector, undefined);
      assert.notStrictEqual(invalidatedEmb.contentHash, contentHash);
    });

    it('succeeds paper update even when embedding enqueue fails', async () => {
      const paper = await Paper.create({
        title: 'Before Update',
        authors: ['Alice'],
        owner: userA._id,
      });
      await PaperEmbedding.create({
        owner: userA._id,
        paper: paper._id,
        contentVersion: 'v1',
        contentHash: preparePaperEmbeddingContent(paper).contentHash,
        status: 'completed',
        vector: makeUnitVector(),
      });

      const warnings = [];
      console.warn = (...args) => warnings.push(args.join(' '));
      PaperEmbedding.updateOne = async () => {
        throw new Error('Simulated enqueue error');
      };

      const res = await fetch(`${baseUrl}/api/papers/${paper._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieA,
        },
        body: JSON.stringify({ title: 'After Update' }),
      });

      assert.strictEqual(res.status, 200);
      const updated = await Paper.findById(paper._id);
      assert.strictEqual(updated.title, 'After Update');
      assert.strictEqual(warnings.length, 1);
    });
  });

  describe('Paper Deletion & Cross-User Isolation', () => {
    it('deletes collection refs and embeddings before deleting Paper, and preserves Paper if embedding cleanup fails', async () => {
      const paperA = await Paper.create({ title: 'Paper A', authors: ['Alice'], owner: userA._id });
      const paperB = await Paper.create({ title: 'Paper B', authors: ['Bob'], owner: userB._id });

      const colA = await Collection.create({ name: 'Col A', owner: userA._id, papers: [paperA._id] });
      await PaperEmbedding.create([
        {
          owner: userA._id,
          paper: paperA._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(paperA).contentHash,
        },
        {
          owner: userB._id,
          paper: paperB._id,
          contentVersion: 'v1',
          contentHash: preparePaperEmbeddingContent(paperB).contentHash,
        },
      ]);

      // Cross-user isolation: userB cannot delete userA's paper
      const forbiddenDel = await fetch(`${baseUrl}/api/papers/${paperA._id}`, {
        method: 'DELETE',
        headers: { Cookie: cookieB },
      });
      assert.strictEqual(forbiddenDel.status, 404);
      assert.ok(await PaperEmbedding.findOne({ owner: userA._id, paper: paperA._id }));

      // Simulated embedding cleanup failure prevents Paper deletion
      PaperEmbedding.deleteMany = async () => {
        throw new Error('Embedding delete failed');
      };
      const failedDel = await fetch(`${baseUrl}/api/papers/${paperA._id}`, {
        method: 'DELETE',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(failedDel.status, 500);
      assert.ok(await Paper.findById(paperA._id));
      assert.ok(await PaperEmbedding.findOne({ owner: userA._id, paper: paperA._id }));

      // Restore deleteMany and retry: succeeds cleanly, removes collections & embeddings, leaves userB intact
      PaperEmbedding.deleteMany = originalDeleteMany;
      const retryDel = await fetch(`${baseUrl}/api/papers/${paperA._id}`, {
        method: 'DELETE',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(retryDel.status, 200);

      assert.strictEqual(await Paper.findById(paperA._id), null);
      assert.strictEqual(await PaperEmbedding.findOne({ owner: userA._id, paper: paperA._id }), null);
      const reloadedColA = await Collection.findById(colA._id);
      assert.deepStrictEqual(reloadedColA.papers, []);

      // UserB's paper and embedding remain untouched
      assert.ok(await Paper.findById(paperB._id));
      assert.ok(await PaperEmbedding.findOne({ owner: userB._id, paper: paperB._id }));

      // Repeated deletion is safe (returns 404)
      const repeatDel = await fetch(`${baseUrl}/api/papers/${paperA._id}`, {
        method: 'DELETE',
        headers: { Cookie: cookieA },
      });
      assert.strictEqual(repeatDel.status, 404);
    });
  });
});
