// RFP records: creation (with a reference number) and the per-vendor invitation log.
const { QueryTypes, where, fn, col } = require('sequelize');
const { sequelize } = require('../config/db');
const ProcurementRequest = require('../models/procurementRequest');
const RfpInvitation = require('../models/RfpInvitation');
const Vendor = require('../models/vendorModel');
const EvaluationCriterion = require('../models/EvaluationCriterion');

const TITLE_MAX = 200;

// "RFP-2026-0012": the creation year and the id, at least four digits. Unique because the id
// is; numbers within a year can have gaps (ids are shared across years).
function formatReference(year, id) {
  return `RFP-${year}-${String(id).padStart(4, '0')}`;
}

// The first non-empty line of the buyer's request, as a working title until P1.3 asks for one.
function titleFrom(userPrompt, id) {
  const firstLine = String(userPrompt || '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine ? firstLine.slice(0, TITLE_MAX) : `RFP ${id}`;
}

// Inserts a draft RFP. The id is taken from the sequence first, so the reference can be stored
// in the same INSERT (it is NOT NULL and UNIQUE).
async function createRfp({ userPrompt, templateFields = {}, sections, createdBy, aiDraftStatus = 'ready', criteria = [] }) {
  return sequelize.transaction(async (transaction) => {
    const [{ id }] = await sequelize.query(
      `SELECT nextval(pg_get_serial_sequence('procurement_requests', 'id'))::int AS id`,
      { type: QueryTypes.SELECT, transaction }
    );
    const rfp = await ProcurementRequest.create(
      {
        id,
        ai_draft_status: aiDraftStatus,
        reference: formatReference(new Date().getUTCFullYear(), id),
        title: titleFrom(userPrompt, id),
        status: 'draft',
        user_prompt: userPrompt,
        template_fields: templateFields,
        sections,
        created_by: createdBy ?? null,
      },
      { transaction }
    );
    if (criteria.length) {
      await EvaluationCriterion.bulkCreate(criteria.map((c) => ({ ...c, rfp_id: id })), { transaction });
    }
    return rfp;
  });
}

// Records the outcome of sending an RFP to each vendor: one invitation row per (RFP, vendor),
// updated on a resend. `sent`: [{ vendorId, messageId }], `failed`: [{ vendorId, errorCode }].
// A failed resend does not undo an earlier successful send, and a vendor who already replied
// stays `responded`.
async function recordSendResults(rfp, { sent, failed }) {
  await sequelize.transaction(async (transaction) => {
    const existing = await RfpInvitation.findAll({
      where: { rfp_id: rfp.id, vendor_id: [...sent, ...failed].map((r) => r.vendorId) },
      transaction,
    });
    const byVendor = new Map(existing.map((inv) => [inv.vendor_id, inv]));
    const now = new Date();

    for (const { vendorId, messageId } of sent) {
      const invitation = byVendor.get(vendorId);
      const changes = {
        status: invitation?.status === 'responded' ? 'responded' : 'sent',
        outbound_message_id: messageId,
        sent_at: now,
        error_code: null,
      };
      if (invitation) await invitation.update(changes, { transaction });
      else await RfpInvitation.create({ rfp_id: rfp.id, vendor_id: vendorId, ...changes }, { transaction });
    }

    for (const { vendorId, errorCode } of failed) {
      const invitation = byVendor.get(vendorId);
      if (!invitation) {
        await RfpInvitation.create(
          { rfp_id: rfp.id, vendor_id: vendorId, status: 'failed', error_code: errorCode },
          { transaction }
        );
      } else if (['queued', 'failed'].includes(invitation.status)) {
        await invitation.update({ status: 'failed', error_code: errorCode }, { transaction });
      }
    }

    if (sent.length && ['draft', 'approved'].includes(rfp.status)) {
      await rfp.update({ status: 'sent' }, { transaction });
    }
  });
}

// The invitation of `rfpId` sent to the vendor with this address, or null.
async function findInvitation(rfpId, email) {
  if (!email) return null;
  const vendors = await Vendor.findAll({
    attributes: ['id'],
    where: where(fn('lower', col('vendor_email')), email.trim().toLowerCase()),
  });
  if (!vendors.length) return null;
  return RfpInvitation.findOne({ where: { rfp_id: rfpId, vendor_id: vendors.map((v) => v.id) } });
}

module.exports = { formatReference, titleFrom, createRfp, recordSendResults, findInvitation };
