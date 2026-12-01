import crypto from 'node:crypto';
import mongoose from 'mongoose';

export const EDGE_TYPES = ['cites', 'semantic_similarity', 'topic_membership'];
export const PROVENANCE_SOURCES = [
  'crossref',
  'openalex',
  'embedding_cosine',
  'user_manual',
  'converted_tag',
];

export const ALLOWED_PROVENANCE_BY_TYPE = Object.freeze({
  cites: ['crossref', 'openalex', 'user_manual'],
  semantic_similarity: ['embedding_cosine'],
  topic_membership: ['user_manual', 'converted_tag'],
});

const DOI_REGEX = /^10\.\d{4,9}\/\S+$/i;

/**
 * Normalizes citation text using Unicode-aware NFKD normalization, combining-mark
 * removal, lowercasing, and preserving Unicode letters and numbers.
 *
 * @param {string} value
 * @returns {string}
 */
export function normalizeCitationText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Normalizes a DOI string or URL into its canonical lowercase identifier.
 *
 * @param {string} value
 * @returns {string|null}
 */
export function normalizeDoi(value) {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
  if (!cleaned || !DOI_REGEX.test(cleaned)) return null;
  return cleaned;
}

/**
 * Extracts a canonical uppercase OpenAlex work ID (e.g. "W2741809807") from a URL.
 *
 * @param {string} url
 * @returns {string|null}
 */
export function extractOpenAlexIdFromUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  const match = url.trim().match(/openalex\.org\/(W\d+)/i);
  return match ? match[1].toUpperCase() : null;
}

/**
 * Generates a deterministic `meta:<sha256>` citation identity from title,
 * primary author, and publication year. All three components are strictly required.
 *
 * @param {string} title
 * @param {string[]} authors
 * @param {number|string} year
 * @returns {string|null}
 */
export function generateCitationHash(title, authors, year) {
  const normTitle = normalizeCitationText(title);
  if (!normTitle) return null;

  const firstAuthor =
    Array.isArray(authors) && authors.length > 0 && typeof authors[0] === 'string'
      ? normalizeCitationText(authors[0])
      : '';
  if (!firstAuthor) return null;

  if (year === null || year === undefined || String(year).trim() === '') {
    return null;
  }
  const parsedYear = Number(year);
  const maxYear = new Date().getFullYear() + 2;
  if (!Number.isInteger(parsedYear) || parsedYear < 1000 || parsedYear > maxYear) {
    return null;
  }

  const rawString = `${normTitle}|${firstAuthor}|${String(parsedYear)}`;
  const hash = crypto.createHash('sha256').update(rawString, 'utf8').digest('hex');
  return `meta:${hash}`;
}

function hasNonEmptyTargetMetadata(meta) {
  if (!meta) return false;
  const hasTitle = typeof meta.title === 'string' && meta.title.trim().length > 0;
  const hasAuthors = Array.isArray(meta.authors) && meta.authors.length > 0;
  const hasYear = meta.year !== null && meta.year !== undefined;
  const hasVenue = typeof meta.venue === 'string' && meta.venue.trim().length > 0;
  return hasTitle || hasAuthors || hasYear || hasVenue;
}

const graphEdgeSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Edge owner is required'],
      immutable: true,
    },
    type: {
      type: String,
      required: [true, 'Relationship type is required'],
      enum: {
        values: EDGE_TYPES,
        message: 'Relationship type must be "cites", "semantic_similarity", or "topic_membership"',
      },
    },
    sourcePaper: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Paper',
      required: [true, 'Source paper is required'],
    },
    targetPaper: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Paper',
      required: false,
      default: null,
    },
    targetExternalKey: {
      type: String,
      required: false,
      trim: true,
      lowercase: true,
      default: null,
    },
    targetDoi: {
      type: String,
      required: false,
      trim: true,
      lowercase: true,
      default: null,
    },
    targetExternalId: {
      type: String,
      required: false,
      trim: true,
      default: null,
    },
    targetMetadata: {
      title: { type: String, trim: true, default: '' },
      authors: { type: [String], default: [] },
      year: { type: Number, default: null },
      venue: { type: String, trim: true, default: '' },
    },
    targetTopic: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Topic',
      required: false,
      default: null,
    },
    score: {
      type: Number,
      required: false,
      min: [0, 'Score cannot be less than 0'],
      max: [1, 'Score cannot exceed 1'],
      default: null,
    },
    provenance: {
      source: {
        type: String,
        required: [true, 'Provenance source is required'],
        enum: {
          values: PROVENANCE_SOURCES,
          message: 'Invalid provenance source',
        },
      },
      confidence: {
        type: Number,
        min: [0, 'Confidence cannot be less than 0'],
        max: [1, 'Confidence cannot exceed 1'],
        default: 1.0,
      },
      externalId: {
        type: String,
        trim: true,
        default: '',
      },
      generatedAt: {
        type: Date,
        default: Date.now,
      },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// DEFENSE-IN-DEPTH ONLY: Validates single-document .save() and .create() operations.
// Bulk/update operations (updateOne, updateMany, findOneAndUpdate) bypass pre('validate');
// graphEdgeService.js is the primary enforcement authority across all write paths.
graphEdgeSchema.pre('validate', function () {
  if (!this.type) return;

  const allowedProvenance = ALLOWED_PROVENANCE_BY_TYPE[this.type];
  if (!allowedProvenance) {
    throw new Error(`Invalid edge type: ${this.type}`);
  }

  const provSource = this.provenance?.source;
  if (!provSource || !allowedProvenance.includes(provSource)) {
    throw new Error(
      `Provenance source "${provSource || 'empty'}" is not permitted for "${this.type}" edges`
    );
  }

  if (this.type === 'cites') {
    const hasTargetPaper = Boolean(this.targetPaper);
    const hasTargetExternalKey = Boolean(this.targetExternalKey && this.targetExternalKey.trim());

    if ((hasTargetPaper && hasTargetExternalKey) || (!hasTargetPaper && !hasTargetExternalKey)) {
      throw new Error(
        'Citation edge must have exactly one of targetPaper (internal) or targetExternalKey (external)'
      );
    }

    if (this.targetTopic) {
      throw new Error('targetTopic must be null for citation edges');
    }
    if (this.score !== null && this.score !== undefined) {
      throw new Error('score must be null for citation edges');
    }

    if (hasTargetPaper) {
      if (this.sourcePaper && this.sourcePaper.toString() === this.targetPaper.toString()) {
        throw new Error('Paper cannot cite itself');
      }
      if (
        this.targetDoi ||
        this.targetExternalId ||
        hasNonEmptyTargetMetadata(this.targetMetadata)
      ) {
        throw new Error('Internal citations cannot retain external target metadata or identifiers');
      }
      this.targetExternalKey = null;
      this.targetDoi = null;
      this.targetExternalId = null;
      this.targetMetadata = { title: '', authors: [], year: null, venue: '' };
    } else {
      const key = this.targetExternalKey.trim().toLowerCase();
      this.targetExternalKey = key;

      if (key.startsWith('doi:')) {
        const doiSuffix = key.slice(4);
        if (!DOI_REGEX.test(doiSuffix)) {
          throw new Error('External citation doi: key must contain a valid normalized DOI');
        }
        if (this.targetDoi !== doiSuffix) {
          throw new Error('targetDoi must match the doi: targetExternalKey suffix');
        }
        if (this.targetExternalId) {
          throw new Error('targetExternalId must be null for doi: external citations');
        }
      } else if (key.startsWith('openalex:')) {
        const oaSuffix = key.slice(9);
        if (!/^w\d+$/.test(oaSuffix)) {
          throw new Error('External citation openalex: key must match openalex:w<digits>');
        }
        if (this.targetExternalId !== oaSuffix.toUpperCase()) {
          throw new Error('targetExternalId must match canonical uppercase OpenAlex ID');
        }
        if (this.targetDoi) {
          throw new Error('targetDoi must be null for openalex: external citations');
        }
      } else if (key.startsWith('meta:')) {
        const hashSuffix = key.slice(5);
        if (!/^[a-f0-9]{64}$/.test(hashSuffix)) {
          throw new Error('External citation meta: key must contain a 64-character SHA-256 hex digest');
        }
        if (this.targetDoi || this.targetExternalId) {
          throw new Error('targetDoi and targetExternalId must be null for meta: external citations');
        }
        const expectedMetaHash = generateCitationHash(
          this.targetMetadata?.title,
          this.targetMetadata?.authors,
          this.targetMetadata?.year
        );
        if (!expectedMetaHash || expectedMetaHash !== key) {
          throw new Error(
            'meta: external citation targetExternalKey must match hash of targetMetadata (title, first author, year)'
          );
        }
      } else {
        throw new Error('targetExternalKey must start with "doi:", "openalex:", or "meta:"');
      }
    }
  } else if (this.type === 'semantic_similarity') {
    if (!this.targetPaper) {
      throw new Error('Semantic similarity requires targetPaper');
    }
    if (
      this.targetExternalKey ||
      this.targetTopic ||
      this.targetDoi ||
      this.targetExternalId ||
      hasNonEmptyTargetMetadata(this.targetMetadata)
    ) {
      throw new Error('Semantic similarity cannot have external targets, metadata, or topic targets');
    }
    if (this.sourcePaper && this.sourcePaper.toString() === this.targetPaper.toString()) {
      throw new Error('Self-similarity edge is not permitted');
    }
    if (this.sourcePaper && this.sourcePaper.toString() > this.targetPaper.toString()) {
      throw new Error(
        'Canonical ordering violated: sourcePaper must be lexicographically less than targetPaper'
      );
    }
    if (
      this.score === null ||
      this.score === undefined ||
      typeof this.score !== 'number' ||
      !Number.isFinite(this.score) ||
      this.score < 0 ||
      this.score > 1
    ) {
      throw new Error('Semantic similarity score must be a finite number between 0.0 and 1.0');
    }
    this.targetMetadata = { title: '', authors: [], year: null, venue: '' };
  } else if (this.type === 'topic_membership') {
    if (!this.targetTopic) {
      throw new Error('Topic membership requires targetTopic');
    }
    if (
      this.targetPaper ||
      this.targetExternalKey ||
      this.targetDoi ||
      this.targetExternalId ||
      hasNonEmptyTargetMetadata(this.targetMetadata)
    ) {
      throw new Error('Topic membership cannot have paper or external targets');
    }
    if (this.score !== null && this.score !== undefined) {
      throw new Error('score must be null for topic membership edges');
    }
    this.targetMetadata = { title: '', authors: [], year: null, venue: '' };
  }
});

// 1. Internal citation uniqueness
graphEdgeSchema.index(
  { owner: 1, type: 1, sourcePaper: 1, targetPaper: 1 },
  {
    unique: true,
    partialFilterExpression: { type: 'cites', targetPaper: { $type: 'objectId' } },
    name: 'unique_internal_citation_idx',
  }
);

// 2. External citation uniqueness (excludes promoted edges where targetPaper is an ObjectId)
graphEdgeSchema.index(
  { owner: 1, type: 1, sourcePaper: 1, targetExternalKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      type: 'cites',
      targetPaper: null,
      targetExternalKey: { $type: 'string' },
    },
    name: 'unique_external_citation_idx',
  }
);

// 3. Semantic similarity canonical pair uniqueness
graphEdgeSchema.index(
  { owner: 1, type: 1, sourcePaper: 1, targetPaper: 1 },
  {
    unique: true,
    partialFilterExpression: { type: 'semantic_similarity' },
    name: 'unique_semantic_similarity_idx',
  }
);

// 4. Topic membership uniqueness
graphEdgeSchema.index(
  { owner: 1, type: 1, sourcePaper: 1, targetTopic: 1 },
  {
    unique: true,
    partialFilterExpression: { type: 'topic_membership' },
    name: 'unique_topic_membership_idx',
  }
);

// 5-8. Traversal & promotion lookup indexes
graphEdgeSchema.index(
  { owner: 1, sourcePaper: 1, type: 1 },
  { name: 'owner_source_type_idx' }
);
graphEdgeSchema.index(
  { owner: 1, targetPaper: 1, type: 1 },
  { name: 'owner_target_type_idx' }
);
graphEdgeSchema.index(
  { owner: 1, targetTopic: 1, type: 1 },
  { name: 'owner_topic_type_idx' }
);
graphEdgeSchema.index(
  { owner: 1, targetExternalKey: 1, targetPaper: 1 },
  { name: 'owner_external_promotion_idx' }
);

// JSON response transformation: maps _id to id and strips internal _id
graphEdgeSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    return ret;
  },
});

export const GraphEdge = mongoose.model('GraphEdge', graphEdgeSchema);
