// Queue of RFP drafting jobs (P1.3), used by the API; the worker process runs them
// (workers/rfpDrafting.js). Opened on the first draft (queue/lazyQueue.js).
const { lazyQueue } = require('./lazyQueue');

const { get: draftQueue, close: closeDraftQueue } = lazyQueue('rfp-drafts');

// One job per drafting request. The RFP's ai_draft_status ('pending') is what makes the job
// run; a duplicate job finds the draft already done and does nothing.
async function queueDraft(rfpId) {
  await draftQueue().add(
    'rfp-draft',
    { rfp_id: rfpId },
    {
      jobId: `rfp-draft-${rfpId}-${Date.now()}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    }
  );
}

module.exports = { draftQueue, queueDraft, closeDraftQueue };
