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
jest.mock('../../src/services/mailService', () => jest.fn());
// The real AI gateway and prompts run; only the Gemini SDK and the ai_calls table are mocked.
const mockGenerateContent = jest.fn();
jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({ models: { generateContent: mockGenerateContent } })),
}));
jest.mock('../../src/models/AiCall', () => ({ create: jest.fn(async () => ({ id: 1 })), update: jest.fn() }));
process.env.GEMINI_API_KEY = 'test-key';
jest.mock('../../src/models/vendorModel', () => ({ findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() }));
jest.mock('../../src/models/conversationModel', () => ({ findOne: jest.fn(), create: jest.fn() }));
jest.mock('../../src/models/templateModal', () => ({ findOne: jest.fn(), create: jest.fn() }));
// The models are plain mocks here, so the associations between them are skipped.
jest.mock('../../src/models/index', () => ({}));
jest.mock('../../src/services/rfpService', () => ({ createRfp: jest.fn(), recordSendResults: jest.fn() }));
jest.mock('../../src/models/procurementRequest', () => ({ findAll: jest.fn(), findByPk: jest.fn(), create: jest.fn() }));

const request = require('supertest');
const app = require('../../src/app');
const { as } = require('../support/unitUsers');

// Requests as a logged-in buyer (the role that may use every route tested here).
const buyer = as('buyer', request, app);
const logger = require('../../src/utils/logger');
const Vendor = require('../../src/models/vendorModel');
const Template = require('../../src/models/templateModal');
const ProcurementRequest = require('../../src/models/procurementRequest');
const { timing } = require('../../src/ai/client');
timing.sleep = async () => {}; // retries without waiting
const aiAnswers = (...texts) => texts.forEach((text) => mockGenerateContent.mockResolvedValueOnce({ text }));
const { createRfp } = require('../../src/services/rfpService');

const SECRET = 'SECRET-VENDOR-TEXT-7f3a';
const logText = () => logger.lines.join('');

beforeEach(() => {
  logger.lines.length = 0;
});

describe('internal errors', () => {
  test('return a generic 500 with a request id, and log the details instead', async () => {
    Vendor.findAll.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'));

    const res = await buyer.get('/api/v1/get-all-vendors');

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
      .post('/api/v1/send-email')
      .set('Content-Type', 'application/json')
      .send('{"rfp_id": 1,');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, code: 'INVALID_JSON' });
  });

  test('an oversized body returns 413 with CORS headers, so the browser can read it', async () => {
    const res = await buyer
      .post('/api/v1/request-proposal')
      .set('Origin', 'http://localhost:5173')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ request: 'x'.repeat(110 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({ success: false, code: 'PAYLOAD_TOO_LARGE' });
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});

describe('validation on every route that takes input', () => {
  const UUID = '00000000-0000-4000-8000-000000000000';
  test.each([
    ['post', '/api/v1/template-items', { fields: { budget: 'yes' } }, 'fields.budget'],
    ['post', '/api/v1/template-items', {}, 'fields'],
    ['post', '/api/v1/request-proposal', { request: '   ' }, 'request'],
    ['post', '/api/v1/request-proposal', { request: 'x'.repeat(5001) }, 'request'],
    ['post', '/api/v1/send-email', { vendor_ids: [1] }, 'rfp_id'],
    ['post', '/api/v1/send-email', { rfp_id: 1, vendor_ids: [-1] }, 'vendor_ids.0'],
    ['get', '/api/v1/get-procurements/abc', undefined, 'procurementRequestId'],
    ['get', '/api/v1/get-procurements/0', undefined, 'procurementRequestId'],
    ['post', '/api/v1/create-vendor', { conversation_id: 'not-a-uuid' }, 'conversation_id'],
    ['post', '/api/v1/create-vendor', { conversation_id: UUID, email: 'nope' }, 'email'],
    ['post', '/api/v1/enter-vendor', { conversation_id: UUID }, 'description'],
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

describe('AI failures while drafting an RFP', () => {
  beforeEach(() => {
    Template.findOne.mockResolvedValue(null);
    mockGenerateContent.mockReset();
  });

  test('a generated RFP is stored as a draft by the logged-in user and returned as data: { id, reference, rfp }', async () => {
    aiAnswers('{"project_objective":"Buy 50 laptops"}');
    createRfp.mockResolvedValue({ id: 42, reference: 'RFP-2026-0042' });

    const res = await buyer.post('/api/v1/request-proposal').send({ request: '50 laptops' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      message: 'RFP generated',
      data: { id: 42, reference: 'RFP-2026-0042', rfp: { project_objective: 'Buy 50 laptops' } },
    });
    expect(createRfp).toHaveBeenCalledWith({
      userPrompt: '50 laptops',
      templateFields: {},
      sections: { project_objective: 'Buy 50 laptops' },
      createdBy: 2, // the buyer (tests/support/unitUsers.js)
    });
  });

  test('a Gemini error returns 502 AI_ERROR without the provider message', async () => {
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('API key not valid: AIza-internal-detail'), { status: 400 }));

    const res = await buyer.post('/api/v1/request-proposal').send({ request: '50 laptops' });

    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ success: false, code: 'AI_ERROR' });
    expect(JSON.stringify(res.body)).not.toContain('AIza-internal-detail');
    expect(logText()).toContain('AIza-internal-detail');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1); // a 400 is not retried
  });

  test('invalid AI JSON returns 502 and the AI text is not logged', async () => {
    aiAnswers(`Sure! Here is your RFP: ${SECRET}`, `Still not JSON: ${SECRET}`); // the answer and the one repair

    const res = await buyer.post('/api/v1/request-proposal').send({ request: '50 laptops' });

    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ code: 'AI_ERROR', message: 'The AI returned an invalid RFP. Please try again.' });
    expect(logText()).not.toContain(SECRET);
    expect(createRfp).not.toHaveBeenCalled();
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });
});

describe('what the logs never contain', () => {
  test('request bodies, cookies and authorization headers', async () => {
    Vendor.findAll.mockRejectedValue(new Error('boom'));

    await buyer
      .post('/api/v1/send-email')
      .set('Cookie', `session=${SECRET}`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ rfp_id: 'x', note: SECRET });
    await buyer.get('/api/v1/get-all-vendors').set('Cookie', `session=${SECRET}`);

    expect(logger.lines.length).toBeGreaterThan(0);
    expect(logText()).not.toContain(SECRET);
  });

  test('every request log line is JSON with a request id', async () => {
    await request(app).get('/health');
    const entries = logger.lines.map((line) => JSON.parse(line));
    const completed = entries.find((e) => e.msg === 'request completed');
    expect(completed).toMatchObject({ req: { method: 'GET', url: '/health' }, res: { statusCode: 200 } });
    expect(completed.req.id).toEqual(expect.any(String));
  });
});
