// RFP records: creation (with a reference number) and finding a vendor's invitation.
const { Op, QueryTypes, where, fn, col } = require('sequelize');
const { sequelize } = require('../config/db');
const ProcurementRequest = require('../models/procurementRequest');
const RfpInvitation = require('../models/RfpInvitation');
const Vendor = require('../models/vendorModel');
const EvaluationCriterion = require('../models/EvaluationCriterion');
const { audit } = require('./auditService');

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
    await audit(
      {
        actor: { id: createdBy },
        action: 'rfp.create',
        entity: { type: 'procurement_request', id },
        after: { status: 'draft', reference: rfp.reference },
      },
      { transaction }
    );
    return rfp;
  });
}

// The invitation of `rfpId` sent to this address, or to the vendor that has it now, or null.
async function findInvitation(rfpId, email) {
  if (!email) return null;
  const address = email.trim().toLowerCase();
  const sentThere = await RfpInvitation.findOne({
    where: { [Op.and]: [{ rfp_id: rfpId }, where(fn('lower', col('sent_to_email')), address)] },
  });
  if (sentThere) return sentThere;
  const vendors = await Vendor.findAll({
    attributes: ['id'],
    where: where(fn('lower', col('vendor_email')), address),
  });
  if (!vendors.length) return null;
  return RfpInvitation.findOne({ where: { rfp_id: rfpId, vendor_id: vendors.map((v) => v.id) } });
}

module.exports = { formatReference, titleFrom, createRfp, findInvitation };
