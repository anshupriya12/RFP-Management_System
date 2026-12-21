// Vendor registration round-trip against a real PostgreSQL database.
// The chat-style flow is replaced by a validated form in roadmap task P1.11;
// these tests describe today's behaviour so that replacement can be checked against it.

// mailService opens an SMTP connection as soon as it is loaded, so replace it.
jest.mock('../../src/services/mailService', () => jest.fn());

const app = require('../../src/app');
const { closeSessionStore } = require('../../src/config/session');
const { loginAs } = require('../support/integrationAuth');

// A logged-in buyer (logs in again after each truncate, which also empties users and sessions).
let buyer;
const { sequelize } = require('../../src/config/db');
const Conversation = require('../../src/models/conversationModel');

// The schema is built by the migrations in tests/support/integrationGlobalSetup.js.

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  buyer = await loginAs(app, 'buyer');
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

async function registerVendor({ name, email, description }) {
  const start = await buyer.get('/api/v1/start-chat-session');
  const conversation_id = start.body.data.conversation_id;
  const steps = [{ username: name }, { email }, { description }];
  const responses = [];
  for (const body of steps) {
    responses.push(await buyer.post('/api/v1/create-vendor').send({ conversation_id, ...body }));
  }
  const entered = await buyer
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

  expect(responses.map((r) => r.body.data.step)).toEqual([1, 2, 3]);
  expect(entered.status).toBe(201);
  expect(entered.body).toMatchObject({ success: true, message: 'Vendor created', data: { vendor_email: 'sales@acme.example' } });

  const list = await buyer.get('/api/v1/get-all-vendors');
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
  const res = await buyer
    .post('/api/v1/create-vendor')
    .send({ conversation_id: '00000000-0000-4000-8000-000000000000', username: 'x' });
  expect(res.status).toBe(404);
});

test('a duplicate email answers 409 and keeps the conversation on the email step', async () => {
  await registerVendor({ name: 'Acme', email: 'dup@acme.example', description: 'First' });

  const start = await buyer.get('/api/v1/start-chat-session');
  const conversation_id = start.body.data.conversation_id;
  await buyer.post('/api/v1/create-vendor').send({ conversation_id, username: 'Other' });
  const res = await buyer
    .post('/api/v1/create-vendor')
    .send({ conversation_id, email: 'dup@acme.example' });

  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({ success: false, code: 'CONFLICT', message: 'A vendor with this email already exists' });

  // The next answer is still treated as the email.
  const retry = await buyer.post('/api/v1/create-vendor').send({ conversation_id, email: 'new@acme.example' });
  expect(retry.status).toBe(200);
  expect(retry.body.data).toMatchObject({ step: 2, vendor_email: 'new@acme.example' });
});

test('an expired chat session answers 410', async () => {
  const start = await buyer.get('/api/v1/start-chat-session');
  const conversation_id = start.body.data.conversation_id;
  await Conversation.update({ expires_at: new Date(Date.now() - 1000) }, { where: { conversation_id } });

  const res = await buyer.post('/api/v1/create-vendor').send({ conversation_id, username: 'Late' });

  expect(res.status).toBe(410);
  expect(res.body).toMatchObject({ success: false, code: 'SESSION_EXPIRED' });
});

test('two chats finishing with the same email: the second gets 409, not a 500', async () => {
  // Both conversations pass the email step before either is completed, so the
  // database's unique constraint is what stops the duplicate.
  const start = async () => (await buyer.get('/api/v1/start-chat-session')).body.data.conversation_id;
  const a = await start();
  const b = await start();
  for (const id of [a, b]) {
    await buyer.post('/api/v1/create-vendor').send({ conversation_id: id, username: 'Acme' });
    await buyer.post('/api/v1/create-vendor').send({ conversation_id: id, email: 'race@acme.example' });
  }

  const first = await buyer.post('/api/v1/enter-vendor').send({ conversation_id: a, description: 'IT' });
  const second = await buyer.post('/api/v1/enter-vendor').send({ conversation_id: b, description: 'IT' });

  expect(first.status).toBe(201);
  expect(second.status).toBe(409);
  expect(second.body).toMatchObject({ success: false, code: 'CONFLICT' });
  expect(JSON.stringify(second.body)).not.toMatch(/Sequelize|unique|vendors_vendor_email/i);
});

test('replies for an unknown procurement request: an empty list', async () => {
  const res = await buyer.get('/api/v1/get-procurements/424242');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ success: true, data: [] });
});
