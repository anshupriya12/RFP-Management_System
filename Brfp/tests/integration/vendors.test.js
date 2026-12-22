// Vendor management (P1.11) against the real database: adding, editing, deactivating, emails
// that differ only in capitals, simultaneous edits, and the audit trail.
const app = require('../../src/app');
const { closeSessionStore } = require('../../src/config/session');
const { sequelize } = require('../../src/config/db');
const Vendor = require('../../src/models/vendorModel');
const AuditLog = require('../../src/models/AuditLog');
const { loginAs } = require('../support/integrationAuth');

// Each test starts from emptied tables, which is slow on a busy disk.
jest.setTimeout(30000);

const acme = {
  vendor_name: 'Acme Supplies',
  vendor_email: 'sales@acme.example',
  description: 'Laptops and monitors',
};
// A logged-in buyer (logs in again after each truncate, which also empties users and sessions).
let buyer;

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  buyer = await loginAs(app, 'buyer');
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

const add = (over = {}) => buyer.post('/api/v1/vendors').send({ ...acme, ...over });
const change = (vendor, body) =>
  buyer.patch(`/api/v1/vendors/${vendor.id}`).send({ updated_at: vendor.updatedAt, ...body });
const audits = () => AuditLog.findAll({ order: [['id', 'ASC']], raw: true });

test('an added vendor is trimmed, active, listed by name and audited', async () => {
  await add({ vendor_name: 'zeta', vendor_email: 'z@zeta.example' });
  const res = await add({ vendor_name: '  Acme Supplies ', vendor_email: ' sales@acme.example ' });
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ ...acme, is_active: true });

  const list = await buyer.get('/api/v1/vendors');
  expect(list.status).toBe(200);
  expect(list.body.data.map((v) => v.vendor_name)).toEqual(['Acme Supplies', 'zeta']);

  const me = (await buyer.get('/api/v1/auth/me')).body.data;
  expect((await audits())[1]).toMatchObject({
    action: 'vendor.create',
    actor_user_id: me.id,
    entity_type: 'vendor',
    entity_id: res.body.data.id,
    after: { ...acme, is_active: true },
  });
});

test('an edit saves and audits only what changed; saving the same values records nothing', async () => {
  const vendor = (await add()).body.data;
  const res = await change(vendor, {
    vendor_name: acme.vendor_name,
    vendor_email: 'tenders@acme.example',
  });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ ...acme, vendor_email: 'tenders@acme.example' });
  expect((await audits())[1]).toMatchObject({
    action: 'vendor.update',
    before: { vendor_email: 'sales@acme.example' },
    after: { vendor_email: 'tenders@acme.example' },
  });
  expect(Object.keys((await audits())[1].after)).toEqual(['vendor_email']);

  expect((await change(res.body.data, { vendor_name: acme.vendor_name })).status).toBe(200);
  expect(await AuditLog.count()).toBe(2);
});

test('deactivating and reactivating keep the vendor', async () => {
  const vendor = (await add()).body.data;
  const off = await change(vendor, { is_active: false });
  expect(off.body.data).toMatchObject({ ...acme, is_active: false });
  const on = await change(off.body.data, { is_active: true });
  expect(on.body.data.is_active).toBe(true);
  expect((await audits()).map((a) => a.after.is_active)).toEqual([true, false, true]);
});

test('an email that differs only in capitals is taken, when adding and when editing', async () => {
  await add();
  const second = (await add({ vendor_email: 'rfp@globex.example' })).body.data;
  for (const res of [
    await add({ vendor_email: 'SALES@Acme.example' }),
    await change(second, { vendor_email: 'Sales@ACME.example' }),
  ]) {
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'EMAIL_TAKEN',
      message: 'A vendor with this email already exists',
      errors: [{ field: 'vendor_email' }],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Sequelize|unique|vendors_vendor_email/i);
  }
  expect(await AuditLog.count()).toBe(2);

  // Its own address with other capitals is not a clash.
  expect((await change(second, { vendor_email: 'RFP@globex.example' })).status).toBe(200);
});

test('two people adding the same address at once: one gets 409', async () => {
  const results = await Promise.all([add(), add({ vendor_email: 'SALES@acme.example' })]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await Vendor.count()).toBe(1);
});

test('two people editing the same version: the second is told, and overwrites nothing', async () => {
  const vendor = (await add()).body.data;
  const results = await Promise.all([
    change(vendor, { description: 'Printers' }),
    change(vendor, { description: 'Desks' }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(results.find((r) => r.status === 409).body.code).toBe('VENDOR_CHANGED');
  const saved = results.find((r) => r.status === 200).body.data.description;
  expect((await Vendor.findByPk(vendor.id)).description).toBe(saved);
});

test('an edit that arrives while another is being saved waits for it, then gets 409', async () => {
  const vendor = (await add()).body.data;
  const other = await sequelize.transaction();
  let waiting;
  try {
    await Vendor.update(
      { description: 'Printers' },
      { where: { id: vendor.id }, transaction: other }
    );
    waiting = change(vendor, { description: 'Desks' }).then((res) => res); // sends it now
    await new Promise((resolve) => setTimeout(resolve, 500)); // it has reached the locked row
  } finally {
    await other.commit();
  }
  expect((await waiting).body.code).toBe('VENDOR_CHANGED');
  expect((await Vendor.findByPk(vendor.id)).description).toBe('Printers');
});

test('an unknown vendor: 404; unknown fields: 400', async () => {
  expect((await change({ id: 999, updatedAt: new Date() }, { vendor_name: 'X' })).status).toBe(404);
  expect((await add({ id: 5 })).status).toBe(400);
});

test('if the audit entry cannot be written, the change is not saved', async () => {
  const vendor = (await add()).body.data;
  const spy = jest.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('disk full'));
  try {
    expect((await change(vendor, { vendor_email: 'evil@x.example' })).status).toBe(500);
  } finally {
    spy.mockRestore();
  }
  expect((await Vendor.findByPk(vendor.id)).vendor_email).toBe('sales@acme.example');
});

test('replies for an unknown procurement request: an empty list', async () => {
  const res = await buyer.get('/api/v1/get-procurements/424242');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ success: true, data: [] });
});
