const { z } = require('zod');

const MAX_VENDORS_PER_SEND = 50;

const saveTemplateBody = z.object({
  // Which RFP fields the generator should include, e.g. { budget: true, audience: false }.
  fields: z
    .record(z.string().max(100), z.boolean(), { error: 'fields must map field names to true/false' })
    .refine((fields) => Object.keys(fields).length <= 100, 'At most 100 fields'),
});

const requestProposalBody = z.object({
  request: z
    .string({ error: 'Request is required' })
    .trim()
    .min(1, 'Request is required')
    .max(5000, 'Request must be at most 5000 characters'),
});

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

module.exports = { saveTemplateBody, requestProposalBody, sendEmailBody, MAX_VENDORS_PER_SEND };
