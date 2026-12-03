/**
 * Safely decodes URI-encoded sequences without throwing on malformed percent-encoding.
 *
 * @param {string} value
 * @returns {string}
 */
function safeDecodeUriComponent(value) {
  if (typeof value !== 'string' || !value.includes('%')) {
    return typeof value === 'string' ? value : '';
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Normalizes a DOI string or URL on the client to match backend canonicalization
 * for duplicate detection.
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeClientDoi(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let cleaned = raw.trim();
  if (!cleaned) return '';

  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(cleaned)) {
    cleaned = cleaned
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
      .replace(/[?#].*$/, '');
  } else {
    cleaned = cleaned.replace(/^doi:\s*/i, '');
  }

  cleaned = safeDecodeUriComponent(cleaned);
  return cleaned.replace(/\/+$/, '').trim().toLowerCase();
}
