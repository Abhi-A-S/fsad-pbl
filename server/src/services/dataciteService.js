import { config } from '../config/env.js';
import {
  normalizeDoi,
  validateDoi,
  stripJatsXml,
  getCrossrefUserAgent,
} from './crossrefService.js';

/**
 * Custom error class representing DataCite / arXiv / DOI agency lookup failures.
 */
export class DataCiteError extends Error {
  /**
   * @param {string} message
   * @param {number} [statusCode=500]
   */
  constructor(message, statusCode = 500) {
    super(message);
    this.name = 'DataCiteError';
    this.statusCode = statusCode;
  }
}

function encodeDoiPath(normalizedDoi) {
  return normalizedDoi
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Queries the official DOI Registration Agency API (https://doi.org/doiRA/{doi}).
 * Returns:
 * - { status: 'resolved', agency: string } when an agency name (e.g. 'Crossref', 'DataCite') is returned
 * - { status: 'not_found', agency: null } when the registry confirms the DOI does not exist
 * - { status: 'unavailable', agency: null } on transient timeout, network, 5xx, or malformed payload
 *
 * @param {string} rawDoi
 * @param {object} [options]
 * @returns {Promise<{ status: 'resolved' | 'not_found' | 'unavailable', agency: string | null }>}
 */
export async function fetchDoiRegistrationAgency(rawDoi, options = {}) {
  const normalizedDoi = normalizeDoi(rawDoi);
  if (!normalizedDoi || !validateDoi(normalizedDoi)) {
    throw new DataCiteError('Please provide a valid DOI (e.g., 10.1038/nature14539)', 400);
  }

  const timeoutMs = options.raTimeoutMs || options.timeoutMs || 4000;
  const userAgent = getCrossrefUserAgent(options.contact ?? config.crossrefMailto);
  const raUrl = `https://doi.org/doiRA/${encodeDoiPath(normalizedDoi)}`;

  let response;
  try {
    response = await fetch(raUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': userAgent,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { status: 'unavailable', agency: null };
  }

  if (response.status === 404) {
    return { status: 'not_found', agency: null };
  }

  if (!response.ok) {
    return { status: 'unavailable', agency: null };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return { status: 'unavailable', agency: null };
  }

  const entry = Array.isArray(data) ? data[0] : data;
  if (!entry || typeof entry !== 'object') {
    return { status: 'unavailable', agency: null };
  }

  if (typeof entry.RA === 'string' && entry.RA.trim()) {
    return { status: 'resolved', agency: entry.RA.trim() };
  }

  if (typeof entry.status === 'string' && /does not exist/i.test(entry.status)) {
    return { status: 'not_found', agency: null };
  }

  return { status: 'unavailable', agency: null };
}

const ARXIV_ID_NEW_RE = /^\d{4}\.\d{4,5}(?:v\d+)?$/i;
const ARXIV_ID_OLD_RE = /^[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?$/i;
const ARXIV_URL_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?arxiv\.org\/(?:abs|pdf)\/([^\s?#]+)$/i;

export function isValidArxivId(arxivId) {
  if (!arxivId || typeof arxivId !== 'string') return false;
  const trimmed = arxivId.trim();
  return ARXIV_ID_NEW_RE.test(trimmed) || ARXIV_ID_OLD_RE.test(trimmed);
}

function normalizeArxivCandidate(rawVal) {
  if (!rawVal || typeof rawVal !== 'string') return '';
  let candidate = rawVal.trim().replace(/^arxiv:\s*/i, '').trim();
  if (!candidate) return '';

  const urlMatch = ARXIV_URL_RE.exec(candidate.replace(/[?#].*$/, ''));
  if (urlMatch && urlMatch[1]) {
    candidate = urlMatch[1];
  } else if (/^https?:\/\//i.test(candidate)) {
    // Reject non-arxiv.org URLs
    return '';
  }

  candidate = candidate.replace(/\/+$/, '').replace(/\.pdf$/i, '').trim();
  return isValidArxivId(candidate) ? candidate : '';
}

/**
 * Extracts a canonical arXiv identifier from DataCite attributes, DOI, or landing URLs.
 *
 * @param {object} [params]
 * @param {object} [params.attributes]
 * @param {string} [params.normalizedDoi]
 * @param {string} [params.url]
 * @returns {string} Canonical arXiv ID (e.g. '1706.03762') or ''
 */
export function extractArxivId({ attributes = null, normalizedDoi = '', url = '' } = {}) {
  if (attributes && typeof attributes === 'object') {
    const candidates = [
      ...(Array.isArray(attributes.identifiers) ? attributes.identifiers : []),
      ...(Array.isArray(attributes.alternateIdentifiers) ? attributes.alternateIdentifiers : []),
    ];

    for (const item of candidates) {
      if (!item || typeof item !== 'object') continue;
      const type = String(item.identifierType || item.alternateIdentifierType || '')
        .trim()
        .toLowerCase();
      const rawVal = String(item.identifier || item.alternateIdentifier || '').trim();
      if (type === 'arxiv' && rawVal) {
        const normalized = normalizeArxivCandidate(rawVal);
        if (normalized) return normalized;
      }
    }
  }

  const cleanDoi = normalizeDoi(normalizedDoi);
  const doiMatch = /^10\.48550\/arxiv\.([^\s?#]+)$/i.exec(cleanDoi);
  if (doiMatch && doiMatch[1]) {
    const normalized = normalizeArxivCandidate(doiMatch[1]);
    if (normalized) return normalized;
  }

  const targetUrl = String(url || attributes?.url || '').trim();
  if (targetUrl) {
    const normalized = normalizeArxivCandidate(targetUrl);
    if (normalized) return normalized;
  }

  return '';
}

function parseIsoDateAndYear(rawDate) {
  if (!rawDate || typeof rawDate !== 'string') {
    return { year: null, publicationDate: null, precision: 0 };
  }
  const trimmed = rawDate.trim();
  if (!trimmed) {
    return { year: null, publicationDate: null, precision: 0 };
  }

  // Exact year only: "2017"
  if (/^\d{4}$/.test(trimmed)) {
    const year = Number(trimmed);
    return {
      year,
      publicationDate: new Date(Date.UTC(year, 0, 1)).toISOString(),
      precision: 1,
    };
  }

  // Year-month: "2017-06"
  const ymMatch = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (month >= 1 && month <= 12) {
      return {
        year,
        publicationDate: new Date(Date.UTC(year, month - 1, 1)).toISOString(),
        precision: 2,
      };
    }
    return { year: null, publicationDate: null, precision: 0 };
  }

  // Full date or ISO datetime: "2017-06-12" or "2017-06-12T17:57:34Z"
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(trimmed);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return { year: null, publicationDate: null, precision: 0 };
    }
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      !isNaN(d.getTime()) &&
      d.getUTCFullYear() === year &&
      d.getUTCMonth() === month - 1 &&
      d.getUTCDate() === day
    ) {
      return {
        year,
        publicationDate: d.toISOString(),
        precision: 3,
      };
    }
    return { year: null, publicationDate: null, precision: 0 };
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return {
      year: parsed.getUTCFullYear(),
      publicationDate: parsed.toISOString(),
      precision: 2,
    };
  }

  return { year: null, publicationDate: null, precision: 0 };
}

/**
 * Extracts publication year and ISO publicationDate from DataCite attributes.
 * Prefers full-precision Issued/Published/Created or initial Submitted (v1) dates.
 *
 * @param {object} attributes
 * @returns {{ year: number | null, publicationDate: string | null }}
 */
export function parseDataCiteDateInfo(attributes) {
  if (!attributes || typeof attributes !== 'object') {
    return { year: null, publicationDate: null };
  }

  const priorityOrder = ['Issued', 'Published', 'Created', 'Available', 'Submitted'];
  const rawDates = Array.isArray(attributes.dates) ? attributes.dates : [];

  let best = { year: null, publicationDate: null, precision: 0 };

  for (const dateType of priorityOrder) {
    const matching = rawDates.filter(
      (d) => d && typeof d === 'object' && String(d.dateType || '').toLowerCase() === dateType.toLowerCase()
    );
    // If multiple Submitted dates exist (e.g. v1, v2...), inspect earliest/v1 first
    matching.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

    for (const item of matching) {
      const candidate = parseIsoDateAndYear(item.date);
      if (candidate.precision > best.precision) {
        best = candidate;
      }
      if (best.precision === 3) {
        return { year: best.year, publicationDate: best.publicationDate };
      }
    }
  }

  if (typeof attributes.published === 'string') {
    const candidate = parseIsoDateAndYear(attributes.published);
    if (candidate.precision > best.precision) {
      best = candidate;
    }
  }

  if (Number.isInteger(attributes.publicationYear)) {
    return {
      year: best.year ?? attributes.publicationYear,
      publicationDate:
        best.publicationDate || new Date(Date.UTC(attributes.publicationYear, 0, 1)).toISOString(),
    };
  }

  return { year: best.year, publicationDate: best.publicationDate };
}

function formatDataCiteCreator(creator) {
  if (!creator || typeof creator !== 'object') return '';
  if (creator.givenName && creator.familyName) {
    return `${String(creator.givenName).trim()} ${String(creator.familyName).trim()}`;
  }
  const rawName = typeof creator.name === 'string' ? creator.name.trim() : '';
  if (!rawName) return '';

  // DataCite Personal creators frequently format name as "Family, Given"
  if (
    String(creator.nameType || '').toLowerCase() === 'personal' &&
    rawName.includes(',')
  ) {
    const parts = rawName.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 2) {
      return `${parts[1]} ${parts[0]}`;
    }
  }
  return rawName;
}

/**
 * Maps a DataCite REST API /dois/{doi} JSON payload to ResearchForge Paper metadata.
 *
 * @param {object} data
 * @param {string} normalizedDoi
 * @returns {object}
 */
export function parseDataCiteResponse(data, normalizedDoi) {
  const attributes = data?.data?.attributes;
  if (!attributes || typeof attributes !== 'object') {
    throw new DataCiteError('Malformed response from DataCite: missing attributes payload', 502);
  }

  // Title
  let title = '';
  if (Array.isArray(attributes.titles) && attributes.titles.length > 0) {
    const primaryTitle = attributes.titles.find((t) => t && !t.titleType) || attributes.titles[0];
    if (typeof primaryTitle?.title === 'string') {
      title = stripJatsXml(primaryTitle.title);
    }
  }

  // Authors
  const authors = [];
  if (Array.isArray(attributes.creators)) {
    for (const creator of attributes.creators) {
      const formatted = formatDataCiteCreator(creator);
      if (formatted) authors.push(formatted);
    }
  }

  // Abstract
  let abstract = '';
  if (Array.isArray(attributes.descriptions)) {
    const abstractEntry = attributes.descriptions.find(
      (d) =>
        d &&
        typeof d === 'object' &&
        String(d.descriptionType || '').trim().toLowerCase() === 'abstract' &&
        typeof d.description === 'string' &&
        d.description.trim().length > 0
    );
    if (abstractEntry) {
      abstract = stripJatsXml(abstractEntry.description);
    }
  }

  // Dates
  const { year, publicationDate } = parseDataCiteDateInfo(attributes);

  // Venue
  const venue =
    attributes.container && typeof attributes.container.title === 'string'
      ? attributes.container.title.trim()
      : '';

  // Publisher (DataCite REST returns string or { name })
  let publisher = '';
  if (typeof attributes.publisher === 'string') {
    publisher = attributes.publisher.trim();
  } else if (attributes.publisher && typeof attributes.publisher === 'object' && typeof attributes.publisher.name === 'string') {
    publisher = attributes.publisher.name.trim();
  }

  // URL
  let url = '';
  if (typeof attributes.url === 'string' && /^https?:\/\/\S+$/i.test(attributes.url.trim())) {
    url = attributes.url.trim();
  } else {
    url = `https://doi.org/${normalizedDoi}`;
  }

  const arxivId = extractArxivId({ attributes, normalizedDoi, url });

  return {
    title,
    authors,
    abstract,
    doi: normalizedDoi,
    ...(arxivId ? { arxivId } : {}),
    year,
    publicationDate,
    venue,
    publisher,
    url,
  };
}

/**
 * Queries DataCite's public REST API for a given DOI and returns mapped metadata.
 *
 * @param {string} rawDoi
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function fetchDataCiteMetadata(rawDoi, options = {}) {
  const normalizedDoi = normalizeDoi(rawDoi);
  if (!normalizedDoi || !validateDoi(normalizedDoi)) {
    throw new DataCiteError('Please provide a valid DOI (e.g., 10.48550/arXiv.1706.03762)', 400);
  }

  const timeoutMs = options.timeoutMs || 8000;
  const userAgent = getCrossrefUserAgent(options.contact ?? config.crossrefMailto);
  const dataCiteUrl = `https://api.datacite.org/dois/${encodeURIComponent(normalizedDoi)}`;

  let response;
  try {
    response = await fetch(dataCiteUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': userAgent,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new DataCiteError('DataCite request timed out while resolving the DOI', 504);
    }
    throw new DataCiteError('Unable to connect to DataCite service. Please check network connectivity.', 502);
  }

  if (response.status === 404) {
    throw new DataCiteError('Publication not found for the provided DOI in DataCite', 404);
  }

  if (response.status === 429) {
    throw new DataCiteError('DataCite rate limit exceeded. Please try again later.', 429);
  }

  if (response.status >= 500) {
    throw new DataCiteError('DataCite service is temporarily unavailable. Please try again later.', 502);
  }

  if (!response.ok) {
    throw new DataCiteError(`DataCite request failed with status ${response.status}`, 502);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new DataCiteError('Received malformed response from DataCite', 502);
  }

  return parseDataCiteResponse(data, normalizedDoi);
}

function extractXmlTag(xml, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i').exec(xml);
  return match ? stripJatsXml(match[1]) : '';
}

/**
 * Parses an arXiv Atom API XML feed entry into ResearchForge metadata fields.
 *
 * @param {string} xmlText
 * @param {string} arxivId
 * @returns {object}
 */
export function parseArxivAtomResponse(xmlText, arxivId = '') {
  if (!xmlText || typeof xmlText !== 'string') {
    throw new DataCiteError('Received malformed XML response from arXiv API', 502);
  }

  const entryMatch = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/i.exec(xmlText);
  if (!entryMatch) {
    throw new DataCiteError('Publication not found in arXiv API', 404);
  }

  const entryXml = entryMatch[1];
  const title = extractXmlTag(entryXml, 'title');
  const abstract = extractXmlTag(entryXml, 'summary');
  const venue = extractXmlTag(entryXml, 'arxiv:journal_ref');
  const publishedRaw = extractXmlTag(entryXml, 'published');
  const { year, publicationDate } = parseIsoDateAndYear(publishedRaw);

  const authors = [];
  const authorBlockRe = /<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/gi;
  let authorMatch;
  while ((authorMatch = authorBlockRe.exec(entryXml)) !== null) {
    const name = extractXmlTag(authorMatch[1], 'name');
    if (name) authors.push(name);
  }

  const rawIdUrl = extractXmlTag(entryXml, 'id');
  const canonicalUrl =
    /^https?:\/\/\S+$/i.test(rawIdUrl)
      ? rawIdUrl.replace(/^http:\/\//i, 'https://').replace(/v\d+$/i, '')
      : arxivId
        ? `https://arxiv.org/abs/${arxivId}`
        : '';

  return {
    title,
    authors,
    abstract,
    arxivId,
    year,
    publicationDate,
    venue,
    publisher: 'arXiv',
    url: canonicalUrl,
  };
}

/**
 * Queries arXiv's public Atom API as a non-destructive metadata/abstract fallback for arXiv DOIs.
 *
 * @param {string} rawArxivId
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function fetchArxivMetadata(rawArxivId, options = {}) {
  const arxivId = normalizeArxivCandidate(rawArxivId);
  if (!arxivId) {
    throw new DataCiteError('A valid arXiv identifier is required', 400);
  }

  const timeoutMs = options.timeoutMs || 8000;
  const userAgent = getCrossrefUserAgent(options.contact ?? config.crossrefMailto);
  const arxivUrl = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`;

  let response;
  try {
    response = await fetch(arxivUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/atom+xml, application/xml, text/xml',
        'User-Agent': userAgent,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new DataCiteError('arXiv API request timed out', 504);
    }
    throw new DataCiteError('Unable to connect to arXiv API', 502);
  }

  if (!response.ok) {
    throw new DataCiteError(`arXiv API request failed with status ${response.status}`, response.status === 429 ? 429 : 502);
  }

  const xmlText = await response.text();
  return parseArxivAtomResponse(xmlText, arxivId);
}
