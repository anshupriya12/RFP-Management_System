const Template = require('../models/templateModal');
const ProcurementRequest = require('../models/procurementRequest');
const { createRfp, recordSendResults } = require('../services/rfpService');
const Vendor = require('../models/vendorModel');
const sendMail = require('../services/mailService');
const { buildRfpEmailTemplate } = require('../utils/emailTemplates');
const { generateProcurementJSON } = require('../services/geminiService');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger').child({ module: 'procurement' });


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

  let fieldInstructions = '';

  if (Object.keys(selectedFields).length) {
    const activeFields = Object.keys(selectedFields).filter((k) => selectedFields[k] === true);

    if (activeFields.length) {
      fieldInstructions = activeFields
        .map(
          (f) =>
            `"${f}": string (If not clearly mentioned by user, write reasonable data from your side)`
        )
        .join(',\n');
    }
  }

  let prompt = `
You are a Procurement Specialist AI.

Generate a structured procurement request in JSON format.
`;

  if (fieldInstructions) {
    prompt += `
Include ONLY these fields:
${fieldInstructions}
`;
  }

  prompt += `
User request:
"${request}"

Return ONLY valid JSON.
`;

  let aiText;
  try {
    aiText = await generateProcurementJSON(prompt);
  } catch (err) {
    throw new AppError(502, 'AI_ERROR', 'The AI service could not generate the RFP. Please try again.', {
      cause: err,
    });
  }

  let parsedJSON;
  try {
    parsedJSON = JSON.parse(aiText);
  } catch (err) {
    // Log only the size of the output: it may echo the buyer's request.
    logger.warn({ aiTextLength: aiText.length }, 'AI returned invalid JSON for an RFP');
    throw new AppError(502, 'AI_ERROR', 'The AI returned an invalid RFP. Please try again.', { cause: err });
  }

  const record = await createRfp({
    userPrompt: request,
    templateFields: selectedFields,
    sections: parsedJSON,
    createdBy: req.user.id,
  });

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
