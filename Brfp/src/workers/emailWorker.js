const { Worker } = require('bullmq');
const connection = require('../config/redis');
const { processReplyJob, handleFailedJob } = require('./replyAnalysis');
const logger = require('../utils/logger').child({ module: 'worker' });

const worker = new Worker('email-replies', processReplyJob, { connection, concurrency: 2 });

worker.on('ready', () => logger.info('Worker is connected and waiting for jobs'));

worker.on('active', (job) => logger.info({ jobId: job.id }, 'Job started'));

worker.on('completed', (job) => logger.info({ jobId: job.id }, 'Job completed'));

worker.on('failed', (job, err) => {
  handleFailedJob(job, err).catch((e) =>
    logger.error({ err: e, jobId: job?.id }, 'Could not record job failure')
  );
});

worker.on('error', (err) => logger.error({ err }, 'Worker error'));
