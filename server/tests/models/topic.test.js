import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import mongoose from 'mongoose';
import { Topic, normalizeTopicSlug } from '../../src/models/Topic.js';

const TEST_DB_PATH = '/tmp/rf-topic-model-test-db';
const TEST_PORT = 27031;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_topic_model_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_topic_model_test';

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
      throw new Error('Unable to establish MongoDB connection for Topic model test suite.');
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

describe('Topic Model Test Suite', () => {
  const userA = new mongoose.Types.ObjectId();
  const userB = new mongoose.Types.ObjectId();

  before(async () => {
    await setupDatabaseConnection();
    await Topic.syncIndexes();
  });

  after(async () => {
    await teardownDatabaseConnection();
  });

  beforeEach(async () => {
    await Topic.deleteMany({});
  });

  it('creates required indexes (unique_owner_topic_slug and owner_topic_name_idx)', async () => {
    const indexes = await Topic.collection.indexes();
    const byName = new Map(indexes.map((idx) => [idx.name, idx]));

    assert.ok(byName.has('unique_owner_topic_slug'));
    assert.strictEqual(byName.get('unique_owner_topic_slug').unique, true);
    assert.deepStrictEqual(byName.get('unique_owner_topic_slug').key, { owner: 1, slug: 1 });

    assert.ok(byName.has('owner_topic_name_idx'));
    assert.deepStrictEqual(byName.get('owner_topic_name_idx').key, { owner: 1, name: 1 });
  });

  it('creates a valid Topic with auto-generated slug, defaults, and toJSON id transform', async () => {
    const topic = await Topic.create({
      name: '  Attention Mechanisms & Transformers! ',
      description: 'Self-attention architectures',
      owner: userA,
    });

    assert.strictEqual(topic.name, 'Attention Mechanisms & Transformers!');
    assert.strictEqual(topic.slug, 'attention-mechanisms-transformers');
    assert.strictEqual(topic.color, '#4F46E5');
    assert.strictEqual(topic.source, 'user_manual');
    assert.ok(topic.createdAt instanceof Date);
    assert.ok(topic.updatedAt instanceof Date);

    const json = topic.toJSON();
    assert.strictEqual(json.id, topic._id.toString());
    assert.strictEqual(json._id, undefined);
    assert.strictEqual(json.__v, undefined);
  });

  it('normalizes Unicode topic slugs deterministically', () => {
    assert.strictEqual(normalizeTopicSlug('Café & Résumé Parsing'), 'cafe-resume-parsing');
    assert.strictEqual(normalizeTopicSlug('!!!'), '');
  });

  it('rejects invalid name, empty slug, invalid color, and invalid source', async () => {
    await assert.rejects(
      () => Topic.create({ name: '', owner: userA }),
      /Topic name/
    );

    await assert.rejects(
      () => Topic.create({ name: '!!!', owner: userA }),
      /Topic slug/
    );

    await assert.rejects(
      () => Topic.create({ name: 'Valid Name', color: 'indigo', owner: userA }),
      /6-character hex code/
    );

    await assert.rejects(
      () => Topic.create({ name: 'Valid Name', source: 'auto_ai', owner: userA }),
      /Topic source/
    );
  });

  it('enforces unique slug per owner while allowing identical slugs across different owners', async () => {
    await Topic.create({
      name: 'Deep Learning',
      owner: userA,
    });

    // Different casing/punctuation maps to same slug -> E11000 for same owner
    await assert.rejects(
      () =>
        Topic.create({
          name: 'deep-learning!',
          owner: userA,
        }),
      (err) => err?.code === 11000
    );

    // Same name/slug for different owner succeeds
    const topicB = await Topic.create({
      name: 'Deep Learning',
      owner: userB,
    });
    assert.strictEqual(topicB.slug, 'deep-learning');
    assert.strictEqual(topicB.owner.toString(), userB.toString());
  });

  it('enforces owner immutability on existing Topic documents', async () => {
    const topic = await Topic.create({
      name: 'Graph Neural Networks',
      owner: userA,
    });

    topic.owner = userB;
    await topic.save();

    const reloaded = await Topic.findById(topic._id);
    assert.strictEqual(reloaded.owner.toString(), userA.toString());
  });
});
