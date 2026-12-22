// The decision about an RFP and its history (P1.10) against the real database: every outcome,
// when a reason is needed, what cannot be decided, two people at once, a review racing a
// decision, and which audit entries belong to an RFP.
const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const models = require('../../src/models/index');
const { createRfp } = require('../../src/services/rfpService');
const { DEFAULT_CRITERIA } = require('../../src/services/rfpContent');
const { assertUndecided } = require('../../src/services/decidedRfp');
const { loginAs } = require('../support/integrationAuth');

const {
  Vendor,
  Proposal,
  ProcurementRequest,
  RfpRequirement,
  RfpInvitation,
  ProposalExtraction,
  ExtractedField,
  Decision,
  AuditLog,
} = models;

// Each test starts from emptied tables and a full RFP, which is slow on a busy disk.
jest.setTimeout(30000);

const REASON = 'Charlie supports our existing docking stations';
let rfp, buyer, evaluator, ram, A, B, C, D;

async function newRfp() {
  const created = await createRfp({
    userPrompt: '50 laptops',
    sections: [],
    criteria: DEFAULT_CRITERIA.map((c) => ({ ...c, params: {} })),
  });
  return created.update({ status: 'sent', currency: 'USD' });
}

async function addProposal(name, status, price, ramValue, target = rfp) {
  const vendor = await Vendor.create({
    vendor_name: name,
    vendor_email: `sales@${name.toLowerCase()}.example`,
    description: 'IT',
  });
  const proposal = await Proposal.create({ rfp_id: target.id, vendor_id: vendor.id, status });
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
  const facts = {
    currency: 'USD',
    prices_include_tax: true,
    advance_payment_percent: 0,
    total_price: price,
    delivery_days: 20,
    warranty_months: 36,
    payment_net_days: 30,
  };
  await ExtractedField.bulkCreate([
    ...Object.entries(facts).map(([field_key, value]) => ({ ...base, field_key, value })),
    { ...base, field_key: 'requirement', item_index: 0, requirement_id: ram.id, value: ramValue },
  ]);
  return proposal;
}

const decision = (agent = buyer) => agent.get(`/api/v1/rfps/${rfp.id}/decision`);
const decide = (body, agent = buyer) => agent.post(`/api/v1/rfps/${rfp.id}/decision`).send(body);
const timeline = (id = rfp.id) => buyer.get(`/api/v1/rfps/${id}/audit`);
const evaluateNow = async () =>
  (await buyer.post(`/api/v1/rfps/${rfp.id}/evaluations`).send({})).body.data.current.id;
const award = (evaluation_id, proposal, reason) => ({
  outcome: 'award',
  evaluation_id,
  proposal_id: proposal.id,
  ...(reason === undefined ? {} : { reason }),
});
const statusOf = async () => (await ProcurementRequest.findByPk(rfp.id)).status;
const fieldOf = (proposal, field_key) =>
  ExtractedField.findOne({ where: { proposal_id: proposal.id, field_key } });
const editPrice = (field, value) =>
  buyer
    .patch(`/api/v1/extracted-fields/${field.id}`)
    .send({ action: 'edit', value, updated_at: field.updatedAt });
async function expectNothingDecided() {
  expect(await Decision.count()).toBe(0);
  expect(await AuditLog.count({ where: { action: 'rfp.decision' } })).toBe(0);
  expect(await statusOf()).toBe('sent');
}

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  rfp = await newRfp();
  ram = await RfpRequirement.create({
    rfp_id: rfp.id,
    position: 1,
    category: 'technical',
    description: 'RAM',
    comparator: '>=',
    target_value: 32,
    unit: 'GB',
    is_mandatory: true,
    source: 'user',
  });
  A = await addProposal('Alpha', 'verified', 50000, '32 GB');
  B = await addProposal('Bravo', 'verified', 40000, '16 GB');
  C = await addProposal('Charlie', 'verified', 60000, '32 GB');
  D = await addProposal('Delta', 'needs_review', 45000, '32 GB');
  buyer = await loginAs(app, 'buyer');
  evaluator = await loginAs(app, 'evaluator');
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

describe('outcomes', () => {
  test('awarding the recommended proposal needs no reason and is audited', async () => {
    const id = await evaluateNow();
    const open = (await decision(evaluator)).body.data;
    expect(open).toMatchObject({ decision: null, can_decide: true, evaluation_id: id });
    expect(open.options.map((o) => [o.vendor.name, o.is_override, o.reason_required])).toEqual([
      ['Alpha', false, false],
      ['Charlie', true, true],
    ]);

    const res = await decide(award(id, A));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      rfp: { status: 'awarded' },
      can_decide: false,
      options: [],
      decision: {
        outcome: 'award',
        evaluation_id: id,
        selected: { proposal_id: A.id, vendor: { name: 'Alpha' } },
        recommended: { proposal_id: A.id },
        is_override: false,
        reason: null,
        decided_by: { name: 'buyer' },
      },
    });
    expect(await statusOf()).toBe('awarded');
    expect(await AuditLog.findOne({ where: { action: 'rfp.decision' } })).toMatchObject({
      entity_type: 'procurement_request',
      entity_id: rfp.id,
      before: { status: 'sent' },
      after: {
        status: 'awarded',
        outcome: 'award',
        selected_proposal_id: A.id,
        is_override: false,
      },
    });
  });

  test('an override needs a reason of 20 characters, and is recorded as one', async () => {
    const id = await evaluateNow();
    for (const reason of [undefined, '', 'x'.repeat(19), `   ${'x'.repeat(19)}   `]) {
      const res = await decide(award(id, C, reason));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('REASON_REQUIRED');
    }
    await expectNothingDecided();

    const res = await decide(award(id, C, REASON));
    expect(res.status).toBe(201);
    expect(res.body.data.decision).toMatchObject({
      is_override: true,
      reason: REASON,
      selected: { proposal_id: C.id },
      recommended: { proposal_id: A.id },
    });
    expect((await AuditLog.findOne({ where: { action: 'rfp.decision' } })).reason).toBe(REASON);
  });

  test.each(['reject_all', 'rebid'])(
    '%s cancels the RFP, even without an evaluation',
    async (outcome) => {
      expect((await decide({ outcome, reason: 'too short' })).status).toBe(400);
      expect((await decide({ outcome })).status).toBe(400);
      await expectNothingDecided();

      const res = await decide({ outcome, reason: 'The budget for this purchase was withdrawn' });
      expect(res.status).toBe(201);
      expect(res.body.data.decision).toMatchObject({
        outcome,
        selected: null,
        evaluation_id: null,
      });
      expect(await statusOf()).toBe('cancelled');
    }
  );

  test('rejecting all is possible when the evaluation is out of date, and does not cite it', async () => {
    await evaluateNow();
    await Proposal.update({ status: 'needs_review' }, { where: { rfp_id: rfp.id } });
    const res = await decide({
      outcome: 'reject_all',
      reason: 'The budget was withdrawn by finance',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.decision).toMatchObject({ evaluation_id: null, recommended: null });
  });

  test('a tie needs a reason, and neither choice is an override', async () => {
    await ExtractedField.update(
      { value: 50000 },
      { where: { proposal_id: C.id, field_key: 'total_price' } }
    );
    const id = await evaluateNow();
    expect((await decide(award(id, C))).body.code).toBe('REASON_REQUIRED');
    const res = await decide(award(id, C, REASON));
    expect(res.body.data.decision.is_override).toBe(false);
  });

  test('a mandatory requirement left to check by hand needs a reason', async () => {
    await ExtractedField.update(
      { value: '2 x 16 GB' },
      { where: { proposal_id: A.id, field_key: 'requirement' } }
    );
    const id = await evaluateNow();
    const option = (await decision()).body.data.options.find((o) => o.proposal_id === A.id);
    expect(option.reason_required_because).toContain(
      'A mandatory requirement has to be checked by hand'
    );
    expect((await decide(award(id, A))).body.code).toBe('REASON_REQUIRED');
  });
});

describe('what cannot be decided', () => {
  test('a disqualified, an unreviewed or an unknown proposal cannot be awarded', async () => {
    const id = await evaluateNow();
    for (const proposal of [B, D, { id: 999 }]) {
      const res = await decide(award(id, proposal, REASON));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('NOT_AWARDABLE');
    }
    await expectNothingDecided();
  });

  test('an out-of-date, an older or a missing evaluation', async () => {
    expect((await decide(award(1, A))).body.code).toBe('EVALUATION_CHANGED');
    const first = await evaluateNow();
    await ExtractedField.update(
      { value: 70000 },
      { where: { proposal_id: A.id, field_key: 'total_price' } }
    );
    expect((await decide(award(first, A))).body.code).toBe('EVALUATION_STALE');
    expect((await decision()).body.data).toMatchObject({
      can_decide: true,
      evaluation_id: null,
      options: [],
    });
    await evaluateNow();
    expect((await decide(award(first, A))).body.code).toBe('EVALUATION_CHANGED');
    await expectNothingDecided();
  });

  test('an RFP not sent yet, still being sent, or unknown', async () => {
    const reject = { outcome: 'reject_all', reason: REASON };
    await RfpInvitation.create({ rfp_id: rfp.id, vendor_id: A.vendor_id, status: 'sending' });
    expect((await decide(reject)).body.code).toBe('SENDING_IN_PROGRESS');
    await rfp.update({ status: 'approved' });
    expect((await decide(reject)).body.code).toBe('RFP_NOT_SENT');
    expect((await buyer.post('/api/v1/rfps/999/decision').send(reject)).status).toBe(404);
    expect((await buyer.get('/api/v1/rfps/999/decision')).status).toBe(404);
    expect(await Decision.count()).toBe(0);
  });

  test('the client cannot say whether it is an override, and evaluators cannot decide', async () => {
    const id = await evaluateNow();
    expect((await decide({ ...award(id, C, REASON), is_override: false })).status).toBe(400);
    expect((await decide({ outcome: 'maybe' })).status).toBe(400);
    expect((await decide(award(id, A), evaluator)).status).toBe(403);
    await expectNothingDecided();
  });

  test('if the audit entry cannot be written, nothing is decided', async () => {
    const id = await evaluateNow();
    const spy = jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('disk full'));
    try {
      expect((await decide(award(id, A))).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    await expectNothingDecided();
  });
});

describe('a decision is final', () => {
  test('two people deciding at once: one succeeds', async () => {
    const id = await evaluateNow();
    const results = await Promise.all([
      decide(award(id, A)),
      decide({ outcome: 'reject_all', reason: REASON }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409).body.code).toBe('ALREADY_DECIDED');
    expect(await Decision.count()).toBe(1);
  });

  test('afterwards values, reviews, extractions and evaluations are locked', async () => {
    const price = await fieldOf(A, 'total_price');
    await decide(award(await evaluateNow(), A));
    const responses = [
      await editPrice(price, 1),
      await buyer.post(`/api/v1/proposals/${D.id}/review-complete`).send({}),
      await buyer.post(`/api/v1/proposals/${A.id}/extract`).send({}),
      await buyer.post(`/api/v1/rfps/${rfp.id}/evaluations`).send({}),
    ];
    expect(responses.map((r) => [r.status, r.body.code])).toEqual(
      responses.map(() => [409, 'RFP_DECIDED'])
    );
    expect((await fieldOf(A, 'total_price')).value).toBe(50000);
  });

  test('a decision waits for a review in progress, then sees its change', async () => {
    const id = await evaluateNow();
    let pending;
    await sequelize.transaction(async (transaction) => {
      await assertUndecided(rfp.id, { transaction });
      let done = false;
      pending = decide(award(id, A)).then((res) => {
        done = true;
        return res;
      });
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false);
      await ExtractedField.update(
        { value: 90000 },
        { where: { proposal_id: A.id, field_key: 'total_price' }, transaction }
      );
    });
    expect((await pending).body.code).toBe('EVALUATION_STALE');
  });

  test('a review waits for a decision in progress, then is refused', async () => {
    const price = await fieldOf(A, 'total_price');
    let pending;
    await sequelize.transaction(async (transaction) => {
      const locked = await ProcurementRequest.findByPk(rfp.id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      let done = false;
      pending = editPrice(price, 1).then((res) => {
        done = true;
        return res;
      });
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false);
      await locked.update({ status: 'awarded' }, { transaction });
    });
    expect((await pending).body.code).toBe('RFP_DECIDED');
  });
});

describe('history', () => {
  test('every entry about the RFP, in order, and none of another RFP', async () => {
    const other = await newRfp();
    const X = await addProposal('Xray', 'verified', 1, '32 GB', other);
    await editPrice(await fieldOf(X, 'total_price'), 2);
    await editPrice(await fieldOf(A, 'total_price'), 51000);
    await buyer.post(`/api/v1/proposals/${A.id}/review-complete`).send({});
    await decide(award(await evaluateNow(), C, REASON));

    const res = await timeline();
    expect(res.status).toBe(200);
    expect(res.body.data.map((e) => [e.action, e.vendor, e.actor?.name ?? null])).toEqual([
      ['rfp.create', null, null],
      ['extracted_field.edit', 'Alpha', 'buyer'],
      ['proposal.review_reopened', 'Alpha', 'buyer'],
      ['proposal.review_complete', 'Alpha', 'buyer'],
      ['evaluation.run', null, 'buyer'],
      ['rfp.decision', null, 'buyer'],
    ]);
    expect(res.body.data[1]).toMatchObject({
      field_key: 'total_price',
      proposal_id: A.id,
      before: { value: 50000 },
      after: { value: 51000 },
    });
    expect(res.body.data[5].reason).toBe(REASON);
    expect((await timeline(other.id)).body.data.map((e) => e.action)).toEqual([
      'rfp.create',
      'extracted_field.edit',
      'proposal.review_reopened',
    ]);
    expect((await timeline(999)).status).toBe(404);
  });
});
