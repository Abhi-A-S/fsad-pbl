/**
 * Custom error class representing topic API failures.
 */
export class TopicApiError extends Error {
  /**
   * @param {string} message
   * @param {number} status
   * @param {any} [data]
   */
  constructor(message, status = 500, data = null) {
    super(message);
    this.name = 'TopicApiError';
    this.status = status;
    this.data = data;
  }
}

function extractErrorMessage(data, fallbackMessage) {
  if (data && typeof data === 'object') {
    if (data.error && typeof data.error === 'object' && data.error.message) {
      return data.error.message;
    }
    if (typeof data.error === 'string') {
      return data.error;
    }
    if (typeof data.message === 'string') {
      return data.message;
    }
  }
  return fallbackMessage;
}

async function request(endpoint, options = {}) {
  const url = endpoint.startsWith('/') ? endpoint : `/api/topics/${endpoint}`;

  const headers = {
    Accept: 'application/json',
    ...(options.headers || {}),
  };

  let body = options.body;
  if (
    body &&
    typeof body === 'object' &&
    !(body instanceof FormData) &&
    !(body instanceof URLSearchParams)
  ) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
      body,
      credentials: 'include',
    });
  } catch {
    throw new TopicApiError(
      'Unable to connect to the server. Please check your network connection and try again.',
      0,
      null
    );
  }

  let data = null;
  const contentType = response.headers.get('content-type');
  if (contentType && contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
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
        : response.status >= 500
          ? 'The server encountered an error. Please try again later.'
          : 'Request failed. Please check your input.';

    throw new TopicApiError(extractErrorMessage(data, fallbackMessage), response.status, data);
  }

  return data;
}

export const topicApi = {
  async getTopics({ page = 1, limit = 20, q = '', sort = 'name' } = {}) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      sort,
    });
    if (q && q.trim()) {
      params.set('q', q.trim());
    }
    return request(`/api/topics?${params.toString()}`, { method: 'GET' });
  },

  async getTopic(id, { page = 1, limit = 10 } = {}) {
    return request(
      `/api/topics/${encodeURIComponent(id)}?page=${page}&limit=${limit}`,
      { method: 'GET' }
    );
  },

  async createTopic({ name, description = '', color = '#4F46E5' }) {
    return request('/api/topics', {
      method: 'POST',
      body: { name, description, color },
    });
  },

  async updateTopic(id, updateData) {
    return request(`/api/topics/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: updateData,
    });
  },

  async deleteTopic(id) {
    return request(`/api/topics/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async addPaperToTopic(topicId, paperId) {
    return request(`/api/topics/${encodeURIComponent(topicId)}/papers`, {
      method: 'POST',
      body: { paperId },
    });
  },

  async removePaperFromTopic(topicId, paperId) {
    return request(
      `/api/topics/${encodeURIComponent(topicId)}/papers/${encodeURIComponent(paperId)}`,
      { method: 'DELETE' }
    );
  },

  async getPaperTopics(paperId) {
    return request(`/api/papers/${encodeURIComponent(paperId)}/topics`, {
      method: 'GET',
    });
  },

  async convertTagToTopic({
    tag,
    dryRun = false,
    cursor = null,
    topicName,
    description,
    color,
  }) {
    const body = { tag, dryRun };
    if (cursor) body.cursor = cursor;
    if (topicName !== undefined) body.topicName = topicName;
    if (description !== undefined) body.description = description;
    if (color !== undefined) body.color = color;

    return request('/api/topics/convert-tag', {
      method: 'POST',
      body,
    });
  },
};
