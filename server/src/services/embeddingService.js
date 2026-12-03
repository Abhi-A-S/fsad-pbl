import crypto from 'node:crypto';
import { config } from '../config/env.js';

export const TEMPLATE_VERSION = 'v1';
export const DEFAULT_EMBEDDING_PROVIDER = 'gemini';
export const SUPPORTED_EMBEDDING_PROVIDERS = ['gemini'];
export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
export const DEFAULT_EMBEDDING_DIMENSIONS = 768;
export const MAX_EMBEDDING_DIMENSIONS = 3072;
export const DEFAULT_EMBEDDING_TIMEOUT_MS = 25000;
export const MIN_EMBEDDING_TIMEOUT_MS = 1000;
export const MAX_EMBEDDING_TIMEOUT_MS = 59999; // Strictly shorter than 60s worker lease
export const VECTOR_NORM_TOLERANCE = 1e-4;
export const CONFIG_ERROR_DIAGNOSTIC_CODE = 'CONFIG_ERROR:';

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const CREDENTIAL_CONFIG_ERROR_REASONS = new Set([
  'API_KEY_INVALID',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_SERVICE_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'API_KEY_ANDROID_APP_BLOCKED',
  'API_KEY_IOS_APP_BLOCKED',
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
  'SERVICE_DISABLED',
]);

const DAILY_QUOTA_PATTERN = /(per[_\s-]?day|requests[_\s-]?per[_\s-]?day|tokens[_\s-]?per[_\s-]?day|\b(?:rpd|tpd|daily)\b)/i;
const SHORT_TERM_QUOTA_PATTERN = /(per[_\s-]?minute|requests[_\s-]?per[_\s-]?minute|tokens[_\s-]?per[_\s-]?minute|\b(?:rpm|tpm)\b)/i;

/**
 * Redacts sensitive API keys from strings before logging or throwing errors.
 *
 * @param {string} message
 * @param {string} [apiKey]
 * @returns {string}
 */
export function sanitizeErrorMessage(message, apiKey = '') {
  if (typeof message !== 'string') return 'Unknown embedding error';
  let sanitized = message;
  if (typeof apiKey === 'string' && apiKey.trim().length > 0) {
    sanitized = sanitized.split(apiKey.trim()).join('[REDACTED]');
  }
  return sanitized.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]');
}

/**
 * Formats a stable machine-readable diagnostic string for configuration errors.
 *
 * @param {string} subcode
 * @param {string} detail
 * @param {string} [apiKey]
 * @returns {string}
 */
export function formatConfigErrorDiagnostic(subcode, detail, apiKey = '') {
  const cleanSubcode = String(subcode || 'INVALID_CONFIG').trim().toUpperCase();
  const cleanDetail = sanitizeErrorMessage(String(detail || '').trim(), apiKey);
  return `${CONFIG_ERROR_DIAGNOSTIC_CODE}${cleanSubcode}${cleanDetail ? ` ${cleanDetail}` : ''}`;
}

/**
 * Structured error class for embedding service failures.
 */
export class EmbeddingError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   */
  constructor(
    message,
    {
      statusCode = 500,
      code = 'EMBEDDING_ERROR',
      isTransient = false,
      isDailyQuota = false,
      isConfigError = false,
      isPermanent = false,
      retryAfterMs = null,
      diagnosticCode = null,
      cause = undefined,
    } = {}
  ) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'EmbeddingError';
    this.statusCode = statusCode;
    this.code = code;
    this.isTransient = isTransient;
    this.isDailyQuota = isDailyQuota;
    this.isConfigError = isConfigError;
    this.isPermanent = isPermanent;
    this.retryAfterMs = retryAfterMs;
    this.diagnosticCode = diagnosticCode;
  }
}

/**
 * Collapses internal whitespace sequences and trims leading/trailing whitespace.
 *
 * @param {string} value
 * @returns {string}
 */
function normalizeWhitespace(value) {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Validates runtime embedding configuration without leaking credentials.
 *
 * @param {object} [overrides]
 * @returns {{ provider: string, model: string, dimensions: number, timeoutMs: number, apiKey: string }}
 */
export function validateEmbeddingConfig(overrides = {}) {
  const rawProvider = overrides.provider !== undefined ? overrides.provider : config.embeddingProvider;
  const provider = typeof rawProvider === 'string' ? rawProvider.trim().toLowerCase() : '';
  if (!SUPPORTED_EMBEDDING_PROVIDERS.includes(provider)) {
    const detail = `Unsupported embedding provider "${provider || 'empty'}". Only "gemini" is supported.`;
    throw new EmbeddingError(detail, {
      statusCode: 503,
      code: 'CONFIG_ERROR',
      isConfigError: true,
      diagnosticCode: formatConfigErrorDiagnostic('INVALID_PROVIDER', detail),
    });
  }

  const rawModel = overrides.model !== undefined ? overrides.model : config.embeddingModel;
  const model = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (!model) {
    const detail = 'Embedding model identifier must be a non-empty string.';
    throw new EmbeddingError(detail, {
      statusCode: 503,
      code: 'CONFIG_ERROR',
      isConfigError: true,
      diagnosticCode: formatConfigErrorDiagnostic('INVALID_MODEL', detail),
    });
  }

  const dimensions = overrides.dimensions !== undefined ? overrides.dimensions : config.embeddingDimensions;
  if (!Number.isInteger(dimensions) || dimensions <= 0 || dimensions > MAX_EMBEDDING_DIMENSIONS) {
    const detail = `Embedding dimensions must be an integer between 1 and ${MAX_EMBEDDING_DIMENSIONS}.`;
    throw new EmbeddingError(detail, {
      statusCode: 503,
      code: 'CONFIG_ERROR',
      isConfigError: true,
      diagnosticCode: formatConfigErrorDiagnostic('INVALID_DIMENSIONS', detail),
    });
  }

  const timeoutMs = overrides.timeoutMs !== undefined ? overrides.timeoutMs : config.embeddingTimeoutMs;
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_EMBEDDING_TIMEOUT_MS ||
    timeoutMs > MAX_EMBEDDING_TIMEOUT_MS
  ) {
    const detail = `Embedding timeout must be an integer between ${MIN_EMBEDDING_TIMEOUT_MS} and ${MAX_EMBEDDING_TIMEOUT_MS} ms.`;
    throw new EmbeddingError(detail, {
      statusCode: 503,
      code: 'CONFIG_ERROR',
      isConfigError: true,
      diagnosticCode: formatConfigErrorDiagnostic('INVALID_TIMEOUT', detail),
    });
  }

  const rawApiKey = overrides.apiKey !== undefined ? overrides.apiKey : config.geminiApiKey;
  const apiKey = typeof rawApiKey === 'string' ? rawApiKey.trim() : '';
  if (!apiKey) {
    const detail = 'GEMINI_API_KEY is not configured.';
    throw new EmbeddingError(detail, {
      statusCode: 503,
      code: 'CONFIG_ERROR',
      isConfigError: true,
      diagnosticCode: formatConfigErrorDiagnostic('MISSING_API_KEY', detail),
    });
  }

  return { provider, model, dimensions, timeoutMs, apiKey };
}

/**
 * Generates deterministic, versioned canonical text for a paper.
 * Field order: Template, Title, Authors (order preserved), Year, Venue, Tags (sorted/deduped), Abstract.
 *
 * @param {object} paper
 * @param {string} [version]
 * @returns {string}
 */
export function generatePaperEmbeddingText(paper, version = TEMPLATE_VERSION) {
  if (!paper || typeof paper !== 'object' || Array.isArray(paper)) {
    throw new EmbeddingError('Paper payload must be a non-null object.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }

  const cleanVersion = typeof version === 'string' ? version.trim() : '';
  if (!cleanVersion) {
    throw new EmbeddingError('Template version must be a non-empty string.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }

  const lines = [`Template: ${cleanVersion}`];

  if (typeof paper.title === 'string' && paper.title.trim()) {
    lines.push(`Title: ${normalizeWhitespace(paper.title)}`);
  }

  if (Array.isArray(paper.authors) && paper.authors.length > 0) {
    const validAuthors = paper.authors
      .filter((author) => typeof author === 'string' && author.trim())
      .map((author) => normalizeWhitespace(author));
    if (validAuthors.length > 0) {
      lines.push(`Authors: ${validAuthors.join(', ')}`);
    }
  }

  if (Number.isInteger(paper.year)) {
    lines.push(`Year: ${paper.year}`);
  }

  if (typeof paper.venue === 'string' && paper.venue.trim()) {
    lines.push(`Venue: ${normalizeWhitespace(paper.venue)}`);
  }

  if (Array.isArray(paper.tags) && paper.tags.length > 0) {
    const normTags = Array.from(
      new Set(
        paper.tags
          .filter((tag) => typeof tag === 'string' && tag.trim())
          .map((tag) => normalizeWhitespace(tag).toLowerCase())
      )
    ).sort();
    if (normTags.length > 0) {
      lines.push(`Tags: ${normTags.join(', ')}`);
    }
  }

  if (typeof paper.abstract === 'string' && paper.abstract.trim()) {
    lines.push(`Abstract: ${normalizeWhitespace(paper.abstract)}`);
  }

  if (lines.length <= 1) {
    throw new EmbeddingError('Paper contains no embeddable bibliographic fields.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }

  return lines.join('\n');
}

/**
 * Generates a deterministic SHA-256 hex digest bound to both contentVersion and canonicalText.
 *
 * @param {string} contentVersion
 * @param {string} canonicalText
 * @returns {string}
 */
export function generateContentHash(contentVersion, canonicalText) {
  if (typeof contentVersion !== 'string' || !contentVersion.trim()) {
    throw new EmbeddingError('Content version must be a non-empty string.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }
  if (typeof canonicalText !== 'string' || !canonicalText.trim()) {
    throw new EmbeddingError('Canonical text must be a non-empty string.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }

  const hashPayload = `${contentVersion.trim()}\n${canonicalText}`;
  return crypto.createHash('sha256').update(hashPayload, 'utf8').digest('hex');
}

/**
 * Prepares versioned canonical text and SHA-256 contentHash atomically for a paper.
 *
 * @param {object} paper
 * @param {string} [version]
 * @returns {{ contentVersion: string, canonicalText: string, contentHash: string }}
 */
export function preparePaperEmbeddingContent(paper, version = TEMPLATE_VERSION) {
  const canonicalText = generatePaperEmbeddingText(paper, version);
  const contentVersion = version.trim();
  const contentHash = generateContentHash(contentVersion, canonicalText);
  return { contentVersion, canonicalText, contentHash };
}

/**
 * Validates raw numeric vector dimensions, finiteness, and non-zero Euclidean norm.
 *
 * @param {number[]} vector
 * @param {number} [expectedDimensions]
 * @returns {number} Euclidean norm
 */
export function validateRawVector(vector, expectedDimensions = DEFAULT_EMBEDDING_DIMENSIONS) {
  if (!Array.isArray(vector)) {
    throw new EmbeddingError('Vector validation failed: vector must be an array.', {
      statusCode: 502,
      code: 'MALFORMED_RESPONSE',
      isTransient: true,
    });
  }
  if (vector.length !== expectedDimensions) {
    throw new EmbeddingError(
      `Vector validation failed: expected ${expectedDimensions} dimensions, got ${vector.length}.`,
      {
        statusCode: 502,
        code: 'MALFORMED_RESPONSE',
        isTransient: true,
      }
    );
  }

  let sumSquares = 0;
  for (let i = 0; i < vector.length; i++) {
    const val = vector[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new EmbeddingError(
        `Vector validation failed: element at index ${i} is not a finite number.`,
        {
          statusCode: 502,
          code: 'MALFORMED_RESPONSE',
          isTransient: true,
        }
      );
    }
    sumSquares += val * val;
  }

  const norm = Math.sqrt(sumSquares);
  if (norm === 0 || !Number.isFinite(norm)) {
    throw new EmbeddingError('Vector validation failed: vector norm is zero or degenerate.', {
      statusCode: 502,
      code: 'MALFORMED_RESPONSE',
      isTransient: true,
    });
  }

  return norm;
}

/**
 * L2-normalizes a validated raw vector.
 *
 * @param {number[]} vector
 * @param {number} [expectedDimensions]
 * @returns {number[]}
 */
export function normalizeVector(vector, expectedDimensions = undefined) {
  const targetDims =
    expectedDimensions !== undefined
      ? expectedDimensions
      : Array.isArray(vector) && vector.length > 0
        ? vector.length
        : DEFAULT_EMBEDDING_DIMENSIONS;
  const norm = validateRawVector(vector, targetDims);
  return vector.map((x) => x / norm);
}

/**
 * Validates that a vector has exact dimensions, finite values, non-zero norm, and unit L2 length.
 *
 * @param {number[]} vector
 * @param {number} [expectedDimensions]
 * @returns {boolean}
 */
export function validateEmbeddingVector(vector, expectedDimensions = DEFAULT_EMBEDDING_DIMENSIONS) {
  const norm = validateRawVector(vector, expectedDimensions);
  if (Math.abs(norm - 1.0) > VECTOR_NORM_TOLERANCE) {
    throw new EmbeddingError(
      `Vector validation failed: vector is not L2-normalized (norm: ${norm}).`,
      {
        statusCode: 502,
        code: 'MALFORMED_RESPONSE',
        isTransient: true,
      }
    );
  }
  return true;
}

/**
 * Parses Retry-After header (seconds) into milliseconds if present and valid.
 *
 * @param {Headers|{ get?: Function }|null|undefined} headers
 * @returns {number|null}
 */
function parseRetryAfterMs(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

/**
 * Collects structured text tokens from Gemini error details for quota/credential inspection.
 *
 * @param {object} errorObj
 * @returns {{ reasons: string[], quotaTokens: string[] }}
 */
function extractStructuredErrorMetadata(errorObj) {
  const reasons = [];
  const quotaTokens = [];
  const details = Array.isArray(errorObj?.details) ? errorObj.details : [];

  for (const detail of details) {
    if (!detail || typeof detail !== 'object') continue;
    if (typeof detail.reason === 'string') {
      reasons.push(detail.reason);
    }
    if (Array.isArray(detail.violations)) {
      for (const v of detail.violations) {
        if (!v || typeof v !== 'object') continue;
        for (const field of [v.quotaId, v.quotaMetric, v.subject, v.description]) {
          if (typeof field === 'string' && field.trim()) {
            quotaTokens.push(field);
          }
        }
        if (v.quotaDimensions && typeof v.quotaDimensions === 'object') {
          for (const val of Object.values(v.quotaDimensions)) {
            if (typeof val === 'string' && val.trim()) {
              quotaTokens.push(val);
            }
          }
        }
      }
    }
    if (detail.metadata && typeof detail.metadata === 'object') {
      for (const val of Object.values(detail.metadata)) {
        if (typeof val === 'string' && val.trim()) {
          quotaTokens.push(val);
        }
      }
    }
  }

  return { reasons, quotaTokens };
}

/**
 * Classifies Gemini 429 (or quota-related) responses into daily quota exhaustion
 * vs. ordinary transient rate limiting with conservative fallback.
 *
 * @param {object} errorObj
 * @param {Headers|{ get?: Function }|null|undefined} headers
 * @param {string} apiKey
 * @returns {EmbeddingError}
 */
function classifyRateLimitError(errorObj, headers, apiKey) {
  const message = sanitizeErrorMessage(errorObj?.message || 'Gemini API rate limit exceeded.', apiKey);
  const { reasons, quotaTokens } = extractStructuredErrorMetadata(errorObj);
  const retryAfterMs = parseRetryAfterMs(headers);

  const combinedMetadata = [...quotaTokens, ...reasons, message].join(' ');
  const hasDailyIndicator = DAILY_QUOTA_PATTERN.test(combinedMetadata);
  const hasShortTermIndicator = SHORT_TERM_QUOTA_PATTERN.test(combinedMetadata);

  // Only classify as daily quota exhaustion when structured indicators reliably establish RPD/TPD exhaustion
  // and do not conflict with short-term RPM/TPM indicators.
  if (hasDailyIndicator && !hasShortTermIndicator) {
    return new EmbeddingError(`Daily Gemini quota exhausted: ${message}`, {
      statusCode: 429,
      code: 'DAILY_QUOTA_EXHAUSTED',
      isDailyQuota: true,
      isTransient: false,
      isConfigError: false,
      isPermanent: false,
      retryAfterMs,
    });
  }

  // Conservative fallback: short-term RPM/TPM limits and ambiguous 429s use transient backoff.
  return new EmbeddingError(`Gemini rate limit exceeded: ${message}`, {
    statusCode: 429,
    code: 'RATE_LIMITED',
    isTransient: true,
    isDailyQuota: false,
    isConfigError: false,
    isPermanent: false,
    retryAfterMs,
  });
}

/**
 * Classifies Gemini HTTP error responses into structured EmbeddingError instances.
 *
 * @param {number} status
 * @param {object|null} errorBody
 * @param {Headers|{ get?: Function }|null|undefined} headers
 * @param {string} [apiKey]
 * @returns {EmbeddingError}
 */
export function classifyGeminiHttpError(status, errorBody, headers = null, apiKey = '') {
  const errorObj = errorBody && typeof errorBody === 'object' ? errorBody.error || errorBody : {};
  const rawMessage = typeof errorObj.message === 'string' ? errorObj.message : `HTTP ${status} from Gemini API`;
  const message = sanitizeErrorMessage(rawMessage, apiKey);
  const errorStatus = typeof errorObj.status === 'string' ? errorObj.status : '';
  const { reasons } = extractStructuredErrorMetadata(errorObj);

  if (status === 401) {
    return new EmbeddingError(`Gemini authentication failed: ${message}`, {
      statusCode: 401,
      code: 'CONFIG_ERROR',
      isConfigError: true,
      diagnosticCode: formatConfigErrorDiagnostic('CREDENTIALS_INVALID', message, apiKey),
    });
  }

  if (status === 403) {
    const isCredentialConfigProblem = reasons.some((r) => CREDENTIAL_CONFIG_ERROR_REASONS.has(r));
    if (isCredentialConfigProblem) {
      return new EmbeddingError(`Gemini API credential/configuration rejected: ${message}`, {
        statusCode: 403,
        code: 'CONFIG_ERROR',
        isConfigError: true,
        diagnosticCode: formatConfigErrorDiagnostic('CREDENTIALS_REJECTED', message, apiKey),
      });
    }

    if (errorStatus === 'RESOURCE_EXHAUSTED') {
      return classifyRateLimitError(errorObj, headers, apiKey);
    }

    return new EmbeddingError(`Gemini request forbidden: ${message}`, {
      statusCode: 403,
      code: 'PERMANENT_API_ERROR',
      isPermanent: true,
    });
  }

  if (status === 429) {
    return classifyRateLimitError(errorObj, headers, apiKey);
  }

  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return new EmbeddingError(`Gemini upstream error (${status}): ${message}`, {
      statusCode: status,
      code: 'UPSTREAM_ERROR',
      isTransient: true,
    });
  }

  if (status >= 400 && status < 500) {
    return new EmbeddingError(`Gemini rejected embedding request (${status}): ${message}`, {
      statusCode: status,
      code: 'PERMANENT_API_ERROR',
      isPermanent: true,
    });
  }

  return new EmbeddingError(`Unexpected Gemini HTTP status (${status}): ${message}`, {
    statusCode: 502,
    code: 'UPSTREAM_ERROR',
    isTransient: true,
  });
}

/**
 * Executes an embedContent request against the Google Gemini API, applying client-side L2 normalization.
 *
 * @param {object} params
 * @returns {Promise<{ vector: number[], model: string, provider: string, dimensions: number }>}
 */
export async function requestGeminiEmbedding({
  text,
  taskType,
  title = undefined,
  model = undefined,
  dimensions = undefined,
  timeoutMs = undefined,
  apiKey = undefined,
  provider = undefined,
}) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new EmbeddingError('Embedding text must be a non-empty string.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }

  const cfg = validateEmbeddingConfig({ provider, model, dimensions, timeoutMs, apiKey });
  const endpoint = `${GEMINI_API_BASE_URL}/models/${encodeURIComponent(cfg.model)}:embedContent`;

  const payload = {
    model: `models/${cfg.model}`,
    content: {
      parts: [{ text }],
    },
    taskType,
    outputDimensionality: cfg.dimensions,
  };

  if (taskType === 'RETRIEVAL_DOCUMENT' && typeof title === 'string' && title.trim()) {
    payload.title = normalizeWhitespace(title);
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (err) {
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      throw new EmbeddingError(`Gemini embedding request timed out after ${cfg.timeoutMs} ms.`, {
        statusCode: 504,
        code: 'TIMEOUT',
        isTransient: true,
        cause: err,
      });
    }
    throw new EmbeddingError(
      `Gemini network request failed: ${sanitizeErrorMessage(err?.message || 'Network error', cfg.apiKey)}`,
      {
        statusCode: 502,
        code: 'NETWORK_ERROR',
        isTransient: true,
        cause: err,
      }
    );
  }

  let body = null;
  try {
    body = await response.json();
  } catch (err) {
    if (!response.ok) {
      throw classifyGeminiHttpError(response.status, null, response.headers, cfg.apiKey);
    }
    throw new EmbeddingError('Malformed JSON response from Gemini embedding API.', {
      statusCode: 502,
      code: 'MALFORMED_RESPONSE',
      isTransient: true,
      cause: err,
    });
  }

  if (!response.ok) {
    throw classifyGeminiHttpError(response.status, body, response.headers, cfg.apiKey);
  }

  const rawValues = body?.embedding?.values;
  if (!Array.isArray(rawValues)) {
    throw new EmbeddingError('Malformed Gemini response: missing embedding.values array.', {
      statusCode: 502,
      code: 'MALFORMED_RESPONSE',
      isTransient: true,
    });
  }

  const normalized = normalizeVector(rawValues, cfg.dimensions);
  validateEmbeddingVector(normalized, cfg.dimensions);

  return {
    vector: normalized,
    model: cfg.model,
    provider: cfg.provider,
    dimensions: cfg.dimensions,
  };
}

/**
 * Generates a normalized document embedding for a Paper using RETRIEVAL_DOCUMENT and paper title.
 *
 * @param {object} paper
 * @param {object} [options]
 * @returns {Promise<{ vector: number[], model: string, provider: string, dimensions: number, contentVersion: string, canonicalText: string, contentHash: string }>}
 */
export async function embedDocument(paper, options = {}) {
  const version = options.version || TEMPLATE_VERSION;
  const { contentVersion, canonicalText, contentHash } = preparePaperEmbeddingContent(paper, version);
  const title = typeof paper?.title === 'string' && paper.title.trim() ? normalizeWhitespace(paper.title) : undefined;

  const result = await requestGeminiEmbedding({
    text: canonicalText,
    taskType: 'RETRIEVAL_DOCUMENT',
    title,
    model: options.model,
    dimensions: options.dimensions,
    timeoutMs: options.timeoutMs,
    apiKey: options.apiKey,
    provider: options.provider,
  });

  return {
    ...result,
    contentVersion,
    canonicalText,
    contentHash,
  };
}

/**
 * Generates a normalized query embedding for semantic search using RETRIEVAL_QUERY.
 *
 * @param {string} queryText
 * @param {object} [options]
 * @returns {Promise<{ vector: number[], model: string, provider: string, dimensions: number }>}
 */
export async function embedQuery(queryText, options = {}) {
  if (typeof queryText !== 'string' || !queryText.trim()) {
    throw new EmbeddingError('Search query text must be a non-empty string.', {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      isPermanent: true,
    });
  }

  return requestGeminiEmbedding({
    text: normalizeWhitespace(queryText),
    taskType: 'RETRIEVAL_QUERY',
    model: options.model,
    dimensions: options.dimensions,
    timeoutMs: options.timeoutMs,
    apiKey: options.apiKey,
    provider: options.provider,
  });
}

/**
 * Computes raw cosine similarity over L2-normalized vectors in [-1, 1].
 * Validates array structure, non-emptiness, matching dimensions, and finite numeric entries.
 *
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} Raw cosine similarity in [-1, 1]
 */
export function computeCosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0) {
    throw new EmbeddingError('Cosine similarity requires two non-empty numeric arrays.', {
      statusCode: 400,
      code: 'INVALID_VECTOR',
      isPermanent: true,
    });
  }

  if (a.length !== b.length) {
    throw new EmbeddingError(
      `Vector dimension mismatch: cannot compare ${a.length}-dim and ${b.length}-dim vectors.`,
      {
        statusCode: 400,
        code: 'VECTOR_DIMENSION_MISMATCH',
        isPermanent: true,
      }
    );
  }

  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    if (
      typeof va !== 'number' ||
      !Number.isFinite(va) ||
      typeof vb !== 'number' ||
      !Number.isFinite(vb)
    ) {
      throw new EmbeddingError(
        `Vector validation failed: non-finite element encountered at index ${i}.`,
        {
          statusCode: 400,
          code: 'INVALID_VECTOR',
          isPermanent: true,
        }
      );
    }
    dot += va * vb;
  }

  if (!Number.isFinite(dot)) return 0;
  return Math.max(-1, Math.min(1, dot));
}
