// Creating RFPs (POST /request-proposal) against the real database. Gemini and SMTP are mocked.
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
const { createRfp, formatReference, titleFrom } = require('../../src/services/rfpService');
const { loginAs } = require('../support/integrationAuth');

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  mockGenerateContent.mockReset().mockResolvedValue({ text: '{"project_objective":"Buy 50 laptops","deliverables":["50 laptops"]}' });
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

test('a generated RFP is stored as a draft with a reference, a title and its creator', async () => {
  const buyer = await loginAs(app, 'buyer');
  const me = (await buyer.get('/api/v1/auth/me')).body.data;

  const res = await buyer.post('/api/v1/request-proposal').send({ request: '\n  50 laptops, 16 GB RAM  \nDelivery in 30 days' });

  expect(res.status).toBe(200);
  const year = new Date().getUTCFullYear();
  expect(res.body.data).toEqual({
    id: 1,
    reference: `RFP-${year}-0001`,
    rfp: { project_objective: 'Buy 50 laptops', deliverables: ['50 laptops'] },
  });

  const stored = await ProcurementRequest.findByPk(1);
  expect(stored).toMatchObject({
    reference: `RFP-${year}-0001`,
    title: '50 laptops, 16 GB RAM',
    status: 'draft',
    created_by: me.id,
    sections: { project_objective: 'Buy 50 laptops', deliverables: ['50 laptops'] },
    open_questions: [],
  });

  // The drafting call ran before the RFP existed; its ai_calls row is linked afterwards.
  expect(await AiCall.findAll({ raw: true })).toEqual([
    expect.objectContaining({ prompt_id: 'draft_rfp', prompt_version: 'v1', status: 'ok', entity_type: 'procurement_request', entity_id: 1 }),
  ]);
});

test('an AI failure stores no RFP and answers 502', async () => {
  const buyer = await loginAs(app, 'buyer');
  mockGenerateContent.mockReset().mockResolvedValue({ text: 'not json' });

  const res = await buyer.post('/api/v1/request-proposal').send({ request: '50 laptops' });

  expect(res.status).toBe(502);
  expect(res.body.code).toBe('AI_ERROR');
  expect(await ProcurementRequest.count()).toBe(0);
  expect((await AiCall.findAll({ raw: true })).map((c) => c.status)).toEqual(['invalid_output', 'invalid_output']);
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
