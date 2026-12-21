const { z } = require('zod');

const MAX_VENDORS_PER_SEND = 50;

// Recipients and content are loaded from the database; the client only names them (P0.4).
const sendEmailBody = z.object({
  rfp_id: z.number({ error: 'rfp_id is required' }).int('rfp_id is required').positive('rfp_id is required'),
  vendor_ids: z
    .array(
      z
        .number({ error: 'vendor_ids must be positive integers' })
        .int('vendor_ids must be positive integers')
        .positive('vendor_ids must be positive integers'),
      { error: 'No vendors provided' }
    )
    .min(1, 'No vendors provided')
    .transform((ids) => [...new Set(ids)])
    .refine((ids) => ids.length <= MAX_VENDORS_PER_SEND, `At most ${MAX_VENDORS_PER_SEND} vendors per request`),
});

module.exports = { sendEmailBody, MAX_VENDORS_PER_SEND };
