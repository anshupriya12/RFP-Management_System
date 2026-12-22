// The history of one RFP (P1.10): every audit entry about it, its evaluations, its proposals
// and their extracted values, oldest first. audit_logs has no RFP column, so each entity type
// is resolved to its RFP here; entries of other RFPs never match.
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/db');
const { ProcurementRequest } = require('../models/index');
const AppError = require('../utils/AppError');

const SQL = `
  SELECT a.id, a."createdAt" AS at, a.action, a.entity_type, a.entity_id, a.before, a.after,
         a.reason, u.id AS actor_id, u.name AS actor_name, f.field_key, p.id AS proposal_id,
         v.vendor_name
  FROM audit_logs a
  LEFT JOIN users u ON u.id = a.actor_user_id
  LEFT JOIN evaluations e ON a.entity_type = 'evaluation' AND e.id = a.entity_id
  LEFT JOIN extracted_fields f ON a.entity_type = 'extracted_field' AND f.id = a.entity_id
  LEFT JOIN proposal_extractions x ON a.entity_type = 'proposal_extraction' AND x.id = a.entity_id
  LEFT JOIN proposals p ON p.id = COALESCE(
    f.proposal_id, x.proposal_id, CASE WHEN a.entity_type = 'proposal' THEN a.entity_id END)
  LEFT JOIN vendors v ON v.id = p.vendor_id
  WHERE (a.entity_type = 'procurement_request' AND a.entity_id = :rfpId)
     OR e.rfp_id = :rfpId
     OR p.rfp_id = :rfpId
  ORDER BY a.id`;

async function getTimeline(rfpId) {
  if (!(await ProcurementRequest.findByPk(rfpId, { attributes: ['id'] }))) {
    throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  }
  const rows = await sequelize.query(SQL, { replacements: { rfpId }, type: QueryTypes.SELECT });
  return rows.map((r) => ({
    id: Number(r.id),
    at: r.at,
    actor: r.actor_id ? { id: r.actor_id, name: r.actor_name } : null, // null: the system
    action: r.action,
    entity: { type: r.entity_type, id: r.entity_id },
    proposal_id: r.proposal_id,
    vendor: r.vendor_name,
    field_key: r.field_key,
    before: r.before,
    after: r.after,
    reason: r.reason,
  }));
}

module.exports = { getTimeline };
