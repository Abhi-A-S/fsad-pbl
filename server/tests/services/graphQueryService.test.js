import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import mongoose from 'mongoose';
import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { Topic } from '../../src/models/Topic.js';
import { GraphEdge } from '../../src/models/GraphEdge.js';
import { PaperEmbedding } from '../../src/models/PaperEmbedding.js';
import { config } from '../../src/config/env.js';
import {
  TEMPLATE_VERSION,
  preparePaperEmbeddingContent,
  normalizeVector,
} from '../../src/services/embeddingService.js';
import {
  GRAPH_QUERY_TIMEOUT_MS,
  GraphQueryError,
  assertValidObjectId,
  applyQueryTimeout,
  mapGraphQueryError,
  findOwnedCenterPaper,
  serializePaperNode,
  serializeExternalPaperNode,
  serializeTopicNode,
  serializeCitationEdge,
  serializeTopicMembershipEdge,
  serializeSemanticSimilarityEdge,
  createGraphAccumulator,
  parseCitationQueryParams,
  getCitationNeighborhood,
  parseTopicQueryParams,
  getTopicNeighborhood,
  parseSemanticQueryParams,
  getSemanticNeighborhood,
  parseCombinedGraphQueryParams,
  getPaperGraph,
} from '../../src/services/graphQueryService.js';

const TEST_DB_PATH = '/tmp/rf-graph-query-foundation-test-db';
const TEST_PORT = 27037;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_graph_query_foundation_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_graph_query_foundation_test';

let mongodProcess = null;
let owner1 = null;
let owner2 = null;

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
      throw new Error('Unable to establish MongoDB connection for graphQueryService foundation tests.');
    }
  }
}

describe('P8-05D Graph Query Service Foundations', () => {
  before(async () => {
    await setupDatabaseConnection();
    await Promise.all([User.init(), Paper.init(), Topic.init(), GraphEdge.init(), PaperEmbedding.init()]);
  });

  after(async () => {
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
    owner1 = await User.create({
      email: 'graph1@example.com',
      passwordHash: 'hashed_pw_1',
      displayName: 'Graph User One',
    });
    owner2 = await User.create({
      email: 'graph2@example.com',
      passwordHash: 'hashed_pw_2',
      displayName: 'Graph User Two',
    });
  });

  it('validates ObjectIds strictly and maps MaxTimeMSExpired to 504 GraphQueryError', () => {
    const validId = new mongoose.Types.ObjectId().toString();
    assert.ok(assertValidObjectId(validId, 'paperId') instanceof mongoose.Types.ObjectId);

    assert.throws(
      () => assertValidObjectId('not-a-valid-id', 'paperId'),
      (err) => err instanceof GraphQueryError && err.statusCode === 400 && err.code === 'INVALID_ID'
    );
    assert.throws(
      () => assertValidObjectId(null, 'paperId'),
      (err) => err instanceof GraphQueryError && err.statusCode === 400
    );

    const fakeQuery = { maxTimeMSCalledWith: null, maxTimeMS(ms) { this.maxTimeMSCalledWith = ms; return this; } };
    applyQueryTimeout(fakeQuery);
    assert.strictEqual(fakeQuery.maxTimeMSCalledWith, GRAPH_QUERY_TIMEOUT_MS);

    const mapped = mapGraphQueryError({ code: 50, codeName: 'MaxTimeMSExpired' });
    assert.ok(mapped instanceof GraphQueryError);
    assert.strictEqual(mapped.statusCode, 504);
    assert.strictEqual(mapped.code, 'GRAPH_QUERY_TIMEOUT');
  });

  it('enforces owner-scoped center paper lookup without exposing abstract or owner', async () => {
    const paper = await Paper.create({
      owner: owner1._id,
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani'],
      abstract: 'Private lengthy abstract text that should not be projected.',
      year: 2017,
      doi: '10.5555/attention-2017',
      tags: ['transformers'],
    });

    const found = await findOwnedCenterPaper({
      ownerId: owner1._id,
      paperId: paper._id.toString(),
    });
    assert.strictEqual(found.title, 'Attention Is All You Need');
    assert.strictEqual(found.abstract, undefined);
    assert.strictEqual(found.owner, undefined);

    await assert.rejects(
      () => findOwnedCenterPaper({ ownerId: owner2._id, paperId: paper._id.toString() }),
      (err) => err instanceof GraphQueryError && err.statusCode === 404 && err.code === 'PAPER_NOT_FOUND'
    );
  });

  it('serializes paper, external_paper, topic nodes and directed/undirected edges consistently', () => {
    const idA = new mongoose.Types.ObjectId('673d00000000000000000002');
    const idB = new mongoose.Types.ObjectId('673d00000000000000000001');
    const topicId = new mongoose.Types.ObjectId('673d00000000000000000010');
    const edgeId = new mongoose.Types.ObjectId('673d00000000000000000020');

    const paperNode = serializePaperNode(
      { _id: idA, title: 'Paper A', authors: ['Alice'], year: 2022, abstract: 'Secret', owner: 'u1' },
      { isCenter: true, hop: 0, relationsPresent: ['cites'] }
    );
    assert.strictEqual(paperNode.id, `paper:${idA.toString()}`);
    assert.strictEqual(paperNode.type, 'paper');
    assert.strictEqual(paperNode.isCenter, true);
    assert.strictEqual(paperNode.data.abstract, undefined);
    assert.strictEqual(paperNode.data.owner, undefined);

    const extNode = serializeExternalPaperNode({
      targetExternalKey: 'doi:10.1000/ext',
      targetDoi: '10.1000/ext',
      targetMetadata: { title: 'External', authors: ['Bob'], year: 2020, venue: 'ICML' },
    });
    assert.strictEqual(extNode.id, 'ext:doi:10.1000/ext');
    assert.strictEqual(extNode.type, 'external_paper');
    assert.strictEqual(extNode.entityId, null);

    const topicNode = serializeTopicNode(
      { _id: topicId, name: 'NLP', slug: 'nlp', color: '#4F46E5', source: 'user_manual' },
      { linkedPaperCount: 4 }
    );
    assert.strictEqual(topicNode.id, `topic:${topicId.toString()}`);
    assert.strictEqual(topicNode.data.linkedPaperCount, 4);

    const citeEdge = serializeCitationEdge({
      _id: edgeId,
      sourcePaper: idA,
      targetPaper: idB,
      provenance: { source: 'openalex', externalId: 'W123' },
    });
    assert.strictEqual(citeEdge.direction, 'directed');
    assert.strictEqual(citeEdge.resolution, 'internal');
    assert.strictEqual(citeEdge.persisted, true);

    const topicEdge = serializeTopicMembershipEdge({
      _id: edgeId,
      sourcePaper: idA,
      targetTopic: topicId,
      provenance: { source: 'converted_tag' },
    });
    assert.strictEqual(topicEdge.type, 'topic_membership');
    assert.strictEqual(topicEdge.target, `topic:${topicId.toString()}`);

    // Canonical undirected ID + negative raw cosine score preserved
    const semEdge = serializeSemanticSimilarityEdge({ paperIdA: idA, paperIdB: idB, score: -0.25 });
    assert.strictEqual(semEdge.id, `sem:${idB.toString()}:${idA.toString()}`);
    assert.strictEqual(semEdge.source, `paper:${idB.toString()}`);
    assert.strictEqual(semEdge.target, `paper:${idA.toString()}`);
    assert.strictEqual(semEdge.direction, 'undirected');
    assert.strictEqual(semEdge.persisted, false);
    assert.strictEqual(semEdge.score, -0.25);
  });

  it('deduplicates nodes, preserves referential integrity on truncation, and reports truncatedByCategory', () => {
    const centerId = new mongoose.Types.ObjectId('673d00000000000000000001');
    const id2 = new mongoose.Types.ObjectId('673d00000000000000000002');
    const id3 = new mongoose.Types.ObjectId('673d00000000000000000003');

    const acc = createGraphAccumulator({
      centerPaperId: centerId,
      query: { relations: ['cites', 'topic'], depth: 1 },
      maxNodes: 2,
      maxEdges: 5,
    });

    assert.strictEqual(
      acc.addNode(serializePaperNode({ _id: centerId, title: 'Center', authors: ['A'] }, { isCenter: true, hop: 0, relationsPresent: ['cites'] })),
      true
    );
    assert.strictEqual(
      acc.addNode(serializePaperNode({ _id: id2, title: 'Neighbor 2', authors: ['B'] }, { hop: 1, relationsPresent: ['cites'] }), 'cites'),
      true
    );
    // Merge second relation onto existing id2 node without duplicating or hitting maxNodes
    assert.strictEqual(
      acc.addNode(serializePaperNode({ _id: id2, title: 'Neighbor 2', authors: ['B'] }, { sharedTopicCount: 2, relationsPresent: ['topic'] }), 'topic'),
      true
    );
    // Third distinct node exceeds maxNodes=2
    assert.strictEqual(
      acc.addNode(serializePaperNode({ _id: id3, title: 'Neighbor 3', authors: ['C'] }, { hop: 1, relationsPresent: ['topic'] }), 'topic'),
      false
    );

    // Edge referencing omitted id3 must NOT be admitted
    assert.strictEqual(
      acc.addEdge(
        serializeCitationEdge({
          _id: new mongoose.Types.ObjectId(),
          sourcePaper: centerId,
          targetPaper: id3,
        }),
        'topic'
      ),
      false
    );

    // Edge between admitted center and id2 succeeds
    assert.strictEqual(
      acc.addEdge(
        serializeCitationEdge({
          _id: new mongoose.Types.ObjectId(),
          sourcePaper: centerId,
          targetPaper: id2,
        }),
        'cites'
      ),
      true
    );

    const response = acc.toResponse();
    assert.strictEqual(response.nodes.length, 2);
    assert.strictEqual(response.edges.length, 1);
    assert.deepStrictEqual(response.nodes[1].relationsPresent, ['cites', 'topic']);
    assert.strictEqual(response.nodes[1].sharedTopicCount, 2);
    assert.strictEqual(response.meta.truncated, true);
    assert.deepStrictEqual(response.meta.truncationReasons, ['MAX_NODES_REACHED']);
    assert.deepStrictEqual(response.meta.truncatedByCategory, {
      cites: false,
      topic: true,
      semantic: false,
    });
    assert.strictEqual(response.meta.semantic.status, 'not_requested');
  });

  describe('getCitationNeighborhood (P8-05D Task 2)', () => {
    it('validates citation query parameters and rejects out-of-range or invalid inputs with 400', () => {
      const defaults = parseCitationQueryParams({});
      assert.deepStrictEqual(defaults, {
        direction: 'both',
        depth: 1,
        includeExternal: true,
        maxNodes: 60,
        maxEdges: 120,
      });

      assert.throws(
        () => parseCitationQueryParams({ direction: 'sideways' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCitationQueryParams({ depth: 4 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCitationQueryParams({ maxNodes: 151 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCitationQueryParams({ maxEdges: 301 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCitationQueryParams({ includeExternal: 'yes' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCitationQueryParams({ unknownParam: '1' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400 && err.code === 'INVALID_GRAPH_QUERY'
      );
    });

    it('returns empty citation neighborhood cleanly when paper has no citations', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Isolated Paper', authors: ['A'], year: 2023 });
      const res = await getCitationNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() });

      assert.strictEqual(res.centerPaperId, center._id.toString());
      assert.strictEqual(res.nodes.length, 1);
      assert.strictEqual(res.nodes[0].isCenter, true);
      assert.strictEqual(res.edges.length, 0);
      assert.strictEqual(res.meta.truncated, false);
      assert.strictEqual(res.meta.semantic.status, 'not_requested');
    });

    it('supports outgoing, incoming, and both directions while preserving canonical edge direction', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2022 });
      const outPaper = await Paper.create({ owner: owner1._id, title: 'Cited Out', authors: ['B'], year: 2020 });
      const inPaper = await Paper.create({ owner: owner1._id, title: 'Citing In', authors: ['C'], year: 2024 });

      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: center._id, targetPaper: outPaper._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'cites', sourcePaper: inPaper._id, targetPaper: center._id, provenance: { source: 'openalex' } },
      ]);

      const outRes = await getCitationNeighborhood({ ownerId: owner1._id, paperId: center._id.toString(), direction: 'outgoing' });
      assert.strictEqual(outRes.nodes.length, 2);
      assert.strictEqual(outRes.edges.length, 1);
      assert.strictEqual(outRes.edges[0].source, `paper:${center._id}`);
      assert.strictEqual(outRes.edges[0].target, `paper:${outPaper._id}`);

      const inRes = await getCitationNeighborhood({ ownerId: owner1._id, paperId: center._id.toString(), direction: 'incoming' });
      assert.strictEqual(inRes.nodes.length, 2);
      assert.strictEqual(inRes.edges.length, 1);
      // Canonical direction source -> target preserved even when traversed incoming!
      assert.strictEqual(inRes.edges[0].source, `paper:${inPaper._id}`);
      assert.strictEqual(inRes.edges[0].target, `paper:${center._id}`);

      const bothRes = await getCitationNeighborhood({ ownerId: owner1._id, paperId: center._id.toString(), direction: 'both' });
      assert.strictEqual(bothRes.nodes.length, 3);
      assert.strictEqual(bothRes.edges.length, 2);
    });

    it('traverses multi-hop depth 1..3, tracks hop distance, and handles cycles without duplicate nodes or edges', async () => {
      const pA = await Paper.create({ owner: owner1._id, title: 'Paper A', authors: ['A'], year: 2020 });
      const pB = await Paper.create({ owner: owner1._id, title: 'Paper B', authors: ['B'], year: 2021 });
      const pC = await Paper.create({ owner: owner1._id, title: 'Paper C', authors: ['C'], year: 2022 });
      const pD = await Paper.create({ owner: owner1._id, title: 'Paper D', authors: ['D'], year: 2023 });

      // A -> B -> C -> A (cycle) and C -> D (hop 3)
      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: pA._id, targetPaper: pB._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'cites', sourcePaper: pB._id, targetPaper: pC._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'cites', sourcePaper: pC._id, targetPaper: pA._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'cites', sourcePaper: pC._id, targetPaper: pD._id, provenance: { source: 'user_manual' } },
      ]);

      const depth2 = await getCitationNeighborhood({
        ownerId: owner1._id,
        paperId: pA._id.toString(),
        direction: 'outgoing',
        depth: 2,
      });
      assert.strictEqual(depth2.nodes.length, 3); // A, B, C
      assert.strictEqual(depth2.edges.length, 2); // A->B, B->C
      assert.strictEqual(depth2.nodes.find((n) => n.entityId === pB._id.toString()).hop, 1);
      assert.strictEqual(depth2.nodes.find((n) => n.entityId === pC._id.toString()).hop, 2);

      const depth3 = await getCitationNeighborhood({
        ownerId: owner1._id,
        paperId: pA._id.toString(),
        direction: 'outgoing',
        depth: 3,
      });
      assert.strictEqual(depth3.nodes.length, 4); // A, B, C, D (no duplicate A from cycle!)
      assert.strictEqual(depth3.edges.length, 4); // A->B, B->C, C->A, C->D
      assert.strictEqual(depth3.nodes.find((n) => n.entityId === pD._id.toString()).hop, 3);
    });

    it('deduplicates shared external citation nodes and respects includeExternal=false', async () => {
      const pA = await Paper.create({ owner: owner1._id, title: 'Paper A', authors: ['A'], year: 2022 });
      const pB = await Paper.create({ owner: owner1._id, title: 'Paper B', authors: ['B'], year: 2023 });

      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: pA._id, targetPaper: pB._id, provenance: { source: 'user_manual' } },
        {
          owner: owner1._id,
          type: 'cites',
          sourcePaper: pA._id,
          targetPaper: null,
          targetExternalKey: 'doi:10.1038/nature14539',
          targetDoi: '10.1038/nature14539',
          targetMetadata: { title: 'Deep learning', authors: ['LeCun'], year: 2015, venue: 'Nature' },
          provenance: { source: 'crossref' },
        },
        {
          owner: owner1._id,
          type: 'cites',
          sourcePaper: pB._id,
          targetPaper: null,
          targetExternalKey: 'doi:10.1038/nature14539',
          targetDoi: '10.1038/nature14539',
          targetMetadata: { title: 'Deep learning', authors: ['LeCun'], year: 2015, venue: 'Nature' },
          provenance: { source: 'openalex' },
        },
      ]);

      const withExt = await getCitationNeighborhood({
        ownerId: owner1._id,
        paperId: pA._id.toString(),
        direction: 'outgoing',
        depth: 2,
        includeExternal: true,
      });
      const extNodes = withExt.nodes.filter((n) => n.type === 'external_paper');
      assert.strictEqual(extNodes.length, 1);
      assert.strictEqual(extNodes[0].id, 'ext:doi:10.1038/nature14539');
      assert.strictEqual(withExt.edges.length, 3);

      const withoutExt = await getCitationNeighborhood({
        ownerId: owner1._id,
        paperId: pA._id.toString(),
        direction: 'outgoing',
        depth: 2,
        includeExternal: false,
      });
      assert.strictEqual(withoutExt.nodes.filter((n) => n.type === 'external_paper').length, 0);
      assert.strictEqual(withoutExt.edges.length, 1);
    });

    it('skips missing/deleted internal paper targets safely and enforces cross-user isolation', async () => {
      const pA = await Paper.create({ owner: owner1._id, title: 'Owned Center', authors: ['A'], year: 2022 });
      const missingPaperId = new mongoose.Types.ObjectId();
      const owner2Paper = await Paper.create({ owner: owner2._id, title: 'Owner2 Paper', authors: ['Z'], year: 2022 });

      // Orphan edge inside owner1 + cross-owner edge on owner2
      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: pA._id, targetPaper: missingPaperId, provenance: { source: 'user_manual' } },
        { owner: owner2._id, type: 'cites', sourcePaper: owner2Paper._id, targetPaper: pA._id, provenance: { source: 'user_manual' } },
      ]);

      const res = await getCitationNeighborhood({ ownerId: owner1._id, paperId: pA._id.toString(), direction: 'both' });
      assert.strictEqual(res.nodes.length, 1);
      assert.strictEqual(res.edges.length, 0);
      assert.strictEqual(res.meta.truncated, false);

      await assert.rejects(
        () => getCitationNeighborhood({ ownerId: owner2._id, paperId: pA._id.toString() }),
        (err) => err instanceof GraphQueryError && err.statusCode === 404
      );
    });

    it('enforces maxNodes and maxEdges limits with referential integrity under truncation', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2022 });
      const targets = await Paper.create([
        { owner: owner1._id, title: 'T1', authors: ['B'], year: 2021 },
        { owner: owner1._id, title: 'T2', authors: ['C'], year: 2021 },
        { owner: owner1._id, title: 'T3', authors: ['D'], year: 2021 },
      ]);
      await GraphEdge.create(
        targets.map((t) => ({
          owner: owner1._id,
          type: 'cites',
          sourcePaper: center._id,
          targetPaper: t._id,
          provenance: { source: 'user_manual' },
        }))
      );

      const nodeLimited = await getCitationNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        direction: 'outgoing',
        maxNodes: 2,
      });
      assert.strictEqual(nodeLimited.nodes.length, 2);
      assert.strictEqual(nodeLimited.edges.length, 1);
      assert.strictEqual(nodeLimited.meta.truncated, true);
      assert.strictEqual(nodeLimited.meta.truncatedByCategory.cites, true);
      assert.ok(nodeLimited.meta.truncationReasons.includes('MAX_NODES_REACHED'));
      const nodeIds = new Set(nodeLimited.nodes.map((n) => n.id));
      for (const e of nodeLimited.edges) {
        assert.ok(nodeIds.has(e.source) && nodeIds.has(e.target));
      }

      const edgeLimited = await getCitationNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        direction: 'outgoing',
        maxEdges: 2,
      });
      assert.strictEqual(edgeLimited.edges.length, 2);
      assert.strictEqual(edgeLimited.meta.truncated, true);
      assert.ok(edgeLimited.meta.truncationReasons.includes('MAX_EDGES_REACHED'));
    });

    it('maps GraphEdge query timeout (MaxTimeMSExpired) cleanly to 504 GraphQueryError', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Timeout Center', authors: ['A'], year: 2022 });
      const origFind = GraphEdge.find;
      GraphEdge.find = () => ({
        select() { return this; },
        sort() { return this; },
        lean() { return this; },
        maxTimeMS() {
          const err = new Error('operation exceeded time limit');
          err.code = 50;
          err.codeName = 'MaxTimeMSExpired';
          return Promise.reject(err);
        },
      });

      try {
        await assert.rejects(
          () => getCitationNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() }),
          (err) => err instanceof GraphQueryError && err.statusCode === 504 && err.code === 'GRAPH_QUERY_TIMEOUT'
        );
      } finally {
        GraphEdge.find = origFind;
      }
    });
  });

  describe('getTopicNeighborhood (P8-05D Task 3)', () => {
    it('validates topic query parameters, topicIds, and hard caps', () => {
      const defaults = parseTopicQueryParams({});
      assert.deepStrictEqual(defaults, {
        topicIds: [],
        maxTopics: 20,
        maxPeers: 30,
        maxNodes: 150,
        maxEdges: 300,
      });

      const id1 = new mongoose.Types.ObjectId().toString();
      const parsed = parseTopicQueryParams({ topicIds: `${id1}, ${id1}` });
      assert.strictEqual(parsed.topicIds.length, 1);
      assert.strictEqual(parsed.topicIds[0].toString(), id1);

      assert.throws(
        () => parseTopicQueryParams({ topicIds: 'bad-id' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseTopicQueryParams({ topicIds: `${id1},` }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseTopicQueryParams({ maxTopics: 51 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseTopicQueryParams({ maxPeers: 101 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseTopicQueryParams({ unknownParam: '1' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400 && err.code === 'INVALID_GRAPH_QUERY'
      );
    });

    it('handles center paper with no topics and topic with no peer papers', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'No Topics Paper', authors: ['A'], year: 2023 });
      const emptyRes = await getTopicNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() });
      assert.strictEqual(emptyRes.nodes.length, 1);
      assert.strictEqual(emptyRes.edges.length, 0);
      assert.strictEqual(emptyRes.meta.truncated, false);
      assert.strictEqual(emptyRes.meta.semantic.status, 'not_requested');

      const soloTopic = await Topic.create({ owner: owner1._id, name: 'Solo Topic', slug: 'solo-topic' });
      await GraphEdge.create({
        owner: owner1._id,
        type: 'topic_membership',
        sourcePaper: center._id,
        targetTopic: soloTopic._id,
        provenance: { source: 'user_manual' },
      });

      const soloRes = await getTopicNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() });
      assert.strictEqual(soloRes.nodes.length, 2);
      assert.strictEqual(soloRes.edges.length, 1);
      const tNode = soloRes.nodes.find((n) => n.type === 'topic');
      assert.strictEqual(tNode.data.linkedPaperCount, 1);
    });

    it('ranks peers by shared topic count DESC with deterministic tie-breaking', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2023 });
      const peerTwoShared = await Paper.create({ owner: owner1._id, title: 'Two Shared', authors: ['B'], year: 2022 });
      const peerTieA = await Paper.create({ owner: owner1._id, title: 'Tie A', authors: ['C'], year: 2021 });
      const peerTieB = await Paper.create({ owner: owner1._id, title: 'Tie B', authors: ['D'], year: 2021 });

      const [t1, t2] = await Topic.create([
        { owner: owner1._id, name: 'Transformers', slug: 'transformers' },
        { owner: owner1._id, name: 'Attention', slug: 'attention', source: 'converted_tag' },
      ]);

      await GraphEdge.create([
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: t1._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: t2._id, provenance: { source: 'converted_tag' } },
        // peerTwoShared shares both t1 and t2
        { owner: owner1._id, type: 'topic_membership', sourcePaper: peerTwoShared._id, targetTopic: t1._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: peerTwoShared._id, targetTopic: t2._id, provenance: { source: 'converted_tag' } },
        // peerTieA and peerTieB each share 1 topic (t1)
        { owner: owner1._id, type: 'topic_membership', sourcePaper: peerTieA._id, targetTopic: t1._id, createdAt: new Date('2026-01-01T00:00:00Z'), provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: peerTieB._id, targetTopic: t1._id, createdAt: new Date('2026-02-01T00:00:00Z'), provenance: { source: 'user_manual' } },
      ]);

      const res = await getTopicNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() });
      const peerNodes = res.nodes.filter((n) => n.type === 'paper' && !n.isCenter);
      assert.strictEqual(peerNodes.length, 3);
      assert.strictEqual(peerNodes[0].entityId, peerTwoShared._id.toString());
      assert.strictEqual(peerNodes[0].sharedTopicCount, 2);
      // Tie-breaker: latestEdgeAt DESC -> peerTieB before peerTieA
      assert.strictEqual(peerNodes[1].entityId, peerTieB._id.toString());
      assert.strictEqual(peerNodes[1].sharedTopicCount, 1);
      assert.strictEqual(peerNodes[2].entityId, peerTieA._id.toString());
      assert.strictEqual(res.edges.length, 6);
    });

    it('applies intersection semantics for topicIds and rejects nonexistent or cross-owner topicIds with 404', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2023 });
      const peer = await Paper.create({ owner: owner1._id, title: 'Peer', authors: ['B'], year: 2023 });
      const [tLinked, tUnlinked] = await Topic.create([
        { owner: owner1._id, name: 'Linked Topic', slug: 'linked-topic' },
        { owner: owner1._id, name: 'Unlinked Topic', slug: 'unlinked-topic' },
      ]);
      const foreignTopic = await Topic.create({ owner: owner2._id, name: 'Foreign Topic', slug: 'foreign-topic' });

      await GraphEdge.create([
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: tLinked._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: peer._id, targetTopic: tLinked._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: peer._id, targetTopic: tUnlinked._id, provenance: { source: 'user_manual' } },
      ]);

      // Requesting both tLinked and tUnlinked only includes tLinked (intersection with center's topics)
      const filtered = await getTopicNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        topicIds: `${tLinked._id},${tUnlinked._id}`,
      });
      assert.strictEqual(filtered.nodes.filter((n) => n.type === 'topic').length, 1);
      assert.strictEqual(filtered.nodes.find((n) => n.type === 'topic').entityId, tLinked._id.toString());

      // Requesting only tUnlinked -> empty intersection
      const emptyIntersection = await getTopicNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        topicIds: tUnlinked._id.toString(),
      });
      assert.strictEqual(emptyIntersection.nodes.length, 1);
      assert.strictEqual(emptyIntersection.edges.length, 0);

      // Cross-owner or nonexistent topicId -> 404
      await assert.rejects(
        () => getTopicNeighborhood({
          ownerId: owner1._id,
          paperId: center._id.toString(),
          topicIds: foreignTopic._id.toString(),
        }),
        (err) => err instanceof GraphQueryError && err.statusCode === 404 && err.code === 'TOPIC_NOT_FOUND'
      );
      await assert.rejects(
        () => getTopicNeighborhood({
          ownerId: owner1._id,
          paperId: center._id.toString(),
          topicIds: new mongoose.Types.ObjectId().toString(),
        }),
        (err) => err instanceof GraphQueryError && err.statusCode === 404 && err.code === 'TOPIC_NOT_FOUND'
      );
    });

    it('skips missing/deleted peer papers, enforces maxTopics/maxPeers/maxNodes/maxEdges truncation, and isolates owners', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2023 });
      const p1 = await Paper.create({ owner: owner1._id, title: 'Peer 1', authors: ['B'], year: 2022 });
      const p2 = await Paper.create({ owner: owner1._id, title: 'Peer 2', authors: ['C'], year: 2021 });
      const missingPeerId = new mongoose.Types.ObjectId();

      const [tA, tB] = await Topic.create([
        { owner: owner1._id, name: 'Alpha Topic', slug: 'alpha-topic' },
        { owner: owner1._id, name: 'Beta Topic', slug: 'beta-topic' },
      ]);

      await GraphEdge.create([
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: tA._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: tB._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: p1._id, targetTopic: tA._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: p2._id, targetTopic: tA._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: missingPeerId, targetTopic: tA._id, provenance: { source: 'user_manual' } },
      ]);

      // maxTopics=1 -> Alpha Topic admitted, Beta truncated
      const topicTrunc = await getTopicNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        maxTopics: 1,
      });
      assert.strictEqual(topicTrunc.nodes.filter((n) => n.type === 'topic').length, 1);
      // missingPeerId skipped, only center + tA + p1 + p2 = 4 nodes
      assert.strictEqual(topicTrunc.nodes.length, 4);
      assert.strictEqual(topicTrunc.meta.truncated, true);
      assert.strictEqual(topicTrunc.meta.truncatedByCategory.topic, true);
      assert.ok(topicTrunc.meta.truncationReasons.includes('MAX_TOPICS_REACHED'));

      // maxPeers=1 -> MAX_TOPIC_PEERS_REACHED
      const peerTrunc = await getTopicNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        maxTopics: 1,
        maxPeers: 1,
      });
      assert.strictEqual(peerTrunc.nodes.filter((n) => n.type === 'paper' && !n.isCenter).length, 1);
      assert.ok(peerTrunc.meta.truncationReasons.includes('MAX_TOPIC_PEERS_REACHED'));

      // maxNodes=2 -> center + tA only, referential integrity preserved
      const nodeBudget = await getTopicNeighborhood({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        maxNodes: 2,
      });
      assert.strictEqual(nodeBudget.nodes.length, 2);
      assert.strictEqual(nodeBudget.edges.length, 1);
      assert.ok(nodeBudget.meta.truncationReasons.includes('MAX_NODES_REACHED'));

      // Cross-user isolation on center paper
      await assert.rejects(
        () => getTopicNeighborhood({ ownerId: owner2._id, paperId: center._id.toString() }),
        (err) => err instanceof GraphQueryError && err.statusCode === 404
      );
    });
  });

  describe('getSemanticNeighborhood (P8-05D Task 4)', () => {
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

    it('validates semantic query parameters including -1..1 minScore and limit hard cap 25', () => {
      const defaults = parseSemanticQueryParams({});
      assert.deepStrictEqual(defaults, {
        minScore: 0.55,
        limit: 10,
        maxNodes: 150,
        maxEdges: 300,
      });

      assert.strictEqual(parseSemanticQueryParams({ minScore: '-1' }).minScore, -1);
      assert.strictEqual(parseSemanticQueryParams({ minScore: 0 }).minScore, 0);
      assert.strictEqual(parseSemanticQueryParams({ minScore: 1, limit: 25 }).limit, 25);

      assert.throws(
        () => parseSemanticQueryParams({ minScore: -1.01 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseSemanticQueryParams({ minScore: 1.01 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseSemanticQueryParams({ minScore: 'NaN' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseSemanticQueryParams({ limit: 26 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseSemanticQueryParams({ unknownParam: '1' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400 && err.code === 'INVALID_GRAPH_QUERY'
      );
    });

    it('ranks positive, zero, and negative cosine scores without clamping, respects thresholds/limits, and performs zero DB/Gemini writes', async () => {
      const dims = config.embeddingDimensions;
      const center = await Paper.create({
        owner: owner1._id,
        title: 'Center Paper',
        authors: ['Alice'],
        abstract: 'Sensitive abstract that must not be serialized in nodes.',
        year: 2024,
      });
      const pHigh = await Paper.create({ owner: owner1._id, title: 'High Sim', authors: ['B'], year: 2023 });
      const pBoundary = await Paper.create({ owner: owner1._id, title: 'Zero Sim', authors: ['C'], year: 2022 });
      const pNeg = await Paper.create({ owner: owner1._id, title: 'Neg Sim', authors: ['D'], year: 2021 });
      const pTieOld = await Paper.create({
        owner: owner1._id,
        title: 'Tie Old',
        authors: ['E'],
        year: 2020,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      });
      const pTieNew = await Paper.create({
        owner: owner1._id,
        title: 'Tie New',
        authors: ['F'],
        year: 2020,
        createdAt: new Date('2026-02-01T00:00:00Z'),
      });

      await createCompletedEmbedding(owner1._id, center, makeUnitBasisVector(dims, { 0: 1 }));
      await createCompletedEmbedding(owner1._id, pHigh, makeUnitBasisVector(dims, { 0: 0.8, 1: 0.6 })); // dot 0.8
      await createCompletedEmbedding(owner1._id, pBoundary, makeUnitBasisVector(dims, { 1: 1 })); // orthogonal -> 0
      await createCompletedEmbedding(owner1._id, pNeg, makeUnitBasisVector(dims, { 0: -0.5, 1: Math.sqrt(0.75) })); // dot -0.5
      await createCompletedEmbedding(owner1._id, pTieOld, makeUnitBasisVector(dims, { 0: 0.6, 2: 0.8 })); // dot 0.6
      await createCompletedEmbedding(owner1._id, pTieNew, makeUnitBasisVector(dims, { 0: 0.6, 3: 0.8 })); // dot 0.6

      const originalFetch = globalThis.fetch;
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls++;
        throw new Error('fetch must not be called');
      };

      try {
        // Default minScore=0.55 -> includes pHigh (0.8), pTieNew (0.6), pTieOld (0.6)
        const defaultRes = await getSemanticNeighborhood({
          ownerId: owner1._id,
          paperId: center._id.toString(),
        });
        assert.strictEqual(fetchCalls, 0);
        assert.strictEqual(defaultRes.meta.semantic.status, 'ready');
        assert.strictEqual(defaultRes.meta.semantic.computed, true);
        assert.strictEqual(defaultRes.meta.semantic.evaluatedCandidates, 5);
        assert.strictEqual(defaultRes.meta.semantic.matchedNeighbors, 3);
        assert.strictEqual(defaultRes.edges.length, 3);
        assert.strictEqual(defaultRes.edges[0].persisted, false);
        assert.strictEqual(defaultRes.edges[0].direction, 'undirected');
        assert.strictEqual(defaultRes.edges[0].provenance.source, 'embedding_cosine');

        const neighbors = defaultRes.nodes.filter((n) => !n.isCenter);
        assert.strictEqual(neighbors[0].entityId, pHigh._id.toString());
        assert.strictEqual(neighbors[1].entityId, pTieNew._id.toString());
        assert.strictEqual(neighbors[2].entityId, pTieOld._id.toString());
        // Never expose abstract or vector
        for (const n of defaultRes.nodes) {
          assert.strictEqual(n.data.abstract, undefined);
          assert.strictEqual(n.data.vector, undefined);
        }

        // minScore=-1 preserves zero and negative raw cosine scores!
        const allRes = await getSemanticNeighborhood({
          ownerId: owner1._id,
          paperId: center._id.toString(),
          minScore: -1,
        });
        assert.strictEqual(allRes.edges.length, 5);
        const negNode = allRes.nodes.find((n) => n.entityId === pNeg._id.toString());
        const zeroNode = allRes.nodes.find((n) => n.entityId === pBoundary._id.toString());
        assert.ok(Math.abs(negNode.similarityScore - -0.5) < 1e-12);
        assert.strictEqual(zeroNode.similarityScore, 0);

        // limit=2 triggers SEMANTIC_LIMIT_APPLIED truncation
        const limitedRes = await getSemanticNeighborhood({
          ownerId: owner1._id,
          paperId: center._id.toString(),
          limit: 2,
        });
        assert.strictEqual(limitedRes.edges.length, 2);
        assert.strictEqual(limitedRes.meta.truncated, true);
        assert.strictEqual(limitedRes.meta.truncatedByCategory.semantic, true);
        assert.ok(limitedRes.meta.truncationReasons.includes('SEMANTIC_LIMIT_APPLIED'));

        // Zero GraphEdge persistence side effects
        assert.strictEqual(await GraphEdge.countDocuments({}), 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('reports missing, pending, processing, failed, outdated, stale, and incompatible center embedding states cleanly', async () => {
      const dims = config.embeddingDimensions;
      const pMissing = await Paper.create({ owner: owner1._id, title: 'Missing', authors: ['A'], year: 2024 });
      const missingRes = await getSemanticNeighborhood({ ownerId: owner1._id, paperId: pMissing._id.toString() });
      assert.strictEqual(missingRes.meta.semantic.status, 'missing');
      assert.strictEqual(missingRes.edges.length, 0);

      for (const status of ['pending', 'processing', 'failed', 'outdated']) {
        const pState = await Paper.create({ owner: owner1._id, title: `Paper ${status}`, authors: ['A'], year: 2024 });
        const prep = preparePaperEmbeddingContent(pState, TEMPLATE_VERSION);
        await PaperEmbedding.create({
          owner: owner1._id,
          paper: pState._id,
          provider: config.embeddingProvider,
          model: config.embeddingModel,
          dimensions: dims,
          contentVersion: prep.contentVersion,
          contentHash: prep.contentHash,
          status,
        });
        const stateRes = await getSemanticNeighborhood({ ownerId: owner1._id, paperId: pState._id.toString() });
        assert.strictEqual(stateRes.meta.semantic.status, status);
        assert.strictEqual(stateRes.meta.semantic.embeddingStatus, status);
        assert.strictEqual(stateRes.meta.semantic.computed, false);
        assert.strictEqual(stateRes.edges.length, 0);
      }

      // Stale (completed but mismatched contentHash)
      const pStale = await Paper.create({ owner: owner1._id, title: 'Stale Paper', authors: ['A'], year: 2024 });
      await createCompletedEmbedding(owner1._id, pStale, makeUnitBasisVector(dims, { 0: 1 }), {
        contentHash: '0'.repeat(64),
      });
      const staleRes = await getSemanticNeighborhood({ ownerId: owner1._id, paperId: pStale._id.toString() });
      assert.strictEqual(staleRes.meta.semantic.status, 'stale');
      assert.strictEqual(staleRes.meta.semantic.computed, false);

      // Incompatible (different model / dimensions)
      const pIncompat = await Paper.create({ owner: owner1._id, title: 'Incompat Paper', authors: ['A'], year: 2024 });
      const prepIncompat = preparePaperEmbeddingContent(pIncompat, TEMPLATE_VERSION);
      await PaperEmbedding.create({
        owner: owner1._id,
        paper: pIncompat._id,
        provider: config.embeddingProvider,
        model: 'other-embedding-model',
        dimensions: 384,
        contentVersion: prepIncompat.contentVersion,
        contentHash: prepIncompat.contentHash,
        status: 'completed',
        vector: makeUnitBasisVector(384, { 0: 1 }),
      });
      const incompatRes = await getSemanticNeighborhood({ ownerId: owner1._id, paperId: pIncompat._id.toString() });
      assert.strictEqual(incompatRes.meta.semantic.status, 'incompatible');
      assert.strictEqual(incompatRes.edges.length, 0);
    });

    it('skips orphan, cross-owner, stale, and invalid-vector candidates safely and handles empty neighborhoods & timeouts', async () => {
      const dims = config.embeddingDimensions;
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2024 });
      await createCompletedEmbedding(owner1._id, center, makeUnitBasisVector(dims, { 0: 1 }));

      // Empty semantic neighborhood when center is ready with 0 candidates
      const emptyRes = await getSemanticNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() });
      assert.strictEqual(emptyRes.meta.semantic.status, 'ready');
      assert.strictEqual(emptyRes.meta.semantic.evaluatedCandidates, 0);
      assert.strictEqual(emptyRes.edges.length, 0);

      // Add stale candidate, orphan candidate, and owner2 candidate
      const pStaleCand = await Paper.create({ owner: owner1._id, title: 'Stale Cand', authors: ['B'], year: 2023 });
      await createCompletedEmbedding(owner1._id, pStaleCand, makeUnitBasisVector(dims, { 0: 1 }), {
        contentHash: 'stale_hash',
      });

      const deletedPaperId = new mongoose.Types.ObjectId();
      await PaperEmbedding.create({
        owner: owner1._id,
        paper: deletedPaperId,
        provider: config.embeddingProvider,
        model: config.embeddingModel,
        dimensions: dims,
        contentVersion: TEMPLATE_VERSION,
        contentHash: 'orphan_hash',
        status: 'completed',
        vector: makeUnitBasisVector(dims, { 0: 1 }),
      });

      const owner2Paper = await Paper.create({ owner: owner2._id, title: 'Owner2 Paper', authors: ['Z'], year: 2023 });
      await createCompletedEmbedding(owner2._id, owner2Paper, makeUnitBasisVector(dims, { 0: 1 }));

      const filteredRes = await getSemanticNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() });
      assert.strictEqual(filteredRes.meta.semantic.status, 'ready');
      assert.strictEqual(filteredRes.meta.semantic.evaluatedCandidates, 0);
      assert.strictEqual(filteredRes.meta.semantic.skippedCandidates, 2);
      assert.strictEqual(filteredRes.edges.length, 0);

      // Query timeout maps cleanly to 504
      const origFindOne = PaperEmbedding.findOne;
      PaperEmbedding.findOne = () => ({
        select() { return this; },
        lean() { return this; },
        maxTimeMS() {
          const err = new Error('operation exceeded time limit');
          err.code = 50;
          err.codeName = 'MaxTimeMSExpired';
          return Promise.reject(err);
        },
      });
      try {
        await assert.rejects(
          () => getSemanticNeighborhood({ ownerId: owner1._id, paperId: center._id.toString() }),
          (err) => err instanceof GraphQueryError && err.statusCode === 504 && err.code === 'GRAPH_QUERY_TIMEOUT'
        );
      } finally {
        PaperEmbedding.findOne = origFindOne;
      }
    });
  });

  describe('getPaperGraph (P8-05D Task 5 Combined Graph Assembly)', () => {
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

    it('validates combined graph query parameters, rejects duplicate/unknown relations and unknown keys', () => {
      const defaults = parseCombinedGraphQueryParams({});
      assert.deepStrictEqual(defaults, {
        relations: ['cites', 'topic', 'semantic'],
        depth: 1,
        direction: 'both',
        includeExternal: true,
        minScore: 0.55,
        semanticLimit: 10,
        maxTopics: 20,
        maxTopicPeers: 30,
        maxNodes: 80,
        maxEdges: 160,
      });

      assert.deepStrictEqual(parseCombinedGraphQueryParams({ relations: 'topic,cites' }).relations, ['topic', 'cites']);

      assert.throws(
        () => parseCombinedGraphQueryParams({ relations: 'cites,unknown' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCombinedGraphQueryParams({ relations: 'cites,cites' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCombinedGraphQueryParams({ relations: 'cites,,topic' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCombinedGraphQueryParams({ depth: 3 }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
      assert.throws(
        () => parseCombinedGraphQueryParams({ unknownParam: '1' }),
        (err) => err instanceof GraphQueryError && err.statusCode === 400
      );
    });

    it('merges overlapping paper nodes across cites, topic, and semantic without duplication and preserves edge types', async () => {
      const dims = config.embeddingDimensions;
      const center = await Paper.create({ owner: owner1._id, title: 'Center', authors: ['A'], year: 2024 });
      const multiPeer = await Paper.create({ owner: owner1._id, title: 'Multi Peer', authors: ['B'], year: 2023 });
      const citeOnly = await Paper.create({ owner: owner1._id, title: 'Cite Only', authors: ['C'], year: 2022 });
      const topic = await Topic.create({ owner: owner1._id, name: 'Graph Theory', slug: 'graph-theory' });

      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: center._id, targetPaper: multiPeer._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'cites', sourcePaper: citeOnly._id, targetPaper: center._id, provenance: { source: 'openalex' } },
        {
          owner: owner1._id,
          type: 'cites',
          sourcePaper: center._id,
          targetPaper: null,
          targetExternalKey: 'doi:10.1000/ext-shared',
          targetDoi: '10.1000/ext-shared',
          targetMetadata: { title: 'Shared Ext', authors: ['X'], year: 2020, venue: 'Conf' },
          provenance: { source: 'crossref' },
        },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: topic._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: multiPeer._id, targetTopic: topic._id, provenance: { source: 'user_manual' } },
      ]);

      await createCompletedEmbedding(owner1._id, center, makeUnitBasisVector(dims, { 0: 1 }));
      await createCompletedEmbedding(owner1._id, multiPeer, makeUnitBasisVector(dims, { 0: 0.9, 1: Math.sqrt(0.19) }));

      const originalFetch = globalThis.fetch;
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls++;
        throw new Error('fetch must not be called');
      };

      try {
        const res = await getPaperGraph({ ownerId: owner1._id, paperId: center._id.toString() });
        assert.strictEqual(fetchCalls, 0);

        // Nodes: center, multiPeer (deduplicated across cites/topic/semantic), citeOnly, ext-shared, topic = 5
        assert.strictEqual(res.nodes.length, 5);
        const multiNode = res.nodes.find((n) => n.entityId === multiPeer._id.toString());
        assert.ok(multiNode);
        assert.deepStrictEqual(multiNode.relationsPresent.sort(), ['cites', 'semantic', 'topic']);
        assert.strictEqual(multiNode.sharedTopicCount, 1);
        assert.ok(Math.abs(multiNode.similarityScore - 0.9) < 1e-12);

        // Edges: 3 cites + 2 topic_membership + 1 virtual semantic = 6
        assert.strictEqual(res.edges.length, 6);
        assert.strictEqual(res.meta.counts.citationEdges, 3);
        assert.strictEqual(res.meta.counts.topicEdges, 2);
        assert.strictEqual(res.meta.counts.semanticEdges, 1);
        assert.strictEqual(res.meta.semantic.status, 'ready');
        assert.strictEqual(await GraphEdge.countDocuments({ type: 'semantic_similarity' }), 0);

        // Subset without semantic -> semantic.status = 'not_requested'
        const noSem = await getPaperGraph({
          ownerId: owner1._id,
          paperId: center._id.toString(),
          relations: 'cites,topic',
        });
        assert.strictEqual(noSem.meta.semantic.status, 'not_requested');
        assert.strictEqual(noSem.meta.counts.semanticEdges, 0);
        assert.strictEqual(noSem.meta.counts.citationEdges, 3);
        assert.strictEqual(noSem.meta.counts.topicEdges, 2);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('retains citation and topic results when semantic embedding is unavailable', async () => {
      const center = await Paper.create({ owner: owner1._id, title: 'No Embedding Center', authors: ['A'], year: 2024 });
      const cited = await Paper.create({ owner: owner1._id, title: 'Cited', authors: ['B'], year: 2023 });
      const topic = await Topic.create({ owner: owner1._id, name: 'Topic One', slug: 'topic-one' });

      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: center._id, targetPaper: cited._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: topic._id, provenance: { source: 'user_manual' } },
      ]);

      const res = await getPaperGraph({ ownerId: owner1._id, paperId: center._id.toString() });
      assert.strictEqual(res.meta.semantic.status, 'missing');
      assert.strictEqual(res.meta.counts.citationEdges, 1);
      assert.strictEqual(res.meta.counts.topicEdges, 1);
      assert.strictEqual(res.meta.counts.semanticEdges, 0);
      assert.strictEqual(res.nodes.length, 3);
    });

    it('enforces deterministic cites -> topic -> semantic priority, budget truncation, no dangling edges, empty graphs, and isolation', async () => {
      const dims = config.embeddingDimensions;
      const isolated = await Paper.create({ owner: owner1._id, title: 'Isolated', authors: ['A'], year: 2024 });
      const emptyRes = await getPaperGraph({ ownerId: owner1._id, paperId: isolated._id.toString() });
      assert.strictEqual(emptyRes.nodes.length, 1);
      assert.strictEqual(emptyRes.edges.length, 0);
      assert.strictEqual(emptyRes.meta.truncated, false);

      const center = await Paper.create({ owner: owner1._id, title: 'Budget Center', authors: ['A'], year: 2024 });
      const citeTarget = await Paper.create({ owner: owner1._id, title: 'Cite Target', authors: ['B'], year: 2023 });
      const semNeighbor = await Paper.create({ owner: owner1._id, title: 'Semantic Neighbor', authors: ['C'], year: 2023 });
      const topic = await Topic.create({ owner: owner1._id, name: 'Budget Topic', slug: 'budget-topic' });

      await GraphEdge.create([
        { owner: owner1._id, type: 'cites', sourcePaper: center._id, targetPaper: citeTarget._id, provenance: { source: 'user_manual' } },
        { owner: owner1._id, type: 'topic_membership', sourcePaper: center._id, targetTopic: topic._id, provenance: { source: 'user_manual' } },
      ]);
      await createCompletedEmbedding(owner1._id, center, makeUnitBasisVector(dims, { 0: 1 }));
      await createCompletedEmbedding(owner1._id, semNeighbor, makeUnitBasisVector(dims, { 0: 0.9, 1: Math.sqrt(0.19) }));

      // maxNodes=2 -> center + citeTarget admitted first (cites wins priority); topic & semantic truncated cleanly with 0 dangling edges!
      const tight = await getPaperGraph({
        ownerId: owner1._id,
        paperId: center._id.toString(),
        maxNodes: 2,
      });
      assert.strictEqual(tight.nodes.length, 2);
      assert.strictEqual(tight.edges.length, 1);
      assert.strictEqual(tight.edges[0].type, 'cites');
      assert.strictEqual(tight.meta.truncated, true);
      assert.strictEqual(tight.meta.truncatedByCategory.cites, false);
      assert.strictEqual(tight.meta.truncatedByCategory.topic, true);
      assert.strictEqual(tight.meta.truncatedByCategory.semantic, true);

      const nodeIdSet = new Set(tight.nodes.map((n) => n.id));
      for (const e of tight.edges) {
        assert.ok(nodeIdSet.has(e.source) && nodeIdSet.has(e.target));
      }

      // Cross-user isolation
      await assert.rejects(
        () => getPaperGraph({ ownerId: owner2._id, paperId: center._id.toString() }),
        (err) => err instanceof GraphQueryError && err.statusCode === 404
      );
    });
  });
});
