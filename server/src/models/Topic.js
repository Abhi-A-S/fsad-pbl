import mongoose from 'mongoose';

export const TOPIC_SOURCES = ['user_manual', 'converted_tag'];
export const DEFAULT_TOPIC_COLOR = '#4F46E5';

/**
 * Generates a deterministic lowercase kebab-case slug from a topic name.
 *
 * @param {string} name
 * @returns {string}
 */
export function normalizeTopicSlug(name) {
  if (typeof name !== 'string') return '';
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

const topicSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Topic name is required'],
      trim: true,
      minlength: [1, 'Topic name cannot be empty'],
      maxlength: [100, 'Topic name cannot exceed 100 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Topic slug is required'],
      trim: true,
      lowercase: true,
      minlength: [1, 'Topic slug cannot be empty'],
      maxlength: [120, 'Topic slug cannot exceed 120 characters'],
    },
    description: {
      type: String,
      required: false,
      trim: true,
      maxlength: [1000, 'Description cannot exceed 1000 characters'],
      default: '',
    },
    color: {
      type: String,
      required: false,
      trim: true,
      match: [/^#[0-9A-Fa-f]{6}$/, 'Color must be a valid 6-character hex code'],
      default: DEFAULT_TOPIC_COLOR,
    },
    source: {
      type: String,
      required: true,
      enum: {
        values: TOPIC_SOURCES,
        message: 'Topic source must be "user_manual" or "converted_tag"',
      },
      default: 'user_manual',
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Topic owner is required'],
      immutable: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

topicSchema.pre('validate', function () {
  if ((!this.slug || !String(this.slug).trim()) && typeof this.name === 'string') {
    const generated = normalizeTopicSlug(this.name);
    if (generated) {
      this.slug = generated;
    }
  } else if (typeof this.slug === 'string') {
    this.slug = normalizeTopicSlug(this.slug);
  }
});

// 1. Unique topic slug per owner (prevents case/punctuation duplicates per user)
topicSchema.index(
  { owner: 1, slug: 1 },
  {
    unique: true,
    name: 'unique_owner_topic_slug',
  }
);

// 2. Owner-scoped topic name lookup
topicSchema.index(
  { owner: 1, name: 1 },
  {
    name: 'owner_topic_name_idx',
  }
);

// JSON response transformation: maps _id to id and strips internal _id
topicSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    return ret;
  },
});

export const Topic = mongoose.model('Topic', topicSchema);
