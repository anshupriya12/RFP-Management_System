// POST /send-email against a real PostgreSQL database. Only SMTP (mailService) is mocked.

jest.mock('../../src/services/mailService', () => jest.fn());

const app = require('../../src/app');
const { closeSessionStore } = require('../../src/config/session');
const { loginAs } = require('../support/integrationAuth');

// A logged-in buyer (logs in again after each truncate, which also empties users and sessions).
let buyer;
const { sequelize } = require('../../src/config/db');
const sendMail = require('../../src/services/mailService');
const { createRfp } = require('../../src/services/rfpService');
const Vendor = require('../../src/models/vendorModel');
const RfpInvitation = require('../../src/models/RfpInvitation');

const invitations = async () =>
  (await RfpInvitation.findAll({ order: [['vendor_id', 'ASC']] })).map((i) => ({
    vendor_id: i.vendor_id,
    status: i.status,
    outbound_message_id: i.outbound_message_id,
    error_code: i.error_code,
    sent: i.sent_at !== null,
  }));

let rfp;
let acme;
let globex;

// The schema is built by the migrations in tests/support/integrationGlobalSetup.js.

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  buyer = await loginAs(app, 'buyer');
  rfp = await createRfp({
    userPrompt: '50 laptops',
    templateFields: [],
    sections: { title: 'Stored RFP: 50 laptops', quantity: 50 },
  });
  await rfp.update({ status: 'approved' }); // only approved RFPs are sent (P1.3; tested in rfps.test.js)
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

describe('per-vendor invitations (rfp_invitations)', () => {
  test('a send records one invitation per vendor with its Message-ID, and the RFP becomes "sent"', async () => {
    expect(rfp.status).toBe('approved');
    await send({ rfp_id: rfp.id, vendor_ids: [acme.id, globex.id] });

    expect(await invitations()).toEqual([
      { vendor_id: acme.id, status: 'sent', outbound_message_id: 'msg-sales@acme.example', error_code: null, sent: true },
      { vendor_id: globex.id, status: 'sent', outbound_message_id: 'msg-rfp@globex.example', error_code: null, sent: true },
    ]);
    expect((await rfp.reload()).status).toBe('sent');
  });

  test('a failed send is recorded as failed, without the SMTP error text', async () => {
    sendMail.mockImplementation(async ({ to }) => {
      if (to === 'rfp@globex.example') throw new Error('SMTP 550 mailbox unavailable');
      return `msg-${to}`;
    });
    await send({ rfp_id: rfp.id, vendor_ids: [acme.id, globex.id] });

    expect(await invitations()).toEqual([
      { vendor_id: acme.id, status: 'sent', outbound_message_id: 'msg-sales@acme.example', error_code: null, sent: true },
      { vendor_id: globex.id, status: 'failed', outbound_message_id: null, error_code: 'SMTP_ERROR', sent: false },
    ]);
  });

  test('a resend updates the same row: failed → sent; a later failure does not undo a send', async () => {
    sendMail.mockRejectedValueOnce(new Error('SMTP down'));
    await send({ rfp_id: rfp.id, vendor_ids: [acme.id] });
    expect((await invitations())[0].status).toBe('failed');
    expect((await rfp.reload()).status).toBe('approved'); // nothing was sent

    sendMail.mockImplementation(async () => 'msg-second@buyer.example');
    await send({ rfp_id: rfp.id, vendor_ids: [acme.id] });
    sendMail.mockRejectedValueOnce(new Error('SMTP down'));
    await send({ rfp_id: rfp.id, vendor_ids: [acme.id] });

    expect(await invitations()).toEqual([
      { vendor_id: acme.id, status: 'sent', outbound_message_id: 'msg-second@buyer.example', error_code: null, sent: true },
    ]);
  });

  test('a vendor who already replied stays "responded" when the RFP is sent again', async () => {
    await RfpInvitation.create({ rfp_id: rfp.id, vendor_id: acme.id, status: 'responded' });
    await send({ rfp_id: rfp.id, vendor_ids: [acme.id] });

    expect((await invitations())[0]).toMatchObject({ status: 'responded', outbound_message_id: 'msg-sales@acme.example' });
  });
});
