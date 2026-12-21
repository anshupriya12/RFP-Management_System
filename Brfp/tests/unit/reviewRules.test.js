// Review rules (P1.8): what a person may enter for each field, and which reviews a new run
// keeps. Pure functions.
const { parseEdit, carryOverReviews } = require('../../src/services/extraction/reviewRules');
const { FIELDS } = require('../../src/services/extraction/fields');

const problems = (fn) => {
  try {
    fn();
  } catch (err) {
    return { status: err.status, errors: err.errors };
  }
  return null;
};

describe('parseEdit', () => {
  test.each([
    ['currency', ' eur ', { value: 'EUR', unit: null }],
    ['total_price', 62500.5, { value: 62500.5, unit: 'USD' }],
    ['prices_include_tax', false, { value: false, unit: null }],
    ['tax_rate_percent', 18, { value: 18, unit: '%' }],
    ['delivery_days', 21, { value: 21, unit: 'days' }],
    ['warranty_months', 36, { value: 36, unit: 'months' }],
    ['support_terms', '  24/7 phone support ', { value: '24/7 phone support', unit: null }],
    ['payment_net_days', 30, { value: 30, unit: 'days' }],
    ['advance_payment_percent', 0, { value: 0, unit: '%' }],
    ['validity_days', 90, { value: 90, unit: 'days' }],
  ])('%s: %j is stored with its fixed unit', (key, value, expected) => {
    expect(parseEdit(key, { value }, { currency: 'USD' })).toEqual(expected);
  });

  test('every extracted field can be edited', () => {
    for (const f of FIELDS) expect(() => parseEdit(f.key, { value: null })).not.toThrow();
  });

  test('null means "not stated" and has no unit', () => {
    expect(parseEdit('total_price', { value: null }, { currency: 'USD' })).toEqual({
      value: null,
      unit: null,
    });
  });

  test('a requirement keeps the unit the person gives, or none', () => {
    expect(parseEdit('requirement', { value: 32, unit: ' GB ' })).toEqual({
      value: 32,
      unit: 'GB',
    });
    expect(parseEdit('requirement', { value: 'Yes, on-site', unit: '' })).toEqual({
      value: 'Yes, on-site',
      unit: null,
    });
    expect(parseEdit('requirement', { value: true })).toEqual({ value: true, unit: null });
  });

  test('a line item is checked field by field and takes the currency', () => {
    const item = { description: 'Laptop', quantity: 2, unit_price: null, line_total: 10 };
    expect(parseEdit('line_item', { value: item }, { currency: 'INR' })).toEqual({
      value: item,
      unit: 'INR',
    });
    expect(problems(() => parseEdit('line_item', { value: { ...item, quantity: -1 } }))).toEqual({
      status: 400,
      errors: [{ field: 'value.quantity', message: 'Must be 0 or more' }],
    });
  });

  test.each([
    ['currency', 'Dollar', 'A currency is a 3-letter code, e.g. USD'],
    ['total_price', -5, 'Must be 0 or more'],
    ['total_price', '62500', 'Enter a number'],
    ['prices_include_tax', 'yes', 'Choose yes or no'],
    ['tax_rate_percent', 101, 'A percentage is at most 100'],
    ['delivery_days', 2.5, 'Days must be a whole number'],
    ['warranty_months', 1.5, 'Months must be a whole number'],
    ['support_terms', '   ', 'Cannot be empty'],
    ['support_terms', 'x'.repeat(501), 'At most 500 characters'],
    ['requirement', { a: 1 }, 'Enter a number, yes/no or a short text'],
  ])('%s: %j is refused', (key, value, message) => {
    expect(problems(() => parseEdit(key, { value }))).toEqual({
      status: 400,
      errors: [{ field: 'value', message }],
    });
  });

  test('a requirement unit over 40 characters is refused', () => {
    expect(problems(() => parseEdit('requirement', { value: 1, unit: 'u'.repeat(41) }))).toEqual({
      status: 400,
      errors: [{ field: 'unit', message: 'A unit is at most 40 characters' }],
    });
  });

  test('an unknown field cannot be edited', () => {
    expect(problems(() => parseEdit('margin', { value: 1 }))?.status).toBe(400);
  });
});

describe('carryOverReviews', () => {
  const fresh = (over) => ({
    field_key: 'total_price',
    item_index: 0,
    requirement_id: null,
    value: 62500,
    unit: 'USD',
    verification: 'verified',
    evidence_quote: 'Total: 62,500',
    ...over,
  });
  const reviewed = (over) => ({
    ...fresh(),
    ai_value: 62500,
    ai_unit: 'USD',
    ai_verification: 'verified',
    value: 60000,
    verification: 'human_edited',
    reviewed_by_user_id: 7,
    reviewed_at: new Date('2026-01-01'),
    review_note: 'discount',
    ...over,
  });

  test('a review is kept when the AI found the same value with the same quote', () => {
    const { rows, carried } = carryOverReviews([fresh()], [reviewed()]);
    expect(carried).toBe(1);
    expect(rows[0]).toMatchObject({
      value: 60000,
      verification: 'human_edited',
      ai_value: 62500,
      ai_verification: 'verified',
      reviewed_by_user_id: 7,
      review_note: 'discount',
    });
  });

  test('object values match whatever their key order (jsonb reorders keys)', () => {
    const item = { description: 'Laptop', quantity: 1, unit_price: 5, line_total: 5 };
    const stored = { line_total: 5, unit_price: 5, quantity: 1, description: 'Laptop' };
    const { carried } = carryOverReviews(
      [fresh({ field_key: 'line_item', value: item })],
      [reviewed({ field_key: 'line_item', ai_value: stored })]
    );
    expect(carried).toBe(1);
  });

  test.each([
    ['a different value', fresh({ value: 61000 })],
    ['a different quote', fresh({ evidence_quote: 'Total: 62,500 (revised)' })],
    ['another row', fresh({ item_index: 1 })],
    ['another requirement', fresh({ requirement_id: 3 })],
  ])('not kept for %s', (_, row) => {
    const { rows, carried } = carryOverReviews([row], [reviewed()]);
    expect(carried).toBe(0);
    expect(rows[0]).toEqual(row);
  });

  test('fields nobody reviewed are not carried', () => {
    expect(carryOverReviews([fresh()], [fresh()]).carried).toBe(0);
  });
});
