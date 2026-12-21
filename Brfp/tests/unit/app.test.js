// API smoke tests. Only requests that are rejected before any database access are
// covered here; database round-trips are in tests/integration.

// mailService opens an SMTP connection as soon as it is loaded, so replace it.
jest.mock('../../src/config/session', () => require('../support/fakeSession'));
jest.mock('../../src/models/User', () => require('../support/unitUsers').UserModelMock);
// User is a plain mock here, so the associations between models are skipped.
jest.mock('../../src/models/index', () => ({}));
jest.mock('../../src/services/mailService', () => jest.fn());

const request = require('supertest');
const app = require('../../src/app');
const { as } = require('../support/unitUsers');

// Requests as a logged-in buyer (the role that may use every route tested here).
const buyer = as('buyer', request, app);

test('GET /health reports ok', async () => {
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok' });
});

test('unknown routes return 404', async () => {
  const res = await buyer.get('/api/v1/does-not-exist');
  expect(res.status).toBe(404);
});

describe('POST /api/v1/send-email', () => {
  test('requires rfp_id', async () => {
    const res = await buyer.post('/api/v1/send-email').send({ vendor_ids: [1] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: 'rfp_id is required' });
  });

  test('requires at least one vendor id', async () => {
    const res = await buyer.post('/api/v1/send-email').send({ rfp_id: 1, vendor_ids: [] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: 'No vendors provided' });
  });

  test('no longer accepts vendor objects with email addresses from the client', async () => {
    const res = await buyer
      .post('/api/v1/send-email')
      .send({ rfp_id: 1, vendors: [{ vendor_email: 'anyone@example.com' }] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: 'No vendors provided' });
  });

  test.each([[['1']], [[0]], [[1.5]], [[{ id: 1 }]]])('rejects vendor_ids %j', async (ids) => {
    const res = await buyer.post('/api/v1/send-email').send({ rfp_id: 1, vendor_ids: ids });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('vendor_ids must be positive integers');
  });

  test('rejects more than 50 vendors in one request', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1);
    const res = await buyer.post('/api/v1/send-email').send({ rfp_id: 1, vendor_ids: ids });
    expect(res.status).toBe(400);
  });
});

describe('security middleware', () => {
  test('sets helmet security headers and hides the framework', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  test('allows the configured frontend origin', async () => {
    const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  test('does not allow other origins', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('rejects JSON bodies over 100kb', async () => {
    const res = await buyer
      .post('/api/v1/request-proposal')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ request: 'x'.repeat(110 * 1024) }));
    expect(res.status).toBe(413);
  });
});

test('POST /api/v1/request-proposal requires a request text', async () => {
  const res = await buyer.post('/api/v1/request-proposal').send({});
  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({ success: false });
});
