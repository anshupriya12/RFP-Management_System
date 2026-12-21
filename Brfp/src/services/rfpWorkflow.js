// The RFP editing and approval workflow (P1.3). Controllers stay thin; the rules live here.
//
//   draft ──approve──▶ approved ──first invitation sent──▶ sent
//     ▲                   │
//     └──── any edit ─────┘   (approval is withdrawn and audited; refused while invitations
//                              are queued or sending, P1.4)
//
// While the AI is drafting (ai_draft_status pending/processing) the RFP cannot be edited, so a
// draft never overwrites a change made at the same time. After sending it cannot be edited at all.
const { sequelize } = require('../config/db');
const ProcurementRequest = require('../models/procurementRequest');
const RfpRequirement = require('../models/RfpRequirement');
const EvaluationCriterion = require('../models/EvaluationCriterion');
const AppError = require('../utils/AppError');
const { createRfp } = require('./rfpService');
const { audit } = require('./auditService');
const { DEFAULT_CRITERIA, normalizeSections, isClosed, CRITERIA_KEYS } = require('./rfpContent');
const { queueDraft } = require('../queue/draftQueue');
const { sendingInProgress } = require('./invitationService');

const EDITABLE = ['draft', 'approved'];
const REQUIREMENT_FIELDS = ['category', 'description', 'is_mandatory', 'metric_key', 'comparator', 'target_value', 'unit'];

async function findRfp(id, options = {}) {
  const rfp = await ProcurementRequest.findByPk(id, options);
  if (!rfp) throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  return rfp;
}

// The whole RFP as the editor and the email see it.
async function loadRfp(id) {
  const rfp = await findRfp(id);
  const [requirements, criteria] = await Promise.all([
    RfpRequirement.findAll({ where: { rfp_id: id }, order: [['position', 'ASC']] }),
    EvaluationCriterion.findAll({ where: { rfp_id: id } }),
  ]);
  const order = (key) => CRITERIA_KEYS.indexOf(key);
  return {
    id: rfp.id,
    reference: rfp.reference,
    title: rfp.title,
    status: rfp.status,
    ai_draft_status: rfp.ai_draft_status,
    user_prompt: rfp.user_prompt,
    currency: rfp.currency,
    budget_amount: rfp.budget_amount === null ? null : Number(rfp.budget_amount),
    submission_deadline: rfp.submission_deadline,
    sections: normalizeSections(rfp.sections),
    requirements: requirements.map((r) => ({
      id: r.id,
      position: r.position,
      source: r.source,
      ...Object.fromEntries(REQUIREMENT_FIELDS.map((f) => [f, r[f]])),
    })),
    criteria: criteria
      .map((c) => ({ key: c.key, weight: Number(c.weight), method: c.method }))
      .sort((a, b) => order(a.key) - order(b.key)),
    open_questions: rfp.open_questions || [],
    created_by: rfp.created_by,
    approved_by: rfp.approved_by,
    approved_at: rfp.approved_at,
    createdAt: rfp.createdAt,
    updatedAt: rfp.updatedAt,
  };
}

// Why the RFP cannot be approved yet; empty when it can. Shown to the buyer as they are.
function approvalProblems(rfp) {
  const problems = [];
  if (rfp.ai_draft_status !== 'ready') problems.push('The AI draft is not ready.');
  if (!rfp.title?.trim()) problems.push('The RFP needs a title.');
  if (!rfp.requirements.length) problems.push('Add at least one requirement.');
  const incomplete = rfp.requirements.filter((r) => r.comparator && (r.target_value === null || r.target_value === ''));
  if (incomplete.length) problems.push(`${incomplete.length} requirement(s) have no target value.`);
  const total = rfp.criteria.reduce((sum, c) => sum + c.weight, 0);
  if (Math.abs(total - 100) > 0.001) problems.push(`The criteria weights add up to ${total}, not 100.`);
  const open = rfp.open_questions.filter((q) => !isClosed(q)).length;
  if (open) problems.push(`${open} question(s) are not answered or dismissed.`);
  if (!rfp.submission_deadline) problems.push('Set a submission deadline.');
  return problems;
}

async function startDraft({ request, user }) {
  const rfp = await createRfp({
    userPrompt: request,
    sections: [],
    createdBy: user.id,
    aiDraftStatus: 'pending',
    criteria: DEFAULT_CRITERIA.map((c) => ({ ...c, params: {} })),
  });
  await queueDraftOrFail(rfp);
  return rfp;
}

// If Redis is down the job cannot be queued: show "failed" so the buyer can try again.
async function queueDraftOrFail(rfp) {
  try {
    await queueDraft(rfp.id);
  } catch (err) {
    await rfp.update({ ai_draft_status: 'failed' });
    throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Drafting could not be started. Please try again.', { cause: err });
  }
}

function assertEditable(rfp) {
  if (!EDITABLE.includes(rfp.status)) {
    throw new AppError(409, 'RFP_LOCKED', 'This RFP has been sent and can no longer be edited');
  }
  if (['pending', 'processing'].includes(rfp.ai_draft_status)) {
    throw new AppError(409, 'DRAFT_IN_PROGRESS', 'The AI is still drafting this RFP. Please wait.');
  }
}

// Runs an edit; an approved RFP goes back to draft in the same transaction, and that is audited.
async function edit(id, user, change) {
  return sequelize.transaction(async (transaction) => {
    const rfp = await findRfp(id, { transaction, lock: transaction.LOCK.UPDATE });
    assertEditable(rfp);
    // Emails being sent show the approved text: it must not change under them (P1.4).
    if (await sendingInProgress(rfp.id, { transaction })) {
      throw new AppError(409, 'SENDING_IN_PROGRESS', 'This RFP is being sent to vendors. Wait until sending finishes.');
    }
    await change(rfp, transaction);
    if (rfp.status === 'approved') {
      await rfp.update({ status: 'draft', approved_by: null, approved_at: null }, { transaction });
      await audit(
        { actor: user, action: 'rfp.approval_withdrawn', entity: { type: 'procurement_request', id: rfp.id }, reason: 'Edited after approval' },
        { transaction }
      );
    }
  });
}

async function updateRfp(id, user, body) {
  await edit(id, user, async (rfp, transaction) => {
    const changes = {};
    for (const field of ['title', 'currency', 'budget_amount', 'submission_deadline']) {
      if (body[field] !== undefined) changes[field] = body[field];
    }
    if (body.sections) {
      // A section whose text the buyer changed becomes theirs: a later AI draft keeps it.
      const before = new Map(normalizeSections(rfp.sections).map((s) => [s.key, s]));
      changes.sections = body.sections.map((s) => {
        const old = before.get(s.key);
        const content = s.content?.trim() ? s.content : null;
        const same = old && old.content === content && old.title === s.title;
        return { key: s.key, title: s.title, content, source: same ? old.source : 'user' };
      });
    }
    await rfp.update(changes, { transaction });
  });
}

async function replaceRequirements(id, user, requirements) {
  await edit(id, user, async (rfp, transaction) => {
    const old = new Map((await RfpRequirement.findAll({ where: { rfp_id: id }, transaction })).map((r) => [r.id, r]));
    const rows = requirements.map((r, i) => {
      const values = Object.fromEntries(REQUIREMENT_FIELDS.map((f) => [f, r[f] ?? (f === 'is_mandatory' ? false : null)]));
      const prev = r.id && old.get(r.id);
      // Unchanged rows keep their source; changed or new rows are the buyer's.
      const same = prev && REQUIREMENT_FIELDS.every((f) => JSON.stringify(prev[f] ?? null) === JSON.stringify(values[f]));
      return { ...values, rfp_id: id, position: i + 1, source: same ? prev.source : 'user' };
    });
    await RfpRequirement.destroy({ where: { rfp_id: id }, transaction });
    await RfpRequirement.bulkCreate(rows, { transaction });
  });
}

async function setCriteria(id, user, criteria) {
  await edit(id, user, async (rfp, transaction) => {
    for (const { key, weight } of criteria) {
      const method = DEFAULT_CRITERIA.find((c) => c.key === key).method;
      const [row, created] = await EvaluationCriterion.findOrCreate({
        where: { rfp_id: id, key },
        defaults: { rfp_id: id, key, weight, method, params: {} },
        transaction,
      });
      if (!created) await row.update({ weight }, { transaction });
    }
  });
}

// Saves answers (or dismissals) and, unless told not to, asks the AI to draft again with them.
async function answerQuestions(id, user, { answers, redraft }) {
  let rfp;
  await edit(id, user, async (record, transaction) => {
    rfp = record;
    const questions = [...(record.open_questions || [])];
    for (const a of answers) {
      const i = questions.findIndex((q) => q.id === a.id);
      if (i === -1) throw new AppError(400, 'VALIDATION_ERROR', `Unknown question ${a.id}`, { errors: [{ field: 'answers', message: `Unknown question ${a.id}` }] });
      questions[i] = a.dismissed ? { ...questions[i], dismissed: true } : { ...questions[i], answer: a.answer, dismissed: false };
    }
    await record.update({ open_questions: questions, ...(redraft ? { ai_draft_status: 'pending' } : {}) }, { transaction });
  });
  if (redraft) await queueDraftOrFail(rfp);
}

async function redraft(id, user) {
  let rfp;
  await edit(id, user, async (record, transaction) => {
    rfp = record;
    await record.update({ ai_draft_status: 'pending' }, { transaction });
  });
  await queueDraftOrFail(rfp);
}

async function approve(id, user) {
  const current = await loadRfp(id);
  if (current.status !== 'draft') throw new AppError(409, 'INVALID_STATUS', `This RFP is ${current.status}, not a draft`);
  const problems = approvalProblems(current);
  if (problems.length) {
    throw new AppError(409, 'NOT_READY', 'The RFP is not ready to be approved', {
      errors: problems.map((message) => ({ field: 'rfp', message })),
    });
  }
  await sequelize.transaction(async (transaction) => {
    // Only a draft unchanged since it was checked is approved (status and updatedAt in WHERE).
    const [count] = await ProcurementRequest.update(
      { status: 'approved', approved_by: user.id, approved_at: new Date() },
      { where: { id, status: 'draft', updatedAt: current.updatedAt }, transaction }
    );
    if (!count) throw new AppError(409, 'CONFLICT', 'The RFP changed while it was being approved. Please review it again.');
    await audit(
      {
        actor: user,
        action: 'rfp.approve',
        entity: { type: 'procurement_request', id },
        after: { requirements: current.requirements.length, criteria: current.criteria.map(({ key, weight }) => ({ key, weight })) },
      },
      { transaction }
    );
  });
}

async function listRfps() {
  const rows = await ProcurementRequest.findAll({
    attributes: ['id', 'reference', 'title', 'status', 'ai_draft_status', 'submission_deadline', 'createdAt'],
    order: [['id', 'DESC']],
  });
  return rows.map((r) => r.get({ plain: true }));
}

module.exports = {
  loadRfp,
  listRfps,
  approvalProblems,
  startDraft,
  updateRfp,
  replaceRequirements,
  setCriteria,
  answerQuestions,
  redraft,
  approve,
};
