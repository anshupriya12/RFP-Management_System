const { z } = require('zod');
const { SECTION_KEYS, CATEGORIES, COMPARATORS, CRITERIA_KEYS, isValidDate } = require('../services/rfpContent');

const rfpIdParams = z.object({
  id: z.coerce.number({ error: 'id must be a positive integer' }).int('id must be a positive integer').positive('id must be a positive integer'),
});

const createRfpBody = z.object({
  request: z
    .string({ error: 'Request is required' })
    .trim()
    .min(1, 'Request is required')
    .max(5000, 'Request must be at most 5000 characters'),
});

const text = (max) => z.string().trim().max(max, `At most ${max} characters`);

const updateRfpBody = z
  .object({
    title: text(200).min(1, 'Title is required').optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code such as INR')
      .nullable()
      .optional(),
    budget_amount: z.number({ error: 'Budget must be a number' }).positive('Budget must be positive').max(1e12).nullable().optional(),
    submission_deadline: z
      .string()
      .refine(isValidDate, 'Deadline must be a date (YYYY-MM-DD)')
      .nullable()
      .optional(),
    sections: z
      .array(
        z.object({
          key: z.string().regex(/^[a-z0-9_]{1,60}$/, 'Invalid section key'),
          title: text(120).min(1, 'Section title is required'),
          content: text(20000).nullable(),
        })
      )
      .max(30)
      .refine((list) => new Set(list.map((s) => s.key)).size === list.length, 'Section keys must be unique')
      .optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Nothing to update');

const requirementsBody = z.object({
  requirements: z
    .array(
      z.object({
        id: z.number().int().positive().optional(),
        category: z.enum(CATEGORIES, { error: `Category must be one of ${CATEGORIES.join(', ')}` }),
        description: text(1000).min(1, 'Description is required'),
        is_mandatory: z.boolean(),
        metric_key: z.string().trim().regex(/^[a-z0-9_]{1,60}$/, 'Metric must be snake_case, e.g. ram_gb').nullable().optional(),
        comparator: z.enum(COMPARATORS).nullable().optional(),
        target_value: z.union([z.number(), text(200)]).nullable().optional(),
        unit: text(40).nullable().optional(),
      })
    )
    .max(100, 'At most 100 requirements'),
});

const criteriaBody = z.object({
  criteria: z
    .array(z.object({ key: z.enum(CRITERIA_KEYS), weight: z.number().min(0).max(100) }))
    .refine((list) => new Set(list.map((c) => c.key)).size === list.length, 'Each criterion once'),
});

// "What if" weights (P2.6): one per criterion of the RFP; the service checks the keys and the sum.
const whatIfBody = z
  .object({
    weights: z.record(z.string().max(30), z.number().min(0).max(100)),
  })
  .strict();

const answersBody = z.object({
  answers: z
    .array(
      z.union([
        z.object({ id: z.string().max(20), answer: text(2000).min(1, 'Answer is required') }).strict(),
        z.object({ id: z.string().max(20), dismissed: z.literal(true) }).strict(),
      ])
    )
    .min(1, 'No answers given')
    .max(50),
  redraft: z.boolean().default(true),
});

const MAX_VENDORS_PER_SEND = 50;

// Recipients and content are loaded from the database; the client only names the vendors (P0.4).
const invitationsBody = z.object({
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

// The decision about an RFP (P1.10). Whether an award needs a reason depends on the evaluation,
// so services/decisionService.js checks that; the other outcomes always need one. Whether it is
// an override is worked out by the server and not accepted from the client.
const positiveId = (name) =>
  z
    .number({ error: `${name} must be a positive integer` })
    .int(`${name} must be a positive integer`)
    .positive(`${name} must be a positive integer`);
const closingReason = text(2000).min(20, 'Give a reason of at least 20 characters');
const decisionBody = z.discriminatedUnion(
  'outcome',
  [
    z.strictObject({
      outcome: z.literal('award'),
      evaluation_id: positiveId('evaluation_id'),
      proposal_id: positiveId('proposal_id'),
      reason: text(2000).optional(),
    }),
    z.strictObject({ outcome: z.literal('reject_all'), reason: closingReason }),
    z.strictObject({ outcome: z.literal('rebid'), reason: closingReason }),
  ],
  { error: 'outcome must be award, reject_all or rebid' }
);

module.exports = {
  decisionBody,
  invitationsBody,
  MAX_VENDORS_PER_SEND, rfpIdParams, createRfpBody, updateRfpBody, requirementsBody, criteriaBody, whatIfBody, answersBody };
