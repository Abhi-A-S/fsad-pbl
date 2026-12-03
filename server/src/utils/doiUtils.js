export const DOI_REGEX = /^10\.\d{4,9}\/\S+$/i;

/**
 * Safely decodes URI-encoded sequences without throwing on malformed percent-encoding.
 *
 * @param {string} value
 * @returns {string}
 */
export function safeDecodeUriComponent(value) {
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
 * Normalizes a DOI string:
 * - Trims whitespace
 * - Strips leading URL prefixes (https://doi.org/, http://dx.doi.org/, etc.)
 *   and URL query strings/fragments when extracted from a doi.org URL
 * - Strips leading "doi:" prefix
 * - Safely decodes URL-encoded DOI segments (e.g. %2F -> /)
 * - Strips trailing slashes and converts to lowercase
 *
 * @param {string} doi
 * @returns {string}
 */
export function normalizeDoi(doi) {
  if (!doi || typeof doi !== 'string') return '';
  let cleaned = doi.trim();
  if (!cleaned) return '';

  const isDoiUrl = /^https?:\/\/(?:dx\.)?doi\.org\//i.test(cleaned);
  if (isDoiUrl) {
    cleaned = cleaned
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
      .replace(/[?#].*$/, '');
  } else {
    cleaned = cleaned.replace(/^doi:\s*/i, '');
  }

  cleaned = safeDecodeUriComponent(cleaned);

  return cleaned.replace(/\/+$/, '').trim().toLowerCase();
}

/**
 * Validates a normalized DOI structure.
 * Standard syntax: 10.<prefix>/<suffix> where prefix is 4-9 digits and suffix is non-whitespace.
 *
 * @param {string} doi
 * @returns {boolean}
 */
export function validateDoi(doi) {
  if (!doi || typeof doi !== 'string') return false;
  return DOI_REGEX.test(doi);
}

/**
 * Normalizes and validates a DOI, returning null if empty or invalid.
 *
 * @param {string} value
 * @returns {string | null}
 */
export function normalizeAndValidateDoi(value) {
  const cleaned = normalizeDoi(value);
  if (!cleaned || !validateDoi(cleaned)) return null;
  return cleaned;
}
