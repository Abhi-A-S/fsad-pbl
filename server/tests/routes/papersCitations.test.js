import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { Collection } from '../../src/models/Collection.js';
import { PaperEmbedding } from '../../src/models/PaperEmbedding.js';
import { GraphEdge } from '../../src/models/GraphEdge.js';
import { generateToken } from '../../src/utils/token.js';
import { config } from '../../src/config/env.js';
import { stopMongodProcess, closeHttpServer } from '../helpers/stopMongodProcess.js';

const TEST_DB_PATH = '/tmp/rf-papers-citations-route-test-db';
const TEST_PORT = 27036;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_papers_citations_route_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_papers_citations_route_test';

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
      throw new Error('Unable to establish MongoDB connection for papersCitations route tests.');
    }
  }
}

async function apiRequest(path, { method = 'GET', cookie = cookie1, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe('P8-05C Paper Citations & Deletion Lifecycle Routes', () => {
  before(async () => {
    await setupDatabaseConnection();
    await Promise.all([
      User.init(),
      Paper.init(),
      Collection.init(),
      PaperEmbedding.init(),
      GraphEdge.init(),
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
      Collection.deleteMany({}),
      PaperEmbedding.deleteMany({}),
      GraphEdge.deleteMany({}),
    ]);

    user1 = await User.create({
      email: 'citer1@example.com',
      passwordHash: 'hashed_pw_1',
      displayName: 'Citer One',
    });
    user2 = await User.create({
      email: 'citer2@example.com',
      passwordHash: 'hashed_pw_2',
      displayName: 'Citer Two',
    });

    cookie1 = `${config.cookieName}=${generateToken({ id: user1._id.toString(), email: user1.email })}`;
    cookie2 = `${config.cookieName}=${generateToken({ id: user2._id.toString(), email: user2.email })}`;
  });

  it('requires authentication and enforces owner isolation on citation endpoints', async () => {
    const p1 = await Paper.create({ owner: user1._id, title: 'Owned Paper', authors: ['A'], year: 2020 });

    const unauth = await apiRequest(`/api/papers/${p1._id}/citations`, { cookie: '' });
    assert.equal(unauth.status, 401);

    const crossOwner = await apiRequest(`/api/papers/${p1._id}/citations`, { cookie: cookie2 });
    assert.equal(crossOwner.status, 404);

    const invalidId = await apiRequest('/api/papers/not-an-id/citations');
    assert.equal(invalidId.status, 400);
  });

  it('supports manual internal/external citation CRUD, filtering, pagination, and promotion on createPaper', async () => {
    const pA = await Paper.create({
      owner: user1._id,
      title: 'Paper A',
      authors: ['Alice'],
      year: 2023,
      doi: '10.1000/paper-a',
    });
    const pB = await Paper.create({
      owner: user1._id,
      title: 'Paper B',
      authors: ['Bob'],
      year: 2021,
      doi: '10.1000/paper-b',
    });

    // Manual internal add -> 201, repeat -> 200 idempotent
    const addInt1 = await apiRequest(`/api/papers/${pA._id}/citations`, {
      method: 'POST',
      body: { targetPaperId: pB._id.toString() },
    });
    assert.equal(addInt1.status, 201);
    assert.equal(addInt1.data.created, true);
    assert.equal(addInt1.data.citation.isManual, true);
    assert.equal(addInt1.data.citation.resolution, 'internal');

    const addInt2 = await apiRequest(`/api/papers/${pA._id}/citations`, {
      method: 'POST',
      body: { targetPaperId: pB._id.toString() },
    });
    assert.equal(addInt2.status, 200);
    assert.equal(addInt2.data.created, false);

    // Self-citation rejected
    const selfRes = await apiRequest(`/api/papers/${pA._id}/citations`, {
      method: 'POST',
      body: { targetPaperId: pA._id.toString() },
    });
    assert.equal(selfRes.status, 400);

    // Manual external citation for future Paper C DOI
    const addExt = await apiRequest(`/api/papers/${pA._id}/citations`, {
      method: 'POST',
      body: {
        doi: '10.1000/future-paper-c',
        title: 'Future Paper C',
        authors: ['Carol'],
        year: 2022,
        venue: 'NeurIPS',
      },
    });
    assert.equal(addExt.status, 201);
    assert.equal(addExt.data.resolvedAs, 'external');
    assert.equal(addExt.data.citation.targetDoi, '10.1000/future-paper-c');

    // Incomplete external rejected
    const badExt = await apiRequest(`/api/papers/${pA._id}/citations`, {
      method: 'POST',
      body: { title: 'Missing Author and Year' },
    });
    assert.equal(badExt.status, 400);

    // List outgoing on Paper A
    const listA = await apiRequest(`/api/papers/${pA._id}/citations?direction=outgoing&source=user_manual`);
    assert.equal(listA.status, 200);
    assert.equal(listA.data.citations.length, 2);
    assert.equal(listA.data.summary.outgoingTotal, 2);

    // List incoming on Paper B
    const listB = await apiRequest(`/api/papers/${pB._id}/citations?direction=incoming`);
    assert.equal(listB.status, 200);
    assert.equal(listB.data.citations.length, 1);
    assert.equal(listB.data.citations[0].sourcePaper.id, pA._id.toString());

    // Creating Paper C via POST /api/papers promotes the external citation from Paper A automatically
    const createC = await apiRequest('/api/papers', {
      method: 'POST',
      body: {
        title: 'Future Paper C',
        authors: ['Carol'],
        year: 2022,
        doi: '10.1000/future-paper-c',
      },
    });
    assert.equal(createC.status, 201);
    assert.equal(createC.data.citationPromotion.promotedCount, 1);

    const listCIn = await apiRequest(`/api/papers/${createC.data.paper.id}/citations?direction=incoming`);
    assert.equal(listCIn.status, 200);
    assert.equal(listCIn.data.citations.length, 1);

    // Remove one citation edge
    const delEdge = await apiRequest(
      `/api/papers/${pA._id}/citations/${addInt1.data.citation.id}`,
      { method: 'DELETE' }
    );
    assert.equal(delEdge.status, 200);
    assert.equal(delEdge.data.direction, 'outgoing');
  });

  it('demotes incoming citations on deletePaper and aborts 409 preserving Paper/Collections/Embeddings when demotion identity is unavailable', async () => {
    const citingPaper = await Paper.create({
      owner: user1._id,
      title: 'Citing Paper',
      authors: ['Alice'],
      year: 2024,
      doi: '10.1000/citing',
    });

    // Target paper WITHOUT DOI, WITHOUT OpenAlex URL, and WITHOUT year -> cannot demote!
    const targetNoIdentity = await Paper.create({
      owner: user1._id,
      title: 'Incomplete Target',
      authors: ['Bob'],
    });

    const col = await Collection.create({
      owner: user1._id,
      name: 'Retained Collection',
      papers: [targetNoIdentity._id],
    });
    await PaperEmbedding.create({
      owner: user1._id,
      paper: targetNoIdentity._id,
      provider: 'gemini',
      model: 'gemini-embedding-001',
      dimensions: 768,
      contentVersion: 'v1',
      contentHash: 'abc123',
      status: 'pending',
    });

    const edge = await GraphEdge.create({
      owner: user1._id,
      type: 'cites',
      sourcePaper: citingPaper._id,
      targetPaper: targetNoIdentity._id,
      provenance: { source: 'user_manual' },
    });

    // 1. Delete aborts with 409 DEMOTION_IDENTITY_UNAVAILABLE and preserves EVERYTHING
    const blockedDel = await apiRequest(`/api/papers/${targetNoIdentity._id}`, {
      method: 'DELETE',
    });
    assert.equal(blockedDel.status, 409);
    assert.equal(blockedDel.data.error.code, 'DEMOTION_IDENTITY_UNAVAILABLE');
    assert.equal(blockedDel.data.error.paperRetained, true);

    assert.ok(await Paper.findById(targetNoIdentity._id));
    assert.equal((await Collection.findById(col._id)).papers.length, 1);
    assert.ok(await PaperEmbedding.findOne({ paper: targetNoIdentity._id }));
    assert.ok(await GraphEdge.findById(edge._id));

    // 2. Add year via PUT /api/papers/:id -> retry DELETE succeeds and demotes incoming citation to external meta:<sha256>
    const fixPaper = await apiRequest(`/api/papers/${targetNoIdentity._id}`, {
      method: 'PUT',
      body: { year: 2020 },
    });
    assert.equal(fixPaper.status, 200);

    const okDel = await apiRequest(`/api/papers/${targetNoIdentity._id}`, {
      method: 'DELETE',
    });
    assert.equal(okDel.status, 200);
    assert.equal(okDel.data.edgeCleanup.demotedIncoming, 1);

    assert.equal(await Paper.findById(targetNoIdentity._id), null);
    assert.equal((await Collection.findById(col._id)).papers.length, 0);
    assert.equal(await PaperEmbedding.findOne({ paper: targetNoIdentity._id }), null);

    const demotedEdge = await GraphEdge.findById(edge._id);
    assert.ok(demotedEdge);
    assert.equal(demotedEdge.targetPaper, null);
    assert.ok(demotedEdge.targetExternalKey.startsWith('meta:'));
    assert.equal(demotedEdge.targetMetadata.title, 'Incomplete Target');
  });

  it('safely completes deletion on retry when an earlier incoming citation was already demoted', async () => {
    const citer1 = await Paper.create({ owner: user1._id, title: 'C1', authors: ['A'], year: 2022 });
    const citer2 = await Paper.create({ owner: user1._id, title: 'C2', authors: ['B'], year: 2023 });
    const target = await Paper.create({
      owner: user1._id,
      title: 'Target Paper',
      authors: ['Target Author'],
      year: 2021,
      doi: '10.1000/target-retry',
    });

    // Simulate partial demotion state: citer1 already has external edge, citer2 still has internal edge
    await GraphEdge.create({
      owner: user1._id,
      type: 'cites',
      sourcePaper: citer1._id,
      targetPaper: null,
      targetExternalKey: 'doi:10.1000/target-retry',
      targetDoi: '10.1000/target-retry',
      targetMetadata: { title: 'Target Paper', authors: ['Target Author'], year: 2021, venue: '' },
      provenance: { source: 'user_manual' },
    });
    await GraphEdge.create({
      owner: user1._id,
      type: 'cites',
      sourcePaper: citer2._id,
      targetPaper: target._id,
      provenance: { source: 'openalex' },
    });

    const delRes = await apiRequest(`/api/papers/${target._id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.edgeCleanup.demotedIncoming, 1);
    assert.equal(await Paper.findById(target._id), null);

    const remainingExt = await GraphEdge.find({
      owner: user1._id,
      type: 'cites',
      targetExternalKey: 'doi:10.1000/target-retry',
    });
    assert.equal(remainingExt.length, 2);
  });
});
