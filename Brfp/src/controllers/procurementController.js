const Template = require('../models/templateModal');
const ProcurementRequest = require('../models/procurementRequest');
const Vendor = require('../models/vendorModel');
const sendMail = require('../services/mailService');
const { buildRfpEmailTemplate } = require('../utils/emailTemplates');
const { generateProcurementJSON } = require('../services/geminiService');


const addTemplateItems = async (req, res) => {
  try {
    const { fields } = req.body;

    const template = await Template.create({
      fields,
    });

    res.json({
      success: true,
      data: template,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error.message,
    });
  }
};


const requestForProposal = async (req, res) => {
  try {
    const { request } = req.body;

    if (!request) {
      return res.status(400).json({
        success: false,
        message: 'Request is required',
      });
    }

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

    const aiText = await generateProcurementJSON(prompt);

    let parsedJSON;

    try {
      parsedJSON = JSON.parse(aiText);
    } catch (err) {
      console.error('Raw AI Response:', aiText);
      throw new Error('Invalid JSON from AI');
    }

    const record = await ProcurementRequest.create({
      user_prompt: request,
      template_fields: selectedFields,
      ai_response: parsedJSON,
    });

    return res.status(200).json({
      success: true,
      data: parsedJSON,
      record_id: record.id,
    });
  } catch (error) {
    console.error('Procurement AI error:', error);

    return res.status(500).json({
      success: false,
      message: 'AI generation failed',
      error: error.message,
    });
  }
};

const currentTemplate = async (req, res) => {
  try {
    const template = await Template.findOne({
      order: [['createdAt', 'DESC']],
    });

    return res.json({
      success: true,
      data: template?.fields || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch template',
      error: error.message,
    });
  }
};

const MAX_VENDORS_PER_SEND = 50;

// Recipients and content always come from the database, never from the request body:
// the client only says which RFP to send to which registered vendors.
const mail = async (req, res) => {
  try {
    const { rfp_id, vendor_ids } = req.body;

    if (!Number.isInteger(rfp_id) || rfp_id < 1) {
      return res.status(400).json({
        success: false,
        message: 'rfp_id is required',
      });
    }

    if (!Array.isArray(vendor_ids) || vendor_ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No vendors provided',
      });
    }

    if (!vendor_ids.every((id) => Number.isInteger(id) && id > 0)) {
      return res.status(400).json({
        success: false,
        message: 'vendor_ids must be positive integers',
      });
    }

    const uniqueIds = [...new Set(vendor_ids)];

    if (uniqueIds.length > MAX_VENDORS_PER_SEND) {
      return res.status(400).json({
        success: false,
        message: `At most ${MAX_VENDORS_PER_SEND} vendors per request`,
      });
    }

    const record = await ProcurementRequest.findByPk(rfp_id);

    if (!record) {
      return res.status(404).json({
        success: false,
        message: 'RFP not found',
      });
    }

    const vendors = await Vendor.findAll({ where: { id: uniqueIds } });
    const foundIds = new Set(vendors.map((v) => v.id));
    const unknownIds = uniqueIds.filter((id) => !foundIds.has(id));

    if (unknownIds.length) {
      return res.status(400).json({
        success: false,
        message: `Unknown vendor ids: ${unknownIds.join(', ')}`,
      });
    }

    // allSettled: if one send fails, the Message-IDs of the emails that did go out are
    // still saved, so those vendors' replies can be matched to this RFP.
    const outcomes = await Promise.allSettled(
      vendors.map(async (vendor) => {
        const html = buildRfpEmailTemplate(vendor.vendor_name, record.ai_response);

        const messageId = await sendMail({
          to: vendor.vendor_email,
          subject: 'Request For Proposal',
          html,
        });

        return { email: vendor.vendor_email, messageId };
      })
    );

    const sent = [];
    const failed = [];
    outcomes.forEach((outcome, i) => {
      if (outcome.status === 'fulfilled') {
        sent.push(outcome.value);
      } else {
        console.error(`Sending RFP ${record.id} to vendor ${vendors[i].id} failed:`, outcome.reason?.message);
        failed.push(vendors[i].vendor_email);
      }
    });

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
      return res.status(502).json({
        success: false,
        message: 'Failed to send emails',
        sent_vendors: [],
        failed,
      });
    }

    return res.json({
      success: true,
      message: failed.length ? 'Some emails could not be sent' : 'Emails sent successfully',
      sent_vendors: sentVendors,
      message_ids: messageIds,
      failed,
    });
  } catch (error) {
    console.error('Mail Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to send emails',
      error: error.message,
    });
  }
};

module.exports = {
  addTemplateItems,
  requestForProposal,
  currentTemplate,
  mail,
};
