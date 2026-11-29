import mongoose from 'mongoose';

export const EMBEDDING_PROVIDERS = ['gemini'];
export const EMBEDDING_STATUSES = ['pending', 'processing', 'completed', 'failed', 'outdated'];
export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
export const DEFAULT_EMBEDDING_DIMENSIONS = 768;
export const MAX_EMBEDDING_DIMENSIONS = 3072;

const paperEmbeddingSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Owner reference is required'],
      immutable: true,
    },
    paper: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Paper',
      required: [true, 'Paper reference is required'],
      immutable: true,
    },
    provider: {
      type: String,
      required: [true, 'Provider identifier is required'],
      trim: true,
      enum: {
        values: EMBEDDING_PROVIDERS,
        message: 'Provider must be "gemini"',
      },
      default: 'gemini',
    },
    model: {
      type: String,
      required: [true, 'Model identifier is required'],
      trim: true,
      default: DEFAULT_EMBEDDING_MODEL,
    },
    dimensions: {
      type: Number,
      required: [true, 'Embedding dimensions are required'],
      default: DEFAULT_EMBEDDING_DIMENSIONS,
      validate: {
        validator: function (val) {
          return Number.isInteger(val) && val > 0 && val <= MAX_EMBEDDING_DIMENSIONS;
        },
        message: `Dimensions must be a positive integer up to ${MAX_EMBEDDING_DIMENSIONS}`,
      },
    },
    vector: {
      type: [Number],
      default: undefined,
      required: [
        function () {
          return this.status === 'completed';
        },
        'Vector is required when embedding status is completed',
      ],
      validate: [
        {
          validator: function (val) {
            if (val === undefined || val === null) {
              return this.status !== 'completed';
            }
            if (!Array.isArray(val)) return false;
            return val.every((el) => typeof el === 'number' && Number.isFinite(el));
          },
          message: 'Vector must be an array of finite numbers',
        },
        {
          validator: function (val) {
            if (val === undefined || val === null) {
              return this.status !== 'completed';
            }
            if (!Array.isArray(val)) return false;
            return val.length === this.dimensions;
          },
          message: 'Vector length must match configured dimensions',
        },
      ],
    },
    contentVersion: {
      type: String,
      required: [true, 'Content version is required'],
      trim: true,
    },
    contentHash: {
      type: String,
      required: [true, 'Content hash is required'],
      trim: true,
    },
    status: {
      type: String,
      required: [true, 'Embedding status is required'],
      enum: {
        values: EMBEDDING_STATUSES,
        message: 'Status must be one of: pending, processing, completed, failed, outdated',
      },
      default: 'pending',
    },
    lockToken: {
      type: String,
      default: null,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    attemptCount: {
      type: Number,
      default: 0,
      validate: {
        validator: function (val) {
          return Number.isInteger(val) && val >= 0;
        },
        message: 'Attempt count must be a non-negative integer',
      },
    },
    nextAttemptAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// 1. Provider- & Version-Aware Multi-Tenant Compound Unique Index
paperEmbeddingSchema.index(
  { owner: 1, paper: 1, provider: 1, model: 1, dimensions: 1 },
  { unique: true, name: 'owner_paper_provider_model_dims_unique_idx' }
);

// 2. Semantic Search In-Memory Scan Index
paperEmbeddingSchema.index(
  { owner: 1, status: 1, provider: 1, model: 1, dimensions: 1 },
  { name: 'owner_status_provider_model_dims_idx' }
);

// 3. Reliable DB-Backed Queue Worker Index
paperEmbeddingSchema.index(
  { status: 1, nextAttemptAt: 1, lockedUntil: 1, createdAt: 1 },
  { name: 'queue_worker_claim_idx' }
);

// JSON response transformation: maps _id to id and strips internal _id
paperEmbeddingSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    return ret;
  },
});

export const PaperEmbedding = mongoose.model('PaperEmbedding', paperEmbeddingSchema);
