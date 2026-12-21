// The chat-style vendor registration is replaced by a validated form in P1.11;
// these schemas only stop malformed input from reaching the database.
const { z } = require('zod');

const conversationId = z.uuid({ error: 'try again, session expired' });

const createVendorBody = z.object({
  conversation_id: conversationId,
  username: z.string().trim().min(1).max(200).optional(),
  email: z.email('Please enter a valid email address').max(254).optional(),
  description: z.string().trim().min(1).max(2000).optional(),
});

const enterVendorBody = z.object({
  conversation_id: conversationId,
  description: z.string({ error: 'Description is required' }).trim().min(1, 'Description is required').max(2000),
});

module.exports = { createVendorBody, enterVendorBody };
