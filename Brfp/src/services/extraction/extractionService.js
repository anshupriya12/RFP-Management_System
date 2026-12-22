// When a proposal is extracted (P1.7), and what the client sees of the result.
//
// A proposal is extracted once all its documents have been read (none pending): the last
// document job, the worker at start-up, or a buyer (POST /proposals/:id/extract) asks for it.
// The status change received → processing is one conditional UPDATE, so of two documents
// finishing at the same moment only one queues the job.
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../../config/db');
const {
  Proposal,
  ProposalExtraction,
  ExtractedField,
  Document,
  RfpRequirement,
  User,
} = require('../../models/index');
const { queueExtraction } = require('../../queue/extractionQueue');
const { summarize } = require('./verify');
const { assertUndecided } = require('../decidedRfp');
const AppError = require('../../utils/AppError');

// Moves the proposal to 'processing' if it is ready, and queues its job. Returns true if queued.
async function requestExtraction(proposalId) {
  const rows = await sequelize.query(
    `UPDATE proposals SET status = 'processing', "updatedAt" = now()
      WHERE id = :proposalId AND status <> 'processing'
        AND EXISTS (SELECT 1 FROM documents d WHERE d.proposal_id = proposals.id AND d.status = 'stored')
        AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.proposal_id = proposals.id AND d.text_status = 'pending')
      RETURNING id`,
    { replacements: { proposalId }, type: QueryTypes.SELECT }
  );
  if (!rows.length) return false;
  await queueExtraction(proposalId);
  return true;
}

// At worker start-up: proposals left 'processing' (their job was lost) are queued again, and
// 'received' proposals (something new arrived) whose documents are all read are requested:
// those received before P1.7, or whose queueing failed.
async function requeueExtractions() {
  const processing = await Proposal.findAll({
    where: { status: 'processing' },
    attributes: ['id'],
    order: [['id', 'ASC']],
  });
  for (const p of processing) await queueExtraction(p.id);
  const received = await Proposal.findAll({
    where: { status: 'received' },
    attributes: ['id'],
    order: [['id', 'ASC']],
  });
  let requested = 0;
  for (const p of received) if (await requestExtraction(p.id)) requested += 1;
  return processing.length + requested;
}

// POST /proposals/:id/extract. 409 while documents are still being read.
async function extractAgain(proposalId) {
  const proposal = await Proposal.findByPk(proposalId, { attributes: ['id', 'status', 'rfp_id'] });
  if (!proposal) throw new AppError(404, 'NOT_FOUND', 'Proposal not found');
  await assertUndecided(proposal.rfp_id);
  if (proposal.status === 'processing') return { status: 'processing' };
  const pending = await Document.count({
    where: { proposal_id: proposalId, text_status: 'pending' },
  });
  if (pending)
    throw new AppError(
      409,
      'DOCUMENTS_PENDING',
      'The documents of this proposal are still being read'
    );
  if (!(await requestExtraction(proposalId))) {
    throw new AppError(409, 'NOTHING_TO_EXTRACT', 'This proposal has no stored documents to read');
  }
  return { status: 'processing' };
}

function fieldView(f) {
  return {
    id: f.id,
    field_key: f.field_key,
    item_index: f.item_index,
    requirement: f.requirement
      ? {
          id: f.requirement.id,
          description: f.requirement.description,
          is_mandatory: f.requirement.is_mandatory,
        }
      : null,
    value: f.value,
    unit: f.unit,
    verification: f.verification,
    verification_note: f.verification_note,
    // What the AI and code produced, once a person changed the field (P1.8).
    ai: f.ai_verification
      ? { value: f.ai_value, unit: f.ai_unit, verification: f.ai_verification }
      : null,
    review: f.reviewed_at
      ? {
          by: f.reviewer ? { id: f.reviewer.id, name: f.reviewer.name } : null,
          at: f.reviewed_at,
          note: f.review_note,
        }
      : null,
    updated_at: f.updatedAt, // sent back with a review, to detect a concurrent change
    evidence: f.evidence_quote
      ? {
          document_id: f.evidence_document_id,
          filename: f.evidenceDocument?.filename ?? null,
          source: f.evidenceDocument?.source ?? null,
          locator: f.evidence_locator,
          quote: f.evidence_quote,
        }
      : null,
  };
}

const runView = (run) => ({
  id: run.id,
  status: run.status,
  error_code: run.error_code,
  prompt_version: `${run.prompt_id}@${run.prompt_version}`,
  model: run.model,
  page_count: run.page_count,
  created_at: run.createdAt,
});

// GET /proposals/:id/extraction: the current run (latest succeeded) with its fields, and every
// run as a short list (newest first).
async function getExtraction(proposalId) {
  const proposal = await Proposal.findByPk(proposalId, { attributes: ['id', 'rfp_id', 'status'] });
  if (!proposal) throw new AppError(404, 'NOT_FOUND', 'Proposal not found');
  const runs = await ProposalExtraction.findAll({
    where: { proposal_id: proposalId },
    order: [['id', 'DESC']],
  });
  const current = runs.find((r) => r.status === 'succeeded') ?? null;
  const fields = current
    ? await ExtractedField.findAll({
        where: { extraction_id: current.id },
        include: [
          { model: Document, as: 'evidenceDocument', attributes: ['id', 'filename', 'source'] },
          {
            model: RfpRequirement,
            as: 'requirement',
            attributes: ['id', 'description', 'is_mandatory'],
          },
          { model: User, as: 'reviewer', attributes: ['id', 'name'] },
        ],
        order: [['id', 'ASC']],
      })
    : [];
  return {
    proposal: { id: proposal.id, rfp_id: proposal.rfp_id, status: proposal.status },
    current: current
      ? { ...runView(current), summary: summarize(fields), fields: fields.map(fieldView) }
      : null,
    runs: runs.map(runView),
  };
}

// Field counts of each proposal's current run, for the proposals list.
async function summariesFor(proposalIds) {
  if (!proposalIds.length) return new Map();
  const rows = await sequelize.query(
    `SELECT e.proposal_id, f.verification, count(*)::int AS n
       FROM extracted_fields f
       JOIN proposal_extractions e ON e.id = f.extraction_id
      WHERE e.id IN (SELECT max(id) FROM proposal_extractions
                      WHERE status = 'succeeded' AND proposal_id IN (:proposalIds) GROUP BY proposal_id)
      GROUP BY e.proposal_id, f.verification`,
    { replacements: { proposalIds }, type: QueryTypes.SELECT }
  );
  const result = new Map();
  for (const r of rows) {
    const s = result.get(r.proposal_id) ?? summarize([]);
    s[r.verification] += r.n;
    s.total += r.n;
    result.set(r.proposal_id, s);
  }
  return result;
}

module.exports = {
  requestExtraction,
  requeueExtractions,
  extractAgain,
  getExtraction,
  summariesFor,
};
