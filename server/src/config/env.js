import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from project root (preferred) or current directory
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5000', 10),
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/researchforge',
  jwtSecret: process.env.JWT_SECRET || 'dev-fallback-secret-never-use-in-production-0123456789abcdef',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1d',
  cookieName: process.env.AUTH_COOKIE_NAME || 'rf_token',
  crossrefMailto: process.env.CROSSREF_MAILTO || '',
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  embeddingProvider: (process.env.EMBEDDING_PROVIDER || 'gemini').trim().toLowerCase(),
  embeddingModel: (process.env.EMBEDDING_MODEL || 'gemini-embedding-001').trim(),
  embeddingDimensions:
    (process.env.EMBEDDING_DIMENSIONS ?? '').trim() !== ''
      ? Number(process.env.EMBEDDING_DIMENSIONS)
      : 768,
  embeddingTimeoutMs:
    (process.env.EMBEDDING_TIMEOUT_MS ?? '').trim() !== ''
      ? Number(process.env.EMBEDDING_TIMEOUT_MS)
      : 25000,
  embeddingWorkerEnabled: (() => {
    const raw = (process.env.EMBEDDING_WORKER_ENABLED ?? '').trim().toLowerCase();
    if (raw === '') {
      return (process.env.NODE_ENV || 'development') === 'development';
    }
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return raw; // Invalid value preserved for explicit validation
  })(),
  embeddingWorkerPollMs:
    (process.env.EMBEDDING_WORKER_POLL_MS ?? '').trim() !== ''
      ? Number(process.env.EMBEDDING_WORKER_POLL_MS)
      : 5000,
  embeddingWorkerReconcileMs:
    (process.env.EMBEDDING_WORKER_RECONCILE_MS ?? '').trim() !== ''
      ? Number(process.env.EMBEDDING_WORKER_RECONCILE_MS)
      : 900000,
  embeddingWorkerConcurrency:
    (process.env.EMBEDDING_WORKER_CONCURRENCY ?? '').trim() !== ''
      ? Number(process.env.EMBEDDING_WORKER_CONCURRENCY)
      : 1,
};
