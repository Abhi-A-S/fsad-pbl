import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import {
  PaperEmbedding,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  MAX_EMBEDDING_DIMENSIONS,
} from '../../src/models/PaperEmbedding.js';

const TEST_DB_PATH = '/tmp/rf-paper-embedding-model-test-db';
const TEST_PORT = 27028;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_paper_embedding_model_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_paper_embedding_model_test';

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
      throw new Error('Unable to establish MongoDB connection for PaperEmbedding model test suite.');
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

describe('PaperEmbedding Model Test Suite', () => {
  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();
  const paperA = new mongoose.Types.ObjectId();
  const paperB = new mongoose.Types.ObjectId();
  const validHash = 'a'.repeat(64);

  before(async () => {
    await setupDatabaseConnection();
    await PaperEmbedding.syncIndexes();
  });

  after(async () => {
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await PaperEmbedding.deleteMany({});
  });

  describe('Index Synchronization & Definitions', () => {
    it('creates the three approved compound indexes with exact field ordering and no redundant indexes', async () => {
      const indexes = await PaperEmbedding.collection.indexes();

      // _id_ + 3 approved compound indexes = 4 total
      assert.strictEqual(indexes.length, 4);

      const uniqueIdx = indexes.find((idx) => idx.name === 'owner_paper_provider_model_dims_unique_idx');
      assert.ok(uniqueIdx, 'owner_paper_provider_model_dims_unique_idx should exist');
      assert.strictEqual(uniqueIdx.unique, true);
      assert.deepStrictEqual(Object.entries(uniqueIdx.key), [
        ['owner', 1],
        ['paper', 1],
        ['provider', 1],
        ['model', 1],
        ['dimensions', 1],
      ]);

      const searchIdx = indexes.find((idx) => idx.name === 'owner_status_provider_model_dims_idx');
      assert.ok(searchIdx, 'owner_status_provider_model_dims_idx should exist');
      assert.strictEqual(searchIdx.unique, undefined);
      assert.deepStrictEqual(Object.entries(searchIdx.key), [
        ['owner', 1],
        ['status', 1],
        ['provider', 1],
        ['model', 1],
        ['dimensions', 1],
      ]);

      const queueIdx = indexes.find((idx) => idx.name === 'queue_worker_claim_idx');
      assert.ok(queueIdx, 'queue_worker_claim_idx should exist');
      assert.strictEqual(queueIdx.unique, undefined);
      assert.deepStrictEqual(Object.entries(queueIdx.key), [
        ['status', 1],
        ['nextAttemptAt', 1],
        ['lockedUntil', 1],
        ['createdAt', 1],
      ]);
    });

    it('enforces compound unique index on (owner, paper, provider, model, dimensions)', async () => {
      await PaperEmbedding.create({
        owner: userA,
        paper: paperA,
        contentVersion: 'v1',
        contentHash: validHash,
      });

      await assert.rejects(
        async () => {
          await PaperEmbedding.create({
            owner: userA,
            paper: paperA,
            contentVersion: 'v1',
            contentHash: validHash,
          });
        },
        (err) => err.code === 11000
      );

      // Different dimensions for the same paper and user are permitted
      const altDims = await PaperEmbedding.create({
        owner: userA,
        paper: paperA,
        dimensions: 1536,
        contentVersion: 'v1',
        contentHash: validHash,
      });
      assert.strictEqual(altDims.dimensions, 1536);
    });
  });

  describe('Schema Defaults & Required Fields', () => {
    it('creates a valid pending record with expected defaults', async () => {
      const doc = await PaperEmbedding.create({
        owner: userA,
        paper: paperA,
        contentVersion: 'v1',
        contentHash: validHash,
      });

      assert.ok(doc._id);
      assert.strictEqual(doc.owner.toString(), userA.toString());
      assert.strictEqual(doc.paper.toString(), paperA.toString());
      assert.strictEqual(doc.provider, 'gemini');
      assert.strictEqual(doc.model, DEFAULT_EMBEDDING_MODEL);
      assert.strictEqual(doc.dimensions, DEFAULT_EMBEDDING_DIMENSIONS);
      assert.strictEqual(doc.vector, undefined);
      assert.strictEqual(doc.contentVersion, 'v1');
      assert.strictEqual(doc.contentHash, validHash);
      assert.strictEqual(doc.status, 'pending');
      assert.strictEqual(doc.lockToken, null);
      assert.strictEqual(doc.lockedAt, null);
      assert.strictEqual(doc.lockedUntil, null);
      assert.strictEqual(doc.attemptCount, 0);
      assert.strictEqual(doc.nextAttemptAt, null);
      assert.strictEqual(doc.lastError, null);
      assert.ok(doc.createdAt instanceof Date);
      assert.ok(doc.updatedAt instanceof Date);
    });

    it('requires owner, paper, contentVersion, and contentHash', async () => {
      const doc = new PaperEmbedding({});
      await assert.rejects(
        async () => doc.validate(),
        (err) =>
          err.name === 'ValidationError' &&
          Boolean(err.errors.owner) &&
          Boolean(err.errors.paper) &&
          Boolean(err.errors.contentVersion) &&
          Boolean(err.errors.contentHash)
      );
    });
  });

  describe('Provider, Status & Dimension Validation', () => {
    it('rejects non-production providers such as mock or openai', async () => {
      for (const invalidProvider of ['mock', 'openai', 'local']) {
        const doc = new PaperEmbedding({
          owner: userA,
          paper: paperA,
          provider: invalidProvider,
          contentVersion: 'v1',
          contentHash: validHash,
        });
        await assert.rejects(
          async () => doc.validate(),
          (err) => err.name === 'ValidationError' && Boolean(err.errors.provider)
        );
      }
    });

    it('rejects invalid status values', async () => {
      const doc = new PaperEmbedding({
        owner: userA,
        paper: paperA,
        status: 'ready',
        contentVersion: 'v1',
        contentHash: validHash,
      });
      await assert.rejects(
        async () => doc.validate(),
        (err) => err.name === 'ValidationError' && Boolean(err.errors.status)
      );
    });

    it('rejects invalid dimensions (zero, negative, float, exceeding maximum)', async () => {
      for (const badDims of [0, -1, 768.5, MAX_EMBEDDING_DIMENSIONS + 1]) {
        const doc = new PaperEmbedding({
          owner: userA,
          paper: paperA,
          dimensions: badDims,
          contentVersion: 'v1',
          contentHash: validHash,
        });
        await assert.rejects(
          async () => doc.validate(),
          (err) => err.name === 'ValidationError' && Boolean(err.errors.dimensions)
        );
      }

      const maxDoc = new PaperEmbedding({
        owner: userA,
        paper: paperA,
        dimensions: MAX_EMBEDDING_DIMENSIONS,
        contentVersion: 'v1',
        contentHash: validHash,
      });
      await maxDoc.validate();
    });
  });

  describe('Vector Validation', () => {
    it('rejects completed records without a vector', async () => {
      const doc = new PaperEmbedding({
        owner: userA,
        paper: paperA,
        status: 'completed',
        dimensions: 4,
        contentVersion: 'v1',
        contentHash: validHash,
      });
      await assert.rejects(
        async () => doc.validate(),
        (err) => err.name === 'ValidationError' && Boolean(err.errors.vector)
      );
    });

    it('rejects vector length mismatches against dimensions', async () => {
      const doc = new PaperEmbedding({
        owner: userA,
        paper: paperA,
        status: 'completed',
        dimensions: 4,
        vector: [0.1, 0.2, 0.3],
        contentVersion: 'v1',
        contentHash: validHash,
      });
      await assert.rejects(
        async () => doc.validate(),
        (err) => err.name === 'ValidationError' && Boolean(err.errors.vector)
      );
    });

    it('rejects non-finite vector elements (NaN, Infinity, -Infinity)', async () => {
      for (const badValue of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const doc = new PaperEmbedding({
          owner: userA,
          paper: paperA,
          status: 'completed',
          dimensions: 3,
          vector: [0.5, badValue, 0.5],
          contentVersion: 'v1',
          contentHash: validHash,
        });
        await assert.rejects(
          async () => doc.validate(),
          (err) => err.name === 'ValidationError' && Boolean(err.errors.vector)
        );
      }
    });

    it('accepts a completed record with finite numeric vector matching dimensions without enforcing norm', async () => {
      const doc = await PaperEmbedding.create({
        owner: userA,
        paper: paperA,
        status: 'completed',
        dimensions: 3,
        vector: [1, 2, 3], // Non-unit vector; norm validation lives in service layer
        contentVersion: 'v1',
        contentHash: validHash,
      });
      assert.strictEqual(doc.status, 'completed');
      assert.deepStrictEqual(doc.vector, [1, 2, 3]);
    });
  });

  describe('Immutable References', () => {
    it('preserves immutable owner and paper references on update', async () => {
      const doc = await PaperEmbedding.create({
        owner: userA,
        paper: paperA,
        contentVersion: 'v1',
        contentHash: validHash,
      });

      doc.owner = userB;
      doc.paper = paperB;
      await doc.save();

      const reloaded = await PaperEmbedding.findById(doc._id);
      assert.strictEqual(reloaded.owner.toString(), userA.toString());
      assert.strictEqual(reloaded.paper.toString(), paperA.toString());
    });
  });
});
