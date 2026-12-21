const { v4: uuidv4 } = require('uuid');
const Conversation = require('../models/conversationModel');
const Vendor = require('../models/vendorModel');
const AppError = require('../utils/AppError');

// The chat-style registration below is replaced by a validated form in P1.11.
// Request bodies are validated in validators/vendor.js before these handlers run.

const enterVendor = async (req, res) => {
  const { conversation_id, description } = req.body;

  const conversation = await Conversation.findOne({
    where: { conversation_id },
  });

  if (!conversation) {
    throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
  }

  const { vendor_name, vendor_email } = conversation;

  if (!vendor_name || !vendor_email) {
    throw new AppError(400, 'INCOMPLETE_VENDOR', 'Incomplete vendor data in conversation');
  }

  // A duplicate email raises a unique-constraint error, answered with 409 by the error handler.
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
};

const createVendor = async (req, res) => {
  const { username, email, description, conversation_id } = req.body;

  const conversation = await Conversation.findOne({
    where: { conversation_id },
  });

  if (!conversation) {
    throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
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
};

const startChat = async (req, res) => {
  const conversation = await Conversation.create({
    conversation_id: uuidv4(),
    step: 0,
    expires_at: new Date(Date.now() + 10 * 60 * 1000),
  });

  res.status(200).json({
    success: true,
    data: {
      conversation_id: conversation.conversation_id,
      step: conversation.step,
      message: 'Chat session started successfully',
    },
  });
};

const getAllVendors = async (req, res) => {
  const vendors = await Vendor.findAll({
    order: [['createdAt', 'DESC']],
  });

  return res.status(200).json({
    success: true,
    message: 'Vendors fetched successfully',
    data: vendors,
  });
};

module.exports = {
  createVendor,
  startChat,
  enterVendor,
  getAllVendors,
};
