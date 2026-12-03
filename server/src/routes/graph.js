import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import {
  getPaperGraphHandler,
  getPaperCitationGraphHandler,
  getPaperTopicGraphHandler,
  getPaperSemanticGraphHandler,
} from '../controllers/graphController.js';

const router = Router();

router.use(authenticate);

router.get('/papers/:id/citations', getPaperCitationGraphHandler);
router.get('/papers/:id/topics', getPaperTopicGraphHandler);
router.get('/papers/:id/semantic', getPaperSemanticGraphHandler);
router.get('/papers/:id', getPaperGraphHandler);

export default router;
