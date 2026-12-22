// Once an RFP is decided (P1.10) the values its decision was based on can no longer change.
const ProcurementRequest = require('../models/procurementRequest');
const AppError = require('../utils/AppError');

const DECIDED = ['awarded', 'cancelled'];

// Inside a transaction, holds the RFP (shared) until it ends: a decision, which locks the RFP
// for update, waits for the change or the change sees the decision. Lock the RFP before the
// proposal, as a decision does, so the two can never deadlock.
async function assertUndecided(rfpId, { transaction } = {}) {
  const rfp = await ProcurementRequest.findByPk(rfpId, {
    attributes: ['id', 'status'],
    transaction,
    lock: transaction ? transaction.LOCK.SHARE : undefined,
  });
  if (rfp && DECIDED.includes(rfp.status)) {
    throw new AppError(
      409,
      'RFP_DECIDED',
      'A decision about this RFP has been made; its proposals can no longer be changed'
    );
  }
}

module.exports = { assertUndecided, DECIDED };
