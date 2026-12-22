// Evaluations (P1.9) against the real database: the roadmap's laptop example run through the
// API, what is stored (a snapshot that later changes do not touch), which proposals are left
// out and why, when an evaluation is out of date, and when one cannot run.
const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const models = require('../../src/models/index');
const { createRfp } = require('../../src/services/rfpService');
const { DEFAULT_CRITERIA } = require('../../src/services/rfpContent');
const { loginAs } = require('../support/integrationAuth');

const {
  Vendor,
  Proposal,
  RfpRequirement,
  EvaluationCriterion,
  ProposalExtraction,
  ExtractedField,
  Evaluation,
  EvaluationResult,
  EvaluationScore,
  AuditLog,
} = models;

let rfp, buyer, evaluator, reqs, A, B, C, D;

async function addProposal(name, status, facts, specs) {
  const vendor = await Vendor.create({
    vendor_name: name,
    vendor_email: `sales@${name.toLowerCase()}.example`,
    description: 'IT',
  });
  const proposal = await Proposal.create({ rfp_id: rfp.id, vendor_id: vendor.id, status });
  const run = await ProposalExtraction.create({
    proposal_id: proposal.id,
    status: 'succeeded',
    prompt_id: 'extract_proposal',
    prompt_version: 'v1',
    model: 'm',
    input_hash: 'a'.repeat(64),
    page_count: 1,
    input_chars: 100,
  });
  const base = { extraction_id: run.id, proposal_id: proposal.id, verification: 'human_verified' };
  await ExtractedField.bulkCreate([
    ...Object.entries({
      currency: 'USD',
      prices_include_tax: true,
      advance_payment_percent: 0,
      ...facts,
    }).map(([field_key, value]) => ({ ...base, field_key, value })),
    ...specs.map((value, i) => ({
      ...base,
      field_key: 'requirement',
      item_index: i,
      requirement_id: reqs[i].id,
      value,
      verification: 'verified',
      evidence_quote: `${value} (as written)`,
      evidence_locator: 'page 3',
    })),
  ]);
  return proposal;
}

const evaluations = (agent = buyer) => agent.get(`/api/v1/rfps/${rfp.id}/evaluations`);
const runEvaluation = (agent = buyer) => agent.post(`/api/v1/rfps/${rfp.id}/evaluations`).send({});
const resultOf = (data, proposal) =>
  data.current.results.find((r) => r.proposal_id === proposal.id);

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  rfp = await createRfp({
    userPrompt: '50 laptops',
    sections: [],
    criteria: DEFAULT_CRITERIA.map((c) => ({ ...c, params: {} })),
  });
  await rfp.update({ status: 'sent', currency: 'USD' });
  const req = (position, category, description, comparator, target_value, unit, is_mandatory) => ({
    rfp_id: rfp.id,
    position,
    category,
    description,
    comparator,
    target_value,
    unit,
    is_mandatory,
    source: 'user',
  });
  reqs = await RfpRequirement.bulkCreate([
    req(1, 'technical', 'RAM', '>=', 32, 'GB', true),
    req(2, 'technical', 'SSD', '>=', 1, 'TB', true),
    req(3, 'technical', 'CPU', 'includes', 'i7', null, true),
    req(4, 'warranty', 'Warranty', '>=', 3, 'years', false),
    req(5, 'delivery', 'Delivery', '<=', 30, 'days', false),
  ]);
  const specs = ['32 GB', '1 TB', 'Intel Core i7'];
  A = await addProposal(
    'Alpha',
    'verified',
    { total_price: 62500, delivery_days: 25, warranty_months: 36, payment_net_days: 30 },
    specs
  );
  B = await addProposal(
    'Bravo',
    'verified',
    { total_price: 58000, delivery_days: 20, warranty_months: 36, payment_net_days: 30 },
    ['16GB DDR5', '1 TB', 'i7']
  );
  C = await addProposal(
    'Charlie',
    'verified',
    { total_price: 60000, delivery_days: 40, warranty_months: 36, payment_net_days: 45 },
    specs
  );
  D = await addProposal('Delta', 'needs_review', { total_price: 1000 }, specs);
  buyer = await loginAs(app, 'buyer');
  evaluator = await loginAs(app, 'evaluator');
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

describe('running an evaluation', () => {
  test('the laptop example: Alpha 93.8 first, Charlie 92.5, Bravo disqualified, Delta not reviewed', async () => {
    const res = await runEvaluation();
    expect(res.status).toBe(201);
    const data = res.body.data;
    expect(data.stale).toBe(false);
    expect(data.reviewed_proposals).toBe(3);
    expect(data.current.results.map((r) => [r.vendor.name, r.status, r.rank, r.total])).toEqual([
      ['Alpha', 'ranked', 1, 93.8],
      ['Charlie', 'ranked', 2, 92.5],
      ['Bravo', 'disqualified', null, null],
      ['Delta', 'excluded', null, null],
    ]);
    expect(data.current.recommendation).toEqual({
      proposal_id: A.id,
      total: 93.8,
      gap: 1.3,
      close: true,
      tie: false,
    });
    expect(resultOf(data, B).reasons[0]).toMatchObject({
      text: 'Mandatory requirement "RAM" not met: 16 GB; asked >= 32 GB',
      quote: '16GB DDR5 (as written)',
      locator: 'page 3',
    });
    expect(resultOf(data, D).reasons).toEqual([
      { text: 'Review not complete (status: needs review)' },
    ]);
    expect(
      resultOf(data, C).scores.map((s) => [s.criterion_key, s.weight, s.score, s.weighted])
    ).toEqual([
      ['technical', 35, 100, 35],
      ['price', 30, 100, 30],
      ['delivery', 15, 66.67, 10],
      ['warranty', 10, 100, 10],
      ['payment_terms', 10, 75, 7.5],
    ]);
    expect(data.current.created_by.name).toBe('buyer');
    expect(data.current.context).toMatchObject({
      currency: 'USD',
      required_delivery_days: 30,
      required_warranty_months: 36,
    });
  });

  test('stores the run, its snapshot and an audit row', async () => {
    await runEvaluation(evaluator);
    const evaluation = await Evaluation.findOne();
    expect(evaluation).toMatchObject({
      rfp_id: rfp.id,
      engine_version: 'v2',
      recommended_proposal_id: A.id,
    });
    expect(evaluation.config.criteria.map((c) => c.key)).toEqual(
      DEFAULT_CRITERIA.map((c) => c.key)
    );
    expect(evaluation.config.requirements).toHaveLength(5);
    expect(await EvaluationResult.count()).toBe(4);
    expect(await EvaluationScore.count()).toBe(10); // 5 criteria × 2 ranked proposals
    expect(await AuditLog.findOne({ where: { action: 'evaluation.run' } })).toMatchObject({
      entity_type: 'evaluation',
      entity_id: evaluation.id,
      after: {
        rfp_id: rfp.id,
        ranked: 2,
        disqualified: 1,
        excluded: 1,
        recommended_proposal_id: A.id,
      },
    });
  });

  test('GET shows the latest evaluation; nothing yet before the first run', async () => {
    let res = await evaluations(evaluator);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      current: null,
      stale: false,
      runs: [],
      reviewed_proposals: 3,
    });

    await runEvaluation();
    res = await evaluations();
    expect(res.body.data.current.results).toHaveLength(4);
    expect(res.body.data.runs).toHaveLength(1);
  });
});

describe('out of date', () => {
  test('a changed reviewed value makes it stale; the old run keeps what it said', async () => {
    await runEvaluation();
    await ExtractedField.update(
      { value: 50000 },
      { where: { proposal_id: C.id, field_key: 'total_price' } }
    );
    let res = await evaluations();
    expect(res.body.data.stale).toBe(true);
    expect(resultOf(res.body.data, C).total).toBe(92.5);

    res = await runEvaluation();
    expect(res.body.data.stale).toBe(false);
    expect(res.body.data.runs).toHaveLength(2);
    expect(res.body.data.current.recommendation.proposal_id).toBe(C.id);
    const first = await EvaluationResult.findOne({
      where: { evaluation_id: 1, proposal_id: C.id },
    });
    expect(Number(first.total)).toBe(92.5);
  });

  test.each([
    [
      'a proposal finishing its review',
      () => Proposal.update({ status: 'verified' }, { where: { id: D.id } }),
    ],
    [
      'a proposal reopened for review',
      () => Proposal.update({ status: 'needs_review' }, { where: { id: A.id } }),
    ],
    [
      'a weight',
      () =>
        EvaluationCriterion.update({ weight: 25 }, { where: { rfp_id: rfp.id, key: 'technical' } }),
    ],
    [
      'a requirement',
      () => RfpRequirement.update({ target_value: 64 }, { where: { id: reqs[0].id } }),
    ],
  ])('%s makes it stale', async (_, change) => {
    await runEvaluation();
    await change();
    expect((await evaluations()).body.data.stale).toBe(true);
  });
});

describe('when an evaluation cannot run', () => {
  test('an RFP that was not sent: 409', async () => {
    await rfp.update({ status: 'draft' });
    const res = await runEvaluation();
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RFP_NOT_SENT');
  });

  test('no reviewed proposal: 409', async () => {
    await Proposal.update({ status: 'needs_review' }, { where: { rfp_id: rfp.id } });
    const res = await runEvaluation();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'NOTHING_TO_EVALUATE',
      message: 'No proposal has a completed review yet: review the extracted values first',
    });
    expect(await Evaluation.count()).toBe(0);
  });

  test('weights that do not add up to 100: 409', async () => {
    await EvaluationCriterion.update(
      { weight: 25 },
      { where: { rfp_id: rfp.id, key: 'technical' } }
    );
    const res = await runEvaluation();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'CRITERIA_INVALID',
      message: 'The criteria weights add up to 90, not 100',
    });
  });

  test('an unknown RFP: 404', async () => {
    expect((await buyer.post('/api/v1/rfps/999/evaluations').send({})).status).toBe(404);
    expect((await buyer.get('/api/v1/rfps/999/evaluations')).status).toBe(404);
  });

  test('if the audit row cannot be written, nothing is stored', async () => {
    const spy = jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('disk full'));
    try {
      expect((await runEvaluation()).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await Evaluation.count()).toBe(0);
    expect(await EvaluationResult.count()).toBe(0);
  });
});

describe('what if (P2.6): other weights, calculated and never stored', () => {
  const PRICE_HEAVY = { technical: 20, price: 60, delivery: 10, warranty: 5, payment_terms: 5 };
  const whatIf = (weights, agent = buyer) =>
    agent.post(`/api/v1/rfps/${rfp.id}/evaluations/what-if`).send({ weights });
  const rows = async () => ({
    evaluations: await Evaluation.count(),
    results: await EvaluationResult.count(),
    audit: await AuditLog.count(),
  });

  test('more weight on price puts Charlie first; the RFP and its evaluations do not change', async () => {
    const before = await rows();
    const res = await whatIf(PRICE_HEAVY, evaluator);
    expect(res.status).toBe(200);
    const data = res.body.data;

    expect(
      data.results.map((r) => [
        r.vendor.name,
        r.now.rank,
        r.now.total,
        r.what_if.rank,
        r.what_if.total,
      ])
    ).toEqual([
      ['Charlie', 2, 92.5, 1, 95.42],
      ['Alpha', 1, 93.8, 2, 95.1],
      ['Bravo', null, null, null, null],
    ]);
    expect(data.results[2].what_if.status).toBe('disqualified');
    expect(data.recommendation).toMatchObject({ proposal_id: A.id, total: 93.8 });
    expect(data.what_if_recommendation).toMatchObject({
      proposal_id: C.id,
      total: 95.42,
      close: true,
    });
    expect(data.criteria).toEqual([
      { key: 'technical', weight: 35, what_if_weight: 20 },
      { key: 'price', weight: 30, what_if_weight: 60 },
      { key: 'delivery', weight: 15, what_if_weight: 10 },
      { key: 'warranty', weight: 10, what_if_weight: 5 },
      { key: 'payment_terms', weight: 10, what_if_weight: 5 },
    ]);
    expect(data.results[0].scores.find((s) => s.criterion_key === 'price')).toEqual({
      criterion_key: 'price',
      score: 100,
      weighted: 60,
    });
    expect(data.excluded).toEqual([
      expect.objectContaining({
        proposal_id: D.id,
        reasons: [{ text: 'Review not complete (status: needs review)' }],
      }),
    ]);

    expect(await rows()).toEqual(before);
    expect(
      (await EvaluationCriterion.findAll({ order: [['id', 'ASC']] })).map((c) => Number(c.weight))
    ).toEqual([35, 30, 15, 10, 10]);
  });

  test("the RFP's own weights give the same ranking as a stored evaluation", async () => {
    const stored = (await runEvaluation()).body.data.current.results;
    const own = Object.fromEntries(DEFAULT_CRITERIA.map((c) => [c.key, c.weight]));
    const { results } = (await whatIf(own)).body.data;
    for (const r of results) {
      const s = stored.find((x) => x.proposal_id === r.proposal_id);
      expect([r.now.rank, r.now.total, r.what_if.rank, r.what_if.total]).toEqual([
        s.rank,
        s.total,
        s.rank,
        s.total,
      ]);
    }
  });

  test.each([
    [
      'a missing criterion',
      { technical: 40, price: 30, delivery: 15, warranty: 15 },
      'weights.payment_terms',
    ],
    [
      'a criterion the RFP does not have',
      { ...PRICE_HEAVY, technical: 10, speed: 10 },
      'weights.speed',
    ],
    ['weights that do not add up to 100', { ...PRICE_HEAVY, price: 50 }, 'weights'],
  ])('%s: 400 with the field', async (_name, weights, field) => {
    const res = await whatIf(weights);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.errors.map((e) => e.field)).toContain(field);
  });

  test.each([
    ['a negative weight', { weights: { ...PRICE_HEAVY, technical: -5, price: 85 } }],
    ['a weight over 100', { weights: { technical: 120 } }],
    ['a weight that is not a number', { weights: { ...PRICE_HEAVY, price: '60' } }],
    ['other keys', { weights: PRICE_HEAVY, save: true }],
  ])('%s: 400', async (_name, body) => {
    const res = await buyer.post(`/api/v1/rfps/${rfp.id}/evaluations/what-if`).send(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  test('still works after a decision: it changes nothing', async () => {
    await rfp.update({ status: 'awarded' });
    const res = await whatIf(PRICE_HEAVY);
    expect(res.status).toBe(200);
    expect(res.body.data.rfp.status).toBe('awarded');
  });

  test('an RFP that was not sent: 409; no reviewed proposal: 409; unknown RFP: 404', async () => {
    await rfp.update({ status: 'approved' });
    expect((await whatIf(PRICE_HEAVY)).body.code).toBe('RFP_NOT_SENT');
    await rfp.update({ status: 'sent' });
    await Proposal.update({ status: 'needs_review' }, { where: {} });
    expect((await whatIf(PRICE_HEAVY)).body.code).toBe('NOTHING_TO_EVALUATE');
    const res = await buyer
      .post('/api/v1/rfps/9999/evaluations/what-if')
      .send({ weights: PRICE_HEAVY });
    expect(res.status).toBe(404);
  });
});
