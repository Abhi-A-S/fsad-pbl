import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { Topic } from '../../src/models/Topic.js';
import { GraphEdge } from '../../src/models/GraphEdge.js';
import { generateToken } from '../../src/utils/token.js';
import { config } from '../../src/config/env.js';

const TEST_DB_PATH = '/tmp/rf-topics-route-test-db';
const TEST_PORT = 27034;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_topics_route_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_topics_route_test';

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
      throw new Error('Unable to establish MongoDB connection for topics route test suite.');
    }
  }
}

async function stopMongodProcess(proc) {
  if (!proc) return;
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return;
  }

  await new Promise((resolve) => {
    let settled = false;
    let killTimer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      proc.removeListener('close', finish);
      proc.removeListener('error', finish);
      resolve();
    };

    proc.once('close', finish);
    proc.once('error', finish);

    try {
      proc.kill('SIGTERM');
    } catch {
      finish();
      return;
    }

    killTimer = setTimeout(() => {
      try {
        if (proc.exitCode === null && proc.signalCode === null) {
          proc.kill('SIGKILL');
        }
      } catch {
        finish();
      }
    }, 3000);
  });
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

describe('Topics, Membership & Tag-to-Topic Conversion API Tests', () => {
  before(async () => {
    await setupDatabaseConnection();
    await Promise.all([
      User.syncIndexes(),
      Paper.syncIndexes(),
      Topic.syncIndexes(),
      GraphEdge.syncIndexes(),
    ]);

    user1 = await User.create({
      email: 'topic-owner1@researchforge.org',
      passwordHash: await User.hashPassword('Password123!'),
      displayName: 'Topic Owner 1',
    });
    cookie1 = `${config.cookieName}=${generateToken({ id: user1._id.toString(), email: user1.email })}`;

    user2 = await User.create({
      email: 'topic-owner2@researchforge.org',
      passwordHash: await User.hashPassword('Password123!'),
      displayName: 'Topic Owner 2',
    });
    cookie2 = `${config.cookieName}=${generateToken({ id: user2._id.toString(), email: user2.email })}`;

    await new Promise((resolve) => {
      serverInstance = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${serverInstance.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (serverInstance) {
      await new Promise((resolve) => {
        serverInstance.close(resolve);
        if (typeof serverInstance.closeAllConnections === 'function') {
          serverInstance.closeAllConnections();
        }
      });
      serverInstance = null;
    }
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await Promise.all([
      Paper.deleteMany({}),
      Topic.deleteMany({}),
      GraphEdge.deleteMany({}),
    ]);
  });

  it('enforces authentication on topic endpoints', async () => {
    const res = await fetch(`${baseUrl}/api/topics`);
    assert.strictEqual(res.status, 401);
  });

  it('supports Topic CRUD, duplicate slug rejection, owner isolation, and deletion recovery', async () => {
    // Create
    const createRes = await fetch(`${baseUrl}/api/topics`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attention Mechanisms',
        description: 'Self-attention research',
        color: '#2563EB',
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const createdBody = await createRes.json();
    assert.strictEqual(createdBody.topic.slug, 'attention-mechanisms');
    assert.strictEqual(createdBody.topic.paperCount, 0);
    const topicId = createdBody.topic.id;

    // Duplicate slug -> 409
    const dupRes = await fetch(`${baseUrl}/api/topics`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'attention-mechanisms!' }),
    });
    assert.strictEqual(dupRes.status, 409);

    // Other user cannot see or update -> 404 / empty list
    const listOther = await fetch(`${baseUrl}/api/topics`, { headers: { Cookie: cookie2 } });
    assert.strictEqual(listOther.status, 200);
    assert.strictEqual((await listOther.json()).topics.length, 0);

    const getOther = await fetch(`${baseUrl}/api/topics/${topicId}`, {
      headers: { Cookie: cookie2 },
    });
    assert.strictEqual(getOther.status, 404);

    // Update
    const updateRes = await fetch(`${baseUrl}/api/topics/${topicId}`, {
      method: 'PUT',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Transformers & Attention', color: '#059669' }),
    });
    assert.strictEqual(updateRes.status, 200);
    const updatedBody = await updateRes.json();
    assert.strictEqual(updatedBody.topic.slug, 'transformers-attention');
    assert.strictEqual(updatedBody.topic.color, '#059669');

    // Attach a paper before testing deletion recovery
    const paper = await Paper.create({
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani'],
      year: 2017,
      tags: ['transformers'],
      owner: user1._id,
    });
    const addRes = await fetch(`${baseUrl}/api/topics/${topicId}/papers`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId: paper._id.toString() }),
    });
    assert.strictEqual(addRes.status, 201);

    // Simulate partial failure: removeEdgesForTopic succeeds, Topic.deleteOne fails once
    const origDeleteOne = Topic.deleteOne.bind(Topic);
    Topic.deleteOne = async () => {
      throw new Error('Simulated transient Topic.deleteOne failure');
    };
    let failDelRes;
    try {
      failDelRes = await fetch(`${baseUrl}/api/topics/${topicId}`, {
        method: 'DELETE',
        headers: { Cookie: cookie1 },
      });
    } finally {
      Topic.deleteOne = origDeleteOne;
    }
    assert.strictEqual(failDelRes.status, 500);
    assert.strictEqual(await GraphEdge.countDocuments({ targetTopic: topicId }), 0);
    assert.ok(await Topic.exists({ _id: topicId }), 'Topic should remain intact for safe retry');

    // Retry DELETE -> succeeds idempotently with removedMemberships: 0 and paper preserved
    const retryDelRes = await fetch(`${baseUrl}/api/topics/${topicId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie1 },
    });
    assert.strictEqual(retryDelRes.status, 200);
    const retryDelBody = await retryDelRes.json();
    assert.strictEqual(retryDelBody.removedMemberships, 0);
    assert.strictEqual(await Topic.exists({ _id: topicId }), null);
    assert.ok(await Paper.exists({ _id: paper._id }), 'Paper must remain untouched');
  });

  it('handles idempotent paper-topic membership and GET /api/papers/:id/topics without altering Paper', async () => {
    const paper = await Paper.create({
      title: 'Graph Paper',
      authors: ['Author'],
      year: 2023,
      owner: user1._id,
    });
    const paperOther = await Paper.create({
      title: 'Other User Paper',
      authors: ['Other'],
      year: 2023,
      owner: user2._id,
    });
    const topic = await Topic.create({ name: 'Graph ML', owner: user1._id });

    // Cross-user paper rejected with 404
    const crossRes = await fetch(`${baseUrl}/api/topics/${topic._id}/papers`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId: paperOther._id.toString() }),
    });
    assert.strictEqual(crossRes.status, 404);

    // Add idempotently
    const add1 = await fetch(`${baseUrl}/api/topics/${topic._id}/papers`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId: paper._id.toString() }),
    });
    assert.strictEqual(add1.status, 201);
    assert.strictEqual((await add1.json()).created, true);

    const add2 = await fetch(`${baseUrl}/api/topics/${topic._id}/papers`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId: paper._id.toString() }),
    });
    assert.strictEqual(add2.status, 200);
    assert.strictEqual((await add2.json()).created, false);

    // GET /api/papers/:id/topics
    const paperTopicsRes = await fetch(`${baseUrl}/api/papers/${paper._id}/topics`, {
      headers: { Cookie: cookie1 },
    });
    assert.strictEqual(paperTopicsRes.status, 200);
    const paperTopicsBody = await paperTopicsRes.json();
    assert.strictEqual(paperTopicsBody.topics.length, 1);
    assert.strictEqual(paperTopicsBody.topics[0].id, topic._id.toString());

    // Paper document has no topics field
    const rawPaper = await Paper.findById(paper._id).lean();
    assert.strictEqual(rawPaper.topics, undefined);

    // Remove idempotently
    const rm1 = await fetch(`${baseUrl}/api/topics/${topic._id}/papers/${paper._id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie1 },
    });
    assert.strictEqual(rm1.status, 200);
    assert.strictEqual((await rm1.json()).deletedCount, 1);
  });

  it('converts tags safely with regex escaping, dry-run zero writes, existing-topic reuse, and tag preservation', async () => {
    const p1 = await Paper.create({
      title: 'Systems in C++',
      authors: ['Bjarne'],
      year: 2020,
      tags: ['C++ (2025)'],
      owner: user1._id,
    });
    const p2 = await Paper.create({
      title: 'Modern C++',
      authors: ['Herb'],
      year: 2021,
      tags: ['c++ (2025)'],
      owner: user1._id,
    });
    await Paper.create({
      title: 'Regex Decoy',
      authors: ['Decoy'],
      year: 2022,
      tags: ['Cxx (2025)'],
      owner: user1._id,
    });

    // Empty match -> zero writes
    const emptyRes = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'nonexistent-tag' }),
    });
    assert.strictEqual(emptyRes.status, 200);
    const emptyBody = await emptyRes.json();
    assert.strictEqual(emptyBody.matchedPaperCount, 0);
    assert.strictEqual(emptyBody.topic, null);
    assert.strictEqual(await Topic.countDocuments({}), 0);

    // Dry-run -> zero writes, exact escaped match (2 papers, not 3)
    const dryRes = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'C++ (2025)', dryRun: true }),
    });
    assert.strictEqual(dryRes.status, 200);
    const dryBody = await dryRes.json();
    assert.strictEqual(dryBody.dryRun, true);
    assert.strictEqual(dryBody.matchedPaperCount, 2);
    assert.strictEqual(dryBody.totalMatchingPaperCount, 2);
    assert.strictEqual(dryBody.wouldCreateTopic, true);
    assert.strictEqual(await Topic.countDocuments({}), 0);
    assert.strictEqual(await GraphEdge.countDocuments({}), 0);

    // Actual conversion
    const convRes = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'C++ (2025)' }),
    });
    assert.strictEqual(convRes.status, 200);
    const convBody = await convRes.json();
    assert.strictEqual(convBody.topicCreated, true);
    assert.strictEqual(convBody.linkedCount, 2);
    assert.strictEqual(convBody.alreadyLinkedCount, 0);

    // Existing topic reuse + idempotency + original tags preserved
    const reuseRes = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'C++ (2025)' }),
    });
    assert.strictEqual(reuseRes.status, 200);
    const reuseBody = await reuseRes.json();
    assert.strictEqual(reuseBody.topicCreated, false);
    assert.strictEqual(reuseBody.existingTopicUsed, true);
    assert.strictEqual(reuseBody.linkedCount, 0);
    assert.strictEqual(reuseBody.alreadyLinkedCount, 2);

    const reloadedP1 = await Paper.findById(p1._id).lean();
    const reloadedP2 = await Paper.findById(p2._id).lean();
    assert.deepStrictEqual(reloadedP1.tags, ['C++ (2025)']);
    assert.deepStrictEqual(reloadedP2.tags, ['c++ (2025)']);
  });

  it('paginates tag conversion beyond 500 papers via cursor and supports same-cursor partial-failure retry', async () => {
    const bulkPapers = Array.from({ length: 505 }, (_, i) => ({
      title: `Scale Paper ${i + 1}`,
      authors: ['Scale Author'],
      year: 2024,
      tags: ['scale-tag'],
      owner: user1._id,
    }));
    await Paper.insertMany(bulkPapers);

    // Dry-run page 1
    const dry1 = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'scale-tag', dryRun: true }),
    });
    const dry1Body = await dry1.json();
    assert.strictEqual(dry1Body.matchedPaperCount, 500);
    assert.strictEqual(dry1Body.totalMatchingPaperCount, 505);
    assert.strictEqual(dry1Body.hasMore, true);
    assert.ok(dry1Body.nextCursor);

    // Live batch 1
    const live1 = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'scale-tag' }),
    });
    const live1Body = await live1.json();
    assert.strictEqual(live1Body.linkedCount, 500);
    assert.strictEqual(live1Body.hasMore, true);
    assert.strictEqual(live1Body.nextCursor, dry1Body.nextCursor);

    // Live batch 2 with simulated partial failure on 2nd paper of remaining 5
    const origCreate = GraphEdge.create.bind(GraphEdge);
    let callCount = 0;
    GraphEdge.create = async (...args) => {
      callCount++;
      if (callCount === 2) {
        throw new Error('Transient membership write error');
      }
      return origCreate(...args);
    };

    let partialBody;
    try {
      const live2Partial = await fetch(`${baseUrl}/api/topics/convert-tag`, {
        method: 'POST',
        headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag: 'scale-tag', cursor: live1Body.nextCursor }),
      });
      partialBody = await live2Partial.json();
    } finally {
      GraphEdge.create = origCreate;
    }

    assert.strictEqual(partialBody.matchedPaperCount, 5);
    assert.strictEqual(partialBody.totalMatchingPaperCount, 505);
    assert.strictEqual(partialBody.linkedCount, 4);
    assert.strictEqual(partialBody.failedCount, 1);
    assert.strictEqual(partialBody.partialFailure, true);
    assert.strictEqual(partialBody.hasMore, false);

    // Retry with the SAME cursor -> skips 4 alreadyLinked, links the 1 failed paper, zero duplicates
    const retryBatch2 = await fetch(`${baseUrl}/api/topics/convert-tag`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: 'scale-tag', cursor: live1Body.nextCursor }),
    });
    const retryBody = await retryBatch2.json();
    assert.strictEqual(retryBody.linkedCount, 1);
    assert.strictEqual(retryBody.alreadyLinkedCount, 4);
    assert.strictEqual(retryBody.failedCount, 0);
    assert.strictEqual(retryBody.partialFailure, false);

    assert.strictEqual(
      await GraphEdge.countDocuments({ owner: user1._id, type: 'topic_membership' }),
      505
    );
  });
});
