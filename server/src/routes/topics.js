import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import {
  createTopic,
  listTopics,
  getTopicById,
  updateTopic,
  deleteTopic,
  addPaperToTopic,
  removePaperFromTopic,
  convertTagToTopic,
} from '../controllers/topicController.js';

const router = Router();

router.use(authenticate);

router.post('/convert-tag', convertTagToTopic);
router.post('/', createTopic);
router.get('/', listTopics);
router.get('/:id', getTopicById);
router.put('/:id', updateTopic);
router.delete('/:id', deleteTopic);
router.post('/:id/papers', addPaperToTopic);
router.delete('/:id/papers/:paperId', removePaperFromTopic);

export default router;
