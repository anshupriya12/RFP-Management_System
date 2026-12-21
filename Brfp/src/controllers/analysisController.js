const { Sequelize } = require('sequelize');
const ProcurementRequest = require('../models/procurementRequest');
const EmailReply = require('../models/EmailReply');

const allRequests = async (req, res) => {
  const requests = await ProcurementRequest.findAll({
    include: [
      {
        model: EmailReply,
        as: 'replies',
        attributes: ['vendor_email', 'ai_score'],
        required: false,
        where: {
          ai_score: {
            [Sequelize.Op.eq]: Sequelize.literal(`
              (
                SELECT MAX("ai_score")
                FROM "email_replies" er
                WHERE er.procurement_request_id = "ProcurementRequest"."id"
              )
            `),
          },
        },
      },
    ],
  });

  return res.status(200).json({
    success: true,
    message: 'All requests fetched',
    data: requests,
  });
};

// procurementRequestId is validated and converted to a number (validators/analysis.js).
const getRepliesByProcurementId = async (req, res) => {
  const { procurementRequestId } = req.params;

  const replies = await EmailReply.findAll({
    where: {
      procurement_request_id: procurementRequestId,
    },
    attributes: ['id', 'vendor_email', 'body', 'ai_score', 'ai_reason', 'ai_status'],
    order: [['createdAt', 'DESC']],
  });

  return res.status(200).json({
    success: true,
    message: 'Email replies fetched successfully',
    data: replies,
  });
};
module.exports = { allRequests, getRepliesByProcurementId };
