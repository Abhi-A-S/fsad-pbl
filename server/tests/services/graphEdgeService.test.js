import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import { Paper } from '../../src/models/Paper.js';
import { Topic } from '../../src/models/Topic.js';
import { GraphEdge } from '../../src/models/GraphEdge.js';
import {
  GraphEdgeError,
  generateCitationHash,
  normalizeSimilarityPair,
  createInternalCitation,
  createExternalCitation,
  promoteExternalCitations,
  demoteIncomingCitations,
  createTopicMembership,
  removeTopicMembership,
  upsertSemanticSimilarityEdge,
  removeEdgesForPaper,
  removeEdgesForTopic,
  deleteEdge,
} from '../../src/services/graphEdgeService.js';

const TEST_DB_PATH = '/tmp/rf-graphedge-service-test-db';
const TEST_PORT = 27033;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_graphedge_service_test`;
const DEFAULT_URI =
  process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_graphedge_service_test';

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
      throw new Error('Unable to establish MongoDB connection for GraphEdgeService test suite.');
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

describe('GraphEdge Service Test Suite', () => {
  const ownerA = new mongoose.Types.ObjectId();
  const ownerB = new mongoose.Types.ObjectId();

  before(async () => {
    await setupDatabaseConnection();
    await Paper.syncIndexes();
    await Topic.syncIndexes();
    await GraphEdge.syncIndexes();
  });

  after(async () => {
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await Promise.all([Paper.deleteMany({}), Topic.deleteMany({}), GraphEdge.deleteMany({})]);
  });

  it('enforces owner isolation across papers and topics (404 anti-enumeration)', async () => {
    const paperA = await Paper.create({
      title: 'Owner A Paper',
      authors: ['Author A'],
      year: 2024,
      owner: ownerA,
    });
    const paperB = await Paper.create({
      title: 'Owner B Paper',
      authors: ['Author B'],
      year: 2024,
      owner: ownerB,
    });
    const topicB = await Topic.create({
      name: 'Owner B Topic',
      owner: ownerB,
    });

    await assert.rejects(
      () =>
        createInternalCitation({
          ownerId: ownerA,
          sourcePaperId: paperA._id,
          targetPaperId: paperB._id,
          provenance: { source: 'user_manual' },
        }),
      (err) => err instanceof GraphEdgeError && err.statusCode === 404
    );

    await assert.rejects(
      () =>
        createTopicMembership({
          ownerId: ownerA,
          sourcePaperId: paperA._id,
          targetTopicId: topicB._id,
        }),
      (err) => err instanceof GraphEdgeError && err.statusCode === 404
    );

    await assert.rejects(
      () =>
        upsertSemanticSimilarityEdge({
          ownerId: ownerA,
          paperIdA: paperA._id,
          paperIdB: paperB._id,
          score: 0.9,
        }),
      (err) => err instanceof GraphEdgeError && err.statusCode === 404
    );
  });

  it('creates internal citations, external citations, topic memberships, and canonical similarity edges idempotently', async () => {
    const p1 = await Paper.create({
      title: 'Paper One',
      authors: ['Alice'],
      year: 2022,
      owner: ownerA,
    });
    const p2 = await Paper.create({
      title: 'Paper Two',
      authors: ['Bob'],
      year: 2023,
      owner: ownerA,
    });
    const topic = await Topic.create({ name: 'Transformers', owner: ownerA });

    const c1 = await createInternalCitation({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetPaperId: p2._id,
      provenance: { source: 'crossref' },
    });
    const c2 = await createInternalCitation({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetPaperId: p2._id,
      provenance: { source: 'crossref' },
    });
    assert.strictEqual(c1.created, true);
    assert.strictEqual(c2.created, false);
    assert.strictEqual(c1.edge._id.toString(), c2.edge._id.toString());

    const ext1 = await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetExternalKey: 'doi:10.1038/nature14539',
      targetDoi: '10.1038/nature14539',
      targetMetadata: { title: 'Deep learning', authors: ['Yann LeCun'], year: 2015 },
      provenance: { source: 'crossref' },
    });
    const ext2 = await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetExternalKey: 'doi:10.1038/nature14539',
      targetDoi: '10.1038/nature14539',
      provenance: { source: 'crossref' },
    });
    assert.strictEqual(ext1.created, true);
    assert.strictEqual(ext2.created, false);

    const tm1 = await createTopicMembership({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetTopicId: topic._id,
      provenance: { source: 'converted_tag' },
    });
    const tm2 = await createTopicMembership({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetTopicId: topic._id,
    });
    assert.strictEqual(tm1.created, true);
    assert.strictEqual(tm2.created, false);

    // Similarity canonical ordering regardless of argument order
    const [expectedSrc, expectedTgt] = normalizeSimilarityPair(p1._id, p2._id);
    const sim1 = await upsertSemanticSimilarityEdge({
      ownerId: ownerA,
      paperIdA: p2._id,
      paperIdB: p1._id,
      score: 0.75,
    });
    const sim2 = await upsertSemanticSimilarityEdge({
      ownerId: ownerA,
      paperIdA: p1._id,
      paperIdB: p2._id,
      score: 0.88,
    });
    assert.strictEqual(sim1.edge._id.toString(), sim2.edge._id.toString());
    assert.strictEqual(sim2.edge.sourcePaper.toString(), expectedSrc.toString());
    assert.strictEqual(sim2.edge.targetPaper.toString(), expectedTgt.toString());
    assert.strictEqual(sim2.edge.score, 0.88);

    const removedTm = await removeTopicMembership({
      ownerId: ownerA,
      sourcePaperId: p1._id,
      targetTopicId: topic._id,
    });
    assert.strictEqual(removedTm.deletedCount, 1);

    const deletedSim = await deleteEdge({ ownerId: ownerA, edgeId: sim2.edge._id });
    assert.strictEqual(deletedSim.deletedCount, 1);
  });

  it('promotes external citations by DOI, OpenAlex ID, and meta hash while deduplicating and rejecting ambiguous matches', async () => {
    const citingPaper = await Paper.create({
      title: 'Survey Paper',
      authors: ['Survey Author'],
      year: 2025,
      owner: ownerA,
    });

    // 1. DOI external citation + duplicate internal citation scenario
    const doiPaper = await Paper.create({
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani'],
      year: 2017,
      doi: '10.48550/arxiv.1706.03762',
      owner: ownerA,
    });

    await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetExternalKey: 'doi:10.48550/arxiv.1706.03762',
      targetDoi: '10.48550/arxiv.1706.03762',
      targetMetadata: { title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017 },
      provenance: { source: 'crossref' },
    });

    const promoDoi = await promoteExternalCitations(doiPaper);
    assert.strictEqual(promoDoi.promotedCount, 1);
    assert.strictEqual(promoDoi.deduplicatedCount, 0);

    const promotedEdge = await GraphEdge.findOne({
      owner: ownerA,
      type: 'cites',
      sourcePaper: citingPaper._id,
      targetPaper: doiPaper._id,
    });
    assert.ok(promotedEdge);
    assert.strictEqual(promotedEdge.targetExternalKey, null);
    assert.strictEqual(promotedEdge.targetDoi, null);
    assert.strictEqual(promotedEdge.targetMetadata.title, '');

    // 2. OpenAlex ID external citation when internal citation ALREADY exists -> deduplicate
    const oaPaper = await Paper.create({
      title: 'OpenAlex Paper',
      authors: ['OA Author'],
      year: 2021,
      url: 'https://openalex.org/W2741809807',
      owner: ownerA,
    });

    await createInternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetPaperId: oaPaper._id,
      provenance: { source: 'user_manual' },
    });
    await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetExternalKey: 'openalex:w2741809807',
      targetExternalId: 'W2741809807',
      targetMetadata: { title: 'OpenAlex Paper', authors: ['OA Author'], year: 2021 },
      provenance: { source: 'openalex' },
    });

    const promoOa = await promoteExternalCitations(oaPaper);
    assert.strictEqual(promoOa.promotedCount, 0);
    assert.strictEqual(promoOa.deduplicatedCount, 1);

    // 3. Ambiguous multi-paper meta hash match must remain external
    const metaHash = generateCitationHash('Shared Title', ['Shared Author'], 2020);
    const dupPaper1 = await Paper.create({
      title: 'Shared Title',
      authors: ['Shared Author'],
      year: 2020,
      owner: ownerA,
    });
    await Paper.create({
      title: 'Shared Title!',
      authors: ['Shared Author'],
      year: 2020,
      owner: ownerA,
    });
    await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetExternalKey: metaHash,
      targetMetadata: { title: 'Shared Title', authors: ['Shared Author'], year: 2020 },
      provenance: { source: 'user_manual' },
    });

    const promoAmbiguous = await promoteExternalCitations(dupPaper1);
    assert.strictEqual(promoAmbiguous.promotedCount, 0);
    assert.strictEqual(promoAmbiguous.skippedAmbiguousCount, 1);
    assert.strictEqual(promoAmbiguous.ambiguousMatches[0].reason, 'multiple_matching_papers');

    const stillExternal = await GraphEdge.findOne({
      owner: ownerA,
      type: 'cites',
      sourcePaper: citingPaper._id,
      targetExternalKey: metaHash,
    });
    assert.ok(stillExternal);
    assert.strictEqual(stillExternal.targetPaper, null);
  });

  it('demotes incoming citations with snapshot, deduplicates E11000, and fails safely when demotion identity is missing', async () => {
    const citingPaper = await Paper.create({
      title: 'Citing Paper',
      authors: ['Citer'],
      year: 2024,
      owner: ownerA,
    });
    const topic = await Topic.create({ name: 'NLP', owner: ownerA });

    // Case 1: Paper WITHOUT DOI, OpenAlex URL, or year -> demotion identity unavailable
    const unidentifiablePaper = await Paper.create({
      title: 'Draft Without Year',
      authors: ['Draft Author'],
      owner: ownerA,
    });
    await createInternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetPaperId: unidentifiablePaper._id,
      provenance: { source: 'user_manual' },
    });
    await createTopicMembership({
      ownerId: ownerA,
      sourcePaperId: unidentifiablePaper._id,
      targetTopicId: topic._id,
    });

    await assert.rejects(
      () => removeEdgesForPaper(unidentifiablePaper),
      (err) => err instanceof GraphEdgeError && err.code === 'DEMOTION_IDENTITY_UNAVAILABLE'
    );

    // Incoming citation AND topic membership must still be intact (no partial deletion!)
    const intactIncoming = await GraphEdge.countDocuments({
      owner: ownerA,
      type: 'cites',
      targetPaper: unidentifiablePaper._id,
    });
    const intactTopic = await GraphEdge.countDocuments({
      owner: ownerA,
      type: 'topic_membership',
      sourcePaper: unidentifiablePaper._id,
    });
    assert.strictEqual(intactIncoming, 1);
    assert.strictEqual(intactTopic, 1);

    // Case 2: Paper WITH DOI -> demotes cleanly and removes outgoing/topic/similarity edges
    const citedPaper = await Paper.create({
      title: 'Cited Paper',
      authors: ['Cited Author'],
      year: 2019,
      doi: '10.1000/cited.2019',
      venue: 'ICML',
      owner: ownerA,
    });
    await createInternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetPaperId: citedPaper._id,
      provenance: { source: 'crossref' },
    });
    await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: citedPaper._id,
      targetExternalKey: 'doi:10.1000/outgoing',
      targetDoi: '10.1000/outgoing',
      provenance: { source: 'crossref' },
    });
    await createTopicMembership({
      ownerId: ownerA,
      sourcePaperId: citedPaper._id,
      targetTopicId: topic._id,
    });
    await upsertSemanticSimilarityEdge({
      ownerId: ownerA,
      paperIdA: citingPaper._id,
      paperIdB: citedPaper._id,
      score: 0.91,
    });

    const cleanupRes = await removeEdgesForPaper(citedPaper);
    assert.deepStrictEqual(cleanupRes, {
      demotedIncoming: 1,
      deduplicatedIncoming: 0,
      deletedOutgoing: 1,
      deletedTopics: 1,
      deletedSimilarity: 1,
    });

    const demotedEdge = await GraphEdge.findOne({
      owner: ownerA,
      type: 'cites',
      sourcePaper: citingPaper._id,
      targetExternalKey: 'doi:10.1000/cited.2019',
    });
    assert.ok(demotedEdge);
    assert.strictEqual(demotedEdge.targetPaper, null);
    assert.strictEqual(demotedEdge.targetMetadata.title, 'Cited Paper');
    assert.strictEqual(demotedEdge.targetMetadata.venue, 'ICML');

    // Also verify removeEdgesForTopic
    const topicCleanup = await removeEdgesForTopic({ ownerId: ownerA, topicId: topic._id });
    assert.strictEqual(topicCleanup.deletedCount, 1);
  });

  it('deduplicates colliding external citation during demoteIncomingCitations', async () => {
    const citingPaper = await Paper.create({
      title: 'Citing Paper 2',
      authors: ['Citer 2'],
      year: 2024,
      owner: ownerA,
    });
    const targetPaper = await Paper.create({
      title: 'Target Paper 2',
      authors: ['Target 2'],
      year: 2020,
      doi: '10.1000/dup-demote',
      owner: ownerA,
    });

    await createInternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetPaperId: targetPaper._id,
      provenance: { source: 'user_manual' },
    });
    await createExternalCitation({
      ownerId: ownerA,
      sourcePaperId: citingPaper._id,
      targetExternalKey: 'doi:10.1000/dup-demote',
      targetDoi: '10.1000/dup-demote',
      provenance: { source: 'crossref' },
    });

    const res = await demoteIncomingCitations(targetPaper);
    assert.deepStrictEqual(res, { demotedCount: 0, deduplicatedCount: 1 });

    const remaining = await GraphEdge.countDocuments({
      owner: ownerA,
      type: 'cites',
      sourcePaper: citingPaper._id,
    });
    assert.strictEqual(remaining, 1);
  });
});
