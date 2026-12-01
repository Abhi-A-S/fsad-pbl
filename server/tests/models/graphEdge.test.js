import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import {
  GraphEdge,
  normalizeCitationText,
  generateCitationHash,
  extractOpenAlexIdFromUrl,
} from '../../src/models/GraphEdge.js';

const TEST_DB_PATH = '/tmp/rf-graphedge-model-test-db';
const TEST_PORT = 27032;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_graphedge_model_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_graphedge_model_test';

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
      throw new Error('Unable to establish MongoDB connection for GraphEdge model test suite.');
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

describe('GraphEdge Model Test Suite', () => {
  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();
  const paper1 = new mongoose.Types.ObjectId('673dc0000000000000000001');
  const paper2 = new mongoose.Types.ObjectId('673dc0000000000000000002');
  const topic1 = new mongoose.Types.ObjectId('673dd100a1b2c3d4e5f60001');

  before(async () => {
    await setupDatabaseConnection();
    await GraphEdge.syncIndexes();
  });

  after(async () => {
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await GraphEdge.deleteMany({});
  });

  it('syncs all 8 approved partial unique and traversal indexes', async () => {
    const indexes = await GraphEdge.collection.indexes();
    const names = indexes.map((i) => i.name);

    for (const expected of [
      'unique_internal_citation_idx',
      'unique_external_citation_idx',
      'unique_semantic_similarity_idx',
      'unique_topic_membership_idx',
      'owner_source_type_idx',
      'owner_target_type_idx',
      'owner_topic_type_idx',
      'owner_external_promotion_idx',
    ]) {
      assert.ok(names.includes(expected), `Missing index: ${expected}`);
    }
  });

  it('computes Unicode-aware citation normalization and deterministic 3-part hashes', () => {
    assert.strictEqual(
      normalizeCitationText('  Attention Is All You Need! — (Part 1) '),
      'attention is all you need part 1'
    );
    assert.strictEqual(normalizeCitationText('Évariste Galois: Théorie'), 'evariste galois theorie');

    const h1 = generateCitationHash('Attention Is All You Need', ['Ashish Vaswani'], 2017);
    const h2 = generateCitationHash('  attention is all you need!! ', ['ASHISH VASWANI'], '2017');
    assert.ok(h1.startsWith('meta:'));
    assert.strictEqual(h1.length, 5 + 64);
    assert.strictEqual(h1, h2);

    // Missing or invalid year/author/title must return null
    assert.strictEqual(generateCitationHash('Attention', ['Vaswani'], null), null);
    assert.strictEqual(generateCitationHash('Attention', ['Vaswani'], ''), null);
    assert.strictEqual(generateCitationHash('Attention', ['Vaswani'], 999), null);
    assert.strictEqual(generateCitationHash('Attention', [], 2017), null);
    assert.strictEqual(generateCitationHash('!!!', ['Vaswani'], 2017), null);

    assert.strictEqual(
      extractOpenAlexIdFromUrl('https://openalex.org/w2741809807'),
      'W2741809807'
    );
  });

  it('validates internal citations, external citations, semantic similarity, and topic membership', async () => {
    const internal = await GraphEdge.create({
      owner: userA,
      type: 'cites',
      sourcePaper: paper1,
      targetPaper: paper2,
      provenance: { source: 'openalex', externalId: 'W2741809807' },
    });
    assert.strictEqual(internal.toJSON().id, internal._id.toString());

    const extDoi = await GraphEdge.create({
      owner: userA,
      type: 'cites',
      sourcePaper: paper1,
      targetExternalKey: 'doi:10.1038/nature14539',
      targetDoi: '10.1038/nature14539',
      targetMetadata: { title: 'Deep learning', authors: ['Yann LeCun'], year: 2015, venue: 'Nature' },
      provenance: { source: 'crossref' },
    });
    assert.strictEqual(extDoi.targetExternalKey, 'doi:10.1038/nature14539');

    const metaHash = generateCitationHash('Local Preprint', ['Ada Lovelace'], 1843);
    const extMeta = await GraphEdge.create({
      owner: userA,
      type: 'cites',
      sourcePaper: paper1,
      targetExternalKey: metaHash,
      targetMetadata: { title: 'Local Preprint', authors: ['Ada Lovelace'], year: 1843 },
      provenance: { source: 'user_manual' },
    });
    assert.strictEqual(extMeta.targetExternalKey, metaHash);

    const sim = await GraphEdge.create({
      owner: userA,
      type: 'semantic_similarity',
      sourcePaper: paper1,
      targetPaper: paper2,
      score: 0.875,
      provenance: { source: 'embedding_cosine', confidence: 0.875 },
    });
    assert.strictEqual(sim.score, 0.875);

    const topicEdge = await GraphEdge.create({
      owner: userA,
      type: 'topic_membership',
      sourcePaper: paper1,
      targetTopic: topic1,
      provenance: { source: 'converted_tag' },
    });
    assert.strictEqual(topicEdge.targetTopic.toString(), topic1.toString());
  });

  it('rejects type-specific invariant and provenance violations', async () => {
    // Self-citation
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'cites',
          sourcePaper: paper1,
          targetPaper: paper1,
          provenance: { source: 'user_manual' },
        }),
      /cannot cite itself/
    );

    // Internal citation retaining external metadata
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'cites',
          sourcePaper: paper1,
          targetPaper: paper2,
          targetDoi: '10.1000/123',
          provenance: { source: 'crossref' },
        }),
      /cannot retain external/
    );

    // Inconsistent doi: targetExternalKey vs targetDoi
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'cites',
          sourcePaper: paper1,
          targetExternalKey: 'doi:10.1038/nature14539',
          targetDoi: '10.1038/other',
          provenance: { source: 'crossref' },
        }),
      /targetDoi must match/
    );

    // Wrong provenance.source for cites
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'cites',
          sourcePaper: paper1,
          targetPaper: paper2,
          provenance: { source: 'embedding_cosine' },
        }),
      /not permitted/
    );

    // Unordered semantic_similarity pair
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'semantic_similarity',
          sourcePaper: paper2,
          targetPaper: paper1,
          score: 0.8,
          provenance: { source: 'embedding_cosine' },
        }),
      /Canonical ordering violated/
    );

    // Wrong provenance.source for topic_membership
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'topic_membership',
          sourcePaper: paper1,
          targetTopic: topic1,
          provenance: { source: 'crossref' },
        }),
      /not permitted/
    );
  });

  it('enforces partial unique indexes and allows multiple promoted internal citations with targetExternalKey: null', async () => {
    const paper3 = new mongoose.Types.ObjectId('673dc0000000000000000003');

    await GraphEdge.create({
      owner: userA,
      type: 'cites',
      sourcePaper: paper1,
      targetPaper: paper2,
      provenance: { source: 'crossref' },
    });

    // Second internal citation with targetExternalKey: null to different paper3 must NOT collide
    await GraphEdge.create({
      owner: userA,
      type: 'cites',
      sourcePaper: paper1,
      targetPaper: paper3,
      provenance: { source: 'crossref' },
    });

    // Duplicate internal citation to paper2 must fail with E11000
    await assert.rejects(
      () =>
        GraphEdge.create({
          owner: userA,
          type: 'cites',
          sourcePaper: paper1,
          targetPaper: paper2,
          provenance: { source: 'user_manual' },
        }),
      (err) => err?.code === 11000
    );

    // Different owner can create identical citation
    const edgeB = await GraphEdge.create({
      owner: userB,
      type: 'cites',
      sourcePaper: paper1,
      targetPaper: paper2,
      provenance: { source: 'user_manual' },
    });
    assert.strictEqual(edgeB.owner.toString(), userB.toString());
  });
});
