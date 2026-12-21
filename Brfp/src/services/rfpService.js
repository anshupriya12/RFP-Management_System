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

// Adds a vendor address and a Message-ID to the RFP's sent_vendors / email_message_id lists,
// which mail matching still reads until P1.5. One UPDATE that reads and writes the row, so two
// invitations finishing at the same moment cannot overwrite each other's entry (a separate
// read and write could). Entries already present are not added twice.
async function recordLegacyRecipient(rfpId, email, messageId, { transaction } = {}) {
  await sequelize.query(
    `UPDATE procurement_requests SET
       sent_vendors = (CASE
         WHEN COALESCE(sent_vendors::jsonb, '[]'::jsonb) @> jsonb_build_array(CAST(:email AS text))
         THEN COALESCE(sent_vendors::jsonb, '[]'::jsonb)
         ELSE COALESCE(sent_vendors::jsonb, '[]'::jsonb) || jsonb_build_array(CAST(:email AS text)) END)::json,
       email_message_id = (CASE
         WHEN COALESCE(email_message_id::jsonb, '[]'::jsonb) @> jsonb_build_array(CAST(:messageId AS text))
         THEN COALESCE(email_message_id::jsonb, '[]'::jsonb)
         ELSE COALESCE(email_message_id::jsonb, '[]'::jsonb) || jsonb_build_array(CAST(:messageId AS text)) END)::json
     WHERE id = :rfpId`,
    { replacements: { rfpId, email, messageId }, transaction }
  );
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

module.exports = { formatReference, titleFrom, createRfp, recordLegacyRecipient, findInvitation };
