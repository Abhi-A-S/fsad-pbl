/**
 * Safely stops a spawned mongod child process by sending SIGTERM, awaiting
 * its actual 'close'/'error' event up to timeoutMs, and escalating to SIGKILL
 * if it has not exited. Safe if proc is null or already exited.
 *
 * @param {import('node:child_process').ChildProcess|null|undefined} proc
 * @param {number} [timeoutMs=3000]
 */
export async function stopMongodProcess(proc, timeoutMs = 3000) {
  if (!proc) return;
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return;
  }

  await new Promise((resolve) => {
    let settled = false;
    let killTimer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      proc.removeListener('close', finish);
      proc.removeListener('error', finish);
      resolve();
    };

    proc.once('close', finish);
    proc.once('error', finish);

    try {
      proc.kill('SIGTERM');
    } catch {
      finish();
      return;
    }

    killTimer = setTimeout(() => {
      try {
        if (proc.exitCode === null && proc.signalCode === null) {
          proc.kill('SIGKILL');
        }
      } catch {
        finish();
      }
    }, timeoutMs);
  });
}

/**
 * Closes an HTTP server and any open keep-alive connections.
 *
 * @param {import('node:http').Server|null|undefined} server
 */
export async function closeHttpServer(server) {
  if (!server) return;
  await new Promise((resolve) => {
    server.close(resolve);
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
  });
}
