const { Sequelize } = require('sequelize');
const ProcurementRequest = require('../models/procurementRequest');
const EmailReply = require('../models/EmailReply');

const allRequests = async (req, res) => {
  try {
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
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error.message,
    });
  }
};

const getRepliesByProcurementId = async (req, res) => {
  try {
    const { procurementRequestId } = req.params;

    if (!procurementRequestId) {
      return res.status(400).json({
        success: false,
        message: 'procurement_request_id is required',
      });
    }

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
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error.message,
    });
  }
};
module.exports = { allRequests, getRepliesByProcurementId };
