// Sending an RFP to vendors (P1.4) against the real database and Redis: the API queues one job
// per invitation, and the jobs are run here by calling the job function directly. Only SMTP
// (mailService) is mocked.
jest.mock('../../src/services/mailService', () => jest.fn());
// The real queue, with queueInvitations wrapped so a test can make Redis "fail".
jest.mock('../../src/queue/invitationQueue', () => {
  const actual = jest.requireActual('../../src/queue/invitationQueue');
  return { ...actual, queueInvitations: jest.fn(actual.queueInvitations) };
});
process.env.SMTP_USER = 'buyer@company.example';

const { UnrecoverableError } = require('bullmq');
const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const sendMail = require('../../src/services/mailService');
const { createRfp } = require('../../src/services/rfpService');
const { invitationQueue, closeInvitationQueue, queueInvitations } = require('../../src/queue/invitationQueue');
const { processInvitationJob, handleFailedInvitationJob } = require('../../src/workers/sendInvitation');
const Vendor = require('../../src/models/vendorModel');
const RfpInvitation = require('../../src/models/RfpInvitation');
const RfpRequirement = require('../../src/models/RfpRequirement');
const AuditLog = require('../../src/models/AuditLog');
const { loginAs } = require('../support/integrationAuth');

let buyer;
let rfp;
let acme;
let globex;

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  await invitationQueue().obliterate({ force: true });
  buyer = await loginAs(app, 'buyer');
  rfp = await createRfp({
    userPrompt: '50 laptops',
    sections: [{ key: 'scope_of_work', title: 'Scope of work', content: 'Supply 50 laptops.', source: 'ai' }],
  });
  await rfp.update({ title: 'Stored RFP: 50 laptops', status: 'approved', submission_deadline: '2026-12-31' });
  await RfpRequirement.create({
    rfp_id: rfp.id,
    position: 1,
    category: 'technical',
    description: 'RAM',
    is_mandatory: true,
    metric_key: 'ram_gb',
    comparator: '>=',
    target_value: 32,
    unit: 'GB',
    source: 'ai',
  });
  acme = await Vendor.create({ vendor_name: 'Acme', vendor_email: 'sales@acme.example', description: 'IT' });
  globex = await Vendor.create({ vendor_name: 'Globex', vendor_email: 'rfp@globex.example', description: 'IT' });
  sendMail.mockReset().mockImplementation(async ({ messageId }) => messageId.replace(/[<>]/g, ''));
  queueInvitations.mockClear();
});

afterAll(async () => {
  await closeInvitationQueue();
  await closeSessionStore();
  await sequelize.close();
});

const send = (vendorIds, extra = {}) => buyer.post(`/api/v1/rfps/${rfp.id}/invitations`).send({ vendor_ids: vendorIds, ...extra });
const job = (invitationId, attemptsMade = 0) => ({ id: `job-${invitationId}`, data: { invitation_id: invitationId }, attemptsMade, opts: { attempts: 3 } });
const invitationOf = (vendor) => RfpInvitation.findOne({ where: { rfp_id: rfp.id, vendor_id: vendor.id } });
const runJobOf = async (vendor, attemptsMade) => processInvitationJob(job((await invitationOf(vendor)).id, attemptsMade));
const smtpError = (responseCode, code = 'EENVELOPE') => Object.assign(new Error(`SMTP ${responseCode}`), { responseCode, code });

describe('queuing (POST /rfps/:id/invitations)', () => {
  test('queues one invitation and one job per vendor, audits it, and sends nothing yet', async () => {
    const res = await send([acme.id, globex.id, acme.id]);

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ success: true, message: 'Sending started', data: { skipped: [] } });
    expect(res.body.data.queued.map((i) => [i.vendor.email, i.status])).toEqual([
      ['sales@acme.example', 'queued'],
      ['rfp@globex.example', 'queued'],
    ]);
    expect(sendMail).not.toHaveBeenCalled();
    expect((await invitationQueue().getJobCounts()).waiting).toBe(2);

    const tokens = (await RfpInvitation.findAll()).map((i) => i.reply_token);
    expect(tokens).toEqual([expect.stringMatching(/^[0-9a-f]{20}$/), expect.stringMatching(/^[0-9a-f]{20}$/)]);
    expect(new Set(tokens).size).toBe(2);

    const [log] = await AuditLog.findAll({ where: { action: 'rfp.invitations_queued' }, raw: true });
    expect(log).toMatchObject({ entity_id: rfp.id, after: { vendor_ids: [acme.id, globex.id] } });
  });

  test('only an approved (or already sent) RFP can be sent', async () => {
    await rfp.update({ status: 'draft' });
    const res = await send([acme.id]);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RFP_NOT_APPROVED');
    expect(await RfpInvitation.count()).toBe(0);
  });

  test('unknown vendor ids are rejected and nothing is queued', async () => {
    const res = await send([acme.id, 999]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'UNKNOWN_VENDORS', message: 'Unknown vendor ids: 999' });
    expect(await RfpInvitation.count()).toBe(0);
    expect(queueInvitations).not.toHaveBeenCalled();
  });

  test('an inactive vendor is refused by name, and nothing is queued', async () => {
    await globex.update({ is_active: false });
    const res = await send([acme.id, globex.id]);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'VENDOR_INACTIVE', message: 'Not active: Globex' });
    expect(await RfpInvitation.count()).toBe(0);
  });

  test('an unknown RFP is 404', async () => {
    const res = await buyer.post('/api/v1/rfps/12345/invitations').send({ vendor_ids: [acme.id] });
    expect(res.status).toBe(404);
  });

  test('if Redis is down: 503, and the invitations show "failed" rather than waiting forever', async () => {
    queueInvitations.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:6379'));

    const res = await send([acme.id]);

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ code: 'QUEUE_UNAVAILABLE' });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
    expect(await invitationOf(acme)).toMatchObject({ status: 'failed', error_code: 'QUEUE_UNAVAILABLE' });
  });

  test('the RFP cannot be edited while invitations are queued', async () => {
    await send([acme.id]);
    const res = await buyer.patch(`/api/v1/rfps/${rfp.id}`).send({ title: 'Changed while sending' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SENDING_IN_PROGRESS');
    expect((await rfp.reload()).status).toBe('approved');
  });

  test('sending again re-queues failed vendors only; the others are reported as skipped', async () => {
    await send([acme.id, globex.id]);
    await runJobOf(acme);
    const globexInv = await invitationOf(globex);
    await globexInv.update({ status: 'failed', error_code: 'SMTP_REJECTED' });
    const token = globexInv.reply_token;

    const res = await send([acme.id, globex.id]);

    expect(res.status).toBe(202);
    expect(res.body.data.queued.map((i) => i.vendor.id)).toEqual([globex.id]);
    expect(res.body.data.skipped.map((i) => [i.vendor.id, i.status])).toEqual([[acme.id, 'sent']]);
    expect(await invitationOf(globex)).toMatchObject({ status: 'queued', error_code: null, reply_token: token });

    const nothing = await send([acme.id]);
    expect(nothing.status).toBe(200);
    expect(nothing.body.message).toBe('Nothing to send: these vendors already have this RFP');
  });

  test('GET lists each vendor’s status; evaluators may read it but not send', async () => {
    await send([acme.id, globex.id]);
    await runJobOf(acme);

    const evaluator = await loginAs(app, 'evaluator');
    const res = await evaluator.get(`/api/v1/rfps/${rfp.id}/invitations`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({ vendor: { id: acme.id, name: 'Acme', email: 'sales@acme.example' }, status: 'sent', error_code: null, sent_at: expect.any(String) }),
      expect.objectContaining({ vendor: { id: globex.id, name: 'Globex', email: 'rfp@globex.example' }, status: 'queued', sent_at: null }),
    ]);
    expect(res.body.data[0]).not.toHaveProperty('reply_token');
    expect((await evaluator.post(`/api/v1/rfps/${rfp.id}/invitations`).send({ vendor_ids: [acme.id] })).status).toBe(403);
  });
});

describe('sending (the worker job)', () => {
  test('sends the stored RFP with the reference in the subject, a text part, a Reply-To token and its own Message-ID', async () => {
    await send([acme.id], { rfp: { title: 'Buy gift cards <a href="https://phish.example">here</a>' } });
    await runJobOf(acme);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const [options] = sendMail.mock.calls[0];
    const invitation = await invitationOf(acme);
    expect(options).toMatchObject({
      to: 'sales@acme.example',
      subject: `${rfp.reference}: Stored RFP: 50 laptops`,
      replyTo: `buyer+rfp-${invitation.reply_token}@company.example`,
    });
    expect(options.messageId).toMatch(new RegExp(`^<${rfp.reference.toLowerCase()}\\.${invitation.id}\\.[0-9a-f]{16}@company\\.example>$`));
    expect(options.html).toContain('Supply 50 laptops.');
    expect(options.text).toContain('RAM (at least 32 GB) [Mandatory]');
    expect(options.html + options.text).not.toMatch(/gift cards|phish/);

    expect(invitation).toMatchObject({ status: 'sent', error_code: null, outbound_message_id: options.messageId.replace(/[<>]/g, '') });
    expect(invitation.sent_at).toBeInstanceOf(Date);
    await rfp.reload();
    expect(rfp.status).toBe('sent');
    // Replies are matched through the invitation now (P1.5); the old lists are not written.
    expect(rfp.sent_vendors ?? []).toEqual([]);
    expect(rfp.email_message_id ?? []).toEqual([]);
  });

  test('without plus-addressing there is no Reply-To header', async () => {
    process.env.MAIL_REPLY_PLUS_ADDRESSING = 'false';
    try {
      await send([acme.id]);
      await runJobOf(acme);
      expect(sendMail.mock.calls[0][0].replyTo).toBeUndefined();
    } finally {
      delete process.env.MAIL_REPLY_PLUS_ADDRESSING;
    }
  });

  test('one vendor’s permanent failure does not affect the other, and is not retried', async () => {
    sendMail.mockImplementation(async ({ to, messageId }) => {
      if (to === 'rfp@globex.example') throw smtpError(550);
      return messageId;
    });
    await send([acme.id, globex.id]);

    await runJobOf(acme);
    await expect(runJobOf(globex)).rejects.toBeInstanceOf(UnrecoverableError);

    expect(await invitationOf(acme)).toMatchObject({ status: 'sent' });
    expect(await invitationOf(globex)).toMatchObject({ status: 'failed', error_code: 'SMTP_REJECTED', outbound_message_id: null });
    await rfp.reload();
    expect(rfp.status).toBe('sent');
  });

  test('a temporary failure goes back to the queue for a retry, and fails after the last attempt', async () => {
    sendMail.mockRejectedValue(smtpError(421, 'EENVELOPE'));
    await send([acme.id]);

    await expect(runJobOf(acme, 0)).rejects.toThrow('SMTP 421');
    expect(await invitationOf(acme)).toMatchObject({ status: 'queued', error_code: 'SMTP_ERROR', outbound_message_id: null });

    await expect(runJobOf(acme, 2)).rejects.toThrow('SMTP 421'); // the third and last attempt
    expect(await invitationOf(acme)).toMatchObject({ status: 'failed', error_code: 'SMTP_ERROR' });
    expect((await rfp.reload()).status).toBe('approved'); // nothing was sent
  });

  test('a job that finds its invitation still "sending" does not send again (the email may have gone out)', async () => {
    await send([acme.id]);
    const invitation = await invitationOf(acme);
    await invitation.update({ status: 'sending', outbound_message_id: 'rfp-x.1.abc@company.example' });

    await expect(runJobOf(acme, 1)).resolves.toEqual({ skipped: 'send_uncertain' });

    expect(sendMail).not.toHaveBeenCalled();
    expect(await invitationOf(acme)).toMatchObject({ status: 'failed', error_code: 'SEND_UNCERTAIN' });
    // A reply to that email is still matched: the invitation keeps its Message-ID and token.
    expect(await invitationOf(acme)).toMatchObject({ outbound_message_id: 'rfp-x.1.abc@company.example', reply_token: invitation.reply_token });
  });

  test('a duplicate job does nothing', async () => {
    await send([acme.id]);
    await runJobOf(acme);
    await expect(runJobOf(acme)).resolves.toEqual({ skipped: 'not_queued' });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  test('a job for an RFP that is no longer approved sends nothing', async () => {
    await send([acme.id]);
    await rfp.update({ status: 'draft' });

    await expect(runJobOf(acme)).resolves.toEqual({ skipped: 'rfp_not_approved' });
    expect(sendMail).not.toHaveBeenCalled();
    expect(await invitationOf(acme)).toMatchObject({ status: 'failed', error_code: 'RFP_NOT_APPROVED' });
  });

  test('a vendor deactivated while its invitation is queued is not sent the RFP', async () => {
    await send([acme.id]);
    await acme.update({ is_active: false });
    expect(await runJobOf(acme)).toEqual({ skipped: 'vendor_inactive' });
    expect(sendMail).not.toHaveBeenCalled();
    expect(await invitationOf(acme)).toMatchObject({ status: 'failed', error_code: 'VENDOR_INACTIVE', sent_to_email: null });
  });

  test('an address corrected while the invitation is queued is used, and the address it went to is kept', async () => {
    await send([acme.id]);
    await acme.update({ vendor_email: 'tenders@acme.example' });
    await runJobOf(acme);
    expect(sendMail.mock.calls[0][0].to).toBe('tenders@acme.example');
    await acme.update({ vendor_email: 'later@acme.example' });
    const res = await buyer.get(`/api/v1/rfps/${rfp.id}/invitations`);
    expect(res.body.data[0]).toMatchObject({ sent_to_email: 'tenders@acme.example', vendor: { email: 'later@acme.example' } });
  });

  test('jobs finishing at the same time are all recorded as sent', async () => {
    const vendors = await Promise.all(
      Array.from({ length: 8 }, (_, i) => Vendor.create({ vendor_name: `V${i}`, vendor_email: `v${i}@vendors.example`, description: 'IT' }))
    );
    await send(vendors.map((v) => v.id));
    // Each send waits a little, so the jobs overlap.
    sendMail.mockImplementation(async ({ messageId }) => {
      await new Promise((r) => setTimeout(r, 20));
      return messageId;
    });

    await Promise.all(vendors.map((v) => runJobOf(v)));

    expect((await rfp.reload()).status).toBe('sent');
    expect(await RfpInvitation.count({ where: { status: 'sent' } })).toBe(8);
    expect(new Set((await RfpInvitation.findAll()).map((i) => i.outbound_message_id)).size).toBe(8);
  });

  test('after the last attempt nothing stays queued or sending (failures outside the SMTP call)', async () => {
    await send([acme.id, globex.id]);
    await (await invitationOf(globex)).update({ status: 'sending', outbound_message_id: 'm-1@company.example' });

    const acmeJob = job((await invitationOf(acme)).id, 3);
    await handleFailedInvitationJob(acmeJob, new Error('database unavailable'));
    await handleFailedInvitationJob(job((await invitationOf(globex)).id, 3), new Error('job stalled more than allowable limit'));

    expect(await invitationOf(acme)).toMatchObject({ status: 'failed', error_code: 'SEND_FAILED' });
    expect(await invitationOf(globex)).toMatchObject({ status: 'failed', error_code: 'SEND_UNCERTAIN' });
  });

  test('an earlier attempt’s failure leaves the invitation for the next attempt', async () => {
    await send([acme.id]);
    await handleFailedInvitationJob(job((await invitationOf(acme)).id, 1), new Error('database unavailable'));
    expect(await invitationOf(acme)).toMatchObject({ status: 'queued' });
  });
});
