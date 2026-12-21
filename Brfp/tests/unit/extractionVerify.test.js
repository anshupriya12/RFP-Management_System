// Verification of extracted proposal fields (P1.7): the statuses are decided by code from the
// stored page text, whatever the model claims.
const {
  verifyExtraction,
  summarize,
  normalize,
  numbersIn,
  quoteOnPage,
} = require('../../src/services/extraction/verify');
const { FIELDS } = require('../../src/services/extraction/fields');

const PAGES = [
  {
    label: 'P1',
    document_id: 10,
    locator: 'page 1',
    content:
      'Commercial offer\nTotal price: USD 62,500 excl. VAT (VAT 18%).\nDelivery within 3 weeks of the order.\nWarranty: 3 years on-site.',
  },
  {
    label: 'P2',
    document_id: 11,
    locator: 'Prices!A1:D3',
    content:
      'Item | Qty | Unit price | Total\nLaptop | 50 | 1,200 | 60,000\nDock | 50 | 50 | 2,500',
  },
  {
    label: 'P3',
    document_id: 12,
    locator: 'email body',
    content: 'Our laptops come with 32 GB RAM, Intel “Core” i7 – 13th gen.',
  },
];
const REQUIREMENTS = [
  { label: 'R1', id: 101 },
  { label: 'R2', id: 102 },
];

const empty = () => Object.fromEntries(FIELDS.map((f) => [f.key, { value: null, evidence: null }]));
const ev = (page, quote) => ({ page, quote });
const extraction = (over = {}) => ({
  fields: {
    ...empty(),
    currency: { value: 'USD', evidence: ev('P1', 'Total price: USD 62,500') },
    total_price: { value: 62500, evidence: ev('P1', 'Total price: USD 62,500 excl. VAT') },
    tax_rate_percent: { value: 18, evidence: ev('P1', 'VAT 18%') },
    delivery_days: { value: 21, evidence: ev('P1', 'Delivery within 3 weeks of the order.') },
    ...over.fields,
  },
  line_items: over.line_items ?? [
    {
      description: 'Laptop',
      quantity: 50,
      unit_price: 1200,
      line_total: 60000,
      evidence: ev('P2', 'Laptop | 50 | 1,200 | 60,000'),
    },
    {
      description: 'Dock',
      quantity: 50,
      unit_price: 50,
      line_total: 2500,
      evidence: ev('P2', 'Dock | 50 | 50 | 2,500'),
    },
  ],
  requirements: over.requirements ?? [
    {
      requirement: 'R1',
      value: '32 GB',
      unit: 'GB',
      evidence: ev('P3', 'laptops come with 32 GB RAM'),
    },
  ],
});

const run = (data) => verifyExtraction(data, { pages: PAGES, requirements: REQUIREMENTS });
const field = (rows, key, index = 0) =>
  rows.find((r) => r.field_key === key && r.item_index === index);

test('a value whose quote is on the named page is verified, with that document and locator', () => {
  const rows = run(extraction());
  expect(field(rows, 'total_price')).toEqual({
    field_key: 'total_price',
    item_index: 0,
    requirement_id: null,
    value: 62500,
    unit: 'USD',
    evidence_document_id: 10,
    evidence_locator: 'page 1',
    evidence_quote: 'Total price: USD 62,500 excl. VAT',
    verification: 'verified',
    verification_note: null,
  });
  expect(field(rows, 'delivery_days')).toMatchObject({
    value: 21,
    unit: 'days',
    verification: 'verified',
  }); // converted: quote only
  expect(field(rows, 'line_item', 1)).toMatchObject({
    value: { description: 'Dock', quantity: 50, unit_price: 50, line_total: 2500 },
    verification: 'verified',
  });
});

test('a value the vendor did not state is missing, never assumed', () => {
  const rows = run(extraction());
  expect(field(rows, 'warranty_months')).toMatchObject({
    value: null,
    verification: 'missing',
    evidence_quote: null,
  });
  // R2 was not answered by the model at all: still one row, missing.
  expect(
    rows.filter((r) => r.field_key === 'requirement').map((r) => [r.requirement_id, r.verification])
  ).toEqual([
    [101, 'verified'],
    [102, 'missing'],
  ]);
});

test('an invented quote, an unknown page or no evidence is quote_not_found', () => {
  const rows = run(
    extraction({
      fields: {
        warranty_months: { value: 60, evidence: ev('P1', 'Warranty: 5 years on-site') },
        validity_days: { value: 90, evidence: ev('P9', 'valid for 90 days') },
        payment_net_days: { value: 30, evidence: null },
      },
    })
  );
  expect(field(rows, 'warranty_months')).toMatchObject({
    verification: 'quote_not_found',
    verification_note: 'quote not found on the page',
    evidence_document_id: 10,
  });
  expect(field(rows, 'validity_days')).toMatchObject({
    verification: 'quote_not_found',
    verification_note: 'unknown page label',
    evidence_document_id: null,
  });
  expect(field(rows, 'payment_net_days')).toMatchObject({
    verification: 'quote_not_found',
    verification_note: 'no evidence given',
  });
});

test('a quote from another page than the one named is not found', () => {
  const rows = run(
    extraction({
      fields: { total_price: { value: 62500, evidence: ev('P3', 'Total price: USD 62,500') } },
    })
  );
  expect(field(rows, 'total_price').verification).toBe('quote_not_found');
});

test('a number that is not in its own quote is inconsistent', () => {
  const rows = run(
    extraction({
      fields: { total_price: { value: 52500, evidence: ev('P1', 'Total price: USD 62,500') } },
    })
  );
  expect(field(rows, 'total_price')).toMatchObject({
    verification: 'inconsistent',
    verification_note: 'number not in the quote: 52500',
  });
});

test('a line whose quantity × unit price is not its total is inconsistent', () => {
  const pages = [
    ...PAGES,
    { label: 'P4', document_id: 13, locator: 'page 2', content: 'Monitor | 10 | 300 | 3,500' },
  ];
  const data = extraction({
    line_items: [
      {
        description: 'Monitor',
        quantity: 10,
        unit_price: 300,
        line_total: 3500,
        evidence: ev('P4', 'Monitor | 10 | 300 | 3,500'),
      },
    ],
  });
  const rows = verifyExtraction(data, { pages, requirements: REQUIREMENTS });
  expect(field(rows, 'line_item')).toMatchObject({
    verification: 'inconsistent',
    verification_note: 'quantity × unit price ≠ line total',
  });
});

test('line totals that do not add up to the total price make the total inconsistent', () => {
  const data = extraction({
    line_items: [
      {
        description: 'Dock',
        quantity: 50,
        unit_price: 50,
        line_total: 2500,
        evidence: ev('P2', 'Dock | 50 | 50 | 2,500'),
      },
    ],
  });
  const rows = run(data);
  expect(field(rows, 'line_item').verification).toBe('verified');
  expect(field(rows, 'total_price')).toMatchObject({
    verification: 'inconsistent',
    verification_note: 'line totals do not add up to the total price',
  });
});

test('line totals may add up to the total before tax or after it', () => {
  expect(field(run(extraction()), 'total_price').verification).toBe('verified'); // 60,000 + 2,500 = 62,500

  const pages = [
    ...PAGES,
    { label: 'P4', document_id: 13, locator: 'page 2', content: 'Grand total incl. VAT: 73,750' },
  ];
  const data = extraction({
    fields: { total_price: { value: 73750, evidence: ev('P4', 'Grand total incl. VAT: 73,750') } },
  });
  expect(
    field(verifyExtraction(data, { pages, requirements: REQUIREMENTS }), 'total_price').verification
  ).toBe('verified'); // 62,500 × 1.18
});

test('0 may be stated in words ("no advance payment")', () => {
  const pages = [
    ...PAGES,
    { label: 'P4', document_id: 13, locator: 'page 2', content: 'No advance payment is required.' },
  ];
  const data = extraction({
    fields: {
      advance_payment_percent: { value: 0, evidence: ev('P4', 'No advance payment is required.') },
    },
  });
  expect(
    field(verifyExtraction(data, { pages, requirements: REQUIREMENTS }), 'advance_payment_percent')
      .verification
  ).toBe('verified');
});

test('an answer for a requirement the RFP does not have is ignored', () => {
  const rows = run(
    extraction({
      requirements: [{ requirement: 'R7', value: 'x', unit: null, evidence: ev('P3', '32 GB') }],
    })
  );
  expect(rows.filter((r) => r.field_key === 'requirement')).toHaveLength(2);
});

test('summary counts', () => {
  const counts = summarize(run(extraction()));
  expect(counts).toMatchObject({ total: FIELDS.length + 2 + 2, verified: 7, missing: 7 });
});

describe('text and numbers', () => {
  test('quotes match across typographic quotes, dashes, spaces, case and table separators', () => {
    expect(quoteOnPage('Intel "Core" i7 - 13th GEN', PAGES[2].content)).toBe(true);
    expect(quoteOnPage('Laptop 50 1,200', PAGES[1].content)).toBe(true);
    expect(quoteOnPage('x', 'x')).toBe(false); // a single character proves nothing
    expect(normalize('A\u00a0 B\n\tC')).toBe('a b c');
  });

  test('numbers as vendors write them', () => {
    const has = (text, n) => numbersIn(text).has(n);
    expect(has('USD 62,500', 62500)).toBe(true);
    expect(has('62.500,00 EUR', 62500)).toBe(true);
    expect(has('62 500', 62500)).toBe(true);
    expect(has('Rs. 1,25,000', 125000)).toBe(true);
    expect(has("CHF 12'500.50", 12500.5)).toBe(true);
    expect(has('50 units at 900', 50) && has('50 units at 900', 900)).toBe(true);
    expect(has('USD 62,500', 52500)).toBe(false);
  });
});
