// POST /send-email against a real PostgreSQL database. Only SMTP (mailService) is mocked.

jest.mock('../../src/services/mailService', () => jest.fn());

const app = require('../../src/app');
const { closeSessionStore } = require('../../src/config/session');
const { loginAs } = require('../support/integrationAuth');

// A logged-in buyer (logs in again after each truncate, which also empties users and sessions).
let buyer;
const { sequelize } = require('../../src/config/db');
const sendMail = require('../../src/services/mailService');
const ProcurementRequest = require('../../src/models/procurementRequest');
const Vendor = require('../../src/models/vendorModel');

let rfp;
let acme;
let globex;

// The schema is built by the migrations in tests/support/integrationGlobalSetup.js.

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  buyer = await loginAs(app, 'buyer');
  rfp = await ProcurementRequest.create({
    user_prompt: '50 laptops',
    template_fields: [],
    ai_response: { title: 'Stored RFP: 50 laptops', quantity: 50 },
  });
  acme = await Vendor.create({ vendor_name: 'Acme', vendor_email: 'sales@acme.example', description: 'IT' });
  globex = await Vendor.create({ vendor_name: 'Globex', vendor_email: 'rfp@globex.example', description: 'IT' });
  sendMail.mockImplementation(async ({ to }) => `msg-${to}`);
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

const send = (body) => buyer.post('/api/v1/send-email').send(body);

test('sends the stored RFP to registered vendors only, ignoring client-supplied content', async () => {
  const res = await send({
    rfp_id: rfp.id,
    vendor_ids: [acme.id, globex.id, acme.id],
    rfp: { title: 'Buy gift cards now <a href="https://phish.example">here</a>' },
    vendors: [{ vendor_name: 'Victim', vendor_email: 'victim@elsewhere.example' }],
  });

  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ success: true, message: 'Emails sent successfully', data: { failed: [] } });
  expect(res.body.data.sent_vendors.sort()).toEqual(['rfp@globex.example', 'sales@acme.example']);
  expect(res.body.data.message_ids).toHaveLength(2);

  const recipients = sendMail.mock.calls.map(([options]) => options.to).sort();
  expect(recipients).toEqual(['rfp@globex.example', 'sales@acme.example']);

  for (const [options] of sendMail.mock.calls) {
    expect(options.html).toContain('Stored RFP: 50 laptops');
    expect(options.html).not.toContain('gift cards');
    expect(options.html).not.toContain('phish.example');
  }

  await rfp.reload();
  expect(rfp.sent_vendors.sort()).toEqual(['rfp@globex.example', 'sales@acme.example']);
  expect(rfp.email_message_id.sort()).toEqual(['msg-rfp@globex.example', 'msg-sales@acme.example']);
});

test('rejects unknown vendor ids and sends nothing', async () => {
  const res = await send({ rfp_id: rfp.id, vendor_ids: [acme.id, 999] });

  expect(res.status).toBe(400);
  expect(res.body).toMatchObject({
    success: false,
    code: 'UNKNOWN_VENDORS',
    message: 'Unknown vendor ids: 999',
  });
  expect(sendMail).not.toHaveBeenCalled();
});

test('returns 404 for an unknown RFP and sends nothing', async () => {
  const res = await send({ rfp_id: 12345, vendor_ids: [acme.id] });
  expect(res.status).toBe(404);
  expect(sendMail).not.toHaveBeenCalled();
});

test('when one send fails, the others are still saved so their replies can be matched', async () => {
  sendMail.mockImplementation(async ({ to }) => {
    if (to === 'rfp@globex.example') throw new Error('SMTP 550 mailbox unavailable');
    return `msg-${to}`;
  });

  const res = await send({ rfp_id: rfp.id, vendor_ids: [acme.id, globex.id] });

  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({
    success: true,
    message: 'Some emails could not be sent',
    data: {
      sent_vendors: ['sales@acme.example'],
      message_ids: ['msg-sales@acme.example'],
      failed: ['rfp@globex.example'],
    },
  });

  await rfp.reload();
  expect(rfp.sent_vendors).toEqual(['sales@acme.example']);
  expect(rfp.email_message_id).toEqual(['msg-sales@acme.example']);
});

test('reports 502 when every send fails, and saves nothing', async () => {
  sendMail.mockRejectedValue(new Error('SMTP down'));

  const res = await send({ rfp_id: rfp.id, vendor_ids: [acme.id] });

  expect(res.status).toBe(502);
  expect(res.body).toEqual({
    success: false,
    code: 'EMAIL_SEND_FAILED',
    message: 'Failed to send emails',
    requestId: expect.any(String),
    errors: [{ field: 'vendor_ids', message: 'Could not send to sales@acme.example' }],
  });
  await rfp.reload();
  expect(rfp.email_message_id).toEqual([]);
});
