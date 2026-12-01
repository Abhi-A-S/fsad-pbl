import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import mongoose from 'mongoose';
import { stopMongodProcess } from '../helpers/stopMongodProcess.js';
import { User } from '../../src/models/User.js';
import { Paper } from '../../src/models/Paper.js';
import { GraphEdge } from '../../src/models/GraphEdge.js';
import {
  fetchCrossrefReferences,
  parseCrossrefReferences,
  CrossrefError,
} from '../../src/services/crossrefService.js';
import {
  fetchOpenAlexWorkReferencesByDoi,
  fetchOpenAlexWorksBatch,
  OpenAlexError,
} from '../../src/services/openAlexService.js';
import {
  MAX_EXTRACTED_REFERENCES,
  extractCitationsForPaper,
} from '../../src/services/citationExtractionService.js';

const TEST_DB_PATH = '/tmp/rf-citation-extraction-service-test-db';
const TEST_PORT = 27035;
const FALLBACK_URI = `mongodb://127.0.0.1:${TEST_PORT}/rf_citation_extraction_test`;
const DEFAULT_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rf_citation_extraction_test';

let mongodProcess = null;
let owner1 = null;
let owner2 = null;
const originalFetch = globalThis.fetch;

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
      throw new Error('Unable to establish MongoDB connection for citationExtractionService tests.');
    }
  }
}

describe('P8-05C Citation Extraction Service & Provider Parsers', () => {
  before(async () => {
    await setupDatabaseConnection();
    await Promise.all([User.init(), Paper.init(), GraphEdge.init()]);
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await mongoose.disconnect();
    await stopMongodProcess(mongodProcess, { dbPath: TEST_DB_PATH });
  });

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), Paper.deleteMany({}), GraphEdge.deleteMany({})]);
    owner1 = await User.create({
      email: 'extract1@example.com',
      passwordHash: 'hashed_pw_1',
      displayName: 'Researcher One',
    });
    owner2 = await User.create({
      email: 'extract2@example.com',
      passwordHash: 'hashed_pw_2',
      displayName: 'Researcher Two',
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('parses Crossref references cleanly and caps at 100', () => {
    const refs = Array.from({ length: 120 }, (_, i) => ({
      DOI: `10.1000/ref-${i}`,
      'article-title': `Ref Title ${i}`,
      author: `Author ${i}`,
      year: '2020',
      'journal-title': 'Journal',
    }));

    const parsed = parseCrossrefReferences(
      { message: { title: ['Source Paper'], reference: refs } },
      '10.1000/source',
      MAX_EXTRACTED_REFERENCES
    );

    assert.equal(parsed.totalReferencesAvailable, 120);
    assert.equal(parsed.references.length, 100);
    assert.equal(parsed.references[0].doi, '10.1000/ref-0');
    assert.equal(parsed.references[99].doi, '10.1000/ref-99');
  });

  it('maps OpenAlex 429, 5xx, timeout, and malformed JSON to OpenAlexError without masking', async () => {
    globalThis.fetch = async () => new Response('Rate limited', { status: 429 });
    await assert.rejects(
      () => fetchOpenAlexWorkReferencesByDoi('10.1038/nature14539'),
      (err) => err instanceof OpenAlexError && err.statusCode === 429
    );

    globalThis.fetch = async () => new Response('Server error', { status: 503 });
    await assert.rejects(
      () => fetchOpenAlexWorkReferencesByDoi('10.1038/nature14539'),
      (err) => err instanceof OpenAlexError && err.statusCode === 502
    );

    globalThis.fetch = async () => new Response('not-json', { status: 200 });
    await assert.rejects(
      () => fetchOpenAlexWorkReferencesByDoi('10.1038/nature14539'),
      (err) => err instanceof OpenAlexError && err.statusCode === 502
    );

    globalThis.fetch = async () => {
      const err = new Error('Timed out');
      err.name = 'TimeoutError';
      throw err;
    };
    await assert.rejects(
      () => fetchOpenAlexWorkReferencesByDoi('10.1038/nature14539'),
      (err) => err instanceof OpenAlexError && err.statusCode === 504
    );
  });

  it('hydrates OpenAlex works in 50-ID chunks and propagates batch HTTP errors', async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(url);
      const batchIndex = calls.length;
      return new Response(
        JSON.stringify({
          results: [
            {
              id: `https://openalex.org/W${batchIndex}`,
              doi: `https://doi.org/10.1000/oa-${batchIndex}`,
              title: `Paper ${batchIndex}`,
              authorships: [{ author: { display_name: 'Jane Doe' } }],
              publication_year: 2021,
              primary_location: { source: { display_name: 'Nature' } },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ids = Array.from({ length: 75 }, (_, i) => `W${i + 1}`);
    const hydrated = await fetchOpenAlexWorksBatch(ids);
    assert.equal(calls.length, 2);
    assert.equal(hydrated.get('W1').doi, '10.1000/oa-1');
    assert.equal(hydrated.get('W2').venue, 'Nature');

    globalThis.fetch = async () => new Response('Rate limited', { status: 429 });
    await assert.rejects(
      () => fetchOpenAlexWorksBatch(['W1']),
      (err) => err instanceof OpenAlexError && err.statusCode === 429
    );
  });

  it('never falls back to Crossref on OpenAlex 429/502/504 in auto mode, and falls back only on 404 or 0 refs', async () => {
    const sourcePaper = await Paper.create({
      owner: owner1._id,
      title: 'Source Work',
      authors: ['Alice'],
      year: 2022,
      doi: '10.1000/source-oa',
    });

    let crossrefCalled = false;
    await assert.rejects(
      () =>
        extractCitationsForPaper(
          { ownerId: owner1._id, paperId: sourcePaper._id, provider: 'auto' },
          {
            deps: {
              fetchOpenAlexWorkReferencesByDoi: async () => {
                throw new OpenAlexError('Rate limited', 429);
              },
              fetchCrossrefReferences: async () => {
                crossrefCalled = true;
                return { provider: 'crossref', sourceWork: {}, totalReferencesAvailable: 0, references: [] };
              },
            },
          }
        ),
      (err) => err instanceof OpenAlexError && err.statusCode === 429
    );
    assert.equal(crossrefCalled, false);

    // Explicit 'openalex' does NOT fall back even on 404
    const oaOnlyRes = await extractCitationsForPaper(
      { ownerId: owner1._id, paperId: sourcePaper._id, provider: 'openalex' },
      {
        deps: {
          fetchOpenAlexWorkReferencesByDoi: async () => {
            throw new OpenAlexError('Not found', 404);
          },
          fetchCrossrefReferences: async () => {
            crossrefCalled = true;
            return { provider: 'crossref', sourceWork: {}, totalReferencesAvailable: 0, references: [] };
          },
        },
      }
    );
    assert.equal(crossrefCalled, false);
    assert.equal(oaOnlyRes.status, 'no_references');

    // 'auto' falls back to Crossref when OpenAlex returns 0 references
    const autoFallbackRes = await extractCitationsForPaper(
      { ownerId: owner1._id, paperId: sourcePaper._id, provider: 'auto' },
      {
        deps: {
          fetchOpenAlexWorkReferencesByDoi: async () => ({
            openAlexId: 'W999',
            doi: '10.1000/source-oa',
            title: 'Source Work',
            totalReferencesAvailable: 0,
            referencedWorkIds: [],
          }),
          fetchCrossrefReferences: async () => ({
            provider: 'crossref',
            sourceWork: { doi: '10.1000/source-oa', title: 'Source Work' },
            totalReferencesAvailable: 1,
            references: [
              {
                rawIndex: 0,
                doi: '10.1000/cr-ref-1',
                openAlexId: null,
                title: 'Crossref Target',
                authors: ['Bob'],
                year: 2019,
                venue: 'ICML',
                unstructured: '',
              },
            ],
          }),
        },
      }
    );
    assert.equal(autoFallbackRes.status, 'completed');
    assert.equal(autoFallbackRes.providerUsed, 'crossref');
    assert.equal(autoFallbackRes.createdExternalCount, 1);
  });

  it('enforces 100-ref cap, DOI->OA->meta matching, ambiguity isolation, dry-run zero-write, and partial-failure safe retry', async () => {
    const sourcePaper = await Paper.create({
      owner: owner1._id,
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani'],
      year: 2017,
      doi: '10.5555/source-2017',
    });

    const internalDoiTarget = await Paper.create({
      owner: owner1._id,
      title: 'Deep Residual Learning',
      authors: ['Kaiming He'],
      year: 2016,
      doi: '10.1109/cvpr.2016.90',
    });

    // Two identical meta papers (no DOI) -> ambiguous!
    await Paper.create({
      owner: owner1._id,
      title: 'Ambiguous Paper',
      authors: ['John Smith'],
      year: 2015,
    });
    await Paper.create({
      owner: owner1._id,
      title: 'Ambiguous Paper',
      authors: ['John Smith'],
      year: 2015,
    });

    // Another user's paper with same DOI must NOT match owner1
    await Paper.create({
      owner: owner2._id,
      title: 'Owner2 Isolated Paper',
      authors: ['Other Author'],
      year: 2018,
      doi: '10.1000/owner2-only',
    });

    const crossrefRefs = [
      // Internal DOI match
      { rawIndex: 0, doi: '10.1109/cvpr.2016.90', openAlexId: null, title: 'Deep Residual Learning', authors: ['Kaiming He'], year: 2016, venue: 'CVPR', unstructured: '' },
      // Self citation -> skipped
      { rawIndex: 1, doi: '10.5555/source-2017', openAlexId: null, title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017, venue: '', unstructured: '' },
      // Ambiguous metadata -> kept external
      { rawIndex: 2, doi: null, openAlexId: null, title: 'Ambiguous Paper', authors: ['John Smith'], year: 2015, venue: 'Conf', unstructured: '' },
      // Owner2 DOI -> external for owner1
      { rawIndex: 3, doi: '10.1000/owner2-only', openAlexId: null, title: 'Owner2 Isolated Paper', authors: ['Other Author'], year: 2018, venue: '', unstructured: '' },
      // Incomplete Crossref ref (no DOI, no year) -> skippedIncomplete
      { rawIndex: 4, doi: null, openAlexId: null, title: 'Incomplete Entry', authors: ['Nobody'], year: null, venue: '', unstructured: 'Unstructured ref text' },
      // Duplicate in batch
      { rawIndex: 5, doi: '10.1109/cvpr.2016.90', openAlexId: null, title: 'Deep Residual Learning', authors: ['Kaiming He'], year: 2016, venue: 'CVPR', unstructured: '' },
    ];

    const depsForDryRun = {
      fetchCrossrefReferences: async () => ({
        provider: 'crossref',
        sourceWork: { doi: '10.5555/source-2017', title: 'Attention' },
        totalReferencesAvailable: 105,
        references: crossrefRefs,
      }),
    };

    // 1. Dry-run must perform zero writes
    const preview = await extractCitationsForPaper(
      { ownerId: owner1._id, paperId: sourcePaper._id, provider: 'crossref', dryRun: true },
      { deps: depsForDryRun }
    );
    assert.equal(preview.status, 'preview');
    assert.equal(preview.truncated, true);
    assert.equal(preview.totalReferencesAvailable, 105);
    assert.equal(preview.createdInternalCount, 1);
    assert.equal(preview.createdExternalCount, 2);
    assert.equal(preview.ambiguousCount, 1);
    assert.equal(preview.skippedSelfCount, 1);
    assert.equal(preview.skippedIncompleteCount, 1);
    assert.equal(preview.inBatchDuplicateCount, 1);
    assert.equal(await GraphEdge.countDocuments({}), 0);

    // 2. Partial failure on second external write -> keeps earlier edges, returns status: 'partial_failure'
    let extCalls = 0;
    const partialRes = await extractCitationsForPaper(
      { ownerId: owner1._id, paperId: sourcePaper._id, provider: 'crossref', dryRun: false },
      {
        deps: {
          ...depsForDryRun,
          createExternalCitation: async (args) => {
            extCalls++;
            if (extCalls === 2) {
              throw new Error('Simulated transient Mongo write error with secret=xyz');
            }
            const { createExternalCitation: realCreateExternal } = await import('../../src/services/graphEdgeService.js');
            return realCreateExternal(args);
          },
        },
      }
    );
    assert.equal(partialRes.status, 'partial_failure');
    assert.equal(partialRes.partialFailure, true);
    assert.equal(partialRes.createdInternalCount, 1);
    assert.equal(partialRes.createdExternalCount, 1);
    assert.equal(partialRes.failedCount, 1);
    assert.equal(partialRes.failedReferences.length, 1);
    assert.equal(partialRes.failedReferences[0].errorCode, 'DATABASE_WRITE_FAILED');
    assert.ok(!partialRes.failedReferences[0].reason.includes('secret=xyz'));

    // 3. Retry safely skips already-created edges and finishes the failed edge
    const retryRes = await extractCitationsForPaper(
      { ownerId: owner1._id, paperId: sourcePaper._id, provider: 'crossref', dryRun: false },
      { deps: depsForDryRun }
    );
    assert.equal(retryRes.status, 'completed');
    assert.equal(retryRes.partialFailure, false);
    assert.equal(retryRes.alreadyExistsCount, 2);
    assert.equal(retryRes.createdExternalCount, 1);
    assert.equal(retryRes.failedCount, 0);

    // Verify internal edge points to owner1's paper
    const internalEdge = await GraphEdge.findOne({
      owner: owner1._id,
      type: 'cites',
      sourcePaper: sourcePaper._id,
      targetPaper: internalDoiTarget._id,
    });
    assert.ok(internalEdge);
  });
});
