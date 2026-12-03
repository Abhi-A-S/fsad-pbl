import {
  GraphQueryError,
  getPaperGraph,
  getCitationNeighborhood,
  getTopicNeighborhood,
  getSemanticNeighborhood,
} from '../services/graphQueryService.js';

/**
 * Maps GraphQueryError instances to structured HTTP responses and forwards
 * unexpected errors to the centralized Express error handler.
 */
function handleGraphControllerError(error, res, next) {
  if (error instanceof GraphQueryError) {
    return res.status(error.statusCode || 400).json({
      error: {
        message: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.details ? { details: error.details } : {}),
      },
    });
  }
  return next(error);
}

/**
 * GET /api/graph/papers/:id
 * Retrieve combined / configurable paper-centered knowledge graph neighborhood.
 */
export async function getPaperGraphHandler(req, res, next) {
  try {
    const result = await getPaperGraph({
      ownerId: req.user._id,
      paperId: req.params.id,
      ...(req.query || {}),
    });
    return res.status(200).json(result);
  } catch (error) {
    return handleGraphControllerError(error, res, next);
  }
}

/**
 * GET /api/graph/papers/:id/citations
 * Retrieve multi-hop citation neighborhood subgraph for an owned paper.
 */
export async function getPaperCitationGraphHandler(req, res, next) {
  try {
    const result = await getCitationNeighborhood({
      ownerId: req.user._id,
      paperId: req.params.id,
      ...(req.query || {}),
    });
    return res.status(200).json(result);
  } catch (error) {
    return handleGraphControllerError(error, res, next);
  }
}

/**
 * GET /api/graph/papers/:id/topics
 * Retrieve shared-topic neighborhood for an owned paper.
 */
export async function getPaperTopicGraphHandler(req, res, next) {
  try {
    const result = await getTopicNeighborhood({
      ownerId: req.user._id,
      paperId: req.params.id,
      ...(req.query || {}),
    });
    return res.status(200).json(result);
  } catch (error) {
    return handleGraphControllerError(error, res, next);
  }
}

/**
 * GET /api/graph/papers/:id/semantic
 * Retrieve on-demand semantic similarity neighborhood for an owned paper.
 */
export async function getPaperSemanticGraphHandler(req, res, next) {
  try {
    const result = await getSemanticNeighborhood({
      ownerId: req.user._id,
      paperId: req.params.id,
      ...(req.query || {}),
    });
    return res.status(200).json(result);
  } catch (error) {
    return handleGraphControllerError(error, res, next);
  }
}
