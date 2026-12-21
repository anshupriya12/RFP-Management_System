const ProcurementRequest = require('../models/procurementRequest');
const { recordSendResults } = require('../services/rfpService');
const { loadRfp } = require('../services/rfpWorkflow');
const Vendor = require('../models/vendorModel');
const sendMail = require('../services/mailService');
const { buildRfpEmailTemplate } = require('../utils/emailTemplates');
const AppError = require('../utils/AppError');

// Recipients and content always come from the database, never from the request body:
// the client only says which RFP to send to which registered vendors (P0.4). The body is
// already validated (validators/procurement.js): vendor_ids are unique positive integers.
const mail = async (req, res) => {
  const { rfp_id, vendor_ids } = req.body;

  const record = await ProcurementRequest.findByPk(rfp_id);

  if (!record) {
    throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  }

  // Only an RFP a person has reviewed and approved goes to vendors (P1.3).
  if (!['approved', 'sent'].includes(record.status)) {
    throw new AppError(409, 'RFP_NOT_APPROVED', 'Approve the RFP before sending it');
  }
  const content = await loadRfp(record.id);

  const vendors = await Vendor.findAll({ where: { id: vendor_ids } });
  const foundIds = new Set(vendors.map((v) => v.id));
  const unknownIds = vendor_ids.filter((id) => !foundIds.has(id));

  if (unknownIds.length) {
    throw new AppError(400, 'UNKNOWN_VENDORS', `Unknown vendor ids: ${unknownIds.join(', ')}`);
  }

  // allSettled: if one send fails, the Message-IDs of the emails that did go out are
  // still saved, so those vendors' replies can be matched to this RFP.
  const outcomes = await Promise.allSettled(
    vendors.map(async (vendor) => {
      const html = buildRfpEmailTemplate(vendor.vendor_name, content);

      const messageId = await sendMail({
        to: vendor.vendor_email,
        subject: 'Request For Proposal',
        html,
      });

      return { vendorId: vendor.id, email: vendor.vendor_email, messageId };
    })
  );

  const sent = [];
  const failed = [];
  outcomes.forEach((outcome, i) => {
    if (outcome.status === 'fulfilled') {
      sent.push(outcome.value);
    } else {
      req.log.error(
        { err: outcome.reason, rfpId: record.id, vendorId: vendors[i].id },
        'Sending RFP email failed'
      );
      failed.push({ vendorId: vendors[i].id, email: vendors[i].vendor_email, errorCode: 'SMTP_ERROR' });
    }
  });

  // Per-vendor record (rfp_invitations). The JSON columns below are still written because
  // reply matching reads them until P1.5.
  await recordSendResults(record, { sent, failed });

  const sentVendors = sent.map((r) => r.email);
  const messageIds = sent.map((r) => r.messageId);

  if (sent.length) {
    const oldIds = Array.isArray(record.email_message_id) ? record.email_message_id : [];

    await record.update({
      sent_vendors: [...new Set([...(record.sent_vendors || []), ...sentVendors])],
      email_message_id: [...new Set([...oldIds, ...messageIds])],
    });
  }

  if (!sent.length) {
    throw new AppError(502, 'EMAIL_SEND_FAILED', 'Failed to send emails', {
      errors: failed.map(({ email }) => ({ field: 'vendor_ids', message: `Could not send to ${email}` })),
    });
  }

  return res.json({
    success: true,
    message: failed.length ? 'Some emails could not be sent' : 'Emails sent successfully',
    data: { sent_vendors: sentVendors, message_ids: messageIds, failed: failed.map((f) => f.email) },
  });
};

module.exports = { mail };
