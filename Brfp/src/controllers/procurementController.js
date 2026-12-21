const Template = require('../models/templateModal');
const ProcurementRequest = require('../models/procurementRequest');
const { createRfp, recordSendResults } = require('../services/rfpService');
const Vendor = require('../models/vendorModel');
const sendMail = require('../services/mailService');
const { buildRfpEmailTemplate } = require('../utils/emailTemplates');
const { generate, linkCalls, AiError } = require('../ai/client');
const { draftRfp } = require('../ai/prompts');
const AppError = require('../utils/AppError');


const addTemplateItems = async (req, res) => {
  const { fields } = req.body;

  const template = await Template.create({
    fields,
  });

  res.json({
    success: true,
    message: 'Template saved',
    data: template,
  });
};


const requestForProposal = async (req, res) => {
  const { request } = req.body;

  const template = await Template.findOne({
    order: [['createdAt', 'DESC']],
  });

  const selectedFields = template?.fields || {};
  const fields = Object.keys(selectedFields).filter((k) => selectedFields[k] === true);

  let draft;
  try {
    draft = await generate({ prompt: draftRfp, input: { request, fields } });
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    const message =
      err.code === 'invalid_output'
        ? 'The AI returned an invalid RFP. Please try again.'
        : 'The AI service could not generate the RFP. Please try again.';
    throw new AppError(502, 'AI_ERROR', message, { cause: err });
  }
  const parsedJSON = draft.data;

  const record = await createRfp({
    userPrompt: request,
    templateFields: selectedFields,
    sections: parsedJSON,
    createdBy: req.user.id,
  });
  // The call ran before the RFP existed: link its ai_calls rows (prompt version, model) now.
  await linkCalls(draft.callIds, { type: 'procurement_request', id: record.id });

  return res.status(200).json({
    success: true,
    message: 'RFP generated',
    data: { id: record.id, reference: record.reference, rfp: parsedJSON },
  });
};

const currentTemplate = async (req, res) => {
  const template = await Template.findOne({
    order: [['createdAt', 'DESC']],
  });

  return res.json({
    success: true,
    message: 'Current template',
    data: template?.fields || {},
  });
};

// Recipients and content always come from the database, never from the request body:
// the client only says which RFP to send to which registered vendors (P0.4). The body is
// already validated (validators/procurement.js): vendor_ids are unique positive integers.
const mail = async (req, res) => {
  const { rfp_id, vendor_ids } = req.body;

  const record = await ProcurementRequest.findByPk(rfp_id);

  if (!record) {
    throw new AppError(404, 'NOT_FOUND', 'RFP not found');
  }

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
      const html = buildRfpEmailTemplate(vendor.vendor_name, record.sections);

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

module.exports = {
  addTemplateItems,
  requestForProposal,
  currentTemplate,
  mail,
};
