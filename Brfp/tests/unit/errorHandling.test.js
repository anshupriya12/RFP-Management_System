// Central error handling, validation and request logging, through the real Express app.
// Models and external services are mocked; the logger writes to memory so tests can read it.

jest.mock('../../src/config/session', () => require('../support/fakeSession'));
jest.mock('../../src/models/User', () => require('../support/unitUsers').UserModelMock);
jest.mock('../../src/utils/logger', () => {
  const pino = require('pino');
  const lines = [];
  const logger = pino({ level: 'debug' }, { write: (line) => lines.push(line) });
  logger.lines = lines;
  return logger;
});
// The real AI gateway and prompts run; only the Gemini SDK and the ai_calls table are mocked.
const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({ models: { generateContent: mockGenerateContent } })),
}));
jest.mock('../../src/models/AiCall', () => ({ create: jest.fn(async () => ({ id: 1 })), update: jest.fn() }));
process.env.GEMINI_API_KEY = 'test-key';
jest.mock('../../src/models/vendorModel', () => ({ findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() }));
jest.mock('../../src/queue/draftQueue', () => ({ queueDraft: jest.fn() }));
// The models are plain mocks here, so the associations between them are skipped.
jest.mock('../../src/models/index', () => ({}));
jest.mock('../../src/services/rfpService', () => ({ createRfp: jest.fn() }));
jest.mock('../../src/models/RfpRequirement', () => ({ findAll: jest.fn() }));
jest.mock('../../src/models/EvaluationCriterion', () => ({ findAll: jest.fn() }));
jest.mock('../../src/models/procurementRequest', () => ({ findAll: jest.fn(), findByPk: jest.fn(), create: jest.fn() }));

const request = require('supertest');
const app = require('../../src/app');
const { as } = require('../support/unitUsers');

// Requests as a logged-in buyer (the role that may use every route tested here).
const buyer = as('buyer', request, app);
const logger = require('../../src/utils/logger');
const Vendor = require('../../src/models/vendorModel');
const { queueDraft } = require('../../src/queue/draftQueue');
const ProcurementRequest = require('../../src/models/procurementRequest');
const { createRfp } = require('../../src/services/rfpService');

const SECRET = 'SECRET-VENDOR-TEXT-7f3a';
const logText = () => logger.lines.join('');

beforeEach(() => {
  logger.lines.length = 0;
});

describe('internal errors', () => {
  test('return a generic 500 with a request id, and log the details instead', async () => {
    Vendor.findAll.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));

    const res = await buyer.get('/api/v1/vendors');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      message: 'Something went wrong. Please try again.',
      code: 'INTERNAL_ERROR',
      requestId: res.headers['x-request-id'],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|stack|at /);

    expect(logText()).toContain('ECONNREFUSED 10.0.0.5');
    expect(logText()).toContain(res.headers['x-request-id']);
  });

  test('reuse a safe incoming X-Request-Id and replace an unsafe one', async () => {
    const reused = await request(app).get('/health').set('X-Request-Id', 'trace-123_abc');
    expect(reused.headers['x-request-id']).toBe('trace-123_abc');

    const replaced = await request(app).get('/health').set('X-Request-Id', 'bad id {"level":60}');
    expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('framework errors', () => {
  test('unknown routes return JSON 404', async () => {
    const res = await buyer.get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, code: 'NOT_FOUND' });
  });

  test('malformed JSON returns 400 INVALID_JSON', async () => {
    const res = await buyer
      .post('/api/v1/rfps/1/invitations')
      .set('Content-Type', 'application/json')
      .send('{"vendor_ids": [1],');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, code: 'INVALID_JSON' });
  });

  test('an oversized body returns 413 with CORS headers, so the browser can read it', async () => {
    const res = await buyer
      .post('/api/v1/rfps')
      .set('Origin', 'http://localhost:5173')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ request: 'x'.repeat(110 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({ success: false, code: 'PAYLOAD_TOO_LARGE' });
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});

describe('validation on every route that takes input', () => {
  const vendor = { vendor_name: 'Acme', vendor_email: 'sales@acme.example', description: 'IT' };
  const updated_at = '2026-12-22T10:00:00.000Z';
  test.each([
    ['post', '/api/v1/rfps', { request: '   ' }, 'request'],
    ['post', '/api/v1/rfps', { request: 'x'.repeat(5001) }, 'request'],
    ['get', '/api/v1/rfps/abc', undefined, 'id'],
    ['patch', '/api/v1/rfps/1', {}, 'body'],
    ['patch', '/api/v1/rfps/1', { currency: 'rupees' }, 'currency'],
    ['patch', '/api/v1/rfps/1', { submission_deadline: '2026-02-30' }, 'submission_deadline'],
    ['patch', '/api/v1/rfps/1', { sections: [{ key: 'a', title: 'A', content: null }, { key: 'a', title: 'B', content: null }] }, 'sections'],
    ['put', '/api/v1/rfps/1/requirements', { requirements: [{ category: 'magic', description: 'x', is_mandatory: true }] }, 'requirements.0.category'],
    ['put', '/api/v1/rfps/1/criteria', { criteria: [{ key: 'luck', weight: 10 }] }, 'criteria.0.key'],
    ['put', '/api/v1/rfps/1/criteria', { criteria: [{ key: 'price', weight: 101 }] }, 'criteria.0.weight'],
    ['post', '/api/v1/rfps/1/answers', { answers: [] }, 'answers'],
    ['post', '/api/v1/rfps/1/answers', { answers: [{ id: 'q1', answer: '  ' }] }, 'answers.0.answer'],
    ['post', '/api/v1/rfps/abc/invitations', { vendor_ids: [1] }, 'id'],
    ['post', '/api/v1/rfps/1/invitations', { vendor_ids: [-1] }, 'vendor_ids.0'],
    ['get', '/api/v1/get-procurements/abc', undefined, 'procurementRequestId'],
    ['get', '/api/v1/get-procurements/0', undefined, 'procurementRequestId'],
    ['post', '/api/v1/vendors', { ...vendor, vendor_name: '  ' }, 'vendor_name'],
    ['post', '/api/v1/vendors', { ...vendor, vendor_name: 'Acme\r\nBcc: x' }, 'vendor_name'],
    ['post', '/api/v1/vendors', { ...vendor, vendor_email: 'nope' }, 'vendor_email'],
    ['post', '/api/v1/vendors', { ...vendor, vendor_email: 'a@x.example\r\nBcc: b@x.example' }, 'vendor_email'],
    ['post', '/api/v1/vendors', { ...vendor, description: undefined }, 'description'],
    ['patch', '/api/v1/vendors/abc', { updated_at, vendor_name: 'B' }, 'id'],
    ['patch', '/api/v1/vendors/1', { vendor_name: 'B' }, 'updated_at'],
    ['patch', '/api/v1/vendors/1', { updated_at }, 'body'],
    ['patch', '/api/v1/vendors/1', { updated_at, is_active: 'no' }, 'is_active'],
  ])('%s %s %j → 400 on %s', async (method, url, body, field) => {
    const res = await buyer[method](url).send(body);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
    expect(res.body.errors.map((e) => e.field)).toContain(field);
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  test('a bad id no longer reaches the database', async () => {
    await buyer.get('/api/v1/get-procurements/abc');
    expect(ProcurementRequest.findAll).not.toHaveBeenCalled();
  });
});

describe('starting a draft (POST /rfps)', () => {
  test('answers 202 at once: the AI drafts in the background', async () => {
    createRfp.mockResolvedValue({ id: 42, reference: 'RFP-2026-0042', ai_draft_status: 'pending', update: jest.fn() });
    queueDraft.mockResolvedValue();

    const res = await buyer.post('/api/v1/rfps').send({ request: '50 laptops' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      success: true,
      message: 'Drafting started',
      data: { id: 42, reference: 'RFP-2026-0042', ai_draft_status: 'pending' },
    });
    expect(createRfp).toHaveBeenCalledWith(expect.objectContaining({ userPrompt: '50 laptops', createdBy: 2, aiDraftStatus: 'pending', sections: [] }));
    expect(queueDraft).toHaveBeenCalledWith(42);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  test('if the queue is down, the RFP shows failed and the buyer gets 503 without internal detail', async () => {
    const rfp = { id: 42, reference: 'RFP-2026-0042', ai_draft_status: 'pending', update: jest.fn() };
    createRfp.mockResolvedValue(rfp);
    queueDraft.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:6379'));

    const res = await buyer.post('/api/v1/rfps').send({ request: '50 laptops' });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('QUEUE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
    expect(rfp.update).toHaveBeenCalledWith({ ai_draft_status: 'failed' });
  });
});
