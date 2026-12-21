// Starts one of the backend processes (src/api.js, worker.js, mailIngest.js) as a real child
// process for tests, collects its JSON log lines, and stops it.
//
// Windows has no real SIGTERM: child.kill('SIGTERM') ends the process at once, without running
// its handlers. So by default the signal is delivered through IPC: the bridge below calls
// process.emit('SIGTERM'), which runs exactly the handlers the OS signal would. On Linux (CI,
// Docker) tests can also send the real signal with { realSignal: true }.
const { fork } = require('child_process');
const path = require('path');

const BRIDGE = path.join(__dirname, 'signalBridge.js');

function startProcess(entry, env = {}) {
  const child = fork(BRIDGE, [path.join(__dirname, '../../src', entry)], {
    cwd: path.join(__dirname, '../..'),
    env: { ...process.env, LOG_LEVEL: 'info', ...env },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  const logs = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      try {
        logs.push(JSON.parse(line));
      } catch {
        logs.push({ msg: line }); // non-JSON output (should not happen)
      }
    }
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));

  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));

  async function waitForLog(predicate, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = logs.find(predicate);
      if (found) return found;
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(
      `Log line not found in ${entry}. Logs: ${JSON.stringify(logs.map((l) => l.msg))} stderr: ${stderr}`
    );
  }

  function loadedModules() {
    return new Promise((resolve) => {
      child.once('message', (m) => resolve(m.modules));
      child.send({ type: 'modules' });
    });
  }

  function stop({ realSignal = false } = {}) {
    if (realSignal) child.kill('SIGTERM');
    else child.send({ type: 'signal', signal: 'SIGTERM' });
    return exited;
  }

  return { child, logs, exited, waitForLog, loadedModules, stop };
}

module.exports = { startProcess };
