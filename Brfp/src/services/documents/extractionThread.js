// Entry point of the extraction thread (see runExtraction.js). Receives { kind, data } and
// answers once with { pages } or { error: code }. A parser that hangs or uses too much memory
// is stopped from outside; this file only reports what it can.
const { parentPort, workerData } = require('worker_threads');
const { extractPages } = require('./extract');

extractPages(workerData.kind, Buffer.from(workerData.data)).then(
  (pages) => parentPort.postMessage({ pages }),
  (err) => parentPort.postMessage({ error: err?.code || 'unreadable' })
);
