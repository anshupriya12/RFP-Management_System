// Queuing RFP invitations (P1.4). The API only records what to send and queues one job per
// invitation; the worker sends them (workers/sendInvitation.js).
const { sequelize } = require('../config/db');
const ProcurementRequest = require('../models/procurementRequest');
const RfpInvitation = require('../models/RfpInvitation');
const Vendor = require('../models/vendorModel');
const AppError = require('../utils/AppError');
const { audit } = require('./auditService');
const { newReplyToken } = require('./invitationEmail');
const { queueInvitations } = require('../queue/invitationQueue');

const SENDABLE_RFP = ['approved', 'sent'];
// A new invitation is created; a failed one is tried again. Anything else is left alone:
// queued and sending are in progress, and sent or responded vendors already have the RFP.
const REQUEUABLE = ['failed'];

const toView = (inv, vendor) => ({
  id: inv.id,
  vendor: { id: vendor.id, name: vendor.vendor_name, email: vendor.vendor_email },
  status: inv.status,
  error_code: inv.error_code,
  sent_to_email: inv.sent_to_email ?? null,
  sent_at: inv.sent_at,
  updatedAt: inv.updatedAt,
});

// Queues the RFP for the given vendors. Returns { queued, skipped } as invitation views.
async function sendInvitations(rfpId, user, vendorIds) {
  const { queued, skipped } = await sequelize.transaction(async (transaction) => {
    // Locked like an edit (rfpWorkflow.edit): an RFP is never edited and queued at the same time.
    const rfp = await ProcurementRequest.findByPk(rfpId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!rfp) throw new AppError(404, 'NOT_FOUND', 'RFP not found');
    if (!SENDABLE_RFP.includes(rfp.status)) {
      throw new AppError(409, 'RFP_NOT_APPROVED', 'Approve the RFP before sending it');
    }

    const vendors = await Vendor.findAll({ where: { id: vendorIds }, transaction });
    const unknown = vendorIds.filter((id) => !vendors.some((v) => v.id === id));
    if (unknown.length) throw new AppError(400, 'UNKNOWN_VENDORS', `Unknown vendor ids: ${unknown.join(', ')}`);

    const inactive = vendors.filter((v) => !v.is_active);
    if (inactive.length) {
      throw new AppError(409, 'VENDOR_INACTIVE', `Not active: ${inactive.map((v) => v.vendor_name).join(', ')}`);
    }

    const existing = await RfpInvitation.findAll({ where: { rfp_id: rfp.id, vendor_id: vendorIds }, transaction });
    const result = { queued: [], skipped: [] };
    for (const vendor of vendors) {
      let inv = existing.find((i) => i.vendor_id === vendor.id);
      if (inv && !REQUEUABLE.includes(inv.status)) {
        result.skipped.push(toView(inv, vendor));
        continue;
      }
      if (inv) {
        await inv.update({ status: 'queued', error_code: null, reply_token: inv.reply_token || newReplyToken() }, { transaction });
      } else {
        inv = await RfpInvitation.create(
          { rfp_id: rfp.id, vendor_id: vendor.id, status: 'queued', reply_token: newReplyToken() },
          { transaction }
        );
      }
      result.queued.push(toView(inv, vendor));
    }

    if (result.queued.length) {
      await audit(
        {
          actor: user,
          action: 'rfp.invitations_queued',
          entity: { type: 'procurement_request', id: rfp.id },
          after: { vendor_ids: result.queued.map((i) => i.vendor.id) },
        },
        { transaction }
      );
    }
    return result;
  });

  if (queued.length) {
    try {
      await queueInvitations(queued.map((i) => i.id));
    } catch (err) {
      // Redis is down: nothing will send them, so say so instead of leaving them 'queued'.
      await RfpInvitation.update(
        { status: 'failed', error_code: 'QUEUE_UNAVAILABLE' },
        { where: { id: queued.map((i) => i.id), status: 'queued' } }
      );
      throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Sending could not be started. Please try again.', { cause: err });
    }
  }
  return { queued, skipped };
}

async function listInvitations(rfpId) {
  const rfp = await ProcurementRequest.findByPk(rfpId, { attributes: ['id'] });
  if (!rfp) throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  const invitations = await RfpInvitation.findAll({ where: { rfp_id: rfpId }, order: [['id', 'ASC']] });
  const vendors = await Vendor.findAll({ where: { id: invitations.map((i) => i.vendor_id) } });
  const byId = new Map(vendors.map((v) => [v.id, v]));
  return invitations.map((inv) => toView(inv, byId.get(inv.vendor_id)));
}

// Whether invitations of this RFP are still being sent; such an RFP cannot be edited.
async function sendingInProgress(rfpId, { transaction } = {}) {
  return (await RfpInvitation.count({ where: { rfp_id: rfpId, status: ['queued', 'sending'] }, transaction })) > 0;
}

module.exports = { sendInvitations, listInvitations, sendingInProgress };
