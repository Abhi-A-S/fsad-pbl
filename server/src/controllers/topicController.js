import mongoose from 'mongoose';
import { Topic, normalizeTopicSlug } from '../models/Topic.js';
import { Paper } from '../models/Paper.js';
import { GraphEdge } from '../models/GraphEdge.js';
import {
  GraphEdgeError,
  createTopicMembership,
  removeTopicMembership,
  removeEdgesForTopic,
} from '../services/graphEdgeService.js';

export const CONVERSION_BATCH_LIMIT = 500;
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

function isValidObjectId(id) {
  return typeof id === 'string' && OBJECT_ID_REGEX.test(id) && mongoose.Types.ObjectId.isValid(id);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePagination(query, { defaultLimit = 20, maxLimit = 50 } = {}) {
  const rawPage = query?.page !== undefined ? Number(query.page) : 1;
  const rawLimit = query?.limit !== undefined ? Number(query.limit) : defaultLimit;

  if (!Number.isInteger(rawPage) || rawPage < 1) {
    return { error: 'page must be a positive integer' };
  }
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > maxLimit) {
    return { error: `limit must be an integer between 1 and ${maxLimit}` };
  }

  return { page: rawPage, limit: rawLimit, skip: (rawPage - 1) * rawLimit };
}

function handleTopicError(error, res, next) {
  if (error instanceof GraphEdgeError) {
    return res.status(error.statusCode).json({
      error: {
        message: error.message,
      },
    });
  }

  if (error?.code === 11000) {
    return res.status(409).json({
      error: {
        message: 'A topic with this name or slug already exists in your library',
      },
    });
  }

  if (error?.name === 'ValidationError') {
    const messages = Object.values(error.errors).map((e) => e.message);
    return res.status(400).json({
      error: {
        message: messages[0] || 'Validation failed',
        details: messages,
      },
    });
  }

  return next(error);
}

/**
 * Create a new user-managed Topic.
 * POST /api/topics
 */
export async function createTopic(req, res, next) {
  try {
    const rawName = req.body?.name;
    if (typeof rawName !== 'string' || !rawName.trim()) {
      return res.status(400).json({ error: { message: 'Topic name is required' } });
    }

    const name = rawName.trim();
    if (name.length > 100) {
      return res.status(400).json({
        error: { message: 'Topic name cannot exceed 100 characters' },
      });
    }

    const slug = normalizeTopicSlug(name);
    if (!slug) {
      return res.status(400).json({
        error: { message: 'Topic name must contain at least one letter or number' },
      });
    }

    const description =
      req.body?.description !== undefined ? req.body.description : '';
    if (typeof description !== 'string') {
      return res.status(400).json({ error: { message: 'Description must be a string' } });
    }
    if (description.trim().length > 1000) {
      return res.status(400).json({
        error: { message: 'Description cannot exceed 1000 characters' },
      });
    }

    let color = '#4F46E5';
    if (req.body?.color !== undefined && req.body.color !== null && req.body.color !== '') {
      if (typeof req.body.color !== 'string' || !HEX_COLOR_REGEX.test(req.body.color.trim())) {
        return res.status(400).json({
          error: { message: 'Color must be a valid 6-character hex code' },
        });
      }
      color = req.body.color.trim();
    }

    const existing = await Topic.findOne({ owner: req.user._id, slug });
    if (existing) {
      return res.status(409).json({
        error: { message: 'A topic with this name or slug already exists in your library' },
      });
    }

    const topic = await Topic.create({
      name,
      slug,
      description: description.trim(),
      color,
      source: 'user_manual',
      owner: req.user._id,
    });

    return res.status(201).json({
      topic: {
        ...topic.toJSON(),
        paperCount: 0,
      },
    });
  } catch (error) {
    return handleTopicError(error, res, next);
  }
}

/**
 * List authenticated user's topics with paper counts and pagination.
 * GET /api/topics
 */
export async function listTopics(req, res, next) {
  try {
    const pagination = parsePagination(req.query, { defaultLimit: 20, maxLimit: 50 });
    if (pagination.error) {
      return res.status(400).json({ error: { message: pagination.error } });
    }

    const filter = { owner: req.user._id };
    const rawQ = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    if (rawQ.length > 100) {
      return res.status(400).json({ error: { message: 'Search query cannot exceed 100 characters' } });
    }
    if (rawQ) {
      const safeRegex = new RegExp(escapeRegex(rawQ), 'i');
      filter.$or = [{ name: safeRegex }, { description: safeRegex }];
    }

    const sortMap = {
      name: { name: 1, _id: 1 },
      createdAt: { createdAt: -1, _id: -1 },
      updatedAt: { updatedAt: -1, _id: -1 },
    };
    const sortKey = typeof req.query?.sort === 'string' ? req.query.sort : 'name';
    const sortSpec = sortMap[sortKey] || sortMap.name;

    const [topics, total, countRows] = await Promise.all([
      Topic.find(filter)
        .sort(sortSpec)
        .skip(pagination.skip)
        .limit(pagination.limit),
      Topic.countDocuments(filter),
      GraphEdge.aggregate([
        { $match: { owner: req.user._id, type: 'topic_membership' } },
        { $group: { _id: '$targetTopic', count: { $sum: 1 } } },
      ]),
    ]);

    const countByTopic = new Map(
      countRows.map((row) => [row._id.toString(), row.count])
    );

    const enriched = topics.map((t) => {
      const json = t.toJSON();
      json.paperCount = countByTopic.get(json.id) || 0;
      return json;
    });

    return res.status(200).json({
      topics: enriched,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Retrieve a single owned topic and its paginated associated papers.
 * GET /api/topics/:id
 */
export async function getTopicById(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: { message: 'Invalid topic ID format' } });
    }

    const pagination = parsePagination(req.query, { defaultLimit: 10, maxLimit: 50 });
    if (pagination.error) {
      return res.status(400).json({ error: { message: pagination.error } });
    }

    const topic = await Topic.findOne({ _id: id, owner: req.user._id });
    if (!topic) {
      return res.status(404).json({ error: { message: 'Topic not found' } });
    }

    const membershipFilter = {
      owner: req.user._id,
      type: 'topic_membership',
      targetTopic: topic._id,
    };

    const [edges, total] = await Promise.all([
      GraphEdge.find(membershipFilter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .populate({
          path: 'sourcePaper',
          match: { owner: req.user._id },
        }),
      GraphEdge.countDocuments(membershipFilter),
    ]);

    const papers = edges
      .map((edge) => edge.sourcePaper)
      .filter((paper) => Boolean(paper))
      .map((paper) => paper.toJSON());

    return res.status(200).json({
      topic: {
        ...topic.toJSON(),
        paperCount: total,
      },
      papers,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
      },
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Update an owned topic's name, description, or color.
 * PUT /api/topics/:id
 */
export async function updateTopic(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: { message: 'Invalid topic ID format' } });
    }

    const topic = await Topic.findOne({ _id: id, owner: req.user._id });
    if (!topic) {
      return res.status(404).json({ error: { message: 'Topic not found' } });
    }

    if (req.body?.name !== undefined) {
      if (typeof req.body.name !== 'string' || !req.body.name.trim()) {
        return res.status(400).json({ error: { message: 'Topic name cannot be empty' } });
      }
      const nextName = req.body.name.trim();
      if (nextName.length > 100) {
        return res.status(400).json({
          error: { message: 'Topic name cannot exceed 100 characters' },
        });
      }
      const nextSlug = normalizeTopicSlug(nextName);
      if (!nextSlug) {
        return res.status(400).json({
          error: { message: 'Topic name must contain at least one letter or number' },
        });
      }

      const conflict = await Topic.findOne({
        owner: req.user._id,
        slug: nextSlug,
        _id: { $ne: topic._id },
      });
      if (conflict) {
        return res.status(409).json({
          error: { message: 'A topic with this name or slug already exists in your library' },
        });
      }

      topic.name = nextName;
      topic.slug = nextSlug;
    }

    if (req.body?.description !== undefined) {
      if (typeof req.body.description !== 'string') {
        return res.status(400).json({ error: { message: 'Description must be a string' } });
      }
      const nextDesc = req.body.description.trim();
      if (nextDesc.length > 1000) {
        return res.status(400).json({
          error: { message: 'Description cannot exceed 1000 characters' },
        });
      }
      topic.description = nextDesc;
    }

    if (req.body?.color !== undefined) {
      if (typeof req.body.color !== 'string' || !HEX_COLOR_REGEX.test(req.body.color.trim())) {
        return res.status(400).json({
          error: { message: 'Color must be a valid 6-character hex code' },
        });
      }
      topic.color = req.body.color.trim();
    }

    await topic.save();

    return res.status(200).json({
      topic: topic.toJSON(),
    });
  } catch (error) {
    return handleTopicError(error, res, next);
  }
}

/**
 * Delete an owned topic after removing its topic_membership edges.
 * Safe and idempotent on standalone MongoDB partial failure.
 * DELETE /api/topics/:id
 */
export async function deleteTopic(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: { message: 'Invalid topic ID format' } });
    }

    const topic = await Topic.findOne({ _id: id, owner: req.user._id });
    if (!topic) {
      return res.status(404).json({ error: { message: 'Topic not found' } });
    }

    const { deletedCount } = await removeEdgesForTopic({
      ownerId: req.user._id,
      topicId: topic._id,
    });

    await Topic.deleteOne({ _id: topic._id, owner: req.user._id });

    return res.status(200).json({
      message: 'Topic deleted successfully',
      id: topic._id.toString(),
      removedMemberships: deletedCount,
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * Idempotently add an owned paper to an owned topic via topic_membership GraphEdge.
 * POST /api/topics/:id/papers
 */
export async function addPaperToTopic(req, res, next) {
  try {
    const { id } = req.params;
    const paperId = req.body?.paperId;

    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: { message: 'Invalid topic ID format' } });
    }
    if (!isValidObjectId(paperId)) {
      return res.status(400).json({ error: { message: 'Invalid paper ID format' } });
    }

    const { edge, created } = await createTopicMembership({
      ownerId: req.user._id,
      sourcePaperId: paperId,
      targetTopicId: id,
      provenance: { source: 'user_manual' },
    });

    return res.status(created ? 201 : 200).json({
      membership: edge.toJSON(),
      created,
    });
  } catch (error) {
    return handleTopicError(error, res, next);
  }
}

/**
 * Idempotently remove an owned paper from an owned topic.
 * DELETE /api/topics/:id/papers/:paperId
 */
export async function removePaperFromTopic(req, res, next) {
  try {
    const { id, paperId } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({ error: { message: 'Invalid topic ID format' } });
    }
    if (!isValidObjectId(paperId)) {
      return res.status(400).json({ error: { message: 'Invalid paper ID format' } });
    }

    const topic = await Topic.findOne({ _id: id, owner: req.user._id }).select('_id');
    if (!topic) {
      return res.status(404).json({ error: { message: 'Topic not found' } });
    }

    const { deletedCount } = await removeTopicMembership({
      ownerId: req.user._id,
      sourcePaperId: paperId,
      targetTopicId: id,
    });

    return res.status(200).json({
      message: 'Paper removed from topic',
      topicId: id,
      paperId,
      deletedCount,
    });
  } catch (error) {
    return handleTopicError(error, res, next);
  }
}

/**
 * Explicitly convert an existing Paper tag into a formal Topic + topic_membership edges
 * using deterministic _id-ascending cursor pagination (CONVERSION_BATCH_LIMIT = 500).
 * Never mutates Paper.tags.
 * POST /api/topics/convert-tag
 */
export async function convertTagToTopic(req, res, next) {
  try {
    const rawTag = req.body?.tag;
    if (typeof rawTag !== 'string' || !rawTag.trim()) {
      return res.status(400).json({ error: { message: 'Tag is required' } });
    }
    const trimmedTag = rawTag.trim();
    if (trimmedTag.length > 50) {
      return res.status(400).json({
        error: { message: 'Tag cannot exceed 50 characters' },
      });
    }

    const rawCursor = req.body?.cursor ?? null;
    if (rawCursor !== null && rawCursor !== '') {
      if (!isValidObjectId(rawCursor)) {
        return res.status(400).json({ error: { message: 'Invalid cursor format' } });
      }
    }
    const activeCursor = rawCursor ? String(rawCursor) : null;

    const dryRun = Boolean(req.body?.dryRun);

    const rawTopicName =
      typeof req.body?.topicName === 'string' && req.body.topicName.trim()
        ? req.body.topicName.trim()
        : trimmedTag;
    if (rawTopicName.length > 100) {
      return res.status(400).json({
        error: { message: 'Topic name cannot exceed 100 characters' },
      });
    }

    const slug = normalizeTopicSlug(rawTopicName);
    if (!slug) {
      return res.status(400).json({
        error: { message: 'Topic name must contain at least one letter or number' },
      });
    }

    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (description.length > 1000) {
      return res.status(400).json({
        error: { message: 'Description cannot exceed 1000 characters' },
      });
    }

    let color = '#4F46E5';
    if (req.body?.color !== undefined && req.body.color !== null && req.body.color !== '') {
      if (typeof req.body.color !== 'string' || !HEX_COLOR_REGEX.test(req.body.color.trim())) {
        return res.status(400).json({
          error: { message: 'Color must be a valid 6-character hex code' },
        });
      }
      color = req.body.color.trim();
    }

    // Safe literal, trimmed, case-insensitive tag match
    const tagRegex = new RegExp(`^${escapeRegex(trimmedTag)}$`, 'i');
    const baseFilter = {
      owner: req.user._id,
      tags: { $elemMatch: { $regex: tagRegex } },
    };

    const totalMatchingPaperCount = await Paper.countDocuments(baseFilter);
    const batchFilter = activeCursor
      ? { ...baseFilter, _id: { $gt: new mongoose.Types.ObjectId(activeCursor) } }
      : baseFilter;

    const rawBatch = await Paper.find(batchFilter)
      .sort({ _id: 1 })
      .limit(CONVERSION_BATCH_LIMIT + 1)
      .select('_id title tags')
      .lean();

    const hasMore = rawBatch.length > CONVERSION_BATCH_LIMIT;
    const batch = hasMore ? rawBatch.slice(0, CONVERSION_BATCH_LIMIT) : rawBatch;
    const matchedPaperCount = batch.length;
    const nextCursor =
      hasMore && batch.length > 0 ? batch[batch.length - 1]._id.toString() : null;

    if (totalMatchingPaperCount === 0 || matchedPaperCount === 0) {
      return res.status(200).json({
        dryRun,
        topic: null,
        topicCreated: false,
        existingTopicUsed: false,
        matchedPaperCount: 0,
        totalMatchingPaperCount,
        linkedCount: 0,
        alreadyLinkedCount: 0,
        failedCount: 0,
        failedPaperIds: [],
        partialFailure: false,
        cursor: activeCursor,
        nextCursor: null,
        hasMore: false,
        message: 'No matching papers found for this tag.',
      });
    }

    const existingTopic = await Topic.findOne({ owner: req.user._id, slug });

    if (dryRun) {
      let alreadyLinkedCount = 0;
      if (existingTopic) {
        alreadyLinkedCount = await GraphEdge.countDocuments({
          owner: req.user._id,
          type: 'topic_membership',
          targetTopic: existingTopic._id,
          sourcePaper: { $in: batch.map((p) => p._id) },
        });
      }

      return res.status(200).json({
        dryRun: true,
        topic: existingTopic ? existingTopic.toJSON() : null,
        wouldCreateTopic: !existingTopic,
        targetName: rawTopicName,
        targetSlug: slug,
        matchedPaperCount,
        totalMatchingPaperCount,
        alreadyLinkedCount,
        toLinkCount: matchedPaperCount - alreadyLinkedCount,
        samplePapers: batch.slice(0, 5).map((p) => ({
          id: p._id.toString(),
          title: p.title,
        })),
        cursor: activeCursor,
        nextCursor,
        hasMore,
      });
    }

    let topic = existingTopic;
    let topicCreated = false;
    let existingTopicUsed = Boolean(existingTopic);

    if (!topic) {
      try {
        topic = await Topic.create({
          name: rawTopicName,
          slug,
          description,
          color,
          source: 'converted_tag',
          owner: req.user._id,
        });
        topicCreated = true;
        existingTopicUsed = false;
      } catch (err) {
        if (err?.code === 11000) {
          topic = await Topic.findOne({ owner: req.user._id, slug });
          topicCreated = false;
          existingTopicUsed = Boolean(topic);
        } else {
          throw err;
        }
      }
    }

    let linkedCount = 0;
    let alreadyLinkedCount = 0;
    const failedPaperIds = [];

    for (const paper of batch) {
      try {
        const resMembership = await createTopicMembership({
          ownerId: req.user._id,
          sourcePaperId: paper._id,
          targetTopicId: topic._id,
          provenance: { source: 'converted_tag' },
        });
        if (resMembership.created) {
          linkedCount++;
        } else {
          alreadyLinkedCount++;
        }
      } catch {
        failedPaperIds.push(paper._id.toString());
      }
    }

    return res.status(200).json({
      dryRun: false,
      topic: topic.toJSON(),
      topicCreated,
      existingTopicUsed,
      matchedPaperCount,
      totalMatchingPaperCount,
      linkedCount,
      alreadyLinkedCount,
      failedCount: failedPaperIds.length,
      failedPaperIds,
      partialFailure: failedPaperIds.length > 0,
      cursor: activeCursor,
      nextCursor,
      hasMore,
    });
  } catch (error) {
    return handleTopicError(error, res, next);
  }
}
