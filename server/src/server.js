import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from './app.js';
import { config } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { createEmbeddingWorker, DEFAULT_SHUTDOWN_TIMEOUT_MS } from './workers/embeddingWorker.js';

/**
 * Creates a controllable server runtime managing database, HTTP listener,
 * optional background embedding worker, and strict graceful shutdown.
 *
 * @param {object} [options]
 * @returns {{ start: Function, shutdown: Function, getState: Function }}
 */
export function createServerRuntime(options = {}) {
  const deps = {
    app: options.app || app,
    config: options.config || config,
    connectDatabase: options.connectDatabase || connectDatabase,
    disconnectDatabase: options.disconnectDatabase || disconnectDatabase,
    createEmbeddingWorker: options.createEmbeddingWorker || createEmbeddingWorker,
    exit: options.exit || ((code) => process.exit(code)),
    logger: options.logger || {
      info: console.log,
      warn: console.warn,
      error: console.error,
    },
    shutdownTimeoutMs: options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
  };

  let server = null;
  let embeddingWorker = null;
  let isShuttingDown = false;
  let shutdownPromise = null;

  async function closeHttpServer() {
    if (!server) return;
    const activeServer = server;
    server = null;
    await new Promise((resolve) => {
      activeServer.close((err) => {
        if (err) {
          deps.logger.error('Error closing HTTP server:', err.message);
        } else {
          deps.logger.info('HTTP server closed.');
        }
        resolve();
      });
    });
  }

  async function shutdown(signal = 'SIGTERM') {
    if (isShuttingDown) {
      return shutdownPromise;
    }
    isShuttingDown = true;

    shutdownPromise = (async () => {
      deps.logger.info(`\nReceived ${signal}. Starting graceful shutdown...`);

      // 1. Stop accepting new HTTP requests
      await closeHttpServer();

      // 2. Stop background embedding worker and await active operations
      if (embeddingWorker) {
        const stopResult = await embeddingWorker.stop({ timeoutMs: deps.shutdownTimeoutMs });
        if (stopResult?.timedOut) {
          deps.logger.error(
            `Incomplete shutdown: embedding worker timed out after ${deps.shutdownTimeoutMs}ms with ${stopResult.activeCount} active operation(s). Skipping MongoDB disconnect.`
          );
          deps.exit(1);
          return { exitedWith: 1, timedOut: true };
        }
        embeddingWorker = null;
      }

      // 3. Only after successful worker shutdown, disconnect MongoDB
      try {
        await deps.disconnectDatabase();
      } catch (err) {
        deps.logger.error('Error disconnecting MongoDB:', err.message);
        deps.exit(1);
        return { exitedWith: 1, timedOut: false };
      }

      deps.logger.info('Graceful shutdown complete.');
      deps.exit(0);
      return { exitedWith: 0, timedOut: false };
    })();

    return shutdownPromise;
  }

  async function start() {
    // 1. Connect to MongoDB first
    try {
      await deps.connectDatabase();
    } catch (error) {
      deps.logger.error(
        'Application startup failed due to database connection error:',
        error.message
      );
      deps.exit(1);
      return { started: false, reason: 'database_error' };
    }

    // 2. Start HTTP listener
    try {
      await new Promise((resolve, reject) => {
        const listener = deps.app.listen(deps.config.port, () => {
          server = listener;
          deps.logger.info(
            `Server running in ${deps.config.env} mode on port ${deps.config.port}`
          );
          resolve();
        });

        listener.on('error', (err) => {
          deps.logger.error('Server startup error:', err.message);
          reject(err);
        });
      });
    } catch {
      try {
        await deps.disconnectDatabase();
      } catch {}
      deps.exit(1);
      return { started: false, reason: 'http_error' };
    }

    // 3. Conditionally create and start background embedding worker
    if (deps.config.embeddingWorkerEnabled === true) {
      try {
        embeddingWorker = deps.createEmbeddingWorker({
          enabled: deps.config.embeddingWorkerEnabled,
          pollIntervalMs: deps.config.embeddingWorkerPollMs,
          reconcileIntervalMs: deps.config.embeddingWorkerReconcileMs,
          concurrency: deps.config.embeddingWorkerConcurrency,
        });
        await embeddingWorker.start();
      } catch (workerError) {
        deps.logger.error(
          'Background embedding worker startup failed:',
          workerError?.message || 'Unknown worker error'
        );
        embeddingWorker = null;
        await closeHttpServer();
        try {
          await deps.disconnectDatabase();
        } catch {}
        deps.exit(1);
        return { started: false, reason: 'worker_error' };
      }
    } else {
      deps.logger.info('Background embedding worker is disabled.');
    }

    return { started: true };
  }

  function getState() {
    return {
      hasServer: Boolean(server),
      hasWorker: Boolean(embeddingWorker),
      isShuttingDown,
    };
  }

  return {
    start,
    shutdown,
    getState,
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const runtime = createServerRuntime();
  process.on('SIGINT', () => runtime.shutdown('SIGINT'));
  process.on('SIGTERM', () => runtime.shutdown('SIGTERM'));
  runtime.start();
}

export default app;
