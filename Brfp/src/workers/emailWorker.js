const { Worker } = require('bullmq');
const connection = require('../config/redis');
const { processReplyJob, handleFailedJob } = require('./replyAnalysis');

const worker = new Worker('email-replies', processReplyJob, { connection, concurrency: 2 });

worker.on('ready', () => console.log('Worker is connected and waiting for jobs'));

worker.on('active', (job) => console.log(`Job ${job.id} started`));

worker.on('completed', (job) => console.log(`Job ${job.id} completed`));

worker.on('failed', (job, err) => {
  handleFailedJob(job, err).catch((e) =>
    console.error(`Could not record failure of job ${job?.id}:`, e.message)
  );
});

worker.on('error', (err) => console.error('Worker error:', err));
