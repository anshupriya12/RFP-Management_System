// Running and reading evaluations of an RFP (P1.9). The scoring itself is the pure engine in
// src/evaluation/; this file loads what it needs, stores the result with a snapshot, and says
// whether the latest evaluation is out of date.
//
// Only proposals whose review is complete ('verified', P1.8) are evaluated; the others are
// stored as 'excluded' with the reason, so nobody is silently left out.
const crypto = require('crypto');
const { sequelize } = require('../config/db');
const {
  ProcurementRequest,
  EvaluationCriterion,
  RfpRequirement,
  Proposal,
  Vendor,
  ProposalExtraction,
  ExtractedField,
  Evaluation,
  EvaluationResult,
  EvaluationScore,
  User,
} = require('../models/index');
const { evaluate, ENGINE_VERSION } = require('../evaluation/engine');
const { audit } = require('./auditService');
const { DECIDED } = require('./decidedRfp');
const { canonical } = require('../utils/canonicalJson');
const AppError = require('../utils/AppError');

const EVALUABLE = ['sent', 'closed'];
const FIELD_ATTRIBUTES = [
  'id',
  'field_key',
  'requirement_id',
  'value',
  'unit',
  'verification',
  'evidence_quote',
  'evidence_locator',
];

async function findRfp(rfpId, options = {}) {
  const rfp = await ProcurementRequest.findByPk(rfpId, {
    attributes: ['id', 'status', 'currency'],
    ...options,
  });
  if (!rfp) throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  return rfp;
}

// Everything the engine needs, plus the proposals left out and the hash of it all.
async function loadInput(rfp, transaction) {
  const criteria = await EvaluationCriterion.findAll({
    where: { rfp_id: rfp.id },
    order: [['id', 'ASC']],
    transaction,
  });
  const requirements = await RfpRequirement.findAll({
    where: { rfp_id: rfp.id },
    attributes: [
      'id',
      'category',
      'description',
      'is_mandatory',
      'comparator',
      'target_value',
      'unit',
    ],
    order: [
      ['position', 'ASC'],
      ['id', 'ASC'],
    ],
    transaction,
  });
  const proposals = await Proposal.findAll({
    where: { rfp_id: rfp.id },
    attributes: ['id', 'status'],
    include: [{ model: Vendor, as: 'vendor', attributes: ['id', 'vendor_name'] }],
    order: [['id', 'ASC']],
    transaction,
  });

  const included = [];
  const excluded = [];
  for (const p of proposals) {
    const vendor = p.vendor ? { id: p.vendor.id, name: p.vendor.vendor_name } : null;
    const run =
      p.status === 'verified'
        ? await ProposalExtraction.findOne({
            where: { proposal_id: p.id, status: 'succeeded' },
            order: [['id', 'DESC']],
            attributes: ['id'],
            transaction,
          })
        : null;
    if (!run) {
      excluded.push({
        proposal_id: p.id,
        vendor,
        reasons: [
          {
            text:
              p.status === 'verified'
                ? 'No extracted values'
                : `Review not complete (status: ${p.status.replace('_', ' ')})`,
          },
        ],
      });
      continue;
    }
    const fields = await ExtractedField.findAll({
      where: { extraction_id: run.id },
      attributes: FIELD_ATTRIBUTES,
      order: [['id', 'ASC']],
      transaction,
    });
    included.push({ id: p.id, vendor, fields: fields.map((f) => f.get({ plain: true })) });
  }

  const input = {
    rfp: { currency: rfp.currency ?? null },
    criteria: criteria.map((c) => ({
      key: c.key,
      weight: Number(c.weight),
      params: c.params ?? {},
    })),
    requirements: requirements.map((r) => r.get({ plain: true })),
    proposals: included,
  };
  const inputs_hash = crypto
    .createHash('sha256')
    .update(
      canonical({
        engine: ENGINE_VERSION,
        ...input,
        proposals: included.map((p) => ({ id: p.id, fields: p.fields })),
        excluded: excluded.map((e) => e.proposal_id),
      })
    )
    .digest('hex');
  return { input, excluded, inputs_hash };
}

// The hash of what an evaluation of this RFP would use now: an evaluation with another hash is
// out of date.
const currentInputsHash = async (rfp, transaction) =>
  (await loadInput(rfp, transaction)).inputs_hash;

// POST /rfps/:id/evaluations
async function runEvaluation(rfpId, user) {
  const evaluationId = await sequelize.transaction(async (transaction) => {
    // One run at a time per RFP.
    const rfp = await findRfp(rfpId, { transaction, lock: transaction.LOCK.UPDATE });
    if (DECIDED.includes(rfp.status)) {
      throw new AppError(409, 'RFP_DECIDED', 'A decision about this RFP has already been made');
    }
    if (!EVALUABLE.includes(rfp.status)) {
      throw new AppError(409, 'RFP_NOT_SENT', 'Only an RFP that has been sent can be evaluated');
    }
    const { input, excluded, inputs_hash } = await loadInput(rfp, transaction);
    const total = input.criteria.reduce((sum, c) => sum + c.weight, 0);
    if (!input.criteria.length || Math.abs(total - 100) > 0.001) {
      throw new AppError(
        409,
        'CRITERIA_INVALID',
        `The criteria weights add up to ${total}, not 100`
      );
    }
    if (!input.proposals.length) {
      throw new AppError(
        409,
        'NOTHING_TO_EVALUATE',
        'No proposal has a completed review yet: review the extracted values first'
      );
    }

    const out = evaluate(input);
    const evaluation = await Evaluation.create(
      {
        rfp_id: rfp.id,
        engine_version: out.engine_version,
        config: {
          criteria: input.criteria,
          requirements: input.requirements,
          context: out.context,
          recommendation: out.recommendation,
        },
        inputs_hash,
        recommended_proposal_id: out.recommendation?.proposal_id ?? null,
        created_by: user.id,
      },
      { transaction }
    );
    for (const r of [...out.results, ...excluded.map((e) => ({ ...e, status: 'excluded' }))]) {
      const result = await EvaluationResult.create(
        {
          evaluation_id: evaluation.id,
          proposal_id: r.proposal_id,
          status: r.status,
          rank: r.rank ?? null,
          total: r.total ?? null,
          reasons: r.reasons ?? [],
          requirements: r.requirements ?? [],
          inputs: r.inputs ?? [],
        },
        { transaction }
      );
      if (r.scores?.length) {
        await EvaluationScore.bulkCreate(
          r.scores.map((s) => ({ ...s, result_id: result.id })),
          { transaction }
        );
      }
    }
    const count = (status) => out.results.filter((r) => r.status === status).length;
    await audit(
      {
        actor: user,
        action: 'evaluation.run',
        entity: { type: 'evaluation', id: evaluation.id },
        after: {
          rfp_id: rfp.id,
          ranked: count('ranked'),
          disqualified: count('disqualified'),
          excluded: excluded.length,
          recommended_proposal_id: evaluation.recommended_proposal_id,
        },
      },
      { transaction }
    );
    return evaluation.id;
  });
  return getEvaluations(rfpId, { evaluationId });
}

const num = (v) => (v === null || v === undefined ? null : Number(v));

function evaluationView(e) {
  const order = { ranked: 0, disqualified: 1, excluded: 2 };
  return {
    id: e.id,
    created_at: e.createdAt,
    created_by: e.creator ? { id: e.creator.id, name: e.creator.name } : null,
    engine_version: e.engine_version,
    context: e.config.context,
    criteria: e.config.criteria,
    recommendation: e.config.recommendation ?? null,
    results: e.results
      .map((r) => ({
        proposal_id: r.proposal_id,
        vendor: r.proposal?.vendor
          ? { id: r.proposal.vendor.id, name: r.proposal.vendor.vendor_name }
          : null,
        status: r.status,
        rank: r.rank,
        total: num(r.total),
        reasons: r.reasons,
        requirements: r.requirements,
        inputs: r.inputs,
        scores: (r.scores ?? [])
          .map((s) => ({
            criterion_key: s.criterion_key,
            weight: num(s.weight),
            score: num(s.score),
            weighted: num(s.weighted),
            explanation: s.explanation,
            flags: s.flags,
          }))
          .sort(
            (a, b) =>
              e.config.criteria.findIndex((c) => c.key === a.criterion_key) -
              e.config.criteria.findIndex((c) => c.key === b.criterion_key)
          ),
      }))
      .sort(
        (a, b) =>
          order[a.status] - order[b.status] ||
          (a.rank ?? 0) - (b.rank ?? 0) ||
          a.proposal_id - b.proposal_id
      ),
  };
}

// GET /rfps/:id/evaluations: the latest evaluation in full, earlier ones as a list, and
// whether the latest is out of date (a weight, a requirement, a reviewed value or the set of
// reviewed proposals changed since).
async function getEvaluations(rfpId, { evaluationId } = {}) {
  const rfp = await findRfp(rfpId);
  const runs = await Evaluation.findAll({
    where: { rfp_id: rfp.id },
    attributes: ['id', 'createdAt', 'created_by', 'recommended_proposal_id', 'inputs_hash'],
    include: [{ model: User, as: 'creator', attributes: ['id', 'name'] }],
    order: [['id', 'DESC']],
  });
  const latestId = evaluationId ?? runs[0]?.id;
  const latest = latestId
    ? await Evaluation.findByPk(latestId, {
        include: [
          { model: User, as: 'creator', attributes: ['id', 'name'] },
          {
            model: EvaluationResult,
            as: 'results',
            include: [
              { model: EvaluationScore, as: 'scores' },
              {
                model: Proposal,
                as: 'proposal',
                attributes: ['id'],
                include: [{ model: Vendor, as: 'vendor', attributes: ['id', 'vendor_name'] }],
              },
            ],
          },
        ],
      })
    : null;
  const { input, inputs_hash } = await loadInput(rfp);
  return {
    rfp: { id: rfp.id, status: rfp.status, currency: rfp.currency ?? null },
    reviewed_proposals: input.proposals.length,
    current: latest ? evaluationView(latest) : null,
    stale: latest ? latest.inputs_hash !== inputs_hash : false,
    runs: runs.map((r) => ({
      id: r.id,
      created_at: r.createdAt,
      created_by: r.creator ? { id: r.creator.id, name: r.creator.name } : null,
      recommended_proposal_id: r.recommended_proposal_id,
    })),
  };
}

// Weights must cover exactly the RFP's criteria and add up to 100, as the stored ones do.
function checkWeights(criteria, weights) {
  const keys = criteria.map((c) => c.key);
  const given = Object.keys(weights);
  const errors = [
    ...keys
      .filter((k) => !given.includes(k))
      .map((k) => ({ field: `weights.${k}`, message: 'Weight is required' })),
    ...given
      .filter((k) => !keys.includes(k))
      .map((k) => ({ field: `weights.${k}`, message: 'Not a criterion of this RFP' })),
  ];
  if (errors.length)
    throw new AppError(400, 'VALIDATION_ERROR', "The weights do not match the RFP's criteria", {
      errors,
    });
  const total = keys.reduce((sum, k) => sum + weights[k], 0);
  if (Math.abs(total - 100) > 0.001)
    throw new AppError(400, 'VALIDATION_ERROR', `The weights add up to ${total}, not 100`, {
      errors: [{ field: 'weights', message: `The weights add up to ${total}, not 100` }],
    });
}

const brief = (r) => ({ status: r.status, rank: r.rank ?? null, total: r.total ?? null });

// POST /rfps/:id/evaluations/what-if (P2.6): the ranking the RFP's current reviewed values would
// get with other weights, next to the ranking with its own weights. Both are calculated now, by
// the same engine, from the same values, so the only difference is the weights. Nothing is
// stored or audited: it changes no recommendation and no decision.
async function whatIf(rfpId, weights) {
  const rfp = await findRfp(rfpId);
  if (!EVALUABLE.includes(rfp.status) && !DECIDED.includes(rfp.status)) {
    throw new AppError(409, 'RFP_NOT_SENT', 'Only an RFP that has been sent can be evaluated');
  }
  const { input, excluded } = await loadInput(rfp);
  if (!input.criteria.length) {
    throw new AppError(409, 'CRITERIA_INVALID', 'This RFP has no evaluation criteria');
  }
  checkWeights(input.criteria, weights);
  if (!input.proposals.length) {
    throw new AppError(
      409,
      'NOTHING_TO_EVALUATE',
      'No proposal has a completed review yet: review the extracted values first'
    );
  }

  const now = evaluate(input);
  const alt = evaluate({
    ...input,
    criteria: input.criteria.map((c) => ({ ...c, weight: weights[c.key] })),
  });
  const before = new Map(now.results.map((r) => [r.proposal_id, r]));
  return {
    rfp: { id: rfp.id, status: rfp.status },
    engine_version: alt.engine_version,
    criteria: input.criteria.map((c) => ({
      key: c.key,
      weight: c.weight,
      what_if_weight: weights[c.key],
    })),
    recommendation: now.recommendation,
    what_if_recommendation: alt.recommendation,
    // In the what-if order: ranked first, then disqualified (the weights never change that).
    results: alt.results.map((r) => ({
      proposal_id: r.proposal_id,
      vendor: r.vendor ?? null,
      now: brief(before.get(r.proposal_id)),
      what_if: brief(r),
      scores: r.scores.map((s) => ({
        criterion_key: s.criterion_key,
        score: s.score,
        weighted: s.weighted,
      })),
    })),
    excluded: excluded.map((e) => ({
      proposal_id: e.proposal_id,
      vendor: e.vendor,
      reasons: e.reasons,
    })),
  };
}

module.exports = { runEvaluation, getEvaluations, currentInputsHash, whatIf };
