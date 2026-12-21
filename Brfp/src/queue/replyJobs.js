// Queueing vendor replies for scoring. One job per reply: the job id makes BullMQ ignore a
// second job for a reply that is already queued or running.
const { Op } = require('sequelize');
const emailQueue = require('./emailQueue');
const EmailReply = require('../models/EmailReply');

async function queueReplyAnalysis(reply) {
  await emailQueue.add(
    'email-replies',
    { reply_id: reply.id, proc_id: reply.procurement_request_id },
    {
      jobId: `reply-${reply.id}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    }
  );
}

// Replies still "pending" were saved but may never have been queued (for example, Redis was
// down at that moment). Queue them again; for those already queued the job id makes it a no-op.
async function requeuePendingReplies() {
  const pending = await EmailReply.findAll({
    where: { ai_status: 'pending', procurement_request_id: { [Op.ne]: null } },
    attributes: ['id', 'procurement_request_id'],
  });
  for (const reply of pending) await queueReplyAnalysis(reply);
  return pending.length;
}

module.exports = { queueReplyAnalysis, requeuePendingReplies };
