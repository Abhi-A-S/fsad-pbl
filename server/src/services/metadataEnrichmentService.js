import {
  fetchCrossrefMetadata,
  normalizeDoi,
  validateDoi,
  CrossrefError,
} from './crossrefService.js';
import {
  fetchDoiRegistrationAgency,
  fetchDataCiteMetadata,
  fetchArxivMetadata,
  extractArxivId,
  DataCiteError,
} from './dataciteService.js';
import {
  fetchOpenAlexByDoi,
  fetchOpenAlexById,
  searchOpenAlexCandidates,
  normalizeOpenAlexId,
  OpenAlexError,
} from './openAlexService.js';

/**
 * Service orchestrating registration-agency-aware DOI resolution and
 * non-destructive multi-provider metadata enrichment.
 */

/**
 * Checks whether an existing value is considered present/populated.
 *
 * @param {any} val
 * @returns {boolean}
 */
function isPopulated(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'number') return !isNaN(val);
  return true;
}

function mergeMissingMetadata(target, source, canonicalDoiUrl, supplementedFields) {
  if (!source || typeof source !== 'object') return;

  if (!isPopulated(target.title) && isPopulated(source.title)) {
    target.title = source.title.trim();
    if (!supplementedFields.includes('title')) supplementedFields.push('title');
  }

  if (!isPopulated(target.abstract) && isPopulated(source.abstract)) {
    target.abstract = source.abstract;
    if (!supplementedFields.includes('abstract')) supplementedFields.push('abstract');
  }

  if (!isPopulated(target.year) && Number.isInteger(source.year)) {
    target.year = source.year;
    if (!supplementedFields.includes('year')) supplementedFields.push('year');
  }

  if (!isPopulated(target.publicationDate) && isPopulated(source.publicationDate)) {
    target.publicationDate = source.publicationDate;
    if (!supplementedFields.includes('publicationDate')) supplementedFields.push('publicationDate');
  }

  if (!isPopulated(target.venue) && isPopulated(source.venue)) {
    target.venue = source.venue;
    if (!supplementedFields.includes('venue')) supplementedFields.push('venue');
  }

  if (!isPopulated(target.publisher) && isPopulated(source.publisher)) {
    target.publisher = source.publisher;
    if (!supplementedFields.includes('publisher')) supplementedFields.push('publisher');
  }

  const needsUrl = !isPopulated(target.url) || target.url === canonicalDoiUrl;
  if (needsUrl && isPopulated(source.url) && source.url !== canonicalDoiUrl) {
    target.url = source.url;
    if (!supplementedFields.includes('url')) supplementedFields.push('url');
  }

  if (
    (!Array.isArray(target.authors) || target.authors.length === 0) &&
    Array.isArray(source.authors) &&
    source.authors.length > 0
  ) {
    target.authors = [...source.authors];
    if (!supplementedFields.includes('authors')) supplementedFields.push('authors');
  }

  if (!isPopulated(target.arxivId) && isPopulated(source.arxivId)) {
    target.arxivId = String(source.arxivId).trim();
    if (!supplementedFields.includes('arxivId')) supplementedFields.push('arxivId');
  }
}

async function resolveWithFallbackCascade(normalizedDoi, options) {
  try {
    const crossrefPaper = await fetchCrossrefMetadata(normalizedDoi, options);
    return { primaryPaper: crossrefPaper, primaryProvider: 'crossref' };
  } catch (crossrefErr) {
    if (!(crossrefErr instanceof CrossrefError) || crossrefErr.statusCode !== 404) {
      throw crossrefErr;
    }
  }

  try {
    const datacitePaper = await fetchDataCiteMetadata(normalizedDoi, options);
    return { primaryPaper: datacitePaper, primaryProvider: 'datacite' };
  } catch (dcErr) {
    if (!(dcErr instanceof DataCiteError) || dcErr.statusCode !== 404) {
      throw dcErr;
    }
  }

  try {
    const openAlexPaper = await fetchOpenAlexByDoi(normalizedDoi, options);
    return { primaryPaper: openAlexPaper, primaryProvider: 'openalex' };
  } catch (oaErr) {
    if (!(oaErr instanceof OpenAlexError) || oaErr.statusCode !== 404) {
      throw oaErr;
    }
  }

  throw new CrossrefError(
    'DOI not found in Crossref, DataCite, or OpenAlex. Please verify the DOI or enter the paper manually.',
    404
  );
}

/**
 * Looks up publication metadata by DOI using registration-agency routing:
 * - Crossref DOIs -> Crossref primary + OpenAlex enrichment
 * - DataCite DOIs -> DataCite primary + OpenAlex & arXiv fallback enrichment
 * - Unregistered DOIs -> explicit 404 error
 * - Unsupported agencies -> justified OpenAlex fallback or clear error
 * - Unavailable RA endpoint -> safe Crossref -> DataCite -> OpenAlex 404 fallback
 *
 * Strictly read-only: never persists anything to MongoDB.
 *
 * @param {string} rawDoi - DOI input
 * @param {object} [options] - Options passed to underlying fetch services
 * @returns {Promise<{ paper: object, enrichment: { provider: string, primaryProvider: string, registrationAgency: string | null, status: string, supplementedFields: string[] } }>}
 */
export async function enrichDoiLookup(rawDoi, options = {}) {
  const normalizedDoi = normalizeDoi(rawDoi);
  if (!normalizedDoi || !validateDoi(normalizedDoi)) {
    throw new CrossrefError('Please provide a valid DOI (e.g., 10.1038/nature14539)', 400);
  }

  const raInfo = await fetchDoiRegistrationAgency(normalizedDoi, options);
  const registrationAgency = raInfo.agency || null;

  let primaryPaper = null;
  let primaryProvider = 'crossref';

  if (raInfo.status === 'resolved') {
    const normalizedAgency = raInfo.agency.trim().toLowerCase();

    if (normalizedAgency === 'crossref') {
      primaryPaper = await fetchCrossrefMetadata(normalizedDoi, options);
      primaryProvider = 'crossref';
    } else if (normalizedAgency === 'datacite') {
      primaryPaper = await fetchDataCiteMetadata(normalizedDoi, options);
      primaryProvider = 'datacite';
    } else {
      // Unsupported registration agency (e.g. mEDRA, JaLC, CNKI): attempt justified OpenAlex fallback
      try {
        primaryPaper = await fetchOpenAlexByDoi(normalizedDoi, options);
        primaryProvider = 'openalex';
      } catch (oaErr) {
        if (oaErr instanceof OpenAlexError && oaErr.statusCode === 404) {
          throw new CrossrefError(
            `DOI is registered with "${raInfo.agency}", which is not directly supported, and no bibliographic record was found in OpenAlex. Please verify the DOI or enter the paper manually.`,
            404
          );
        }
        throw new CrossrefError(oaErr.message || 'Metadata lookup failed for this registration agency', oaErr.statusCode || 502);
      }
    }
  } else if (raInfo.status === 'not_found') {
    throw new CrossrefError(
      'DOI not found in the global DOI registry. Please check the identifier or enter the paper manually.',
      404
    );
  } else {
    // Registration agency lookup unavailable -> graceful 404-only cascade
    const resolved = await resolveWithFallbackCascade(normalizedDoi, options);
    primaryPaper = resolved.primaryPaper;
    primaryProvider = resolved.primaryProvider;
  }

  const merged = { ...primaryPaper };
  const supplementedFields = [];
  const canonicalDoiUrl = `https://doi.org/${normalizedDoi}`;

  const needsMoreFromOpenAlex =
    primaryProvider !== 'openalex' &&
    (!isPopulated(merged.title) ||
      !isPopulated(merged.abstract) ||
      !isPopulated(merged.year) ||
      !isPopulated(merged.publicationDate) ||
      !isPopulated(merged.venue) ||
      !isPopulated(merged.publisher) ||
      !isPopulated(merged.url) ||
      merged.url === canonicalDoiUrl ||
      !Array.isArray(merged.authors) ||
      merged.authors.length === 0 ||
      (!isPopulated(merged.arxivId) && /^10\.48550\/arxiv\./i.test(normalizedDoi)));

  let openAlexPaper = null;
  let openAlexFailed = false;

  if (needsMoreFromOpenAlex) {
    try {
      openAlexPaper = await fetchOpenAlexByDoi(normalizedDoi, options);
    } catch {
      openAlexFailed = true;
      openAlexPaper = null;
    }

    if (openAlexPaper && typeof openAlexPaper === 'object') {
      mergeMissingMetadata(merged, openAlexPaper, canonicalDoiUrl, supplementedFields);
    }
  }

  // arXiv Atom fallback only if paper has an arXiv identifier AND key fields remain absent
  const discoveredArxivId =
    merged.arxivId || extractArxivId({ normalizedDoi, url: merged.url });
  if (discoveredArxivId && !isPopulated(merged.arxivId)) {
    merged.arxivId = discoveredArxivId;
  }

  const needsArxivFallback =
    Boolean(discoveredArxivId) &&
    (!isPopulated(merged.title) ||
      !isPopulated(merged.abstract) ||
      !Array.isArray(merged.authors) ||
      merged.authors.length === 0 ||
      !isPopulated(merged.publicationDate));

  if (needsArxivFallback) {
    try {
      const arxivPaper = await fetchArxivMetadata(discoveredArxivId, options);
      mergeMissingMetadata(merged, arxivPaper, canonicalDoiUrl, supplementedFields);
    } catch {
      // Swallow arXiv API failures; primary DataCite/OpenAlex metadata stays intact
    }
  }

  let status = 'skipped';
  if (supplementedFields.length > 0) {
    status = 'enriched';
  } else if (primaryProvider === 'openalex') {
    status = 'fallback';
  } else if (needsMoreFromOpenAlex && (openAlexFailed || !openAlexPaper)) {
    status = 'unavailable';
  }

  return {
    paper: merged,
    enrichment: {
      provider: 'openalex',
      primaryProvider,
      registrationAgency,
      status,
      supplementedFields,
    },
  };
}

/**
 * Computes field-level metadata suggestions comparing an existing paper against OpenAlex metadata.
 * Generates suggestions for: abstract, venue, year, publicationDate, publisher, url, doi (if missing), authors.
 * Distinguishes between 'add' (field missing/empty on paper) and 'update' (field has value, but differs).
 *
 * @param {object} paper - Existing Paper document or object
 * @param {object} openAlexWork - Normalized OpenAlex work metadata
 * @returns {Array<{ field: string, currentValue: any, suggestedValue: any, type: 'add' | 'update' }>}
 */
export function computeMetadataSuggestions(paper, openAlexWork) {
  if (!paper || !openAlexWork) {
    return [];
  }

  const suggestions = [];

  // 1. Abstract
  if (isPopulated(openAlexWork.abstract)) {
    const suggestedAbstract = openAlexWork.abstract.trim();
    if (!isPopulated(paper.abstract)) {
      suggestions.push({
        field: 'abstract',
        currentValue: paper.abstract || '',
        suggestedValue: suggestedAbstract,
        type: 'add',
      });
    } else if (paper.abstract.trim() !== suggestedAbstract) {
      suggestions.push({
        field: 'abstract',
        currentValue: paper.abstract.trim(),
        suggestedValue: suggestedAbstract,
        type: 'update',
      });
    }
  }

  // 2. Venue
  if (isPopulated(openAlexWork.venue)) {
    const suggestedVenue = openAlexWork.venue.trim();
    if (!isPopulated(paper.venue)) {
      suggestions.push({
        field: 'venue',
        currentValue: paper.venue || '',
        suggestedValue: suggestedVenue,
        type: 'add',
      });
    } else if (paper.venue.trim().toLowerCase() !== suggestedVenue.toLowerCase()) {
      suggestions.push({
        field: 'venue',
        currentValue: paper.venue.trim(),
        suggestedValue: suggestedVenue,
        type: 'update',
      });
    }
  }

  // 3. Year
  if (Number.isInteger(openAlexWork.year)) {
    if (paper.year === null || paper.year === undefined) {
      suggestions.push({
        field: 'year',
        currentValue: null,
        suggestedValue: openAlexWork.year,
        type: 'add',
      });
    } else if (paper.year !== openAlexWork.year) {
      suggestions.push({
        field: 'year',
        currentValue: paper.year,
        suggestedValue: openAlexWork.year,
        type: 'update',
      });
    }
  }

  // 4. Publication Date
  if (isPopulated(openAlexWork.publicationDate)) {
    let paperDateIso = null;
    if (paper.publicationDate) {
      const d = new Date(paper.publicationDate);
      if (!isNaN(d.getTime())) {
        paperDateIso = d.toISOString();
      }
    }

    if (!paperDateIso) {
      suggestions.push({
        field: 'publicationDate',
        currentValue: null,
        suggestedValue: openAlexWork.publicationDate,
        type: 'add',
      });
    } else if (paperDateIso.slice(0, 10) !== openAlexWork.publicationDate.slice(0, 10)) {
      suggestions.push({
        field: 'publicationDate',
        currentValue: paperDateIso,
        suggestedValue: openAlexWork.publicationDate,
        type: 'update',
      });
    }
  }

  // 5. Publisher
  if (isPopulated(openAlexWork.publisher)) {
    const suggestedPublisher = openAlexWork.publisher.trim();
    if (!isPopulated(paper.publisher)) {
      suggestions.push({
        field: 'publisher',
        currentValue: paper.publisher || '',
        suggestedValue: suggestedPublisher,
        type: 'add',
      });
    } else if (paper.publisher.trim().toLowerCase() !== suggestedPublisher.toLowerCase()) {
      suggestions.push({
        field: 'publisher',
        currentValue: paper.publisher.trim(),
        suggestedValue: suggestedPublisher,
        type: 'update',
      });
    }
  }

  // 6. URL
  if (isPopulated(openAlexWork.url)) {
    const suggestedUrl = openAlexWork.url.trim();
    if (!isPopulated(paper.url)) {
      suggestions.push({
        field: 'url',
        currentValue: paper.url || '',
        suggestedValue: suggestedUrl,
        type: 'add',
      });
    } else if (paper.url.trim() !== suggestedUrl) {
      suggestions.push({
        field: 'url',
        currentValue: paper.url.trim(),
        suggestedValue: suggestedUrl,
        type: 'update',
      });
    }
  }

  // 7. DOI (suggested only if the existing paper has no DOI)
  if (!isPopulated(paper.doi) && isPopulated(openAlexWork.doi)) {
    suggestions.push({
      field: 'doi',
      currentValue: '',
      suggestedValue: openAlexWork.doi.trim().toLowerCase(),
      type: 'add',
    });
  }

  // 8. Authors
  if (Array.isArray(openAlexWork.authors) && openAlexWork.authors.length > 0) {
    const paperAuthors = Array.isArray(paper.authors)
      ? paper.authors.filter((a) => typeof a === 'string' && a.trim().length > 0)
      : [];
    const openAlexAuthors = openAlexWork.authors.filter((a) => typeof a === 'string' && a.trim().length > 0);

    if (paperAuthors.length === 0) {
      suggestions.push({
        field: 'authors',
        currentValue: [],
        suggestedValue: openAlexAuthors,
        type: 'add',
      });
    } else {
      const differs =
        paperAuthors.length !== openAlexAuthors.length ||
        paperAuthors.some((author, idx) => author.trim().toLowerCase() !== openAlexAuthors[idx]?.trim().toLowerCase());
      if (differs) {
        suggestions.push({
          field: 'authors',
          currentValue: [...paperAuthors],
          suggestedValue: [...openAlexAuthors],
          type: 'update',
        });
      }
    }
  }

  return suggestions;
}

/**
 * Orchestrates retrieval of enrichment suggestions for an existing paper.
 * Read-only operation; does not mutate the paper in MongoDB.
 *
 * Matching logic:
 * 1. If options.openAlexId is provided, fetch directly by OpenAlex ID.
 * 2. If paper has a DOI, attempt exact DOI lookup via OpenAlex.
 * 3. Fallback: If paper has no DOI or DOI lookup returns 404, search OpenAlex by title/author/year.
 *    - 0 candidates: { paperId, status: 'not_found', message: 'No matching publication found in OpenAlex' }
 *    - 1 candidate: fetch work and compute suggestions -> { paperId, status: 'ready', ... }
 *    - >1 candidates: { paperId, status: 'ambiguous', candidates: [...] }
 *
 * @param {object} paper - Paper document or POJO
 * @param {object} [options]
 * @param {string} [options.openAlexId] - Optional user-selected OpenAlex ID
 * @returns {Promise<object>} Enrichment suggestions response payload
 */
export async function getPaperEnrichmentSuggestions(paper, options = {}) {
  const paperId = paper._id ? paper._id.toString() : '';

  // 1. Explicit OpenAlex ID selection
  if (options.openAlexId) {
    const normalizedId = normalizeOpenAlexId(options.openAlexId);
    if (!normalizedId) {
      throw new OpenAlexError('Invalid OpenAlex ID format', 400);
    }
    const work = await fetchOpenAlexById(normalizedId, options);
    const suggestions = computeMetadataSuggestions(paper, work);
    return {
      paperId,
      status: 'ready',
      matchedWork: {
        id: work.openAlexUri || `https://openalex.org/${normalizedId}`,
        openAlexId: normalizedId,
        doi: work.doi || '',
        title: work.title || '',
        authors: work.authors || [],
        year: work.year,
        venue: work.venue || '',
      },
      suggestions,
    };
  }

  // 2. Exact DOI matching if paper has DOI
  let openAlexWork = null;
  const hasDoi = typeof paper.doi === 'string' && paper.doi.trim().length > 0;

  if (hasDoi) {
    try {
      openAlexWork = await fetchOpenAlexByDoi(paper.doi, options);
    } catch (err) {
      if (err instanceof OpenAlexError && err.statusCode === 404) {
        // DOI was not found in OpenAlex; fall through to title-based search fallback
        openAlexWork = null;
      } else {
        // Other errors (rate limit 429, timeout 504, upstream 5xx, etc.) rethrow
        throw err;
      }
    }
  }

  if (openAlexWork) {
    const suggestions = computeMetadataSuggestions(paper, openAlexWork);
    return {
      paperId,
      status: 'ready',
      matchedWork: {
        id: openAlexWork.openAlexUri || (openAlexWork.openAlexId ? `https://openalex.org/${openAlexWork.openAlexId}` : ''),
        openAlexId: openAlexWork.openAlexId || normalizeOpenAlexId(openAlexWork.openAlexUri || ''),
        doi: openAlexWork.doi || '',
        title: openAlexWork.title || '',
        authors: openAlexWork.authors || [],
        year: openAlexWork.year,
        venue: openAlexWork.venue || '',
      },
      suggestions,
    };
  }

  // 3. Fallback search by metadata (title, author, year)
  const candidates = await searchOpenAlexCandidates(
    {
      title: paper.title,
      author: Array.isArray(paper.authors) && paper.authors.length > 0 ? paper.authors[0] : '',
      year: paper.year,
    },
    options
  );

  if (candidates.length === 0) {
    return {
      paperId,
      status: 'not_found',
      message: 'No matching publication found in OpenAlex',
    };
  }

  if (candidates.length === 1) {
    const targetId = candidates[0].openAlexId || candidates[0].id;
    const work = await fetchOpenAlexById(targetId, options);
    const suggestions = computeMetadataSuggestions(paper, work);
    return {
      paperId,
      status: 'ready',
      matchedWork: {
        id: work.openAlexUri || candidates[0].id,
        openAlexId: work.openAlexId || candidates[0].openAlexId,
        doi: work.doi || candidates[0].doi || '',
        title: work.title || candidates[0].title || '',
        authors: work.authors || candidates[0].authors || [],
        year: work.year ?? candidates[0].year,
        venue: work.venue || candidates[0].venue || '',
      },
      suggestions,
    };
  }

  // Multiple candidates found -> return ambiguous status
  return {
    paperId,
    status: 'ambiguous',
    candidates,
  };
}
