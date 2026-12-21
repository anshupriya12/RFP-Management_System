// Queue of proposal extraction jobs (P1.7), run by the worker process
// (workers/proposalExtract.js). Opened on first use (queue/lazyQueue.js).
const { lazyQueue } = require('./lazyQueue');

const { get: extractionQueue, close: closeExtractionQueue } = lazyQueue('proposal-extract');

// The proposal's status ('processing') is what makes a job run; a duplicate job finds the
// proposal already done, or its input unchanged, and makes no AI call. Temporary AI failures
// are retried with backoff.
async function queueExtraction(proposalId) {
  await extractionQueue().add(
    'proposal-extract',
    { proposal_id: proposalId },
    {
      jobId: `proposal-extract-${proposalId}-${Date.now()}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    }
  );
}

module.exports = { extractionQueue, queueExtraction, closeExtractionQueue };
