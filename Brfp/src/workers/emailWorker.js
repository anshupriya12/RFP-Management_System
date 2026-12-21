const { Worker } = require('bullmq');
const connection = require('../config/redis');
const { aiConfig } = require('../ai/config');
const { processReplyJob, handleFailedJob } = require('./replyAnalysis');
const { processDraftJob, handleFailedDraftJob } = require('./rfpDrafting');
const { processInvitationJob, handleFailedInvitationJob } = require('./sendInvitation');
const { processDocumentJob, handleFailedDocumentJob } = require('./documentProcess');
const { processExtractionJob, handleFailedExtractionJob } = require('./proposalExtract');
const { mailConfig } = require('../config/env');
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

// Drafts RFPs (P1.3). A separate queue, so a backlog of replies never delays a buyer's draft.
// Each job is one AI call (plus a possible repair): the same limiter applies.
function createDraftWorker({ concurrency = 2 } = {}) {
  const worker = new Worker('rfp-drafts', processDraftJob, {
    connection,
    concurrency,
    limiter: { max: aiConfig().rateLimitPerMinute, duration: 60_000 },
  });
  worker.on('failed', (job, err) => {
    handleFailedDraftJob(job, err).catch((e) => logger.error({ err: e, jobId: job?.id }, 'Could not record draft failure'));
  });
  worker.on('error', (err) => logger.error({ err }, 'Draft worker error'));
  return worker;
}

// Sends RFP invitation emails (P1.4). Its own limiter keeps within the mail provider's sending
// limits (Gmail allows about 500 a day), separate from the AI limit.
function createInvitationWorker({ concurrency = 2 } = {}) {
  const worker = new Worker('rfp-invitations', processInvitationJob, {
    connection,
    concurrency,
    limiter: { max: mailConfig().sendPerMinute, duration: 60_000 },
  });
  worker.on('failed', (job, err) => {
    handleFailedInvitationJob(job, err).catch((e) =>
      logger.error({ err: e, jobId: job?.id }, 'Could not record invitation failure')
    );
  });
  worker.on('error', (err) => logger.error({ err }, 'Invitation worker error'));
  return worker;
}

// Reads the text of received documents (P1.6). No AI calls, so no limiter: each job parses in
// its own process (up to 512 MB), and the concurrency bounds how many run at once.
function createDocumentWorker({ concurrency = 2 } = {}) {
  const worker = new Worker('document-process', processDocumentJob, { connection, concurrency });
  worker.on('failed', (job, err) => {
    handleFailedDocumentJob(job, err).catch((e) =>
      logger.error({ err: e, jobId: job?.id }, 'Could not record document failure')
    );
  });
  worker.on('error', (err) => logger.error({ err }, 'Document worker error'));
  return worker;
}

// Extracts proposals (P1.7). One AI call per job (plus a possible repair): the AI limiter applies.
function createExtractionWorker({ concurrency = 2 } = {}) {
  const worker = new Worker('proposal-extract', processExtractionJob, {
    connection,
    concurrency,
    limiter: { max: aiConfig().rateLimitPerMinute, duration: 60_000 },
  });
  worker.on('failed', (job, err) => {
    handleFailedExtractionJob(job, err).catch((e) => logger.error({ err: e, jobId: job?.id }, 'Could not record extraction failure'));
  });
  worker.on('error', (err) => logger.error({ err }, 'Extraction worker error'));
  return worker;
}

module.exports = { createWorker, createDraftWorker, createInvitationWorker, createDocumentWorker, createExtractionWorker };
