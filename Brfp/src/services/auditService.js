// Writes to the append-only audit log (audit_logs). Call it inside the transaction of the change
// it records, so the change and its audit row are saved together or not at all.
const AuditLog = require('../models/AuditLog');

async function audit({ actor, action, entity, before = null, after = null, reason = null }, { transaction } = {}) {
  return AuditLog.create(
    {
      actor_user_id: actor?.id ?? null,
      action,
      entity_type: entity.type,
      entity_id: entity.id,
      before,
      after,
      reason,
    },
    { transaction }
  );
}

module.exports = { audit };
