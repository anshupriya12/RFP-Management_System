// Human review of extracted values (P1.8) against the real database, with Gemini mocked to
// produce the extraction: confirming and correcting values, the checks that protect a review
// (current run only, concurrent changes, open proposals), "review complete", the audit log,
// and reviews kept when a new document leads to a new run.
const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest
    .fn()
    .mockImplementation(() => ({ models: { generateContent: mockGenerateContent } })),
}));
process.env.GEMINI_API_KEY = 'test-key';
process.env.AI_MAX_RETRIES = '0';

const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const models = require('../../src/models/index');
const { createRfp } = require('../../src/services/rfpService');
const baseLogger = require('../../src/utils/logger');
const realChild = baseLogger.child;
const quiet = { debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
baseLogger.child = () => quiet;
const { processExtractionJob } = require('../../src/workers/proposalExtract');
baseLogger.child = realChild;
const { closeExtractionQueue } = require('../../src/queue/extractionQueue');
const { FIELDS } = require('../../src/services/extraction/fields');
const { loginAs } = require('../support/integrationAuth');

const {
  Vendor,
  RfpInvitation,
  Proposal,
  Document,
  DocumentPage,
  EmailReply,
  RfpRequirement,
  ProposalExtraction,
  ExtractedField,
  AuditLog,
} = models;

let rfp, proposal, reply, buyer, evaluator;

const PAGE_QUOTE =
  'Total price: USD 62,500 for 50 laptops (unit price 1,250). Delivery within 3 weeks.';
const PAGE_EMAIL = 'Dear buyer, our laptops have 32 GB RAM.';

async function addDocument({ source = 'attachment', filename = null, pages }) {
  const doc = await Document.create({
    proposal_id: proposal.id,
    email_reply_id: reply.id,
    source,
    filename,
    mime_type: source === 'email_body' ? 'text/plain' : 'application/pdf',
    size_bytes: 100,
    sha256: 'c'.repeat(64),
    status: 'stored',
    text_status: 'ok',
    page_count: pages.length,
  });
  await DocumentPage.bulkCreate(
    pages.map((content, i) => ({
      document_id: doc.id,
      position: i + 1,
      locator: source === 'email_body' ? 'email body' : `page ${i + 1}`,
      content,
      char_count: content.length,
      low_text: false,
    }))
  );
  return doc;
}

const nulls = () => Object.fromEntries(FIELDS.map((f) => [f.key, { value: null, evidence: null }]));
// P1 = quote.pdf page 1, P2 = email text. Warranty is invented (quote_not_found).
const answer = (over = {}) => ({
  fields: {
    ...nulls(),
    currency: { value: 'USD', evidence: { page: 'P1', quote: 'USD 62,500' } },
    total_price: { value: 62500, evidence: { page: 'P1', quote: 'Total price: USD 62,500' } },
    delivery_days: { value: 21, evidence: { page: 'P1', quote: 'Delivery within 3 weeks.' } },
    warranty_months: { value: 60, evidence: { page: 'P2', quote: '5 years warranty' } },
    ...over,
  },
  line_items: [
    {
      description: 'Laptop',
      quantity: 50,
      unit_price: 1250,
      line_total: 62500,
      evidence: { page: 'P1', quote: '62,500 for 50 laptops (unit price 1,250)' },
    },
  ],
  requirements: [
    {
      requirement: 'R1',
      value: 32,
      unit: 'GB',
      evidence: { page: 'P2', quote: 'our laptops have 32 GB RAM' },
    },
  ],
});
const aiAnswer = (a) =>
  mockGenerateContent.mockResolvedValueOnce({
    text: JSON.stringify(a),
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
  });
async function extract(a = answer()) {
  await Proposal.update({ status: 'processing' }, { where: { id: proposal.id } });
  aiAnswer(a);
  const result = await processExtractionJob({
    id: 'job',
    data: { proposal_id: proposal.id },
    opts: { attempts: 3 },
  });
  expect(result).toBe('extracted');
}
const getExtraction = async (agent = buyer) => {
  const res = await agent.get(`/api/v1/proposals/${proposal.id}/extraction`);
  expect(res.status).toBe(200);
  return res.body.data;
};
const fieldOf = (data, key, index = 0) =>
  data.current.fields.find((f) => f.field_key === key && f.item_index === index);
const review = (field, body, agent = buyer) =>
  agent
    .patch(`/api/v1/extracted-fields/${field.id}`)
    .send({ updated_at: field.updated_at, ...body });
const complete = (agent = buyer) =>
  agent.post(`/api/v1/proposals/${proposal.id}/review-complete`).send({});
const proposalStatus = async () => (await Proposal.findByPk(proposal.id)).status;

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  mockGenerateContent.mockReset();

  rfp = await createRfp({ userPrompt: '50 laptops', sections: [] });
  await rfp.update({ status: 'sent', title: 'Laptops' });
  await RfpRequirement.bulkCreate([
    {
      rfp_id: rfp.id,
      position: 1,
      category: 'technical',
      description: 'RAM',
      is_mandatory: true,
      metric_key: 'ram_gb',
      comparator: '>=',
      target_value: 32,
      unit: 'GB',
      source: 'user',
    },
  ]);
  const vendor = await Vendor.create({
    vendor_name: 'Acme',
    vendor_email: 'sales@acme.example',
    description: 'IT',
  });
  const invitation = await RfpInvitation.create({
    rfp_id: rfp.id,
    vendor_id: vendor.id,
    status: 'responded',
    reply_token: 'aa'.repeat(10),
  });
  proposal = await Proposal.create({
    rfp_id: rfp.id,
    vendor_id: vendor.id,
    invitation_id: invitation.id,
    status: 'processing',
  });
  reply = await EmailReply.create({
    vendor_email: 'sales@acme.example',
    message_id: '<1@acme>',
    subject: 'Offer',
    body: PAGE_EMAIL,
    received_at: new Date(),
    match_status: 'matched',
    ai_status: 'done',
    invitation_id: invitation.id,
    procurement_request_id: rfp.id,
  });
  await addDocument({ filename: 'quote.pdf', pages: [PAGE_QUOTE] });
  await addDocument({ source: 'email_body', pages: [PAGE_EMAIL] });
  buyer = await loginAs(app, 'buyer');
  evaluator = await loginAs(app, 'evaluator');
  await extract();
});

afterAll(async () => {
  await closeExtractionQueue();
  await closeSessionStore();
  await sequelize.close();
});

describe('confirming and correcting values', () => {
  test('a fresh extraction shows no review and gives each field its updated_at', async () => {
    const data = await getExtraction();
    expect(data.proposal.status).toBe('needs_review');
    const warranty = fieldOf(data, 'warranty_months');
    expect(warranty).toMatchObject({ verification: 'quote_not_found', ai: null, review: null });
    expect(typeof warranty.updated_at).toBe('string');
  });

  test('confirm: human_verified, the AI original kept, the reviewer shown and audited', async () => {
    const warranty = fieldOf(await getExtraction(), 'warranty_months');
    const res = await review(warranty, { action: 'confirm', note: 'On page 3 of the brochure' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ field_id: warranty.id, proposal_status: 'needs_review' });

    const after = fieldOf(await getExtraction(), 'warranty_months');
    expect(after).toMatchObject({
      value: 60,
      unit: 'months',
      verification: 'human_verified',
      ai: { value: 60, unit: 'months', verification: 'quote_not_found' },
      review: { by: { name: 'buyer' }, note: 'On page 3 of the brochure' },
    });
    const log = await AuditLog.findOne({ where: { action: 'extracted_field.confirm' } });
    expect(log).toMatchObject({
      entity_type: 'extracted_field',
      entity_id: warranty.id,
      before: { value: 60, unit: 'months', verification: 'quote_not_found' },
      after: { value: 60, unit: 'months', verification: 'human_verified' },
      reason: 'On page 3 of the brochure',
    });
  });

  test('edit: the new value with its fixed unit; a second edit keeps the first AI original', async () => {
    let total = fieldOf(await getExtraction(), 'total_price');
    expect((await review(total, { action: 'edit', value: 60000 })).status).toBe(200);
    total = fieldOf(await getExtraction(), 'total_price');
    expect(total).toMatchObject({
      value: 60000,
      unit: 'USD',
      verification: 'human_edited',
      ai: { value: 62500, verification: 'verified' },
    });

    expect((await review(total, { action: 'edit', value: 61000 })).status).toBe(200);
    total = fieldOf(await getExtraction(), 'total_price');
    expect(total).toMatchObject({ value: 61000, ai: { value: 62500, verification: 'verified' } });
    expect(await AuditLog.count({ where: { action: 'extracted_field.edit' } })).toBe(2);
  });

  test('edit to "not stated", a requirement with its unit, and a line item', async () => {
    const data = await getExtraction();
    await review(fieldOf(data, 'delivery_days'), { action: 'edit', value: null });
    await review(fieldOf(data, 'requirement'), { action: 'edit', value: 16, unit: 'GB' });
    const item = {
      description: 'Laptop 14"',
      quantity: 50,
      unit_price: 1200,
      line_total: 60000,
    };
    await review(fieldOf(data, 'line_item'), { action: 'edit', value: item });

    const after = await getExtraction();
    expect(fieldOf(after, 'delivery_days')).toMatchObject({ value: null, unit: null });
    expect(fieldOf(after, 'requirement')).toMatchObject({ value: 16, unit: 'GB' });
    expect(fieldOf(after, 'line_item')).toMatchObject({ value: item, unit: 'USD' });
  });

  test('a corrected currency becomes the unit of the money values', async () => {
    const data = await getExtraction();
    expect((await review(fieldOf(data, 'currency'), { action: 'edit', value: 'eur' })).status).toBe(
      200
    );
    const after = await getExtraction();
    expect(fieldOf(after, 'currency').value).toBe('EUR');
    expect(fieldOf(after, 'total_price').unit).toBe('EUR');
    expect(fieldOf(after, 'line_item').unit).toBe('EUR');
    expect(fieldOf(after, 'delivery_days').unit).toBe('days');
  });

  test.each([
    [
      { action: 'edit', field: 'delivery_days', value: 2.5 },
      'value',
      'Days must be a whole number',
    ],
    [
      { action: 'edit', field: 'tax_rate_percent', value: 120 },
      'value',
      'A percentage is at most 100',
    ],
    [
      { action: 'edit', field: 'currency', value: 'Dollars' },
      'value',
      'A currency is a 3-letter code, e.g. USD',
    ],
    [{ action: 'edit', field: 'total_price', value: '62500' }, 'value', 'Enter a number'],
    [
      { action: 'edit', field: 'total_price' },
      'value',
      'value is required (null if the vendor did not state it)',
    ],
    [{ action: 'approve', field: 'total_price' }, 'action', "action must be 'confirm' or 'edit'"],
  ])('a bad review is refused with 400 and changes nothing: %j', async (body, field, message) => {
    const target = fieldOf(await getExtraction(), body.field);
    const { field: _ignored, ...rest } = body; // eslint-disable-line no-unused-vars
    const res = await review(target, rest);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR', message });
    expect(res.body.errors[0].field).toBe(field);
    expect(fieldOf(await getExtraction(), body.field)).toEqual(target);
    expect(await AuditLog.count({ where: { entity_type: 'extracted_field' } })).toBe(0);
  });

  test('a corrected value cannot be "confirmed" back as the AI value', async () => {
    let total = fieldOf(await getExtraction(), 'total_price');
    await review(total, { action: 'edit', value: 60000 });
    total = fieldOf(await getExtraction(), 'total_price');
    const res = await review(total, { action: 'confirm' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_EDITED');
  });

  test('evaluators review too', async () => {
    const warranty = fieldOf(await getExtraction(evaluator), 'warranty_months');
    expect((await review(warranty, { action: 'confirm' }, evaluator)).status).toBe(200);
    expect(fieldOf(await getExtraction(), 'warranty_months').review.by.name).toBe('evaluator');
  });
});

describe('what protects a review', () => {
  test("someone else's change in between: 409, the other person's value is kept", async () => {
    const stale = fieldOf(await getExtraction(), 'total_price');
    expect((await review(stale, { action: 'edit', value: 60000 }, evaluator)).status).toBe(200);
    const res = await review(stale, { action: 'edit', value: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('FIELD_CHANGED');
    expect(fieldOf(await getExtraction(), 'total_price').value).toBe(60000);
  });

  test('a field of an older run: 409', async () => {
    const old = fieldOf(await getExtraction(), 'total_price');
    await addDocument({ filename: 'addendum.pdf', pages: ['Discount: 2%'] });
    await extract();
    const res = await review(old, { action: 'confirm' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OLD_EXTRACTION');
  });

  test.each([
    ['processing', 'being extracted again'],
    ['received', 'being extracted again'],
    ['failed', 'extraction of this proposal failed'],
  ])('a %s proposal cannot be reviewed', async (status, words) => {
    const field = fieldOf(await getExtraction(), 'total_price');
    await Proposal.update({ status }, { where: { id: proposal.id } });
    const res = await review(field, { action: 'confirm' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REVIEW_NOT_OPEN');
    expect(res.body.message).toContain(words);
    expect((await complete()).body.code).toBe('REVIEW_NOT_OPEN');
  });

  test('an unknown field: 404', async () => {
    const res = await buyer
      .patch('/api/v1/extracted-fields/9999')
      .send({ action: 'confirm', updated_at: new Date().toISOString() });
    expect(res.status).toBe(404);
  });

  test('if the audit row cannot be written, the change is undone', async () => {
    const warranty = fieldOf(await getExtraction(), 'warranty_months');
    const spy = jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('disk full'));
    try {
      const res = await review(warranty, { action: 'confirm' });
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain('disk full');
    } finally {
      spy.mockRestore();
    }
    expect(fieldOf(await getExtraction(), 'warranty_months')).toEqual(warranty);
  });
});

describe('review complete', () => {
  test('refused while a value code could not confirm is unchecked, then allowed', async () => {
    let res = await complete();
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'REVIEW_INCOMPLETE',
      message: '1 value(s) still need checking: confirm or correct them first',
    });
    expect(await proposalStatus()).toBe('needs_review');

    await review(fieldOf(await getExtraction(), 'warranty_months'), { action: 'edit', value: 36 });
    res = await complete(evaluator);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'verified' });
    expect(await proposalStatus()).toBe('verified');
    const reviewed = await Proposal.findByPk(proposal.id);
    expect(reviewed.reviewed_by).toBe(
      (await models.User.findOne({ where: { role: 'evaluator' } })).id
    );
    expect(reviewed.reviewed_at).toBeInstanceOf(Date);
    const log = await AuditLog.findOne({ where: { action: 'proposal.review_complete' } });
    expect(log).toMatchObject({ entity_type: 'proposal', entity_id: proposal.id });
    // A second call changes nothing.
    expect((await complete()).status).toBe(200);
    expect(await AuditLog.count({ where: { action: 'proposal.review_complete' } })).toBe(1);
  });

  test('a later change reopens the review', async () => {
    await review(fieldOf(await getExtraction(), 'warranty_months'), { action: 'confirm' });
    await complete();
    const res = await review(fieldOf(await getExtraction(), 'total_price'), {
      action: 'edit',
      value: 1,
    });
    expect(res.body.data.proposal_status).toBe('needs_review');
    expect(await Proposal.findByPk(proposal.id)).toMatchObject({
      status: 'needs_review',
      reviewed_by: null,
      reviewed_at: null,
    });
    expect(await AuditLog.count({ where: { action: 'proposal.review_reopened' } })).toBe(1);
  });
});

describe('a new run after a new document', () => {
  test('keeps reviews where the AI found the same thing, and only there', async () => {
    const data = await getExtraction();
    await review(fieldOf(data, 'warranty_months'), { action: 'confirm', note: 'checked' });
    await review(fieldOf(data, 'total_price'), { action: 'edit', value: 60000 });
    await review(fieldOf(data, 'delivery_days'), { action: 'edit', value: 14 });

    await addDocument({ filename: 'addendum.pdf', pages: ['Delivery within 2 weeks.'] });
    // P3 is the addendum. Same warranty and total; a different delivery (and quote).
    await extract(
      answer({
        delivery_days: { value: 14, evidence: { page: 'P3', quote: 'Delivery within 2 weeks.' } },
      })
    );

    const after = await getExtraction();
    expect(after.runs).toHaveLength(2);
    expect(fieldOf(after, 'warranty_months')).toMatchObject({
      verification: 'human_verified',
      review: { by: { name: 'buyer' }, note: 'checked' },
      ai: { value: 60, verification: 'quote_not_found' },
    });
    expect(fieldOf(after, 'total_price')).toMatchObject({
      value: 60000,
      verification: 'human_edited',
      ai: { value: 62500 },
    });
    expect(fieldOf(after, 'delivery_days')).toMatchObject({
      value: 14,
      verification: 'verified',
      ai: null,
      review: null,
    });
    const log = await AuditLog.findOne({ where: { action: 'extraction.reviews_carried_over' } });
    expect(log).toMatchObject({ actor_user_id: null, after: { fields: 2 } });
    // The first run's fields are untouched.
    const firstRun = await ProposalExtraction.findOne({ order: [['id', 'ASC']] });
    expect(
      await ExtractedField.count({
        where: { extraction_id: firstRun.id, verification: ['human_verified', 'human_edited'] },
      })
    ).toBe(3);
  });
});
