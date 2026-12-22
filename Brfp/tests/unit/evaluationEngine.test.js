// The deterministic evaluation engine (P1.9): the roadmap's worked example, then each formula,
// comparison and rule on its own. Pure functions, no database.
const { evaluate, CLOSE_GAP } = require('../../src/evaluation/engine');
const { judge, numberIn } = require('../../src/evaluation/requirements');
const { convert, normalizeUnit } = require('../../src/evaluation/units');
const F = require('../../src/evaluation/formulas');

const CRITERIA = [
  { key: 'technical', weight: 35, params: {} },
  { key: 'price', weight: 30, params: {} },
  { key: 'delivery', weight: 15, params: {} },
  { key: 'warranty', weight: 10, params: {} },
  { key: 'payment_terms', weight: 10, params: {} },
];
// The laptop RFP of roadmap §5.5: 32 GB / 1 TB / i7 mandatory, 3-year warranty, 30-day delivery.
const REQUIREMENTS = [
  {
    id: 1,
    category: 'technical',
    description: 'RAM',
    is_mandatory: true,
    comparator: '>=',
    target_value: 32,
    unit: 'GB',
  },
  {
    id: 2,
    category: 'technical',
    description: 'SSD',
    is_mandatory: true,
    comparator: '>=',
    target_value: 1,
    unit: 'TB',
  },
  {
    id: 3,
    category: 'technical',
    description: 'CPU',
    is_mandatory: true,
    comparator: 'includes',
    target_value: 'i7',
    unit: null,
  },
  {
    id: 4,
    category: 'warranty',
    description: 'Warranty',
    is_mandatory: false,
    comparator: '>=',
    target_value: 3,
    unit: 'years',
  },
  {
    id: 5,
    category: 'delivery',
    description: 'Delivery',
    is_mandatory: false,
    comparator: '<=',
    target_value: 30,
    unit: 'days',
  },
];

let nextField = 1;
// A proposal from its facts and its value per requirement ({ 1: ['32', 'GB'] }).
function proposal(id, facts, reqs = {}) {
  const fields = Object.entries({
    currency: 'USD',
    prices_include_tax: true,
    advance_payment_percent: 0,
    ...facts,
  }).map(([field_key, value]) => ({
    id: nextField++,
    field_key,
    value,
    unit: null,
    verification: 'human_verified',
  }));
  for (const [rid, [value, unit]] of Object.entries(reqs)) {
    fields.push({
      id: nextField++,
      field_key: 'requirement',
      requirement_id: Number(rid),
      value,
      unit,
      verification: 'verified',
      evidence_quote: `quote ${rid}`,
      evidence_locator: 'page 3',
    });
  }
  return { id, vendor: { name: `Vendor ${id}` }, fields };
}
const goodSpecs = { 1: [32, 'GB'], 2: ['1 TB', null], 3: ['Intel Core i7-1365U', null] };
const A = () =>
  proposal(
    1,
    { total_price: 62500, delivery_days: 25, warranty_months: 36, payment_net_days: 30 },
    goodSpecs
  );
const B = () =>
  proposal(
    2,
    { total_price: 58000, delivery_days: 20, warranty_months: 36, payment_net_days: 30 },
    {
      ...goodSpecs,
      1: ['16GB DDR5', null],
    }
  );
const C = () =>
  proposal(
    3,
    { total_price: 60000, delivery_days: 40, warranty_months: 36, payment_net_days: 45 },
    goodSpecs
  );
const run = (proposals, over = {}) =>
  evaluate({
    rfp: { currency: 'USD' },
    criteria: CRITERIA,
    requirements: REQUIREMENTS,
    proposals,
    ...over,
  });
const byId = (out, id) => out.results.find((r) => r.proposal_id === id);
const scoreOf = (r, key) => r.scores.find((s) => s.criterion_key === key);

describe('the worked example of roadmap §5.5', () => {
  const out = run([A(), B(), C()]);

  test('A 93.8 ranks first, C 92.5 second, B is disqualified for 16 GB RAM', () => {
    expect(byId(out, 1)).toMatchObject({ status: 'ranked', rank: 1, total: 93.8 });
    expect(byId(out, 3)).toMatchObject({ status: 'ranked', rank: 2, total: 92.5 });
    expect(byId(out, 2)).toMatchObject({
      status: 'disqualified',
      rank: null,
      total: null,
      scores: [],
    });
    expect(byId(out, 2).reasons).toEqual([
      expect.objectContaining({
        requirement_id: 1,
        text: 'Mandatory requirement "RAM" not met: 16 GB; asked >= 32 GB',
        quote: 'quote 1',
        locator: 'page 3',
      }),
    ]);
  });

  test('each score, weight and explanation', () => {
    const a = byId(out, 1);
    expect(a.scores.map((s) => [s.criterion_key, s.score, s.weighted])).toEqual([
      ['technical', 100, 35],
      ['price', 96, 28.8],
      ['delivery', 100, 15],
      ['warranty', 100, 10],
      ['payment_terms', 50, 5],
    ]);
    expect(scoreOf(a, 'price').explanation).toBe(
      'Lowest compliant price 60,000 ÷ this price 62,500 × 100 = 96'
    );
    const c = byId(out, 3);
    expect(scoreOf(c, 'delivery')).toMatchObject({
      score: 66.67,
      weighted: 10,
      explanation: '40 days, 10 over the required 30: 100 − 10 × 3.3 = 66.7',
    });
    expect(scoreOf(c, 'payment_terms').score).toBe(75);
  });

  test('the disqualified vendor is cheaper but does not set the lowest price', () => {
    expect(scoreOf(byId(out, 3), 'price').score).toBe(100);
  });

  test('recommends A, 1.3 points ahead: a close call', () => {
    expect(out.recommendation).toEqual({
      proposal_id: 1,
      total: 93.8,
      gap: 1.3,
      close: true,
      tie: false,
    });
    expect(out.context).toEqual({
      currency: 'USD',
      required_delivery_days: 30,
      required_warranty_months: 36,
      preferred_net_days: 60,
    });
  });

  test('the same input always gives the same output', () => {
    expect(run([A(), B(), C()]).results.map((r) => r.total)).toEqual(
      out.results.map((r) => r.total)
    );
  });
});

describe('units', () => {
  test.each([
    [1, 'TB', 'GB', 1024],
    [512, 'MB', 'GB', 0.5],
    [3, 'years', 'months', 36],
    [2, 'weeks', 'days', 14],
    [36, 'Months', 'yr', 3],
  ])('%s %s = %s %s', (v, from, to, expected) => {
    expect(convert(v, from, to).value).toBeCloseTo(expected, 6);
    expect(convert(v, from, to).converted).toBe(true);
  });
  test('the same unit, or a missing one, is not converted; unrelated units cannot be', () => {
    expect(convert(5, 'GHz', 'ghz')).toEqual({ value: 5, converted: false });
    expect(convert(5, null, 'GB')).toEqual({ value: 5, converted: false });
    expect(convert(5, 'GB', 'days')).toBeNull();
    expect(convert(5, 'cores', 'GHz')).toBeNull();
  });
  test('normalizeUnit', () => {
    expect(['Days', ' years ', 'GB', 'mo', '', null].map(normalizeUnit)).toEqual([
      'day',
      'year',
      'gb',
      'month',
      null,
      null,
    ]);
  });
  test('a known unit followed by other words is that unit; other text is kept whole', () => {
    expect(
      [
        'months on-site',
        'Years (on-site)',
        'GB DDR5',
        'yrs, comprehensive',
        'per month',
        'cores',
      ].map(normalizeUnit)
    ).toEqual(['month', 'year', 'gb', 'year', 'per month', 'core']);
    expect(convert(36, 'months on-site', 'years')).toEqual({ value: 3, converted: true });
    expect(convert(5, 'per month', 'month')).toBeNull();
  });
});

describe('judging one requirement', () => {
  const req = (comparator, target_value, unit = null) => ({ comparator, target_value, unit });
  test.each([
    [req('>=', 32, 'GB'), { value: 32, unit: 'GB' }, 'met'],
    [req('>=', 32, 'GB'), { value: 31.9, unit: 'GB' }, 'not_met'],
    [req('<=', 30, 'days'), { value: 4, unit: 'weeks' }, 'met'],
    [req('<=', 30, 'days'), { value: 5, unit: 'weeks' }, 'not_met'],
    [req('>=', 1, 'TB'), { value: 1000, unit: 'GB' }, 'met'], // within the 2.5% conversion tolerance
    [req('>=', 1, 'TB'), { value: 960, unit: 'GB' }, 'not_met'],
    [req('=', 16, 'GB'), { value: '16 GB', unit: null }, 'met'],
    [req('=', 'Windows 11 Pro'), { value: ' windows 11  pro ' }, 'met'],
    [req('=', 'Windows 11 Pro'), { value: 'Windows 11 Home' }, 'not_met'],
    [req('includes', 'i7'), { value: 'Core I7' }, 'met'],
    [req('includes', 'i7'), { value: 'Core i5' }, 'not_met'],
    [req('=', 'yes'), { value: true }, 'met'],
    [req('=', 'yes'), { value: 'No' }, 'not_met'],
    [req('=', 'yes'), { value: 'maybe' }, 'cannot_compare'],
    [req('>=', 32, 'GB'), { value: 'plenty' }, 'cannot_compare'],
    [req('>=', 2, 'GHz'), { value: 4, unit: 'cores' }, 'cannot_compare'],
    [req('>=', 32, 'GB'), { value: '2 x 16 GB' }, 'cannot_compare'],
    [req('<=', 30, 'days'), { value: '5 to 7 days' }, 'cannot_compare'],
    [req('>=', 32, 'GB'), { value: null }, 'not_stated'],
    [req('>=', 32, 'GB'), undefined, 'not_stated'],
    [req(null, null), { value: 'x' }, 'no_target'],
    [req('>=', null), { value: 1 }, 'no_target'],
  ])('%j with %j → %s', (requirement, field, expected) => {
    expect(judge(requirement, field).result).toBe(expected);
  });
  test('a value without a unit takes the target unit, and says so', () => {
    expect(judge(req('>=', 32, 'GB'), { value: 32 }).flags).toEqual([
      'The vendor gave no unit; GB assumed',
    ]);
  });
  test('numberIn', () => {
    expect(
      ['32 GB', '1,024', '2.5TB', 'about 32', '32 GB RAM', '16GB DDR5', '2 x 16 GB', '1.5.2'].map(
        numberIn
      )
    ).toEqual([
      { number: 32, unit: 'GB' },
      { number: 1024, unit: null },
      { number: 2.5, unit: 'TB' },
      null,
      { number: 32, unit: 'GB' },
      { number: 16, unit: 'GB' },
      { number: 2, unit: 'x' },
      { number: 1.5, unit: null },
    ]);
  });
});

describe('formulas', () => {
  test.each([
    [{ delivery_days: 30 }, 30, 100],
    [{ delivery_days: 45 }, 30, 50],
    [{ delivery_days: 60 }, 30, 0],
    [{ delivery_days: 90 }, 30, 0], // floor 0
  ])('delivery %j with %s required → %s', (n, requiredDays, expected) => {
    expect(F.deliveryScore(n, { requiredDays }).score).toBeCloseTo(expected, 6);
  });
  test('delivery without a required time is relative to the fastest', () => {
    expect(F.deliveryScore({ delivery_days: 40 }, { requiredDays: null, fastest: 20 }).score).toBe(
      50
    );
  });
  test.each([
    [{ warranty_months: 36 }, 36, 100],
    [{ warranty_months: 48 }, 36, 100],
    [{ warranty_months: 24 }, 36, 66.67],
  ])('warranty %j with %s required → %s', (n, requiredMonths, expected) => {
    expect(F.warrantyScore(n, { requiredMonths }).score).toBeCloseTo(expected, 1);
  });
  test('warranty without a requirement is relative to the longest', () => {
    expect(
      F.warrantyScore({ warranty_months: 12 }, { requiredMonths: null, longest: 24 }).score
    ).toBe(50);
  });
  test.each([
    [{ payment_net_days: 30, advance_payment_percent: 0 }, 50],
    [{ payment_net_days: 90, advance_payment_percent: 0 }, 100], // capped
    [{ payment_net_days: 60, advance_payment_percent: 20 }, 80],
  ])('payment %j → %s', (n, expected) => {
    expect(F.paymentScore(n, { preferredNetDays: 60 }).score).toBeCloseTo(expected, 6);
  });
  test('payment explanation shows the cap and the advance', () => {
    expect(
      F.paymentScore({ payment_net_days: 90, advance_payment_percent: 0 }, { preferredNetDays: 60 })
        .explanation
    ).toBe('Net 90 days ÷ preferred 60 × 100 = 100 (capped)');
    expect(
      F.paymentScore(
        { payment_net_days: 60, advance_payment_percent: 20 },
        { preferredNetDays: 60 }
      ).explanation
    ).toBe('Net 60 days ÷ preferred 60 × 100 = 100; 20% paid in advance: × 0.8 = 80');
  });
  test.each([
    [
      'delivery',
      () => F.deliveryScore({ delivery_days: null }, { requiredDays: 30 }),
      'Delivery time missing',
    ],
    [
      'warranty',
      () => F.warrantyScore({ warranty_months: null }, { requiredMonths: 36 }),
      'Warranty missing',
    ],
    [
      'payment',
      () => F.paymentScore({ payment_net_days: null }, { preferredNetDays: 60 }),
      'Payment terms missing',
    ],
    [
      'price',
      () => F.priceScore({ total_price: null }, { lowest: 1, currency: 'USD' }),
      'Total price missing',
    ],
  ])('missing %s → 0 and flagged', (_, fn, flag) => {
    expect(fn()).toMatchObject({ score: 0, flags: [flag] });
  });
  test('advance payment not stated: none assumed, flagged', () => {
    expect(
      F.paymentScore(
        { payment_net_days: 60, advance_payment_percent: null },
        { preferredNetDays: 60 }
      )
    ).toMatchObject({
      score: 100,
      flags: ['Advance payment not stated; none assumed'],
    });
  });

  describe('price: compared including tax, never across currencies', () => {
    test.each([
      [{ total_price: 100, prices_include_tax: true }, 100, []],
      [{ total_price: 100, prices_include_tax: false, tax_rate_percent: 18 }, 118, []],
      [
        { total_price: 100, prices_include_tax: false, tax_rate_percent: null },
        100,
        ['Tax is not included and its rate is not stated: price compared as stated'],
      ],
      [
        { total_price: 100, prices_include_tax: null },
        100,
        ['Whether the price includes tax is not stated: price compared as stated'],
      ],
      [{ total_price: 0 }, null, null],
    ])('%j → %s', (n, price, flags) => {
      const p = F.comparablePrice(n);
      if (price === null) expect(p).toBeNull();
      else expect(p).toMatchObject({ price: expect.closeTo(price, 6), flags });
    });
    test('a price excluding tax is raised by the rate before comparing', () => {
      const s = F.priceScore(
        { total_price: 100, currency: 'USD', prices_include_tax: false, tax_rate_percent: 18 },
        { lowest: 100, currency: 'USD' }
      );
      expect(s.score).toBeCloseTo(84.75, 2);
      expect(s.explanation).toBe(
        'Lowest compliant price 100 ÷ this price 118 (100 + 18% tax) × 100 = 84.7'
      );
    });
    test('another currency: 0 and flagged for a person', () => {
      const s = F.priceScore(
        { total_price: 100, currency: 'EUR', prices_include_tax: true },
        { lowest: 90, currency: 'USD' }
      );
      expect(s).toMatchObject({ score: 0, flags: ['Different currency (EUR): compare by hand'] });
    });
    test('no currency stated: the comparison currency is assumed and flagged', () => {
      const s = F.priceScore(
        { total_price: 100, currency: null, prices_include_tax: true },
        { lowest: 100, currency: 'USD' }
      );
      expect(s).toMatchObject({ score: 100, flags: ['Currency not stated; USD assumed'] });
    });
  });

  test('technical: share met, unmeasurable requirements left out, doubts flagged', () => {
    const s = F.technicalScore([
      { result: 'met' },
      { result: 'not_met' },
      { result: 'cannot_compare' },
      { result: 'not_stated' },
      { result: 'no_target' },
    ]);
    expect(s.score).toBe(25);
    expect(s.explanation).toBe('1 of 4 measurable technical requirements met: 25');
    expect(s.flags).toEqual([
      '1 requirement(s) could not be compared by code: check by hand',
      '1 requirement(s) not stated by the vendor',
    ]);
    expect(F.technicalScore([{ result: 'no_target' }]).score).toBe(100);
  });
});

describe('rules of the engine', () => {
  test('a mandatory requirement the vendor did not state disqualifies', () => {
    const p = proposal(1, { total_price: 1 }, { 2: ['1 TB', null], 3: ['i7', null] });
    expect(byId(run([p]), 1)).toMatchObject({
      status: 'disqualified',
      reasons: [
        expect.objectContaining({
          text: 'Mandatory requirement "RAM" not stated: Not stated by the vendor',
        }),
      ],
    });
  });

  test('a mandatory requirement code cannot compare does not disqualify, but is flagged', () => {
    const p = proposal(1, { total_price: 1 }, { ...goodSpecs, 1: ['plenty of memory', null] });
    const r = byId(run([p]), 1);
    expect(r.status).toBe('ranked');
    expect(r.reasons[0].text).toMatch(
      /^Mandatory requirement "RAM" could not be checked by code: check it by hand/
    );
    expect(scoreOf(r, 'technical').score).toBeCloseTo(66.67, 2);
  });

  test('a price in another currency is not the lowest and is flagged', () => {
    const eur = proposal(1, { total_price: 1000, currency: 'EUR', delivery_days: 10 }, goodSpecs);
    const usd = proposal(2, { total_price: 5000, delivery_days: 10 }, goodSpecs);
    const out = run([eur, usd]);
    expect(scoreOf(byId(out, 1), 'price')).toMatchObject({ score: 0 });
    expect(scoreOf(byId(out, 2), 'price').score).toBe(100);
  });

  test('without an RFP currency, the most common one among compliant proposals is used', () => {
    const out = run(
      [
        proposal(1, { total_price: 100, currency: 'EUR' }, goodSpecs),
        proposal(2, { total_price: 100, currency: 'INR' }, goodSpecs),
        proposal(3, { total_price: 100, currency: 'INR' }, goodSpecs),
      ],
      { rfp: { currency: null } }
    );
    expect(out.context.currency).toBe('INR');
  });

  test('criteria params override the requirements and defaults', () => {
    const criteria = CRITERIA.map((c) =>
      c.key === 'delivery'
        ? { ...c, params: { required_days: 50 } }
        : c.key === 'payment_terms'
          ? { ...c, params: { preferred_net_days: 30 } }
          : c
    );
    const out = run([C()], { criteria });
    expect(scoreOf(byId(out, 3), 'delivery').score).toBe(100);
    expect(scoreOf(byId(out, 3), 'payment_terms').score).toBe(100);
  });

  test('without delivery or warranty requirements the scores are relative', () => {
    const out = run([A(), C()], {
      requirements: REQUIREMENTS.filter((r) => r.category === 'technical'),
    });
    expect(out.context.required_delivery_days).toBeNull();
    expect(scoreOf(byId(out, 3), 'delivery').score).toBeCloseTo(62.5, 6); // 25 ÷ 40
  });

  test('equal totals share a rank and are a tie', () => {
    const out = run([A(), { ...A(), id: 9 }]);
    expect(out.results.map((r) => r.rank)).toEqual([1, 1]);
    expect(out.recommendation).toMatchObject({ tie: true, close: true, gap: 0 });
  });

  test(`a gap of ${CLOSE_GAP} points or more is not close`, () => {
    const cheap = proposal(
      4,
      { total_price: 50000, delivery_days: 25, warranty_months: 36, payment_net_days: 60 },
      goodSpecs
    );
    expect(run([A(), cheap]).recommendation).toMatchObject({ proposal_id: 4, close: false });
  });

  test('nobody compliant: no recommendation', () => {
    expect(run([B()]).recommendation).toBeNull();
  });

  test('the values used are listed with their field ids', () => {
    const r = byId(run([A()]), 1);
    expect(r.inputs.find((i) => i.key === 'total_price')).toMatchObject({
      value: 62500,
      verification: 'human_verified',
      field_id: expect.any(Number),
    });
    // The warranty and delivery requirements were not answered: not stated, not mandatory.
    expect(r.requirements.map((j) => j.result)).toEqual([
      'met',
      'met',
      'met',
      'not_stated',
      'not_stated',
    ]);
  });
});
