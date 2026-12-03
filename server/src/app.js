import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config/env.js';
import healthRoutes from './routes/health.js';
import authRoutes from './routes/auth.js';
import paperRoutes from './routes/papers.js';
import collectionRoutes from './routes/collections.js';
import topicRoutes from './routes/topics.js';
import graphRoutes from './routes/graph.js';
import { errorHandler } from './middleware/errorHandler.js';

const app = express();

// Security headers
app.use(helmet());

// Cross-Origin Resource Sharing
app.use(
  cors({
    origin: config.clientUrl,
    credentials: true,
  })
);

// JSON body parser
app.use(express.json());

// Cookie parser for reading httpOnly auth cookie
app.use(cookieParser());

// API routes
app.use('/api', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/papers', paperRoutes);
app.use('/api/collections', collectionRoutes);
app.use('/api/topics', topicRoutes);
app.use('/api/graph', graphRoutes);

// Centralized error handler
app.use(errorHandler);

export default app;
