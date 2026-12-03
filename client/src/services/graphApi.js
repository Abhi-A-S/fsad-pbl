const COMBINED_QUERY_KEYS = [
  'relations',
  'depth',
  'direction',
  'includeExternal',
  'minScore',
  'semanticLimit',
  'maxTopics',
  'maxTopicPeers',
  'maxNodes',
  'maxEdges',
];

const CITATION_QUERY_KEYS = [
  'direction',
  'depth',
  'includeExternal',
  'maxNodes',
  'maxEdges',
];

const TOPIC_QUERY_KEYS = [
  'topicIds',
  'maxTopics',
  'maxPeers',
  'maxNodes',
  'maxEdges',
];

const SEMANTIC_QUERY_KEYS = [
  'minScore',
  'limit',
  'maxNodes',
  'maxEdges',
];

/**
 * Custom error class representing Knowledge Graph API failures.
 */
export class GraphApiError extends Error {
  /**
   * @param {string} message
   * @param {number} [status=500]
   * @param {any} [data=null]
   * @param {string|null} [code=null]
   * @param {any} [details=null]
   */
  constructor(message, status = 500, data = null, code = null, details = null) {
    super(message);
    this.name = 'GraphApiError';
    this.status = status;
    this.data = data;
    this.code = code;
    this.details = details;
  }
}

function extractErrorDetails(data, fallbackMessage) {
  if (data && typeof data === 'object') {
    if (data.error && typeof data.error === 'object') {
      return {
        message: data.error.message || fallbackMessage,
        code: data.error.code || null,
        details: data.error.details ?? null,
      };
    }
    if (typeof data.error === 'string') {
      return { message: data.error, code: null, details: null };
    }
    if (typeof data.message === 'string') {
      return { message: data.message, code: data.code || null, details: data.details ?? null };
    }
  }
  return { message: fallbackMessage, code: null, details: null };
}

function assertPaperId(paperId) {
  if (typeof paperId !== 'string' || !paperId.trim()) {
    throw new GraphApiError('A valid paper ID is required to load the graph.', 400, null, 'INVALID_ID');
  }
  return encodeURIComponent(paperId.trim());
}

/**
 * Serializes whitelisted query parameters for P8-05D graph endpoints.
 * Unknown parameters are stripped so the backend's strict query validator never rejects accidental extras.
 */
export function buildGraphQueryString(params = {}, allowedKeys = COMBINED_QUERY_KEYS) {
  const searchParams = new URLSearchParams();
  if (!params || typeof params !== 'object') {
    return '';
  }

  for (const key of allowedKeys) {
    if (!Object.prototype.hasOwnProperty.call(params, key)) {
      continue;
    }
    const rawValue = params[key];
    if (rawValue === undefined || rawValue === null) {
      continue;
    }

    if (Array.isArray(rawValue)) {
      const normalizedItems = rawValue
        .map((item) => (item === null || item === undefined ? '' : String(item).trim()))
        .filter(Boolean);

      if (key === 'relations' && normalizedItems.length === 0) {
        throw new GraphApiError(
          'At least one relationship type must be enabled.',
          400,
          null,
          'INVALID_GRAPH_QUERY'
        );
      }

      if (normalizedItems.length > 0) {
        searchParams.set(key, normalizedItems.join(','));
      }
      continue;
    }

    if (typeof rawValue === 'boolean') {
      searchParams.set(key, rawValue ? 'true' : 'false');
      continue;
    }

    if (typeof rawValue === 'number') {
      if (Number.isFinite(rawValue)) {
        searchParams.set(key, String(rawValue));
      }
      continue;
    }

    const strValue = String(rawValue).trim();
    if (strValue.length > 0) {
      searchParams.set(key, strValue);
    }
  }

  return searchParams.toString();
}

async function requestGraph(url, { signal } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      credentials: 'include',
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new GraphApiError(
      'Unable to connect to the server. Please check your network connection and try again.',
      0,
      null,
      'NETWORK_ERROR'
    );
  }

  let data = null;
  const contentType = response.headers?.get?.('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else if (typeof response.json === 'function' && !contentType) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else if (typeof response.text === 'function') {
    try {
      const text = await response.text();
      data = text ? { message: text } : null;
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const fallbackMessage =
      response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : response.status === 404
          ? 'The requested paper could not be found in your library.'
          : response.status === 504
            ? 'The graph query timed out. Try narrowing depth or relationship filters.'
            : response.status >= 500
              ? 'The server encountered an error while loading the knowledge graph.'
              : `Request failed (${response.status})`;

    const extracted = extractErrorDetails(data, fallbackMessage);
    throw new GraphApiError(
      extracted.message,
      response.status,
      data,
      extracted.code,
      extracted.details
    );
  }

  return data;
}

function buildEndpointUrl(path, params, allowedKeys) {
  const qs = buildGraphQueryString(params, allowedKeys);
  return qs ? `${path}?${qs}` : path;
}

export const graphApi = {
  /**
   * GET /api/graph/papers/:id
   */
  getPaperGraph(paperId, params = {}, options = {}) {
    const safeId = assertPaperId(paperId);
    const url = buildEndpointUrl(`/api/graph/papers/${safeId}`, params, COMBINED_QUERY_KEYS);
    return requestGraph(url, options);
  },

  /**
   * GET /api/graph/papers/:id/citations
   */
  getCitationGraph(paperId, params = {}, options = {}) {
    const safeId = assertPaperId(paperId);
    const url = buildEndpointUrl(`/api/graph/papers/${safeId}/citations`, params, CITATION_QUERY_KEYS);
    return requestGraph(url, options);
  },

  /**
   * GET /api/graph/papers/:id/topics
   */
  getTopicGraph(paperId, params = {}, options = {}) {
    const safeId = assertPaperId(paperId);
    const url = buildEndpointUrl(`/api/graph/papers/${safeId}/topics`, params, TOPIC_QUERY_KEYS);
    return requestGraph(url, options);
  },

  /**
   * GET /api/graph/papers/:id/semantic
   */
  getSemanticGraph(paperId, params = {}, options = {}) {
    const safeId = assertPaperId(paperId);
    const url = buildEndpointUrl(`/api/graph/papers/${safeId}/semantic`, params, SEMANTIC_QUERY_KEYS);
    return requestGraph(url, options);
  },
};
