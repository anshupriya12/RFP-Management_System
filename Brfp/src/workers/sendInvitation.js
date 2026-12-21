// Sends one RFP invitation email (P1.4). Runs in the worker process, one job per invitation, so
// one vendor's failure never affects another's.
//
//   queued ──claim──▶ sending ──SMTP ok──▶ sent
//                        │
//                        ├─ temporary error ──▶ queued (retried with backoff) … ──▶ failed
//                        └─ permanent error ──▶ failed
//
// 'sending' is recorded before the email is handed to SMTP. A job that finds its invitation
// still 'sending' was interrupted after that point (the worker crashed or lost the database):
// the email may have been delivered, so it is not sent again. The invitation becomes failed
// with SEND_UNCERTAIN, and the buyer decides whether to resend. Sending twice would look
// careless to the vendor and could create two proposals; a lost email is visible and fixable.
const { UnrecoverableError } = require('bullmq');
const { sequelize } = require('../config/db');
const { mailConfig } = require('../config/env');
const RfpInvitation = require('../models/RfpInvitation');
const ProcurementRequest = require('../models/procurementRequest');
const Vendor = require('../models/vendorModel');
const sendMail = require('../services/mailService');
const { loadRfp } = require('../services/rfpWorkflow');
const { recordLegacyRecipient } = require('../services/rfpService');
const { invitationSubject, replyToAddress, newMessageId, classifySmtpError } = require('../services/invitationEmail');
const { buildRfpEmailTemplate, buildRfpEmailText } = require('../utils/emailTemplates');
const { normalizeMessageId } = require('../utils/emailParsing');
const logger = require('../utils/logger').child({ module: 'send-invitation' });

const SENDABLE_RFP = ['approved', 'sent'];

// The email may have gone out: record it as failed, but keep its Message-ID where mail matching
// looks, so a reply to it is still matched.
async function markUncertain(invitation, transaction) {
  await invitation.update({ status: 'failed', error_code: 'SEND_UNCERTAIN' }, { transaction });
  if (invitation.outbound_message_id) {
    const vendor = await Vendor.findByPk(invitation.vendor_id, { transaction });
    await recordLegacyRecipient(invitation.rfp_id, vendor.vendor_email, invitation.outbound_message_id, { transaction });
  }
  logger.warn({ invitationId: invitation.id, rfpId: invitation.rfp_id }, 'Invitation may have been sent; not sending again');
}

// Moves a queued invitation to 'sending' and returns what the email needs, or { skipped }.
async function claim(invitationId) {
  return sequelize.transaction(async (transaction) => {
    const invitation = await RfpInvitation.findByPk(invitationId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!invitation) return { skipped: 'invitation_not_found' };
    if (invitation.status === 'sending') {
      await markUncertain(invitation, transaction);
      return { skipped: 'send_uncertain' };
    }
    if (invitation.status !== 'queued') return { skipped: 'not_queued' };

    // A share lock: the RFP cannot be edited until this transaction ends, and afterwards the
    // 'sending' invitation keeps it locked (rfpWorkflow.edit).
    const rfp = await ProcurementRequest.findByPk(invitation.rfp_id, { transaction, lock: transaction.LOCK.SHARE });
    if (!rfp || !SENDABLE_RFP.includes(rfp.status)) {
      await invitation.update({ status: 'failed', error_code: 'RFP_NOT_APPROVED' }, { transaction });
      return { skipped: 'rfp_not_approved' };
    }
    const vendor = await Vendor.findByPk(invitation.vendor_id, { transaction });
    const messageId = newMessageId(rfp, invitation.id, mailConfig().from);
    await invitation.update({ status: 'sending', outbound_message_id: normalizeMessageId(messageId) }, { transaction });
    return { invitation, vendor, messageId };
  });
}

async function processInvitationJob(job) {
  const claimed = await claim(job.data?.invitation_id);
  if (claimed.skipped) return { skipped: claimed.skipped };

  const { invitation, vendor, messageId } = claimed;
  const ids = { invitationId: invitation.id, rfpId: invitation.rfp_id, vendorId: vendor.id };
  const rfp = await loadRfp(invitation.rfp_id);
  const config = mailConfig();

  try {
    await sendMail({
      to: vendor.vendor_email,
      subject: invitationSubject(rfp),
      html: buildRfpEmailTemplate(vendor.vendor_name, rfp),
      text: buildRfpEmailText(vendor.vendor_name, rfp),
      replyTo: replyToAddress(config.from, invitation.reply_token, config.replyPlusAddressing) ?? undefined,
      messageId,
    });
  } catch (err) {
    // The SMTP server answered: nothing was delivered, so the invitation leaves 'sending'.
    const { code, permanent } = classifySmtpError(err);
    const lastAttempt = permanent || job.attemptsMade + 1 >= (job.opts?.attempts ?? 1);
    await RfpInvitation.update(
      { status: lastAttempt ? 'failed' : 'queued', error_code: code, outbound_message_id: null },
      { where: { id: invitation.id, status: 'sending' } }
    );
    logger.warn({ ...ids, code, smtpResponseCode: err.responseCode, attempt: job.attemptsMade + 1, lastAttempt }, 'Sending invitation failed');
    if (permanent) throw new UnrecoverableError(code);
    throw err;
  }

  await sequelize.transaction(async (transaction) => {
    await invitation.update({ status: 'sent', sent_at: new Date(), error_code: null }, { transaction });
    await recordLegacyRecipient(rfp.id, vendor.vendor_email, invitation.outbound_message_id, { transaction });
    await ProcurementRequest.update({ status: 'sent' }, { where: { id: rfp.id, status: 'approved' }, transaction });
  });
  logger.info(ids, 'Invitation sent');
  return { invitation_id: invitation.id };
}

// After the last attempt, or a permanent failure, nothing may stay 'queued' or 'sending':
// covers failures outside the SMTP call (database errors, a worker that crashed mid-job).
async function handleFailedInvitationJob(job, err) {
  if (!job) return;
  const lastAttempt = job.attemptsMade >= (job.opts?.attempts ?? 1);
  if (!lastAttempt && err?.name !== 'UnrecoverableError') return;
  const id = job.data?.invitation_id;
  await sequelize.transaction(async (transaction) => {
    const invitation = await RfpInvitation.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    if (invitation?.status === 'sending') await markUncertain(invitation, transaction);
    else if (invitation?.status === 'queued') {
      await invitation.update({ status: 'failed', error_code: invitation.error_code || 'SEND_FAILED' }, { transaction });
      logger.warn({ invitationId: id, jobId: job.id }, 'Invitation job failed');
    }
  });
}

module.exports = { processInvitationJob, handleFailedInvitationJob };
