import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  TEMPLATE_VERSION,
  CONFIG_ERROR_DIAGNOSTIC_CODE,
  EmbeddingError,
  sanitizeErrorMessage,
  validateEmbeddingConfig,
  generatePaperEmbeddingText,
  generateContentHash,
  preparePaperEmbeddingContent,
  validateRawVector,
  normalizeVector,
  validateEmbeddingVector,
  computeCosineSimilarity,
  classifyGeminiHttpError,
  embedDocument,
  embedQuery,
} from '../../src/services/embeddingService.js';

describe('Embedding Service Unit Tests', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('Canonical Text Generation & Content Hashing', () => {
    it('formats fields in exact order, preserves author order, normalizes whitespace and tags', () => {
      const paper = {
        title: '  Attention   Is\n\tAll You Need  ',
        authors: ['  Vaswani, A. ', '', '  Shazeer,   N.  ', 'Parmar, N.'],
        year: 2017,
        venue: '  Advances in   Neural Information Processing Systems ',
        tags: ['  Transformers ', 'NLP', 'nlp', '  deep   learning '],
        abstract: 'The   dominant sequence\ntransduction models...',
      };

      const text = generatePaperEmbeddingText(paper);
      assert.strictEqual(
        text,
        [
          `Template: ${TEMPLATE_VERSION}`,
          'Title: Attention Is All You Need',
          'Authors: Vaswani, A., Shazeer, N., Parmar, N.',
          'Year: 2017',
          'Venue: Advances in Neural Information Processing Systems',
          'Tags: deep learning, nlp, transformers',
          'Abstract: The dominant sequence transduction models...',
        ].join('\n')
      );
    });

    it('omits missing, null, or empty fields cleanly', () => {
      const text = generatePaperEmbeddingText({
        title: 'Minimal Paper',
        authors: [],
        year: null,
        venue: '   ',
        tags: null,
        abstract: '',
      });

      assert.strictEqual(text, `Template: ${TEMPLATE_VERSION}\nTitle: Minimal Paper`);
    });

    it('rejects non-object or empty paper payloads with permanent 400 EmbeddingError', () => {
      assert.throws(
        () => generatePaperEmbeddingText(null),
        (err) => err instanceof EmbeddingError && err.statusCode === 400 && err.isPermanent === true
      );
      assert.throws(
        () => generatePaperEmbeddingText({ title: '   ', authors: [] }),
        (err) => err instanceof EmbeddingError && err.statusCode === 400 && err.isPermanent === true
      );
    });

    it('produces deterministic 64-char SHA-256 hashes sensitive to template version and invariant to tag order', () => {
      const paperA = {
        title: 'Quantum Optics',
        authors: ['Alice', 'Bob'],
        tags: ['Optics', 'Quantum'],
      };
      const paperB = {
        title: '  Quantum   Optics ',
        authors: ['Alice', 'Bob'],
        tags: ['quantum', 'OPTICS', 'optics'],
      };

      const prepA = preparePaperEmbeddingContent(paperA, 'v1');
      const prepB = preparePaperEmbeddingContent(paperB, 'v1');
      assert.match(prepA.contentHash, /^[a-f0-9]{64}$/);
      assert.strictEqual(prepA.canonicalText, prepB.canonicalText);
      assert.strictEqual(prepA.contentHash, prepB.contentHash);

      const prepV2 = preparePaperEmbeddingContent(paperA, 'v2');
      assert.notStrictEqual(prepV2.contentHash, prepA.contentHash);

      // Direct generateContentHash matches preparePaperEmbeddingContent
      assert.strictEqual(
        generateContentHash('v1', prepA.canonicalText),
        prepA.contentHash
      );
    });
  });

  describe('Vector Validation & L2 Normalization', () => {
    it('normalizes raw vectors to unit L2 length and validates tolerance', () => {
      const raw = [3, 4, 0, 0];
      const normalized = normalizeVector(raw, 4);
      assert.strictEqual(normalized.length, 4);
      assert.ok(Math.abs(normalized[0] - 0.6) < 1e-12);
      assert.ok(Math.abs(normalized[1] - 0.8) < 1e-12);
      assert.strictEqual(validateEmbeddingVector(normalized, 4), true);
    });

    it('rejects dimension mismatches, non-finite numbers, zero vectors, and non-unit vectors', () => {
      assert.throws(
        () => validateRawVector([1, 2], 4),
        (err) => err instanceof EmbeddingError && err.code === 'MALFORMED_RESPONSE'
      );
      assert.throws(
        () => validateRawVector([1, Number.NaN, 0], 3),
        (err) => err instanceof EmbeddingError && err.code === 'MALFORMED_RESPONSE'
      );
      assert.throws(
        () => validateRawVector([1, Number.POSITIVE_INFINITY, 0], 3),
        (err) => err instanceof EmbeddingError && err.code === 'MALFORMED_RESPONSE'
      );
      assert.throws(
        () => validateRawVector([0, 0, 0], 3),
        (err) => err instanceof EmbeddingError && err.code === 'MALFORMED_RESPONSE'
      );
      assert.throws(
        () => validateEmbeddingVector([1, 1, 1], 3),
        (err) => err instanceof EmbeddingError && err.code === 'MALFORMED_RESPONSE'
      );
    });
  });

  describe('Configuration Validation & API Key Protection', () => {
    it('rejects unsupported providers, invalid dimensions, invalid timeouts, and missing API key with CONFIG_ERROR', () => {
      assert.throws(
        () => validateEmbeddingConfig({ provider: 'mock', apiKey: 'test-key' }),
        (err) =>
          err instanceof EmbeddingError &&
          err.code === 'CONFIG_ERROR' &&
          err.isConfigError === true &&
          err.isPermanent === false &&
          err.diagnosticCode.startsWith(CONFIG_ERROR_DIAGNOSTIC_CODE)
      );

      for (const badDims of [0, -5, 768.5, 3073, Number.NaN]) {
        assert.throws(
          () => validateEmbeddingConfig({ dimensions: badDims, apiKey: 'test-key' }),
          (err) => err.code === 'CONFIG_ERROR' && err.isConfigError === true
        );
      }

      for (const badTimeout of [500, 60000, 1234.5]) {
        assert.throws(
          () => validateEmbeddingConfig({ timeoutMs: badTimeout, apiKey: 'test-key' }),
          (err) => err.code === 'CONFIG_ERROR' && err.isConfigError === true
        );
      }

      assert.throws(
        () => validateEmbeddingConfig({ apiKey: '   ' }),
        (err) =>
          err.code === 'CONFIG_ERROR' &&
          err.isConfigError === true &&
          err.diagnosticCode.startsWith(`${CONFIG_ERROR_DIAGNOSTIC_CODE}MISSING_API_KEY`)
      );
    });

    it('redacts API keys from sanitized error messages', () => {
      const secret = 'AIzaSyTestSecretKey1234567890';
      const sanitized = sanitizeErrorMessage(`Request failed with key ${secret}`, secret);
      assert.ok(!sanitized.includes(secret));
      assert.ok(sanitized.includes('[REDACTED]'));
    });
  });

  describe('Mocked Gemini Embedding Client', () => {
    it('embedDocument sends RETRIEVAL_DOCUMENT with title, x-goog-api-key header, and normalizes 768-dim vector', async () => {
      let capturedUrl = '';
      let capturedInit = null;

      globalThis.fetch = async (url, init) => {
        capturedUrl = url;
        capturedInit = init;
        const rawValues = new Array(768).fill(0);
        rawValues[0] = 3;
        rawValues[1] = 4;
        return new Response(JSON.stringify({ embedding: { values: rawValues } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const apiKey = 'AIzaSyFakeKeyForUnitTestsOnly';
      const result = await embedDocument(
        {
          title: '  Graph   Embeddings ',
          authors: ['Ada Lovelace'],
          abstract: 'A foundational study.',
        },
        { apiKey }
      );

      assert.strictEqual(
        capturedUrl,
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent'
      );
      assert.ok(!capturedUrl.includes(apiKey));
      assert.strictEqual(capturedInit.method, 'POST');
      assert.strictEqual(capturedInit.headers['x-goog-api-key'], apiKey);

      const sentBody = JSON.parse(capturedInit.body);
      assert.strictEqual(sentBody.model, 'models/gemini-embedding-001');
      assert.strictEqual(sentBody.taskType, 'RETRIEVAL_DOCUMENT');
      assert.strictEqual(sentBody.title, 'Graph Embeddings');
      assert.strictEqual(sentBody.outputDimensionality, 768);
      assert.ok(sentBody.content.parts[0].text.includes('Template: v1'));

      assert.strictEqual(result.provider, 'gemini');
      assert.strictEqual(result.model, 'gemini-embedding-001');
      assert.strictEqual(result.dimensions, 768);
      assert.strictEqual(result.vector.length, 768);
      assert.ok(Math.abs(result.vector[0] - 0.6) < 1e-12);
      assert.ok(Math.abs(result.vector[1] - 0.8) < 1e-12);
      assert.strictEqual(result.contentVersion, 'v1');
      assert.match(result.contentHash, /^[a-f0-9]{64}$/);
    });

    it('embedQuery sends RETRIEVAL_QUERY without title and rejects empty query text', async () => {
      let sentBody = null;
      globalThis.fetch = async (_url, init) => {
        sentBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ embedding: { values: [1, 0, 0, 0] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const result = await embedQuery('  semantic   search ', {
        apiKey: 'AIzaSyFakeKeyForUnitTestsOnly',
        dimensions: 4,
      });

      assert.strictEqual(sentBody.taskType, 'RETRIEVAL_QUERY');
      assert.strictEqual(sentBody.title, undefined);
      assert.strictEqual(sentBody.content.parts[0].text, 'semantic search');
      assert.strictEqual(sentBody.outputDimensionality, 4);
      assert.deepStrictEqual(result.vector, [1, 0, 0, 0]);

      await assert.rejects(
        () => embedQuery('   ', { apiKey: 'AIzaSyFakeKeyForUnitTestsOnly' }),
        (err) => err instanceof EmbeddingError && err.statusCode === 400 && err.isPermanent === true
      );
    });

    it('rejects malformed Gemini responses (missing values, invalid JSON, wrong dimensions)', async () => {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ embedding: {} }), { status: 200 });

      await assert.rejects(
        () => embedQuery('test', { apiKey: 'AIzaSyFakeKeyForUnitTestsOnly', dimensions: 4 }),
        (err) => err instanceof EmbeddingError && err.statusCode === 502 && err.code === 'MALFORMED_RESPONSE'
      );

      globalThis.fetch = async () => new Response('not-json', { status: 200 });
      await assert.rejects(
        () => embedQuery('test', { apiKey: 'AIzaSyFakeKeyForUnitTestsOnly', dimensions: 4 }),
        (err) => err instanceof EmbeddingError && err.statusCode === 502 && err.code === 'MALFORMED_RESPONSE'
      );

      globalThis.fetch = async () =>
        new Response(JSON.stringify({ embedding: { values: [1, 2] } }), { status: 200 });
      await assert.rejects(
        () => embedQuery('test', { apiKey: 'AIzaSyFakeKeyForUnitTestsOnly', dimensions: 4 }),
        (err) => err instanceof EmbeddingError && err.statusCode === 502 && err.code === 'MALFORMED_RESPONSE'
      );
    });
  });

  describe('Timeout & Structured Error Classification', () => {
    it('classifies TimeoutError/AbortError as 504 transient and network failures as 502 transient without leaking key', async () => {
      const apiKey = 'AIzaSySensitiveKey999999';

      globalThis.fetch = async () => {
        const err = new Error('The operation timed out');
        err.name = 'TimeoutError';
        throw err;
      };
      await assert.rejects(
        () => embedQuery('test', { apiKey }),
        (err) => err instanceof EmbeddingError && err.statusCode === 504 && err.code === 'TIMEOUT' && err.isTransient === true
      );

      globalThis.fetch = async () => {
        throw new Error(`connect ECONNREFUSED using ${apiKey}`);
      };
      await assert.rejects(
        () => embedQuery('test', { apiKey }),
        (err) =>
          err instanceof EmbeddingError &&
          err.statusCode === 502 &&
          err.code === 'NETWORK_ERROR' &&
          err.isTransient === true &&
          !err.message.includes(apiKey)
      );
    });

    it('classifies 401 and structured credential 403 as CONFIG_ERROR, while non-credential 403 follows actual reason', () => {
      const err401 = classifyGeminiHttpError(401, { error: { message: 'Invalid credentials' } });
      assert.strictEqual(err401.code, 'CONFIG_ERROR');
      assert.strictEqual(err401.isConfigError, true);
      assert.strictEqual(err401.isPermanent, false);
      assert.ok(err401.diagnosticCode.startsWith(CONFIG_ERROR_DIAGNOSTIC_CODE));

      const err403Key = classifyGeminiHttpError(403, {
        error: {
          status: 'PERMISSION_DENIED',
          message: 'API key not valid',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
        },
      });
      assert.strictEqual(err403Key.code, 'CONFIG_ERROR');
      assert.strictEqual(err403Key.isConfigError, true);
      assert.ok(err403Key.diagnosticCode.startsWith(`${CONFIG_ERROR_DIAGNOSTIC_CODE}CREDENTIALS_REJECTED`));

      const err403Other = classifyGeminiHttpError(403, {
        error: {
          status: 'PERMISSION_DENIED',
          message: 'Caller lacks permission for resource',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'IAM_PERMISSION_DENIED' }],
        },
      });
      assert.strictEqual(err403Other.code, 'PERMANENT_API_ERROR');
      assert.strictEqual(err403Other.isConfigError, false);
      assert.strictEqual(err403Other.isPermanent, true);
    });

    it('distinguishes structured daily RPD/TPD 429 from RPM/TPM 429 and falls back conservatively on ambiguous 429', () => {
      const dailyErr = classifyGeminiHttpError(429, {
        error: {
          status: 'RESOURCE_EXHAUSTED',
          message: 'Quota exceeded for quota metric',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
            },
          ],
        },
      });
      assert.strictEqual(dailyErr.code, 'DAILY_QUOTA_EXHAUSTED');
      assert.strictEqual(dailyErr.isDailyQuota, true);
      assert.strictEqual(dailyErr.isTransient, false);
      assert.strictEqual(dailyErr.isPermanent, false);

      const rpmErr = classifyGeminiHttpError(
        429,
        {
          error: {
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [{ quotaId: 'EmbedContentRequestsPerMinutePerProject' }],
              },
            ],
          },
        },
        new Headers({ 'retry-after': '12' })
      );
      assert.strictEqual(rpmErr.code, 'RATE_LIMITED');
      assert.strictEqual(rpmErr.isTransient, true);
      assert.strictEqual(rpmErr.isDailyQuota, false);
      assert.strictEqual(rpmErr.retryAfterMs, 12000);

      // Ambiguous 429 without structured daily details must fall back conservatively to transient RATE_LIMITED
      const ambiguousErr = classifyGeminiHttpError(429, {
        error: { status: 'RESOURCE_EXHAUSTED', message: 'Too many requests' },
      });
      assert.strictEqual(ambiguousErr.code, 'RATE_LIMITED');
      assert.strictEqual(ambiguousErr.isTransient, true);
      assert.strictEqual(ambiguousErr.isDailyQuota, false);
    });

    it('classifies 5xx as transient and 400 as permanent', () => {
      const err503 = classifyGeminiHttpError(503, { error: { message: 'Service unavailable' } });
      assert.strictEqual(err503.code, 'UPSTREAM_ERROR');
      assert.strictEqual(err503.isTransient, true);

      const err400 = classifyGeminiHttpError(400, { error: { message: 'Invalid argument' } });
      assert.strictEqual(err400.code, 'PERMANENT_API_ERROR');
      assert.strictEqual(err400.isPermanent, true);
    });
  });

  describe('computeCosineSimilarity', () => {
    it('computes exact cosine similarity for identical, orthogonal, opposite, and L2-normalized vectors', () => {
      assert.strictEqual(computeCosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
      assert.strictEqual(computeCosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
      assert.strictEqual(computeCosineSimilarity([1, 0, 0], [-1, 0, 0]), -1);

      const v1 = normalizeVector([3, 4, 0]);
      const v2 = normalizeVector([4, 3, 0]);
      assert.ok(Math.abs(computeCosineSimilarity(v1, v2) - 0.96) < 1e-12);

      const neg = normalizeVector([-3, -4, 0]);
      assert.ok(Math.abs(computeCosineSimilarity(v1, neg) - -1) < 1e-12);
    });

    it('rejects invalid, empty, non-finite, and mismatched-dimension vectors', () => {
      assert.throws(
        () => computeCosineSimilarity(null, [1, 0]),
        (err) => err instanceof EmbeddingError && err.code === 'INVALID_VECTOR'
      );
      assert.throws(
        () => computeCosineSimilarity([], []),
        (err) => err instanceof EmbeddingError && err.code === 'INVALID_VECTOR'
      );
      assert.throws(
        () => computeCosineSimilarity([1, 0], [1, 0, 0]),
        (err) => err instanceof EmbeddingError && err.code === 'VECTOR_DIMENSION_MISMATCH'
      );
      assert.throws(
        () => computeCosineSimilarity([1, Number.NaN], [1, 0]),
        (err) => err instanceof EmbeddingError && err.code === 'INVALID_VECTOR'
      );
    });
  });
});
