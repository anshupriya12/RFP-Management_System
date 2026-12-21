const { z } = require('zod');

const proposalIdParams = z.object({
  id: z.coerce
    .number({ error: 'id must be a positive integer' })
    .int('id must be a positive integer')
    .positive('id must be a positive integer'),
});

const fieldIdParams = proposalIdParams;

// A person's note on a review, e.g. where they found the value. Empty means none.
const note = z
  .string({ error: 'note must be text' })
  .trim()
  .max(500, 'A note is at most 500 characters')
  .transform((s) => s || null)
  .nullable()
  .optional();
const updatedAt = z.iso.datetime({ error: 'updated_at is required: reload the page' });

// The value itself is checked against the field's type in services/extraction/reviewRules.js.
const reviewFieldBody = z.discriminatedUnion(
  'action',
  [
    z.object({ action: z.literal('confirm'), note, updated_at: updatedAt }),
    z.object({
      action: z.literal('edit'),
      value: z.unknown().nonoptional('value is required (null if the vendor did not state it)'),
      unit: z.string({ error: 'unit must be text' }).nullable().optional(),
      note,
      updated_at: updatedAt,
    }),
  ],
  { error: "action must be 'confirm' or 'edit'" }
);

module.exports = { proposalIdParams, fieldIdParams, reviewFieldBody };
