const { Worker } = require('bullmq');
const connection = require('../config/redis');
const { aiConfig } = require('../ai/config');
const { processReplyJob, handleFailedJob } = require('./replyAnalysis');
const logger = require('../utils/logger').child({ module: 'worker' });

// Creates the BullMQ worker that scores vendor replies. Started by src/worker.js.
function createWorker({ concurrency = 2 } = {}) {
  // Each job makes AI calls: the limiter keeps the worker within the AI rate limit.
  const worker = new Worker('email-replies', processReplyJob, {
    connection,
    concurrency,
    limiter: { max: aiConfig().rateLimitPerMinute, duration: 60_000 },
  });

  worker.on('active', (job) => logger.info({ jobId: job.id }, 'Job started'));

  worker.on('completed', (job) => logger.info({ jobId: job.id }, 'Job completed'));

  worker.on('failed', (job, err) => {
    handleFailedJob(job, err).catch((e) =>
      logger.error({ err: e, jobId: job?.id }, 'Could not record job failure')
    );
  });

  worker.on('error', (err) => logger.error({ err }, 'Worker error'));

  return worker;
}

module.exports = { createWorker };
