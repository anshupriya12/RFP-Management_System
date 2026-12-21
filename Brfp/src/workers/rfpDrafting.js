// Drafting job: asks the AI for a structured draft of an RFP, checks it in code and merges it
// into the RFP without overwriting what the buyer wrote. Runs in the worker process.
const { UnrecoverableError } = require('bullmq');
const { sequelize } = require('../config/db');
const ProcurementRequest = require('../models/procurementRequest');
const RfpRequirement = require('../models/RfpRequirement');
const { generate, AiError } = require('../ai/client');
const { draftRfp } = require('../ai/prompts');
const { finalizeDraft, mergeDraft, normalizeSections, isClosed } = require('../services/rfpContent');
const logger = require('../utils/logger').child({ module: 'rfp-drafting' });

const REQUIREMENT_FIELDS = ['position', 'category', 'description', 'is_mandatory', 'metric_key', 'comparator', 'target_value', 'unit', 'source'];

async function processDraftJob(job) {
  const rfpId = job.data?.rfp_id;
  const rfp = rfpId ? await ProcurementRequest.findByPk(rfpId) : null;
  if (!rfp) return { skipped: 'rfp_not_found' };
  if (!['pending', 'processing'].includes(rfp.ai_draft_status) || rfp.status !== 'draft') {
    return { skipped: 'not_pending' };
  }
  await rfp.update({ ai_draft_status: 'processing' });

  const requirements = (await RfpRequirement.findAll({ where: { rfp_id: rfp.id }, order: [['position', 'ASC']] })).map((r) =>
    Object.fromEntries(REQUIREMENT_FIELDS.map((f) => [f, r[f]]))
  );
  const questions = rfp.open_questions || [];
  const answers = questions.filter((q) => isClosed(q) && !q.dismissed).map((q) => ({ question: q.question, answer: q.answer }));
  const firstDraft = requirements.length === 0 && normalizeSections(rfp.sections).length === 0;

  const current = {
    title: rfp.title,
    currency: rfp.currency,
    budget_amount: rfp.budget_amount === null ? null : Number(rfp.budget_amount),
    submission_deadline: rfp.submission_deadline,
    sections: rfp.sections,
    requirements,
    open_questions: questions,
  };

  let result;
  try {
    result = await generate({
      prompt: draftRfp,
      input: {
        request: rfp.user_prompt,
        previous: firstDraft ? undefined : { ...current, sections: normalizeSections(rfp.sections), open_questions: undefined },
        answers,
      },
      entity: { type: 'procurement_request', id: rfp.id },
    });
  } catch (err) {
    // Asking again cannot fix invalid output or a rejected request: end the job now.
    if (err instanceof AiError && !err.retryable) throw new UnrecoverableError(`AI ${err.code}`);
    throw err;
  }

  const merged = mergeDraft(current, finalizeDraft(result.data), { firstDraft });

  await sequelize.transaction(async (transaction) => {
    await RfpRequirement.destroy({ where: { rfp_id: rfp.id }, transaction });
    await RfpRequirement.bulkCreate(merged.requirements.map((r) => ({ ...r, rfp_id: rfp.id })), { transaction });
    await rfp.update(
      {
        title: merged.title,
        currency: merged.currency,
        budget_amount: merged.budget_amount,
        submission_deadline: merged.submission_deadline,
        sections: merged.sections,
        open_questions: merged.open_questions,
        ai_draft_status: 'ready',
      },
      { transaction }
    );
  });

  logger.info(
    { rfpId: rfp.id, requirements: merged.requirements.length, openQuestions: merged.open_questions.filter((q) => !isClosed(q)).length },
    'RFP draft ready'
  );
  return { rfp_id: rfp.id };
}

// After the last attempt, or a permanent failure, the buyer sees "failed" and can try again.
async function handleFailedDraftJob(job, err) {
  if (!job) return;
  const lastAttempt = job.attemptsMade >= (job.opts?.attempts ?? 1);
  if (!lastAttempt && err?.name !== 'UnrecoverableError') return;
  logger.warn({ rfpId: job.data?.rfp_id, jobId: job.id, error: err?.message }, 'RFP draft failed');
  await ProcurementRequest.update(
    { ai_draft_status: 'failed' },
    { where: { id: job.data?.rfp_id, ai_draft_status: ['pending', 'processing'] } }
  );
}

module.exports = { processDraftJob, handleFailedDraftJob };
