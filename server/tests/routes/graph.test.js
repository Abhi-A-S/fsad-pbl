import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { Topic } from '../../src/models/Topic.js';
import { GraphEdge } from '../../src/models/GraphEdge.js';
import { PaperEmbedding } from '../../src/models/PaperEmbedding.js';
import { generateToken } from '../../src/utils/token.js';
import { config } from '../../src/config/env.js';
import {
  TEMPLATE_VERSION,
  preparePaperEmbeddingContent,
  normalizeVector,
} from '../../src/services/embeddingService.js';
import { stopMongodProcess, closeHttpServer } from '../helpers/stopMongodProcess.js';

const TEST_DB_PATH = '/tmp/rf-graph-route-test-db';
const TEST_PORT = 27038;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_graph_route_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_graph_route_test';

let mongodProcess = null;
let serverInstance = null;
let baseUrl = '';
let user1 = null;
let user2 = null;
let cookie1 = '';
let cookie2 = '';

async function setupDatabaseConnection() {
  try {
    await mongoose.connect(DEFAULT_URI, { serverSelectionTimeoutMS: 1000 });
  } catch {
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
      throw new Error('Unable to establish MongoDB connection for /api/graph route tests.');
    }
  }
}

async function apiGet(path, { cookie = cookie1 } = {}) {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, { method: 'GET', headers });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function makeUnitBasisVector(dims, weights) {
  const vec = new Array(dims).fill(0);
  for (const [idx, val] of Object.entries(weights)) {
    vec[Number(idx)] = val;
  }
  return normalizeVector(vec);
}

async function createCompletedEmbedding(ownerId, paperDoc, vec, overrides = {}) {
  const prep = preparePaperEmbeddingContent(paperDoc, TEMPLATE_VERSION);
  return PaperEmbedding.create({
    owner: ownerId,
    paper: paperDoc._id,
    provider: config.embeddingProvider,
    model: config.embeddingModel,
    dimensions: config.embeddingDimensions,
    contentVersion: prep.contentVersion,
    contentHash: prep.contentHash,
    status: 'completed',
    vector: vec,
    ...overrides,
  });
}

describe('P8-05D /api/graph Integration Tests', () => {
  before(async () => {
    await setupDatabaseConnection();
    await Promise.all([
      User.init(),
      Paper.init(),
      Topic.init(),
      GraphEdge.init(),
      PaperEmbedding.init(),
    ]);
    await new Promise((resolve) => {
      serverInstance = app.listen(0, '127.0.0.1', () => {
        const addr = serverInstance.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await closeHttpServer(serverInstance);
    await mongoose.disconnect();
    await stopMongodProcess(mongodProcess, { dbPath: TEST_DB_PATH });
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Paper.deleteMany({}),
      Topic.deleteMany({}),
      GraphEdge.deleteMany({}),
      PaperEmbedding.deleteMany({}),
    ]);

    user1 = await User.create({
      email: 'graphroute1@example.com',
      passwordHash: 'hashed_pw_1',
      displayName: 'Graph Route One',
    });
    user2 = await User.create({
      email: 'graphroute2@example.com',
      passwordHash: 'hashed_pw_2',
      displayName: 'Graph Route Two',
    });

    cookie1 = `${config.cookieName}=${generateToken({ id: user1._id.toString(), email: user1.email })}`;
    cookie2 = `${config.cookieName}=${generateToken({ id: user2._id.toString(), email: user2.email })}`;
  });

  it('enforces authentication (401), ObjectId validation (400), and cross-user isolation (404) across all 4 endpoints', async () => {
    const p1 = await Paper.create({ owner: user1._id, title: 'Owned Paper', authors: ['A'], year: 2024 });
    const paths = [
      `/api/graph/papers/${p1._id}`,
      `/api/graph/papers/${p1._id}/citations`,
      `/api/graph/papers/${p1._id}/topics`,
      `/api/graph/papers/${p1._id}/semantic`,
    ];

    for (const p of paths) {
      const unauth = await apiGet(p, { cookie: '' });
      assert.strictEqual(unauth.status, 401);

      const crossUser = await apiGet(p, { cookie: cookie2 });
      assert.strictEqual(crossUser.status, 404);
    }

    const badIds = [
      '/api/graph/papers/bad-id',
      '/api/graph/papers/bad-id/citations',
      '/api/graph/papers/bad-id/topics',
      '/api/graph/papers/bad-id/semantic',
    ];
    for (const p of badIds) {
      const res = await apiGet(p);
      assert.strictEqual(res.status, 400);
      assert.strictEqual(res.data.error.code, 'INVALID_ID');
    }
  });

  it('serves GET /api/graph/papers/:id with combined relations, deduplication, semantic.status=not_requested, and validation', async () => {
    const dims = config.embeddingDimensions;
    const center = await Paper.create({
      owner: user1._id,
      title: 'Center Paper',
      authors: ['Alice'],
      abstract: 'Private abstract text.',
      year: 2024,
    });
    const peer = await Paper.create({ owner: user1._id, title: 'Peer Paper', authors: ['Bob'], year: 2023 });
    const topic = await Topic.create({ owner: user1._id, name: 'Transformers', slug: 'transformers' });

    await GraphEdge.create([
      { owner: user1._id, type: 'cites', sourcePaper: center._id, targetPaper: peer._id, provenance: { source: 'user_manual' } },
      {
        owner: user1._id,
        type: 'cites',
        sourcePaper: center._id,
        targetPaper: null,
        targetExternalKey: 'doi:10.1000/ext-ref',
        targetDoi: '10.1000/ext-ref',
        targetMetadata: { title: 'External Paper', authors: ['Ext'], year: 2020, venue: 'ICLR' },
        provenance: { source: 'openalex' },
      },
      { owner: user1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: topic._id, provenance: { source: 'user_manual' } },
      { owner: user1._id, type: 'topic_membership', sourcePaper: peer._id, targetTopic: topic._id, provenance: { source: 'user_manual' } },
    ]);

    await createCompletedEmbedding(user1._id, center, makeUnitBasisVector(dims, { 0: 1 }));
    await createCompletedEmbedding(user1._id, peer, makeUnitBasisVector(dims, { 0: 0.85, 1: Math.sqrt(1 - 0.85 * 0.85) }));

    const combined = await apiGet(`/api/graph/papers/${center._id}`);
    assert.strictEqual(combined.status, 200);
    assert.strictEqual(combined.data.centerPaperId, center._id.toString());
    assert.strictEqual(combined.data.nodes.length, 4); // center, peer (deduped), ext-ref, topic
    assert.strictEqual(combined.data.edges.length, 5); // 2 cites + 2 topic_membership + 1 semantic
    assert.strictEqual(combined.data.meta.counts.citationEdges, 2);
    assert.strictEqual(combined.data.meta.counts.topicEdges, 2);
    assert.strictEqual(combined.data.meta.counts.semanticEdges, 1);
    assert.strictEqual(combined.data.meta.semantic.status, 'ready');
    for (const node of combined.data.nodes) {
      assert.strictEqual(node.data.abstract, undefined);
      assert.strictEqual(node.data.vector, undefined);
    }

    const noSem = await apiGet(`/api/graph/papers/${center._id}?relations=cites,topic`);
    assert.strictEqual(noSem.status, 200);
    assert.strictEqual(noSem.data.meta.semantic.status, 'not_requested');
    assert.strictEqual(noSem.data.meta.counts.semanticEdges, 0);
    assert.strictEqual(noSem.data.meta.counts.citationEdges, 2);
    assert.strictEqual(noSem.data.meta.counts.topicEdges, 2);

    const badQuery = await apiGet(`/api/graph/papers/${center._id}?relations=cites,cites`);
    assert.strictEqual(badQuery.status, 400);
    const unknownKey = await apiGet(`/api/graph/papers/${center._id}?bogus=1`);
    assert.strictEqual(unknownKey.status, 400);
    const badDepth = await apiGet(`/api/graph/papers/${center._id}?depth=3`);
    assert.strictEqual(badDepth.status, 400);
  });

  it('serves GET /api/graph/papers/:id/citations with multi-hop, direction, external filtering, and limits', async () => {
    const pA = await Paper.create({ owner: user1._id, title: 'Paper A', authors: ['A'], year: 2022 });
    const pB = await Paper.create({ owner: user1._id, title: 'Paper B', authors: ['B'], year: 2021 });
    const pC = await Paper.create({ owner: user1._id, title: 'Paper C', authors: ['C'], year: 2020 });

    await GraphEdge.create([
      { owner: user1._id, type: 'cites', sourcePaper: pA._id, targetPaper: pB._id, provenance: { source: 'user_manual' } },
      { owner: user1._id, type: 'cites', sourcePaper: pB._id, targetPaper: pC._id, provenance: { source: 'user_manual' } },
      {
        owner: user1._id,
        type: 'cites',
        sourcePaper: pA._id,
        targetPaper: null,
        targetExternalKey: 'doi:10.1000/ext-cite',
        targetDoi: '10.1000/ext-cite',
        targetMetadata: { title: 'Ext Cite', authors: ['X'], year: 2019, venue: 'Nature' },
        provenance: { source: 'crossref' },
      },
    ]);

    const depth2 = await apiGet(`/api/graph/papers/${pA._id}/citations?direction=outgoing&depth=2`);
    assert.strictEqual(depth2.status, 200);
    assert.strictEqual(depth2.data.nodes.length, 4); // A, B, C, ext-cite
    assert.strictEqual(depth2.data.edges.length, 3);

    const noExt = await apiGet(`/api/graph/papers/${pA._id}/citations?direction=outgoing&depth=2&includeExternal=false`);
    assert.strictEqual(noExt.status, 200);
    assert.strictEqual(noExt.data.nodes.filter((n) => n.type === 'external_paper').length, 0);
    assert.strictEqual(noExt.data.edges.length, 2);

    const badDepth = await apiGet(`/api/graph/papers/${pA._id}/citations?depth=4`);
    assert.strictEqual(badDepth.status, 400);

    const unknownParam = await apiGet(`/api/graph/papers/${pA._id}/citations?bogus=1`);
    assert.strictEqual(unknownParam.status, 400);
    assert.strictEqual(unknownParam.data.error.code, 'INVALID_GRAPH_QUERY');
  });

  it('serves GET /api/graph/papers/:id/topics with peer ranking, topicIds intersection, and 404 on foreign topics', async () => {
    const center = await Paper.create({ owner: user1._id, title: 'Center', authors: ['A'], year: 2024 });
    const peer2 = await Paper.create({ owner: user1._id, title: 'Two Shared', authors: ['B'], year: 2023 });
    const peer1 = await Paper.create({ owner: user1._id, title: 'One Shared', authors: ['C'], year: 2023 });
    const [t1, t2] = await Topic.create([
      { owner: user1._id, name: 'Topic 1', slug: 'topic-1' },
      { owner: user1._id, name: 'Topic 2', slug: 'topic-2' },
    ]);
    const foreignTopic = await Topic.create({ owner: user2._id, name: 'Foreign', slug: 'foreign' });

    await GraphEdge.create([
      { owner: user1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: t1._id, provenance: { source: 'user_manual' } },
      { owner: user1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: t2._id, provenance: { source: 'user_manual' } },
      { owner: user1._id, type: 'topic_membership', sourcePaper: peer2._id, targetTopic: t1._id, provenance: { source: 'user_manual' } },
      { owner: user1._id, type: 'topic_membership', sourcePaper: peer2._id, targetTopic: t2._id, provenance: { source: 'user_manual' } },
      { owner: user1._id, type: 'topic_membership', sourcePaper: peer1._id, targetTopic: t1._id, provenance: { source: 'user_manual' } },
    ]);

    const res = await apiGet(`/api/graph/papers/${center._id}/topics`);
    assert.strictEqual(res.status, 200);
    const peers = res.data.nodes.filter((n) => n.type === 'paper' && !n.isCenter);
    assert.strictEqual(peers[0].entityId, peer2._id.toString());
    assert.strictEqual(peers[0].sharedTopicCount, 2);
    assert.strictEqual(peers[1].entityId, peer1._id.toString());
    assert.strictEqual(peers[1].sharedTopicCount, 1);

    const filtered = await apiGet(`/api/graph/papers/${center._id}/topics?topicIds=${t2._id}`);
    assert.strictEqual(filtered.status, 200);
    assert.strictEqual(filtered.data.nodes.filter((n) => n.type === 'topic').length, 1);
    assert.strictEqual(filtered.data.nodes.filter((n) => n.type === 'paper' && !n.isCenter).length, 1);

    const foreignRes = await apiGet(`/api/graph/papers/${center._id}/topics?topicIds=${foreignTopic._id}`);
    assert.strictEqual(foreignRes.status, 404);

    const unknownParam = await apiGet(`/api/graph/papers/${center._id}/topics?bogus=1`);
    assert.strictEqual(unknownParam.status, 400);
    assert.strictEqual(unknownParam.data.error.code, 'INVALID_GRAPH_QUERY');
  });

  it('serves GET /api/graph/papers/:id/semantic with raw [-1, 1] scoring, status diagnostics, and zero GraphEdge writes', async () => {
    const dims = config.embeddingDimensions;
    const center = await Paper.create({ owner: user1._id, title: 'Sem Center', authors: ['A'], year: 2024 });
    const negPeer = await Paper.create({ owner: user1._id, title: 'Neg Peer', authors: ['B'], year: 2023 });

    // Missing center embedding -> 200 with status 'missing'
    const missingRes = await apiGet(`/api/graph/papers/${center._id}/semantic`);
    assert.strictEqual(missingRes.status, 200);
    assert.strictEqual(missingRes.data.meta.semantic.status, 'missing');
    assert.strictEqual(missingRes.data.edges.length, 0);

    await createCompletedEmbedding(user1._id, center, makeUnitBasisVector(dims, { 0: 1 }));
    await createCompletedEmbedding(user1._id, negPeer, makeUnitBasisVector(dims, { 0: -0.4, 1: Math.sqrt(0.84) }));

    // Default minScore=0.55 excludes -0.4
    const defaultRes = await apiGet(`/api/graph/papers/${center._id}/semantic`);
    assert.strictEqual(defaultRes.status, 200);
    assert.strictEqual(defaultRes.data.meta.semantic.status, 'ready');
    assert.strictEqual(defaultRes.data.edges.length, 0);

    // minScore=-1 includes negative raw cosine score without clamping
    const allRes = await apiGet(`/api/graph/papers/${center._id}/semantic?minScore=-1`);
    assert.strictEqual(allRes.status, 200);
    assert.strictEqual(allRes.data.edges.length, 1);
    assert.strictEqual(allRes.data.edges[0].persisted, false);
    assert.ok(Math.abs(allRes.data.edges[0].score - -0.4) < 1e-12);
    assert.strictEqual(await GraphEdge.countDocuments({ type: 'semantic_similarity' }), 0);

    const badMinScore = await apiGet(`/api/graph/papers/${center._id}/semantic?minScore=-1.5`);
    assert.strictEqual(badMinScore.status, 400);

    const unknownParam = await apiGet(`/api/graph/papers/${center._id}/semantic?bogus=1`);
    assert.strictEqual(unknownParam.status, 400);
    assert.strictEqual(unknownParam.data.error.code, 'INVALID_GRAPH_QUERY');
  });
});
