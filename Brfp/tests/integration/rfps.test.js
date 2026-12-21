// Creating RFPs (POST /request-proposal) against the real database. Gemini and SMTP are mocked.
jest.mock('../../src/services/mailService', () => jest.fn());
jest.mock('../../src/services/geminiService', () => ({ generateProcurementJSON: jest.fn() }));

const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const ProcurementRequest = require('../../src/models/procurementRequest');
const { generateProcurementJSON } = require('../../src/services/geminiService');
const { createRfp, formatReference, titleFrom } = require('../../src/services/rfpService');
const { loginAs } = require('../support/integrationAuth');

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  generateProcurementJSON.mockResolvedValue('{"project_objective":"Buy 50 laptops","deliverables":["50 laptops"]}');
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
