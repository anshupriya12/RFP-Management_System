// Runs one extraction in its own child process (P1.6; a process since P1.7). PDF, Word and
// Excel parsers are large programs reading files sent by strangers. In a separate process:
// - one that hangs is killed after TIMEOUT_MS;
// - one that runs out of memory (its heap is capped at MAX_HEAP_MB) or crashes, even with a
//   native fault, ends only that process, never the worker with its other jobs;
// - it shares no memory with the worker.
// P1.6 used a worker thread; under Jest, threads crashed the whole test process with a
// segfault now and then (Node 20). A child process cannot take its parent down. Starting one
// costs about 50 ms, small next to parsing a document.
//
// The child is plain Node, outside any test runner's module system, which also lets pdf.js
// (an ES module) load the way it does in production.
const path = require('path');
const { fork } = require('child_process');
const { ExtractionError } = require('./pages');

const TIMEOUT_MS = 60 * 1000;
const MAX_HEAP_MB = 512;

function runExtraction(
  kind,
  buffer,
  { timeoutMs = TIMEOUT_MS, maxHeapMb = MAX_HEAP_MB, script = 'extractionProcess.js' } = {}
) {
  return new Promise((resolve, reject) => {
    // `script` is only replaced by tests (a process that hangs or crashes on purpose).
    const child = fork(path.resolve(__dirname, script), [], {
      execArgv: [`--max-old-space-size=${maxHeapMb}`], // not the parent's flags
      serialization: 'advanced', // Buffers travel as bytes, not as JSON
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], // a library's console output stays out of our logs
    });

    // Settled only once the process has exited, so none is left running.
    let answer = null;
    let failure = null;
    const timer = setTimeout(() => {
      failure = failure ?? 'timeout';
      child.kill('SIGKILL');
    }, timeoutMs);

    child.once('message', (msg) => {
      answer = msg;
    });
    // The process could not be started or messaged; 'exit' follows when it ends.
    child.once('error', () => {
      failure = failure ?? 'parser_crashed';
      child.kill('SIGKILL');
    });
    child.once('exit', () => {
      clearTimeout(timer);
      if (answer && !answer.error) resolve(answer.pages);
      else reject(new ExtractionError(answer?.error ?? failure ?? 'parser_crashed'));
    });

    child.send({ kind, data: buffer });
  });
}

module.exports = { runExtraction, TIMEOUT_MS };
