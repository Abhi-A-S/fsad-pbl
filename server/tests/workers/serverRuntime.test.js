import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import app from '../../src/app.js';
import { createServerRuntime } from '../../src/server.js';

function createSilentLogger(logs = []) {
  return {
    info: (...args) => logs.push({ level: 'info', msg: args.join(' ') }),
    warn: (...args) => logs.push({ level: 'warn', msg: args.join(' ') }),
    error: (...args) => logs.push({ level: 'error', msg: args.join(' ') }),
  };
}

describe('Server Runtime & Worker Integration Tests', () => {
  it('starts DB, HTTP server, and embedding worker in order when enabled', async () => {
    const events = [];
    const exitCodes = [];
    let workerConfigReceived = null;

    const runtime = createServerRuntime({
      app,
      config: {
        env: 'development',
        port: 0,
        embeddingWorkerEnabled: true,
        embeddingWorkerPollMs: 5000,
        embeddingWorkerReconcileMs: 900000,
        embeddingWorkerConcurrency: 1,
      },
      connectDatabase: async () => {
        events.push('db_connect');
      },
      disconnectDatabase: async () => {
        events.push('db_disconnect');
      },
      createEmbeddingWorker: (cfg) => {
        workerConfigReceived = cfg;
        events.push('worker_create');
        return {
          start: async () => {
            events.push('worker_start');
          },
          stop: async () => {
            events.push('worker_stop');
            return { stopped: true, timedOut: false, activeCount: 0 };
          },
        };
      },
      exit: (code) => {
        exitCodes.push(code);
      },
      logger: createSilentLogger(),
    });

    const startRes = await runtime.start();
    assert.deepStrictEqual(startRes, { started: true });
    assert.deepStrictEqual(events, ['db_connect', 'worker_create', 'worker_start']);
    assert.deepStrictEqual(workerConfigReceived, {
      enabled: true,
      pollIntervalMs: 5000,
      reconcileIntervalMs: 900000,
      concurrency: 1,
    });
    assert.deepStrictEqual(runtime.getState(), {
      hasServer: true,
      hasWorker: true,
      isShuttingDown: false,
    });

    const stopRes = await runtime.shutdown('SIGTERM');
    assert.deepStrictEqual(stopRes, { exitedWith: 0, timedOut: false });
    assert.deepStrictEqual(events, [
      'db_connect',
      'worker_create',
      'worker_start',
      'worker_stop',
      'db_disconnect',
    ]);
    assert.deepStrictEqual(exitCodes, [0]);
  });

  it('starts HTTP server normally without creating worker when embeddingWorkerEnabled is false', async () => {
    let workerCreated = false;
    const exitCodes = [];

    const runtime = createServerRuntime({
      app,
      config: {
        env: 'production',
        port: 0,
        embeddingWorkerEnabled: false,
      },
      connectDatabase: async () => {},
      disconnectDatabase: async () => {},
      createEmbeddingWorker: () => {
        workerCreated = true;
        return {};
      },
      exit: (code) => exitCodes.push(code),
      logger: createSilentLogger(),
    });

    const startRes = await runtime.start();
    assert.deepStrictEqual(startRes, { started: true });
    assert.strictEqual(workerCreated, false);
    assert.deepStrictEqual(runtime.getState(), {
      hasServer: true,
      hasWorker: false,
      isShuttingDown: false,
    });

    await runtime.shutdown('SIGINT');
    assert.deepStrictEqual(exitCodes, [0]);
  });

  it('exits non-zero without starting HTTP server or worker on MongoDB connection failure', async () => {
    const exitCodes = [];
    let workerCreated = false;

    const runtime = createServerRuntime({
      app,
      config: { env: 'development', port: 0, embeddingWorkerEnabled: true },
      connectDatabase: async () => {
        throw new Error('MongoDB unavailable');
      },
      disconnectDatabase: async () => {},
      createEmbeddingWorker: () => {
        workerCreated = true;
        return {};
      },
      exit: (code) => exitCodes.push(code),
      logger: createSilentLogger(),
    });

    const res = await runtime.start();
    assert.deepStrictEqual(res, { started: false, reason: 'database_error' });
    assert.strictEqual(workerCreated, false);
    assert.deepStrictEqual(exitCodes, [1]);
  });

  it('closes HTTP server, disconnects DB, and exits non-zero when worker startup fails', async () => {
    const events = [];
    const exitCodes = [];
    const logs = [];

    const runtime = createServerRuntime({
      app,
      config: { env: 'development', port: 0, embeddingWorkerEnabled: true },
      connectDatabase: async () => {
        events.push('db_connect');
      },
      disconnectDatabase: async () => {
        events.push('db_disconnect');
      },
      createEmbeddingWorker: () => ({
        start: async () => {
          throw new Error('Invalid worker config');
        },
      }),
      exit: (code) => exitCodes.push(code),
      logger: createSilentLogger(logs),
    });

    const res = await runtime.start();
    assert.deepStrictEqual(res, { started: false, reason: 'worker_error' });
    assert.deepStrictEqual(events, ['db_connect', 'db_disconnect']);
    assert.deepStrictEqual(exitCodes, [1]);
    assert.strictEqual(runtime.getState().hasServer, false);
    assert.strictEqual(runtime.getState().hasWorker, false);
    assert.ok(logs.some((l) => l.level === 'error' && l.msg.includes('Invalid worker config')));
  });

  it('disconnects MongoDB only after worker.stop() resolves and handles repeated signals once', async () => {
    const events = [];
    const exitCodes = [];
    let resolveWorkerStop = null;

    const runtime = createServerRuntime({
      app: {
        listen: (_port, cb) => {
          const fakeServer = {
            close: (closeCb) => {
              events.push('http_close');
              closeCb();
            },
            on: () => {},
          };
          queueMicrotask(cb);
          return fakeServer;
        },
      },
      config: { env: 'development', port: 0, embeddingWorkerEnabled: true },
      connectDatabase: async () => {
        events.push('db_connect');
      },
      disconnectDatabase: async () => {
        events.push('db_disconnect');
      },
      createEmbeddingWorker: () => ({
        start: async () => {
          events.push('worker_start');
        },
        stop: () => {
          events.push('worker_stop_begin');
          return new Promise((resolve) => {
            resolveWorkerStop = () => {
              events.push('worker_stop_end');
              resolve({ stopped: true, timedOut: false, activeCount: 0 });
            };
          });
        },
      }),
      exit: (code) => exitCodes.push(code),
      logger: createSilentLogger(),
    });

    await runtime.start();

    // Fire repeated SIGINT and SIGTERM concurrently
    const p1 = runtime.shutdown('SIGINT');
    const p2 = runtime.shutdown('SIGTERM');

    await new Promise((r) => setTimeout(r, 20));
    // MongoDB must NOT have disconnected while worker.stop() is still pending
    assert.ok(events.includes('http_close'));
    assert.ok(events.includes('worker_stop_begin'));
    assert.ok(!events.includes('db_disconnect'));

    resolveWorkerStop();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepStrictEqual(r1, { exitedWith: 0, timedOut: false });
    assert.deepStrictEqual(r2, { exitedWith: 0, timedOut: false });
    assert.deepStrictEqual(events, [
      'db_connect',
      'worker_start',
      'http_close',
      'worker_stop_begin',
      'worker_stop_end',
      'db_disconnect',
    ]);
    assert.deepStrictEqual(exitCodes, [0]);
  });

  it('skips MongoDB disconnect and exits non-zero without claiming clean shutdown on worker timeout', async () => {
    let dbDisconnected = false;
    const exitCodes = [];
    const logs = [];

    const runtime = createServerRuntime({
      app,
      config: { env: 'development', port: 0, embeddingWorkerEnabled: true },
      connectDatabase: async () => {},
      disconnectDatabase: async () => {
        dbDisconnected = true;
      },
      createEmbeddingWorker: () => ({
        start: async () => {},
        stop: async () => ({ stopped: false, timedOut: true, activeCount: 1 }),
      }),
      exit: (code) => exitCodes.push(code),
      logger: createSilentLogger(logs),
      shutdownTimeoutMs: 50,
    });

    await runtime.start();
    const stopRes = await runtime.shutdown('SIGTERM');

    assert.deepStrictEqual(stopRes, { exitedWith: 1, timedOut: true });
    assert.strictEqual(dbDisconnected, false);
    assert.deepStrictEqual(exitCodes, [1]);
    assert.ok(logs.some((l) => l.level === 'error' && l.msg.includes('Incomplete shutdown')));
    assert.ok(!logs.some((l) => l.msg.includes('Graceful shutdown complete')));
  });
});
