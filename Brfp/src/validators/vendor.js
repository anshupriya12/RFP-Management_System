const { z } = require('zod');

const field = (name, max) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .min(1, `${name} is required`)
    .max(max, `${name} must be at most ${max} characters`);

// The name goes into email greetings, so it is a single line.
const vendor_name = field('Name', 200).refine((s) => !/[\r\n]/.test(s), 'Name must be one line');
const vendor_email = field('Email', 254).pipe(z.email('Please enter a valid email address'));
const description = field('Description', 2000);

const vendorIdParams = z.object({
  id: z.coerce
    .number({ error: 'id must be a positive integer' })
    .int('id must be a positive integer')
    .positive('id must be a positive integer'),
});

const createVendorBody = z.strictObject({ vendor_name, vendor_email, description });

// Only the fields to change, plus the updatedAt the client last saw: if someone else changed
// the vendor meanwhile, the update is refused instead of overwriting theirs.
const updateVendorBody = z
  .strictObject({
    updated_at: z.iso.datetime({ error: 'updated_at is required' }),
    vendor_name: vendor_name.optional(),
    vendor_email: vendor_email.optional(),
    description: description.optional(),
    is_active: z.boolean({ error: 'is_active must be true or false' }).optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change');

module.exports = { vendorIdParams, createVendorBody, updateVendorBody };
