// API smoke tests. Only requests that are rejected before any database access are
// covered here; database round-trips are in tests/integration.

// mailService opens an SMTP connection as soon as it is loaded, so replace it.
jest.mock('../../src/services/mailService', () => jest.fn());

const request = require('supertest');
const app = require('../../src/app');

test('GET /health reports ok', async () => {
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok' });
});

test('unknown routes return 404', async () => {
  const res = await request(app).get('/api/v1/does-not-exist');
  expect(res.status).toBe(404);
});

describe('POST /api/v1/send-email', () => {
  test('requires rfp_id', async () => {
    const res = await request(app).post('/api/v1/send-email').send({ vendors: [{}] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: 'rfp_id is required' });
  });

  test('requires at least one vendor', async () => {
    const res = await request(app).post('/api/v1/send-email').send({ rfp_id: 1, vendors: [] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: 'No vendors provided' });
  });
});

test('POST /api/v1/request-proposal requires a request text', async () => {
  const res = await request(app).post('/api/v1/request-proposal').send({});
  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({ success: false });
});
