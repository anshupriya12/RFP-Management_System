const { v4: uuidv4 } = require('uuid');
const Conversation = require('../models/conversationModel');
const Vendor = require('../models/vendorModel');

const enterVendor = async (req, res) => {
  try {
    const { conversation_id, description } = req.body;

    if (!conversation_id) {
      return res.status(400).json({
        message: 'conversation_id is required',
      });
    }

    const conversation = await Conversation.findOne({
      where: { conversation_id },
    });

    if (!conversation) {
      return res.status(404).json({
        message: 'Conversation not found',
      });
    }

    const { vendor_name, vendor_email } = conversation;

    if (!vendor_name || !vendor_email || !description) {
      return res.status(400).json({
        message: 'Incomplete vendor data in conversation',
      });
    }

    const vendor = await Vendor.create({
      vendor_name,
      vendor_email,
      description,
    });

    return res.status(201).json({
      message: 'Hurrah, you are a part of procurementhero',
      data: vendor,
      step: 0,
    });
  } catch (err) {
    console.error('enterVendor error:', err);

    return res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: err.message,
    });
  }
};

const createVendor = async (req, res) => {
  try {
    const { username, email, description, conversation_id } = req.body;

    if (!conversation_id) {
      return res.status(400).json({ message: 'try again, session expired' });
    }

    const conversation = await Conversation.findOne({
      where: { conversation_id },
    });

    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found' });
    }

    if (conversation.expires_at && new Date() > conversation.expires_at) {
      return res.status(200).json({
        success: false,
        message: 'Session expired, start again',
        step: 0,
      });
    }

    const updateData = {};

    if (conversation.step === 0 && username) {
      updateData.vendor_name = username;
      updateData.step = 1;
    } else if (conversation.step === 1 && email) {
      const existingVendor = await Vendor.findOne({
        where: { vendor_email: email },
      });

      if (existingVendor) {
        return res.status(200).json({
          success: false,
          message: 'Vendor already exists, try another email',
          step: 2,
        });
      }
      updateData.vendor_email = email;
      updateData.step = 2;
    } else if (conversation.step === 2 && description) {
      updateData.description = description;
      updateData.step = 3;
    }

    await conversation.update(updateData);

    return res.status(200).json({
      success: true,
      step: updateData.step ?? conversation.step,
      data: conversation,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Internal error', error: err.message });
  }
};

const startChat = async (req, res) => {
  try {
    const conversation = await Conversation?.create({
      conversation_id: uuidv4(),
      step: 0,
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
    });

    res.status(200).json({
      success: true,
      data: {
        conversation_id: conversation?.conversation_id,
        step: conversation?.step,
        message: 'Chat session started successfully',
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to start chat session',
      error: error.message,
    });
  }
};

const getAllVendors = async (req, res) => {
  try {
    const vendors = await Vendor.findAll({
      order: [['createdAt', 'DESC']],
    });

    return res.status(200).json({
      success: true,
      message: 'Vendors fetched successfully',
      data: vendors,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch vendors',
      error: error.message,
    });
  }
};

module.exports = {
  createVendor,
  startChat,
  enterVendor,
  getAllVendors,
};
