// Scores one vendor reply with the stopgap LLM score (scoreReply@v1) and stores the result.
// Replaced by deterministic evaluation in P1.9.
const EmailReply = require('../models/EmailReply');
const { generate } = require('../ai/client');
const { scoreReply } = require('../ai/prompts');

async function scoreReplyWithAI(reply, rfpSections) {
  const { data } = await generate({
    prompt: scoreReply,
    input: { rfp: rfpSections, reply: reply.body },
    entity: { type: 'email_reply', id: reply.id },
  });

  await EmailReply.update(
    { ai_score: data.score, ai_reason: data.reason, ai_status: 'completed' },
    { where: { id: reply.id } }
  );
  return data;
}

module.exports = { scoreReplyWithAI };
