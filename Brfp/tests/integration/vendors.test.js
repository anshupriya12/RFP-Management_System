// Vendor registration round-trip against a real PostgreSQL database.
// The chat-style flow is replaced by a validated form in roadmap task P1.11;
// these tests describe today's behaviour so that replacement can be checked against it.

// mailService opens an SMTP connection as soon as it is loaded, so replace it.
jest.mock('../../src/services/mailService', () => jest.fn());

const request = require('supertest');
const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');

// Until migrations arrive in P0.6, the schema comes from the models.
beforeAll(async () => {
  await sequelize.sync({ force: true });
});

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
});

afterAll(async () => {
  await sequelize.close();
});

async function registerVendor({ name, email, description }) {
  const start = await request(app).get('/api/v1/start-chat-session');
  const conversation_id = start.body.data.conversation_id;
  const steps = [{ username: name }, { email }, { description }];
  const responses = [];
  for (const body of steps) {
    responses.push(await request(app).post('/api/v1/create-vendor').send({ conversation_id, ...body }));
  }
  const entered = await request(app)
    .post('/api/v1/enter-vendor')
    .send({ conversation_id, description });
  return { conversation_id, responses, entered };
}

test('a vendor registered through the chat appears in the vendor list', async () => {
  const { responses, entered } = await registerVendor({
    name: 'Acme Supplies',
    email: 'sales@acme.example',
    description: 'Laptops and monitors',
  });

  expect(responses.map((r) => r.body.step)).toEqual([1, 2, 3]);
  expect(entered.status).toBe(201);

  const list = await request(app).get('/api/v1/get-all-vendors');
  expect(list.status).toBe(200);
  expect(list.body.success).toBe(true);
  expect(list.body.data).toHaveLength(1);
  expect(list.body.data[0]).toMatchObject({
    vendor_name: 'Acme Supplies',
    vendor_email: 'sales@acme.example',
    description: 'Laptops and monitors',
  });
});

test('create-vendor rejects an unknown conversation', async () => {
  const res = await request(app)
    .post('/api/v1/create-vendor')
    .send({ conversation_id: '00000000-0000-4000-8000-000000000000', username: 'x' });
  expect(res.status).toBe(404);
});

// Known bug, removed with the chat in P1.11: a duplicate email answers with step 2
// ("describe your company") although the email was rejected and must be asked again.
test.failing('a duplicate email keeps the conversation on the email step', async () => {
  await registerVendor({ name: 'Acme', email: 'dup@acme.example', description: 'First' });

  const start = await request(app).get('/api/v1/start-chat-session');
  const conversation_id = start.body.data.conversation_id;
  await request(app).post('/api/v1/create-vendor').send({ conversation_id, username: 'Other' });
  const res = await request(app)
    .post('/api/v1/create-vendor')
    .send({ conversation_id, email: 'dup@acme.example' });

  expect(res.body.success).toBe(false);
  expect(res.body.step).toBe(1);
});

test('two chats finishing with the same email: the second gets 409, not a 500', async () => {
  // Both conversations pass the email step before either is completed, so the
  // database's unique constraint is what stops the duplicate.
  const start = async () => (await request(app).get('/api/v1/start-chat-session')).body.data.conversation_id;
  const a = await start();
  const b = await start();
  for (const id of [a, b]) {
    await request(app).post('/api/v1/create-vendor').send({ conversation_id: id, username: 'Acme' });
    await request(app).post('/api/v1/create-vendor').send({ conversation_id: id, email: 'race@acme.example' });
  }

  const first = await request(app).post('/api/v1/enter-vendor').send({ conversation_id: a, description: 'IT' });
  const second = await request(app).post('/api/v1/enter-vendor').send({ conversation_id: b, description: 'IT' });

  expect(first.status).toBe(201);
  expect(second.status).toBe(409);
  expect(second.body).toMatchObject({ success: false, code: 'CONFLICT' });
  expect(JSON.stringify(second.body)).not.toMatch(/Sequelize|unique|vendors_vendor_email/i);
});

test('replies for an unknown procurement request: an empty list', async () => {
  const res = await request(app).get('/api/v1/get-procurements/424242');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ success: true, data: [] });
});
