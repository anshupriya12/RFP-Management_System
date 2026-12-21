// Runs one extraction in its own worker thread (P1.6). PDF, Word and Excel parsers are large
// programs reading files sent by strangers: in a thread, one that hangs is stopped after
// TIMEOUT_MS, and one that runs out of memory (the heap is capped) or crashes ends only the
// thread, not the worker process with its other jobs.
//
// The thread is plain Node, outside any test runner's module system, which also lets pdf.js
// (an ES module) load the way it does in production.
const path = require('path');
const { Worker } = require('worker_threads');
const { ExtractionError } = require('./pages');

const TIMEOUT_MS = 60 * 1000;
const MAX_HEAP_MB = 512;
const EXIT_GRACE_MS = 10 * 1000;

function runExtraction(
  kind,
  buffer,
  { timeoutMs = TIMEOUT_MS, maxHeapMb = MAX_HEAP_MB, script = 'extractionThread.js' } = {}
) {
  // A copy the thread can own, so the caller's buffer stays usable.
  const data = new Uint8Array(buffer).buffer;
  return new Promise((resolve, reject) => {
    // `script` is only replaced by tests (a thread that hangs or crashes on purpose).
    const worker = new Worker(path.resolve(__dirname, script), {
      workerData: { kind, data },
      transferList: [data],
      resourceLimits: { maxOldGenerationSizeMb: maxHeapMb, maxYoungGenerationSizeMb: 64 },
      stdout: true, // a library's console output stays out of our logs
      stderr: true,
    });
    // Read and dropped, so the thread's output never piles up in memory.
    worker.stdout.resume();
    worker.stderr.resume();
    let settled = false;
    // After answering, the thread ends by itself (its work is done). Stopping it at that very
    // moment with terminate() crashed the whole process in testing (a segfault in Node 20
    // while the thread was already shutting down), so it is only stopped if it is still
    // running EXIT_GRACE_MS later. A thread that never answered is stopped at once.
    const finish = (fn, value, answered = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
      if (!answered) worker.terminate().catch(() => {});
      else {
        const grace = setTimeout(() => worker.terminate().catch(() => {}), EXIT_GRACE_MS);
        grace.unref();
        worker.once('exit', () => clearTimeout(grace));
      }
    };
    const timer = setTimeout(() => finish(reject, new ExtractionError('timeout')), timeoutMs);

    worker.once('message', (msg) =>
      msg.error
        ? finish(reject, new ExtractionError(msg.error), true)
        : finish(resolve, msg.pages, true)
    );
    // Out of memory (ERR_WORKER_OUT_OF_MEMORY) or an uncaught error inside the thread.
    worker.once('error', () => finish(reject, new ExtractionError('parser_crashed')));
    worker.once('exit', () => finish(reject, new ExtractionError('parser_crashed')));
  });
}

module.exports = { runExtraction, TIMEOUT_MS };
