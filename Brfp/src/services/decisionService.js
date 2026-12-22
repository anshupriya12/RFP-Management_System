// The decision about an RFP (P1.10). The system recommends (P1.9); a person awards, overrides,
// rejects all proposals or asks for a rebid. One decision per RFP, final, saved together with
// the RFP's new status and its audit entry.
const { sequelize } = require('../config/db');
const {
  ProcurementRequest,
  Proposal,
  Vendor,
  Evaluation,
  EvaluationResult,
  Decision,
  User,
} = require('../models/index');
const { audit } = require('./auditService');
const { DECIDED } = require('./decidedRfp');
const { currentInputsHash } = require('./evaluationService');
const { sendingInProgress } = require('./invitationService');
const AppError = require('../utils/AppError');

const DECIDABLE = ['sent', 'closed'];
const REASON_MIN = 20;
const STATUS_AFTER = { award: 'awarded', reject_all: 'cancelled', rebid: 'cancelled' };

async function findRfp(rfpId, options = {}) {
  const rfp = await ProcurementRequest.findByPk(rfpId, {
    attributes: ['id', 'status', 'currency'],
    ...options,
  });
  if (!rfp) throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  return rfp;
}

const latestEvaluation = (rfpId, transaction) =>
  Evaluation.findOne({
    where: { rfp_id: rfpId },
    order: [['id', 'DESC']],
    include: [
      {
        model: EvaluationResult,
        as: 'results',
        include: [
          {
            model: Proposal,
            as: 'proposal',
            attributes: ['id'],
            include: [{ model: Vendor, as: 'vendor', attributes: ['id', 'vendor_name'] }],
          },
        ],
      },
    ],
    transaction,
  });

const vendorView = (vendor) => (vendor ? { id: vendor.id, name: vendor.vendor_name } : null);

// The proposals that may be awarded, best first, and for each why a reason must be given.
// Joint first places are all recommended, so choosing any of them is not an override.
function awardOptions(evaluation) {
  const ranked = evaluation.results
    .filter((r) => r.status === 'ranked')
    .sort((a, b) => a.rank - b.rank || a.proposal_id - b.proposal_id);
  const tie = ranked.filter((r) => r.rank === 1).length > 1;
  return ranked.map((r) => {
    const isOverride = r.rank !== 1;
    const why = [];
    if (isOverride) why.push('This is not the recommended proposal');
    if (tie && !isOverride) why.push('The top proposals are tied');
    if (r.reasons.length) why.push('A mandatory requirement has to be checked by hand');
    return {
      proposal_id: r.proposal_id,
      vendor: vendorView(r.proposal?.vendor),
      rank: r.rank,
      total: Number(r.total),
      is_override: isOverride,
      reason_required: why.length > 0,
      reason_required_because: why,
    };
  });
}

function requireReason(reason, message) {
  if (!reason || reason.length < REASON_MIN) {
    throw new AppError(400, 'REASON_REQUIRED', message, {
      errors: [{ field: 'reason', message: `Give a reason of at least ${REASON_MIN} characters` }],
    });
  }
}

// POST /rfps/:id/decision. body: { outcome: 'award', evaluation_id, proposal_id, reason? } or
// { outcome: 'reject_all' | 'rebid', reason }.
async function decide(rfpId, user, body) {
  await sequelize.transaction(async (transaction) => {
    // Locked like an evaluation run, a send and (shared) a review: none of them can change
    // what is being decided on until this is saved.
    const rfp = await findRfp(rfpId, { transaction, lock: transaction.LOCK.UPDATE });
    if (DECIDED.includes(rfp.status)) {
      throw new AppError(409, 'ALREADY_DECIDED', 'A decision about this RFP has already been made');
    }
    if (!DECIDABLE.includes(rfp.status)) {
      throw new AppError(409, 'RFP_NOT_SENT', 'Only an RFP that has been sent can be decided');
    }
    if (await sendingInProgress(rfp.id, { transaction })) {
      throw new AppError(
        409,
        'SENDING_IN_PROGRESS',
        'This RFP is being sent to vendors. Wait until sending finishes.'
      );
    }

    const evaluation = await latestEvaluation(rfp.id, transaction);
    const isCurrent =
      Boolean(evaluation) && evaluation.inputs_hash === (await currentInputsHash(rfp, transaction));
    const reason = body.reason || null;
    let selected = null;

    if (body.outcome === 'award') {
      if (evaluation?.id !== body.evaluation_id) {
        throw new AppError(
          409,
          'EVALUATION_CHANGED',
          'This is not the latest evaluation of the RFP; reload the page'
        );
      }
      if (!isCurrent) {
        throw new AppError(
          409,
          'EVALUATION_STALE',
          'Something changed since this evaluation; run it again before awarding'
        );
      }
      selected = awardOptions(evaluation).find((o) => o.proposal_id === body.proposal_id);
      if (!selected) {
        throw new AppError(
          409,
          'NOT_AWARDABLE',
          'Only a proposal ranked in the latest evaluation can be awarded'
        );
      }
      if (selected.reason_required) {
        requireReason(
          reason,
          `A reason is needed: ${selected.reason_required_because.join('; ').toLowerCase()}`
        );
      }
    } else {
      requireReason(reason, 'A reason is needed to close an RFP without an award');
    }

    // Closing without an award may happen with no evaluation, or one that is out of date; the
    // decision is then not said to be based on it.
    const basis = isCurrent ? evaluation : null;
    const status = STATUS_AFTER[body.outcome];
    const decision = await Decision.create(
      {
        rfp_id: rfp.id,
        evaluation_id: basis?.id ?? null,
        recommended_proposal_id: basis?.recommended_proposal_id ?? null,
        selected_proposal_id: selected?.proposal_id ?? null,
        outcome: body.outcome,
        is_override: selected?.is_override ?? false,
        reason,
        decided_by: user.id,
      },
      { transaction }
    );
    const before = { status: rfp.status };
    await rfp.update({ status }, { transaction });
    await audit(
      {
        actor: user,
        action: 'rfp.decision',
        entity: { type: 'procurement_request', id: rfp.id },
        before,
        after: {
          status,
          decision_id: decision.id,
          outcome: decision.outcome,
          evaluation_id: decision.evaluation_id,
          recommended_proposal_id: decision.recommended_proposal_id,
          selected_proposal_id: decision.selected_proposal_id,
          is_override: decision.is_override,
        },
        reason,
      },
      { transaction }
    );
  });
  return getDecision(rfpId);
}

// GET /rfps/:id/decision: the decision made, or what can be decided now.
async function getDecision(rfpId) {
  const rfp = await findRfp(rfpId);
  const proposal = (as) => ({
    model: Proposal,
    as,
    attributes: ['id'],
    include: [{ model: Vendor, as: 'vendor', attributes: ['id', 'vendor_name'] }],
  });
  const d = await Decision.findOne({
    where: { rfp_id: rfp.id },
    include: [
      { model: User, as: 'decider', attributes: ['id', 'name'] },
      proposal('selected'),
      proposal('recommended'),
    ],
  });
  const view = (p) => (p ? { proposal_id: p.id, vendor: vendorView(p.vendor) } : null);
  const evaluation = d ? null : await latestEvaluation(rfp.id);
  const awardable =
    evaluation && DECIDABLE.includes(rfp.status)
      ? evaluation.inputs_hash === (await currentInputsHash(rfp))
      : false;
  return {
    rfp: { id: rfp.id, status: rfp.status },
    decision: d && {
      id: d.id,
      outcome: d.outcome,
      evaluation_id: d.evaluation_id,
      selected: view(d.selected),
      recommended: view(d.recommended),
      is_override: d.is_override,
      reason: d.reason,
      decided_by: { id: d.decider.id, name: d.decider.name },
      decided_at: d.createdAt,
    },
    can_decide: !d && DECIDABLE.includes(rfp.status),
    // Awards need a current evaluation; without one only "reject all" and "rebid" are possible.
    evaluation_id: awardable ? evaluation.id : null,
    options: awardable ? awardOptions(evaluation) : [],
  };
}

module.exports = { decide, getDecision, REASON_MIN };
