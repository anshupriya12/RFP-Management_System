// Job handlers for the `email-replies` queue. Kept apart from emailWorker.js, which
// opens the Redis connection, so they can be tested without Redis.
const { Op } = require('sequelize');
const { UnrecoverableError } = require('bullmq');
const EmailReply = require('../models/EmailReply');
const ProcurementRequest = require('../models/procurementRequest');
const { scoreReplyWithAI } = require('../services/replyScoring');
const { AiError } = require('../ai/errors');
const logger = require('../utils/logger').child({ module: 'worker' });

// Scores the one reply named in the job. Safe to run more than once for the same reply.
async function processReplyJob(job) {
  const replyId = job.data?.reply_id;

  if (!replyId) {
    // Jobs queued before P0.3 carry only proc_id and cannot say which reply they mean.
    logger.warn({ jobId: job.id }, 'Job has no reply_id; skipped');
    return { skipped: 'no_reply_id' };
  }

  const reply = await EmailReply.findByPk(replyId);
  if (!reply) {
    logger.warn({ jobId: job.id, replyId }, 'Reply not found; skipped');
    return { skipped: 'reply_not_found' };
  }

  if (reply.ai_status === 'completed') {
    return { skipped: 'already_completed' };
  }

  const procurementRequest = await ProcurementRequest.findByPk(reply.procurement_request_id);
  if (!procurementRequest) {
    // Retrying cannot help: there is nothing to score the reply against.
    await reply.update({ ai_status: 'failed' });
    logger.warn({ jobId: job.id, replyId }, 'Reply has no procurement request; marked failed');
    return { skipped: 'procurement_request_not_found' };
  }

  await reply.update({ ai_status: 'processing' });

  try {
    return await scoreReplyWithAI(reply, procurementRequest.sections);
  } catch (err) {
    // The gateway has already retried temporary failures for a few seconds. If one still
    // failed, BullMQ tries the job again minutes later. A permanent failure (invalid output,
    // a rejected request) would fail the same way, so the job fails now, without more attempts.
    if (err instanceof AiError && !err.retryable) {
      throw new UnrecoverableError(`AI ${err.code}`);
    }
    throw err;
  }
}

// BullMQ emits `failed` after every failed attempt. Only the last one marks the reply
// as failed, so the UI shows a final state instead of "processing" forever.
async function handleFailedJob(job, err) {
  if (!job) return;

  // Only the last attempt marks the reply failed; an UnrecoverableError is always the last.
  const attempts = job.opts?.attempts ?? 1;
  if (job.attemptsMade < attempts && err?.name !== 'UnrecoverableError') return;

  const replyId = job.data?.reply_id;
  logger.error({ err, jobId: job.id, replyId, attempts: job.attemptsMade }, 'Job failed after its last attempt');
  if (!replyId) return;

  await EmailReply.update(
    { ai_status: 'failed' },
    { where: { id: replyId, ai_status: { [Op.ne]: 'completed' } } }
  );
}

module.exports = { processReplyJob, handleFailedJob };
