// Queue of RFP drafting jobs (P1.3), used by the API; the worker process runs them
// (workers/rfpDrafting.js). The Redis connection is opened on the first draft, not at start-up,
// so the API needs Redis only for drafting, and closed by closeDraftQueue() on shutdown.
const { Queue } = require('bullmq');
const { Redis } = require('ioredis');
const { redisUrl } = require('../config/env');

let queue = null;
let connection = null;

function draftQueue() {
  if (!queue) {
    // maxRetriesPerRequest: null is required by BullMQ.
    connection = new Redis(redisUrl(), { maxRetriesPerRequest: null });
    queue = new Queue('rfp-drafts', { connection });
  }
  return queue;
}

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

async function closeDraftQueue() {
  if (!queue) return;
  const [q, c] = [queue, connection];
  queue = null;
  connection = null;
  await q.close();
  await c.quit();
}

module.exports = { draftQueue, queueDraft, closeDraftQueue };
