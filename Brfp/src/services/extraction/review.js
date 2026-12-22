// Human review of extracted values (P1.8). A person confirms a value (human_verified) or
// corrects it (human_edited); the AI's original stays in ai_value / ai_unit / ai_verification.
// When every value code could not confirm has been checked, a person marks the review
// complete: the proposal becomes 'verified'. Every change is audited in its own transaction.
//
// Rules:
// - Only the current run (the latest succeeded) is reviewed, and only while the proposal is
//   needs_review or verified: during a new extraction the fields are about to change.
// - The client sends the field's updated_at: if someone else changed it meanwhile, 409
//   instead of overwriting their work.
// - Any change to a verified proposal reopens its review.
// - Once the RFP is decided (P1.10), nothing can be changed.
const { Op } = require('sequelize');
const { sequelize } = require('../../config/db');
const { Proposal, ProposalExtraction, ExtractedField } = require('../../models/index');
const { audit } = require('../auditService');
const { assertUndecided } = require('../decidedRfp');
const { parseEdit, NEEDS_ACTION } = require('./reviewRules');
const AppError = require('../../utils/AppError');

const MONEY_FIELDS = ['total_price', 'line_item'];
const isHuman = (verification) => verification.startsWith('human_');

const currentRun = (proposalId, transaction) =>
  ProposalExtraction.findOne({
    where: { proposal_id: proposalId, status: 'succeeded' },
    order: [['id', 'DESC']],
    attributes: ['id'],
    transaction,
  });

// Locks the proposal for the rest of the transaction, so reviews, "complete" and a new run
// never interleave.
async function lockOpenProposal(proposalId, transaction) {
  const found = await Proposal.findByPk(proposalId, { attributes: ['rfp_id'], transaction });
  if (!found) throw new AppError(404, 'NOT_FOUND', 'Proposal not found');
  await assertUndecided(found.rfp_id, { transaction });
  const proposal = await Proposal.findByPk(proposalId, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!proposal) throw new AppError(404, 'NOT_FOUND', 'Proposal not found');
  if (!['needs_review', 'verified'].includes(proposal.status)) {
    throw new AppError(
      409,
      'REVIEW_NOT_OPEN',
      proposal.status === 'failed'
        ? 'The last extraction of this proposal failed; extract it again before reviewing'
        : 'This proposal is being extracted again; review it when that has finished'
    );
  }
  return proposal;
}

async function reopen(proposal, user, transaction) {
  if (proposal.status !== 'verified') return;
  await proposal.update(
    { status: 'needs_review', reviewed_by: null, reviewed_at: null },
    { transaction }
  );
  await audit(
    {
      actor: user,
      action: 'proposal.review_reopened',
      entity: { type: 'proposal', id: proposal.id },
      before: { status: 'verified' },
      after: { status: 'needs_review' },
    },
    { transaction }
  );
}

// PATCH /extracted-fields/:id. body: { action: 'confirm' | 'edit', value?, unit?, note?,
// updated_at }. Returns { field_id, proposal_status }.
async function reviewField(fieldId, user, body) {
  return sequelize.transaction(async (transaction) => {
    const found = await ExtractedField.findByPk(fieldId, {
      attributes: ['id', 'proposal_id'],
      transaction,
    });
    if (!found) throw new AppError(404, 'NOT_FOUND', 'Value not found');
    const proposal = await lockOpenProposal(found.proposal_id, transaction);
    const field = await ExtractedField.findByPk(fieldId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    const run = await currentRun(field.proposal_id, transaction);
    if (field.extraction_id !== run?.id) {
      throw new AppError(
        409,
        'OLD_EXTRACTION',
        'This value belongs to an older extraction; reload the page'
      );
    }
    if (field.updatedAt.getTime() !== new Date(body.updated_at).getTime()) {
      throw new AppError(
        409,
        'FIELD_CHANGED',
        'Someone else changed this value meanwhile; reload the page to see it'
      );
    }

    const before = { value: field.value, unit: field.unit, verification: field.verification };
    const changes = {
      reviewed_by_user_id: user.id,
      reviewed_at: new Date(),
      review_note: body.note ?? null,
    };
    // The AI's original is saved once, at the first human change.
    if (!isHuman(field.verification)) {
      Object.assign(changes, {
        ai_value: field.value,
        ai_unit: field.unit,
        ai_verification: field.verification,
      });
    }

    if (body.action === 'confirm') {
      if (field.verification === 'human_edited') {
        throw new AppError(
          409,
          'ALREADY_EDITED',
          'This value was corrected by a person; edit it to change it again'
        );
      }
      changes.verification = 'human_verified';
    } else {
      const currencyField = await ExtractedField.findOne({
        where: { extraction_id: run.id, field_key: 'currency' },
        attributes: ['value'],
        transaction,
      });
      const parsed = parseEdit(
        field.field_key,
        { value: body.value, unit: body.unit },
        { currency: typeof currencyField?.value === 'string' ? currencyField.value : null }
      );
      Object.assign(changes, parsed, { verification: 'human_edited' });
    }
    await field.update(changes, { transaction });

    // A corrected currency is the unit of every money value of the proposal.
    if (field.field_key === 'currency' && body.action === 'edit') {
      await ExtractedField.update(
        { unit: changes.value },
        {
          where: { extraction_id: run.id, field_key: MONEY_FIELDS, value: { [Op.ne]: null } },
          transaction,
        }
      );
    }

    await audit(
      {
        actor: user,
        action: `extracted_field.${body.action}`,
        entity: { type: 'extracted_field', id: field.id },
        before,
        after: { value: field.value, unit: field.unit, verification: field.verification },
        reason: body.note ?? null,
      },
      { transaction }
    );
    await reopen(proposal, user, transaction);
    return { field_id: field.id, proposal_status: proposal.status };
  });
}

// POST /proposals/:id/review-complete: allowed once no value of the current run is left that
// code could not confirm (quote not found, inconsistent, conflicting). Values the vendor did
// not state may stay missing.
async function completeReview(proposalId, user) {
  return sequelize.transaction(async (transaction) => {
    const proposal = await lockOpenProposal(proposalId, transaction);
    if (proposal.status === 'verified') return { status: 'verified' };
    const run = await currentRun(proposalId, transaction);
    if (!run) throw new AppError(409, 'NOTHING_TO_REVIEW', 'This proposal has no extracted values');
    const open = await ExtractedField.count({
      where: { extraction_id: run.id, verification: NEEDS_ACTION },
      transaction,
    });
    if (open) {
      throw new AppError(
        409,
        'REVIEW_INCOMPLETE',
        `${open} value(s) still need checking: confirm or correct them first`
      );
    }
    // proposals.reviewed_by / reviewed_at (0008) say who completed the review, and when.
    await proposal.update(
      { status: 'verified', reviewed_by: user.id, reviewed_at: new Date() },
      { transaction }
    );
    await audit(
      {
        actor: user,
        action: 'proposal.review_complete',
        entity: { type: 'proposal', id: proposal.id },
        before: { status: 'needs_review' },
        after: { status: 'verified', extraction_id: run.id },
      },
      { transaction }
    );
    return { status: 'verified' };
  });
}

module.exports = { reviewField, completeReview };
