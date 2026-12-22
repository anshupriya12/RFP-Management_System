// The RFP drafting and approval workflow (P1.3) against the real database and Redis.
// Gemini and SMTP are mocked; drafting jobs are run here by calling the job function directly.
jest.mock('../../src/services/mailService', () => jest.fn());
const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({ models: { generateContent: mockGenerateContent } })),
}));
process.env.GEMINI_API_KEY = 'test-key';

const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const ProcurementRequest = require('../../src/models/procurementRequest');
const AiCall = require('../../src/models/AiCall');
const AuditLog = require('../../src/models/AuditLog');
const Vendor = require('../../src/models/vendorModel');
const sendMail = require('../../src/services/mailService');
const { draftQueue, closeDraftQueue } = require('../../src/queue/draftQueue');
const { invitationQueue, closeInvitationQueue } = require('../../src/queue/invitationQueue');
const { processInvitationJob } = require('../../src/workers/sendInvitation');
const RfpInvitation = require('../../src/models/RfpInvitation');
const { processDraftJob, handleFailedDraftJob } = require('../../src/workers/rfpDrafting');
const { createRfp, formatReference, titleFrom } = require('../../src/services/rfpService');
const { timing } = require('../../src/ai/client');
const { loginAs } = require('../support/integrationAuth');

timing.sleep = async () => {};

const draft = (over = {}) => ({
  title: '50 business laptops',
  currency: 'INR',
  budget_amount: null,
  submission_deadline: null,
  sections: [
    { key: 'scope_of_work', content: 'Supply and install 50 laptops.' },
    { key: 'deliverables', content: '50 laptops with chargers.' },
    { key: 'timeline', content: 'Delivery within 30 days of the order.' },
  ],
  requirements: [
    { category: 'technical', description: 'RAM', is_mandatory: true, metric_key: 'ram_gb', comparator: '>=', target_value: 32, unit: 'GB' },
    { category: 'warranty', description: 'On-site warranty', is_mandatory: false, metric_key: 'warranty_years', comparator: '>=', target_value: null, unit: 'years' },
  ],
  clarification_questions: [{ field: 'budget', question: 'What is the budget?' }],
  ...over,
});
const aiReturns = (...drafts) => drafts.forEach((d) => mockGenerateContent.mockResolvedValueOnce({ text: JSON.stringify(d) }));
const runDraftJob = (rfpId) => processDraftJob({ id: 'test', data: { rfp_id: rfpId }, opts: { attempts: 3 } });

let buyer;
beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  await draftQueue().obliterate({ force: true });
  await invitationQueue().obliterate({ force: true });
  mockGenerateContent.mockReset();
  sendMail.mockReset().mockImplementation(async ({ to }) => `<msg-${to}>`);
  buyer = await loginAs(app, 'buyer');
});

afterAll(async () => {
  await closeDraftQueue();
  await closeInvitationQueue();
  await closeSessionStore();
  await sequelize.close();
});

// Starts an RFP and runs its first drafting job.
async function draftedRfp(d = draft()) {
  const res = await buyer.post('/api/v1/rfps').send({ request: '50 laptops, 32 GB RAM, 3 year warranty' });
  aiReturns(d);
  await runDraftJob(res.body.data.id);
  return res.body.data.id;
}

// Answers every open question with "yes", fills the deadline and the missing target.
async function makeReady(id) {
  const rfp = (await buyer.get(`/api/v1/rfps/${id}`)).body.data;
  const open = rfp.open_questions.filter((q) => !q.answer && !q.dismissed);
  if (open.length) {
    await buyer.post(`/api/v1/rfps/${id}/answers`).send({ answers: open.map((q) => ({ id: q.id, answer: 'See RFP' })), redraft: false });
  }
  await buyer.patch(`/api/v1/rfps/${id}`).send({ submission_deadline: '2026-12-31' });
  const requirements = rfp.requirements.map(({ id: rid, position, source, ...r }) => ({ id: rid, ...r, target_value: r.target_value ?? 3 }));
  await buyer.put(`/api/v1/rfps/${id}/requirements`).send({ requirements });
}

describe('drafting', () => {
  test('POST /rfps answers 202 at once and queues one job; the job fills the RFP', async () => {
    const res = await buyer.post('/api/v1/rfps').send({ request: '50 laptops, 32 GB RAM' });

    expect(res.status).toBe(202);
    const year = new Date().getUTCFullYear();
    expect(res.body.data).toEqual({ id: 1, reference: `RFP-${year}-0001`, ai_draft_status: 'pending' });
    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect((await draftQueue().getJobCounts('waiting')).waiting).toBe(1);

    aiReturns(draft());
    await runDraftJob(1);

    const rfp = (await buyer.get('/api/v1/rfps/1')).body.data;
    expect(rfp).toMatchObject({ title: '50 business laptops', status: 'draft', ai_draft_status: 'ready', currency: 'INR', budget_amount: null });
    expect(rfp.sections.map((s) => s.key)).toEqual([
      'overview', 'scope_of_work', 'deliverables', 'timeline', 'vendor_qualifications', 'submission_guidelines', 'evaluation_notes', 'legal_and_compliance',
    ]);
    expect(rfp.requirements.map((r) => [r.position, r.description, r.target_value, r.source])).toEqual([
      [1, 'RAM', 32, 'ai'],
      [2, 'On-site warranty', null, 'ai'], // unknown: not invented
    ]);
    expect(rfp.criteria).toEqual([
      { key: 'technical', weight: 35, method: 'requirements_met' },
      { key: 'price', weight: 30, method: 'lowest_price' },
      { key: 'delivery', weight: 15, method: 'delivery_days' },
      { key: 'warranty', weight: 10, method: 'warranty_years' },
      { key: 'payment_terms', weight: 10, method: 'payment_net_days' },
    ]);
    // The AI asked about the budget; code added the missing warranty target and the deadline.
    expect(rfp.open_questions.map((q) => [q.id, q.field, q.source])).toEqual([
      ['q1', 'budget', 'ai'],
      ['q2', 'requirement:2', 'system'],
      ['q3', 'submission_deadline', 'system'],
    ]);
    expect(rfp.approval_problems).toEqual(expect.arrayContaining(['1 requirement(s) have no target value.', '3 question(s) are not answered or dismissed.']));

    expect(await AiCall.findAll({ raw: true })).toEqual([
      expect.objectContaining({ prompt_id: 'draft_rfp', prompt_version: 'v2', status: 'ok', entity_type: 'procurement_request', entity_id: 1 }),
    ]);
  });

  test('a permanent AI failure marks the draft failed at once; redraft tries again', async () => {
    const id = (await buyer.post('/api/v1/rfps').send({ request: '50 laptops' })).body.data.id;
    mockGenerateContent.mockResolvedValue({ text: 'not json' });

    const err = await runDraftJob(id).catch((e) => e);
    expect(err.name).toBe('UnrecoverableError');
    await handleFailedDraftJob({ id: 'test', data: { rfp_id: id }, attemptsMade: 1, opts: { attempts: 3 } }, err);
    expect((await buyer.get(`/api/v1/rfps/${id}`)).body.data.ai_draft_status).toBe('failed');

    const res = await buyer.post(`/api/v1/rfps/${id}/redraft`).send({});
    expect(res.status).toBe(202);
    expect(res.body.data.ai_draft_status).toBe('pending');
    mockGenerateContent.mockReset();
    aiReturns(draft());
    await runDraftJob(id);
    expect((await buyer.get(`/api/v1/rfps/${id}`)).body.data.ai_draft_status).toBe('ready');
  });

  test('a temporary failure stays processing until the last attempt', async () => {
    const id = (await buyer.post('/api/v1/rfps').send({ request: '50 laptops' })).body.data.id;
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('unavailable'), { status: 503 }));

    const err = await runDraftJob(id).catch((e) => e);
    expect(err.code).toBe('provider_error');
    await handleFailedDraftJob({ id: 'test', data: { rfp_id: id }, attemptsMade: 1, opts: { attempts: 3 } }, err);
    expect((await ProcurementRequest.findByPk(id)).ai_draft_status).toBe('processing');
    await handleFailedDraftJob({ id: 'test', data: { rfp_id: id }, attemptsMade: 3, opts: { attempts: 3 } }, err);
    expect((await ProcurementRequest.findByPk(id)).ai_draft_status).toBe('failed');
  });

  test('a job for a draft that is already done does nothing (idempotent)', async () => {
    const id = await draftedRfp();
    await expect(runDraftJob(id)).resolves.toEqual({ skipped: 'not_pending' });
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  test('the RFP cannot be edited while the AI is drafting it', async () => {
    const id = (await buyer.post('/api/v1/rfps').send({ request: '50 laptops' })).body.data.id;
    const res = await buyer.patch(`/api/v1/rfps/${id}`).send({ title: 'Mine' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DRAFT_IN_PROGRESS');
  });
});

describe('answers and a second draft', () => {
  test('answers go to the AI; everything the buyer wrote survives the new draft', async () => {
    const id = await draftedRfp();
    const before = (await buyer.get(`/api/v1/rfps/${id}`)).body.data;

    // The buyer rewrites one section and adds a requirement of their own.
    const sections = before.sections.map((s) => (s.key === 'scope_of_work' ? { ...s, content: 'Buyer scope' } : s));
    await buyer.patch(`/api/v1/rfps/${id}`).send({ sections, title: 'Laptop refresh 2026' });
    const requirements = [
      ...before.requirements.map(({ id: rid, position, source, ...r }) => ({ id: rid, ...r })),
      { category: 'delivery', description: 'Deliver to Pune office', is_mandatory: true },
    ];
    await buyer.put(`/api/v1/rfps/${id}/requirements`).send({ requirements });

    const res = await buyer.post(`/api/v1/rfps/${id}/answers`).send({ answers: [{ id: 'q1', answer: '42 lakh INR' }, { id: 'q3', dismissed: true }] });
    expect(res.status).toBe(202);
    expect(res.body.data.ai_draft_status).toBe('pending');

    aiReturns(
      draft({
        title: 'AI title',
        budget_amount: 4200000,
        sections: [{ key: 'scope_of_work', content: 'AI scope' }, { key: 'deliverables', content: 'New deliverables' }, { key: 'timeline', content: 'x' }],
        requirements: [{ category: 'technical', description: 'RAM (new)', is_mandatory: true, metric_key: 'ram_gb', comparator: '>=', target_value: 32, unit: 'GB' }],
        clarification_questions: [{ field: 'budget', question: 'Budget again?' }],
      })
    );
    await runDraftJob(id);

    const prompt = mockGenerateContent.mock.calls.at(-1)[0].contents[0].parts[0].text;
    expect(prompt).toContain('<buyer_answers>\nQ: What is the budget?\nA: 42 lakh INR\n</buyer_answers>');
    expect(prompt).toContain('<previous_draft>');

    const after = (await buyer.get(`/api/v1/rfps/${id}`)).body.data;
    expect(after.title).toBe('Laptop refresh 2026');
    expect(after.budget_amount).toBe(4200000);
    expect(after.sections.find((s) => s.key === 'scope_of_work')).toMatchObject({ content: 'Buyer scope', source: 'user' });
    expect(after.sections.find((s) => s.key === 'deliverables')).toMatchObject({ content: 'New deliverables', source: 'ai' });
    expect(after.requirements.map((r) => [r.description, r.source])).toEqual([
      ['Deliver to Pune office', 'user'],
      ['RAM (new)', 'ai'],
    ]);
    // The answered budget question is not asked again; the dismissed one stays dismissed.
    expect(after.open_questions.filter((q) => q.field === 'budget')).toHaveLength(1);
    expect(after.open_questions.find((q) => q.id === 'q3').dismissed).toBe(true);
  });

  test('an unknown question id is rejected', async () => {
    const id = await draftedRfp();
    const res = await buyer.post(`/api/v1/rfps/${id}/answers`).send({ answers: [{ id: 'q99', answer: 'x' }] });
    expect(res.status).toBe(400);
  });
});

describe('approval', () => {
  test('is refused with the reasons until the RFP is complete', async () => {
    const id = await draftedRfp();
    await buyer.put(`/api/v1/rfps/${id}/criteria`).send({ criteria: [{ key: 'price', weight: 50 }] });

    const res = await buyer.post(`/api/v1/rfps/${id}/approve`).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NOT_READY');
    expect(res.body.errors.map((e) => e.message)).toEqual([
      '1 requirement(s) have no target value.',
      'The criteria weights add up to 120, not 100.',
      '3 question(s) are not answered or dismissed.',
      'Set a submission deadline.',
    ]);
    expect(await AuditLog.count({ where: { action: 'rfp.approve' } })).toBe(0);
  });

  test('records who approved it in the RFP and the audit log', async () => {
    const id = await draftedRfp();
    await makeReady(id);
    const me = (await buyer.get('/api/v1/auth/me')).body.data;

    const res = await buyer.post(`/api/v1/rfps/${id}/approve`).send({});

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'approved', approved_by: me.id, approval_problems: [] });
    const [created, log] = await AuditLog.findAll({ order: [['id', 'ASC']], raw: true });
    expect(created).toMatchObject({ action: 'rfp.create', actor_user_id: me.id, entity_type: 'procurement_request', entity_id: id });
    expect(log).toMatchObject({ action: 'rfp.approve', actor_user_id: me.id, entity_type: 'procurement_request', entity_id: id });
    expect(log.after.criteria).toHaveLength(5);
  });

  test('an edit after approval returns it to draft, and that is audited', async () => {
    const id = await draftedRfp();
    await makeReady(id);
    await buyer.post(`/api/v1/rfps/${id}/approve`).send({});

    const res = await buyer.patch(`/api/v1/rfps/${id}`).send({ title: 'Changed' });

    expect(res.body.data).toMatchObject({ status: 'draft', approved_by: null, approved_at: null });
    expect((await AuditLog.findAll({ order: [['id', 'ASC']], raw: true })).map((l) => l.action)).toEqual(['rfp.create', 'rfp.approve', 'rfp.approval_withdrawn']);
  });

  test('only approved RFPs can be sent; once sent, the RFP cannot be edited', async () => {
    const id = await draftedRfp();
    const vendor = await Vendor.create({ vendor_name: 'Acme', vendor_email: 'sales@acme.example', description: 'IT' });

    const send = () => buyer.post(`/api/v1/rfps/${id}/invitations`).send({ vendor_ids: [vendor.id] });
    const early = await send();
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('RFP_NOT_APPROVED');
    expect(await RfpInvitation.count()).toBe(0);

    await makeReady(id);
    await buyer.post(`/api/v1/rfps/${id}/approve`).send({});
    expect((await send()).status).toBe(202);
    const [invitation] = await RfpInvitation.findAll();
    await processInvitationJob({ id: 'test', data: { invitation_id: invitation.id }, attemptsMade: 0, opts: { attempts: 3 } });

    const { html } = sendMail.mock.calls[0][0];
    expect(html).toContain('50 business laptops');
    expect(html).toContain('at least 32 GB');

    const locked = await buyer.patch(`/api/v1/rfps/${id}`).send({ title: 'Too late' });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('RFP_LOCKED');
  });

  test('evaluators can read RFPs but not change them', async () => {
    const id = await draftedRfp();
    const evaluator = await loginAs(app, 'evaluator');
    expect((await evaluator.get(`/api/v1/rfps/${id}`)).status).toBe(200);
    expect((await evaluator.get('/api/v1/rfps')).body.data).toHaveLength(1);
    expect((await evaluator.post(`/api/v1/rfps/${id}/approve`).send({})).status).toBe(403);
  });
});

test('an RFP from before P1.3 (sections as an object) is shown as text sections', async () => {
  const old = await createRfp({ userPrompt: 'Chairs', sections: { project_objective: 'Buy chairs', items: ['A', 'B'] } });
  const rfp = (await buyer.get(`/api/v1/rfps/${old.id}`)).body.data;
  // (in jsonb order: PostgreSQL stores object keys shortest first)
  expect(rfp.sections).toEqual([
    { key: 'items', title: 'Items', content: 'A\nB', source: 'ai' },
    { key: 'project_objective', title: 'Project objective', content: 'Buy chairs', source: 'ai' },
  ]);
  expect(rfp.ai_draft_status).toBe('ready');
});

test('a missing RFP is 404', async () => {
  expect((await buyer.get('/api/v1/rfps/999')).status).toBe(404);
});

test('references follow the ids and stay unique', async () => {
  const a = await createRfp({ userPrompt: 'A', templateFields: {}, sections: {} });
  const b = await createRfp({ userPrompt: 'B', templateFields: {}, sections: {} });

  expect(b.id).toBe(a.id + 1);
  expect(a.reference).not.toBe(b.reference);
  await expect(ProcurementRequest.update({ reference: a.reference }, { where: { id: b.id } })).rejects.toThrow();
});

test('reference and title formats', () => {
  expect(formatReference(2026, 12)).toBe('RFP-2026-0012');
  expect(formatReference(2026, 123456)).toBe('RFP-2026-123456'); // never cut
  expect(titleFrom('\n\n  Laptops  \nmore', 3)).toBe('Laptops');
  expect(titleFrom('   ', 3)).toBe('RFP 3');
  expect(titleFrom('x'.repeat(300), 3)).toHaveLength(200);
});
