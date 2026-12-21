// What a person may enter when correcting an extracted value (P1.8). Pure: no I/O.
// Each field keeps the type and unit the extraction uses (fields.js), so evaluation (P1.9)
// reads reviewed and unreviewed values the same way. null means "not stated".
const { z } = require('zod');
const { FIELDS } = require('./fields');
const AppError = require('../../utils/AppError');

const amount = z.number({ error: 'Enter a number' }).finite().nonnegative('Must be 0 or more');
const wholeNumber = (what) =>
  z
    .number({ error: 'Enter a number' })
    .int(`${what} must be a whole number`)
    .nonnegative('Must be 0 or more')
    .max(100_000, 'Too large');
const percent = amount.max(100, 'A percentage is at most 100');
const text = (max) =>
  z
    .string({ error: 'Enter text' })
    .trim()
    .min(1, 'Cannot be empty')
    .max(max, `At most ${max} characters`);

const VALUE_SCHEMAS = {
  currency: z
    .string({ error: 'Enter a currency code' })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'A currency is a 3-letter code, e.g. USD'),
  total_price: amount,
  prices_include_tax: z.boolean({ error: 'Choose yes or no' }),
  tax_rate_percent: percent,
  delivery_days: wholeNumber('Days'),
  warranty_months: wholeNumber('Months'),
  support_terms: text(500),
  payment_net_days: wholeNumber('Days'),
  advance_payment_percent: percent,
  validity_days: wholeNumber('Days'),
  line_item: z.strictObject({
    description: text(500),
    quantity: amount.nullable(),
    unit_price: amount.nullable(),
    line_total: amount.nullable(),
  }),
  requirement: z.union([z.number().finite(), z.boolean(), text(500)], {
    error: 'Enter a number, yes/no or a short text',
  }),
};

const UNIT_OF = Object.fromEntries(FIELDS.map((f) => [f.key, f.unit ?? null]));
UNIT_OF.line_item = 'currency';

// → { value, unit } as stored. `currency` is the proposal's currency code (for money fields).
// Throws 400 VALIDATION_ERROR with the problems, in the format of middleware/validate.js.
function parseEdit(fieldKey, { value, unit }, { currency = null } = {}) {
  const schema = VALUE_SCHEMAS[fieldKey];
  if (!schema) throw new AppError(400, 'VALIDATION_ERROR', 'This field cannot be edited');
  if (value === null) return { value: null, unit: null };

  const errors = [];
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    for (const issue of parsed.error.issues)
      errors.push({ field: ['value', ...issue.path].join('.'), message: issue.message });

  let storedUnit;
  if (fieldKey === 'requirement') {
    const u = z
      .string()
      .trim()
      .max(40, 'A unit is at most 40 characters')
      .nullable()
      .optional()
      .safeParse(unit);
    if (!u.success) errors.push({ field: 'unit', message: u.error.issues[0].message });
    else storedUnit = u.data || null;
  } else {
    const fixed = UNIT_OF[fieldKey];
    storedUnit = fixed === 'currency' ? currency : fixed;
  }
  if (errors.length) throw new AppError(400, 'VALIDATION_ERROR', errors[0].message, { errors });
  return { value: parsed.data, unit: storedUnit };
}

// Statuses that block "review complete": code could not confirm the value against its quote.
const NEEDS_ACTION = ['quote_not_found', 'inconsistent', 'conflicting'];

// JSON with sorted keys: Postgres jsonb does not keep the key order of an object.
const canonical = (v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
        .join(',')}}`
    : JSON.stringify(v ?? null);

// A new run (a new document arrived) keeps a person's review of a field only where the AI
// found exactly the same thing as before: same field, same requirement, same value, same
// quote. Anything that changed is reviewed again.
// newRows: rows from verifyExtraction; previous: the reviewed fields of the previous run.
// Returns the rows to store and how many reviews were carried over.
function carryOverReviews(newRows, previous) {
  const keyOf = (r) => `${r.field_key}|${r.item_index ?? 0}|${r.requirement_id ?? ''}`;
  const reviewed = new Map(
    previous.filter((f) => f.verification.startsWith('human_')).map((f) => [keyOf(f), f])
  );
  let carried = 0;
  const rows = newRows.map((row) => {
    const old = reviewed.get(keyOf(row));
    if (
      !old ||
      canonical(old.ai_value) !== canonical(row.value) ||
      (old.evidence_quote ?? null) !== (row.evidence_quote ?? null)
    )
      return row;
    carried += 1;
    return {
      ...row,
      ai_value: row.value,
      ai_unit: row.unit,
      ai_verification: row.verification,
      value: old.value,
      unit: old.unit,
      verification: old.verification,
      reviewed_by_user_id: old.reviewed_by_user_id,
      reviewed_at: old.reviewed_at,
      review_note: old.review_note,
    };
  });
  return { rows, carried };
}

module.exports = { parseEdit, carryOverReviews, NEEDS_ACTION, UNIT_OF };
