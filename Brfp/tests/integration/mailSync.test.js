// Mail ingestion against the real test database, with a fake mailbox (no IMAP server) and
// the queue mocked. Covers: realistic emails from different clients, duplicates, failures
// part-way through, downtime, a UIDVALIDITY change, and uninvited senders.
const fs = require('fs');
const path = require('path');

jest.mock('../../src/queue/emailQueue', () => ({ add: jest.fn() }));
// Text extraction has its own tests (documentProcess.test.js); here only the queueing call.
jest.mock('../../src/queue/documentQueue', () => ({ queueDocuments: jest.fn(async () => {}) }));
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});
// An email containing this header makes the parser fail, like a badly broken MIME message.
jest.mock('mailparser', () => {
  const actual = jest.requireActual('mailparser');
  return {
    simpleParser: jest.fn((raw) =>
      String(raw).includes('X-Test-Unparseable') ? Promise.reject(new Error('bad MIME')) : actual.simpleParser(raw)
    ),
  };
});

const { sequelize } = require('../../src/config/db');
require('../../src/models/index');
const EmailReply = require('../../src/models/EmailReply');
const { createRfp } = require('../../src/services/rfpService');
const MailIngestState = require('../../src/models/MailIngestState');
const Vendor = require('../../src/models/vendorModel');
const RfpInvitation = require('../../src/models/RfpInvitation');
const emailQueue = require('../../src/queue/emailQueue');
const logger = require('../../src/utils/logger');
const { ingestEmail, syncMailbox } = require('../../src/services/mailSync');
const { requeuePendingReplies } = require('../../src/queue/replyJobs');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '../fixtures/emails', name));

let counter = 0;
// A minimal reply email; each call gets its own Message-ID unless one is given.
function email({ from = 'sales@acme.example', inReplyTo = 'rfp-1@buyer.example', body = 'Offer: $900', messageId } = {}) {
  counter += 1;
  const id = messageId || `m${counter}@vendor.example`;
  return Buffer.from(
    [
      `From: Vendor <${from}>`,
      'To: procurement@buyer.example',
      'Subject: Re: Request For Proposal',
      'Date: Tue, 22 Dec 2026 10:00:00 +0000',
      `Message-ID: <${id}>`,
      `In-Reply-To: <${inReplyTo}>`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      body,
    ].join('\r\n')
  );
}

// Behaves like an IMAP folder: UIDs only grow, and "UID n:*" returns the newest message even
// when its UID is below n (a real IMAP quirk).
class FakeMailbox {
  constructor(uidValidity = 1) {
    this.name = 'INBOX';
    this.uidValidity = uidValidity;
    this.messages = new Map();
    this.nextUid = 1;
    this.searches = [];
    this.fetched = [];
  }
  deliver(raw) {
    this.messages.set(this.nextUid, raw);
    return this.nextUid++;
  }
  async search(criteria) {
    this.searches.push(criteria);
    const uids = [...this.messages.keys()];
    if (criteria.since) return uids;
    const after = uids.filter((uid) => uid > criteria.afterUid);
    return after.length ? after : uids.slice(-1);
  }
  async fetchRaw(uid) {
    this.fetched.push(uid);
    return this.messages.get(uid);
  }
}

let rfp;

beforeEach(async () => {
  await sequelize.query('TRUNCATE email_replies, procurement_requests, vendors, mail_ingest_state RESTART IDENTITY CASCADE');
  rfp = await createRfp({ userPrompt: '50 laptops', templateFields: {}, sections: {} });
  await rfp.update({
    sent_vendors: ['sales@acme.example', 'bids@globex.example', 'offers@initech.example', 'vertrieb@mueller.example'],
    email_message_id: ['rfp-1@buyer.example'],
  });
  emailQueue.add.mockReset().mockResolvedValue({});
});

afterAll(() => sequelize.close());

const replies = () => EmailReply.findAll({ order: [['id', 'ASC']] });
const cursor = async () => Number((await MailIngestState.findByPk('INBOX'))?.last_uid);

describe('emails from real mail clients', () => {
  test.each([
    ['gmail-reply.eml', 'We can supply 50 laptops at $900 per unit, delivery in 21 days.\nOn delivery we also install and train your staff.'],
    ['outlook-reply.eml', 'Hello,\n\nOur price is $1,050 per unit including a 3-year warranty.\n\nRegards,\nGlobex\n\n________________________________'],
    ['html-only.eml', 'We offer 50 laptops at $980 each.'],
    ['non-english.eml', 'Preis: 870 € pro Gerät, Lieferung über Spedition. Café-Service inklusive. Indien: ₹ 72.000.'],
  ])('%s is stored with only the new text', async (file, expectedBody) => {
    expect(await ingestEmail(fixture(file))).toBe('stored');

    const [reply] = await replies();
    expect(reply.body).toBe(expectedBody);
    expect(reply.procurement_request_id).toBe(rfp.id);
    expect(reply.ai_status).toBe('pending');
  });

  test('encoded headers are decoded', async () => {
    await ingestEmail(fixture('non-english.eml'));
    const [reply] = await replies();
    expect(reply.subject).toBe('Re: Anfrage – Angebot');
    expect(reply.message_id).toBe('utf8-1@mueller.example');
  });

  test.each([
    ['forwarded.eml', 'not_a_reply'],
    ['unrelated.eml', 'unrelated'],
  ])('%s is ignored', async (file, outcome) => {
    expect(await ingestEmail(fixture(file))).toBe(outcome);
    expect(await EmailReply.count()).toBe(0);
    expect(emailQueue.add).not.toHaveBeenCalled();
  });

  test('an email without a Message-ID is stored once, however often it is delivered', async () => {
    expect(await ingestEmail(fixture('no-message-id.eml'))).toBe('stored');
    expect(await ingestEmail(fixture('no-message-id.eml'))).toBe('duplicate');

    const all = await replies();
    expect(all).toHaveLength(1);
    expect(all[0].message_id).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe('ingestEmail', () => {
  test('queues one scoring job per stored reply', async () => {
    await ingestEmail(email());
    const [reply] = await replies();

    expect(emailQueue.add).toHaveBeenCalledTimes(1);
    expect(emailQueue.add).toHaveBeenCalledWith(
      'email-replies',
      { reply_id: reply.id, proc_id: rfp.id },
      expect.objectContaining({ jobId: `reply-${reply.id}` })
    );
  });

  test('a reply is linked to its invitation, which becomes "responded"', async () => {
    const acme = await Vendor.create({ vendor_name: 'Acme', vendor_email: 'Sales@Acme.example', description: 'IT' });
    const invitation = await RfpInvitation.create({ rfp_id: rfp.id, vendor_id: acme.id, status: 'sent' });

    expect(await ingestEmail(email())).toBe('stored');

    const [reply] = await replies();
    expect(reply.invitation_id).toBe(invitation.id);
    expect((await invitation.reload()).status).toBe('responded');
  });

  test('an invited address with no vendor record (sent before P1.1) is still stored, without an invitation', async () => {
    expect(await ingestEmail(email())).toBe('stored');
    const [reply] = await replies();
    expect(reply.invitation_id).toBeNull();
  });

  test('a reply from someone the RFP was not sent to is stored but not scored', async () => {
    expect(await ingestEmail(email({ from: 'stranger@other.example' }))).toBe('sender_mismatch');

    const [reply] = await replies();
    expect(reply.ai_status).toBe('sender_mismatch');
    expect(emailQueue.add).not.toHaveBeenCalled();
  });

  test('a subject longer than 255 characters is stored', async () => {
    const raw = Buffer.from(String(email()).replace('Subject: Re: Request For Proposal', `Subject: Re: ${'x'.repeat(400)}`));
    expect(await ingestEmail(raw)).toBe('stored');
    expect((await replies())[0].subject).toHaveLength(404);
  });

  test('logs ids, never the text of the email', async () => {
    await ingestEmail(email({ body: 'Secret price $123456' }));
    await ingestEmail(email({ from: 'stranger@other.example', body: 'Secret price $123456' }));

    const logged = JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls]);
    expect(logged).not.toContain('123456');
    expect(logged).not.toContain('stranger@other.example');
  });
});

describe('syncMailbox', () => {
  test('processes new mail in UID order and moves the cursor', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    box.deliver(fixture('unrelated.eml'));
    const last = box.deliver(email());

    expect(await syncMailbox(box)).toEqual({ stored: 2, unrelated: 1 });
    expect(box.fetched).toEqual([1, 2, 3]);
    expect(await cursor()).toBe(last);
  });

  test('a second sync with no new mail fetches nothing', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    await syncMailbox(box);
    box.fetched = [];

    expect(await syncMailbox(box)).toEqual({});
    expect(box.fetched).toEqual([]); // the newest message returned by "UID 2:*" is filtered out
    expect(box.searches.at(-1)).toEqual({ afterUid: 1 });
  });

  test('the same email delivered twice is stored and queued once', async () => {
    const box = new FakeMailbox();
    const raw = email({ messageId: 'same@vendor.example' });
    box.deliver(raw);
    box.deliver(raw);

    expect(await syncMailbox(box)).toEqual({ stored: 1, duplicate: 1 });
    expect(await EmailReply.count()).toBe(1);
    // The duplicate re-queues the still-pending reply under the same job id, which BullMQ
    // ignores while that job exists: one job, never two scorings.
    const [reply] = await replies();
    const jobIds = emailQueue.add.mock.calls.map((call) => call[2].jobId);
    expect(new Set(jobIds)).toEqual(new Set([`reply-${reply.id}`]));
  });

  test('mail that arrived while the service was down is processed on the first sync', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    box.deliver(email());

    await syncMailbox(box);

    const [first] = box.searches;
    expect(first.since.getTime()).toBeLessThan(new Date(rfp.createdAt).getTime());
    expect(await EmailReply.count()).toBe(2);
  });

  test('a database failure stops the sync; the next sync continues from that email', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    box.deliver(email());
    box.deliver(email());
    const realCreate = EmailReply.create.bind(EmailReply);
    const create = jest
      .spyOn(EmailReply, 'create')
      .mockImplementationOnce(realCreate)
      .mockRejectedValueOnce(new Error('connection terminated'));

    await expect(syncMailbox(box)).rejects.toThrow('connection terminated');
    expect(await cursor()).toBe(1);
    create.mockRestore();

    expect(await syncMailbox(box)).toEqual({ stored: 2 });
    expect(await EmailReply.count()).toBe(3);
    expect(await cursor()).toBe(3);
  });

  test('if queueing fails, the reply is queued on the next sync, not stored twice', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    emailQueue.add.mockRejectedValueOnce(new Error('Redis connection refused'));

    await expect(syncMailbox(box)).rejects.toThrow('Redis connection refused');
    expect(await EmailReply.count()).toBe(1);
    expect(await cursor()).toBeNaN(); // no cursor yet: the email is looked at again

    expect(await syncMailbox(box)).toEqual({ duplicate: 1 });
    const [reply] = await replies();
    expect(emailQueue.add).toHaveBeenLastCalledWith(
      'email-replies',
      expect.anything(),
      expect.objectContaining({ jobId: `reply-${reply.id}` })
    );
    expect(await EmailReply.count()).toBe(1);
  });

  test('an email that cannot be parsed is skipped and does not block the rest', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    box.deliver(Buffer.from('X-Test-Unparseable: yes\r\n\r\nbroken'));
    box.deliver(email());

    expect(await syncMailbox(box)).toEqual({ stored: 2, unparseable: 1 });
    expect(await cursor()).toBe(3);
  });

  test('after a UIDVALIDITY change it searches by date again and skips what it already has', async () => {
    const box = new FakeMailbox(1);
    box.deliver(email({ messageId: 'a@vendor.example' }));
    box.deliver(email({ messageId: 'b@vendor.example' }));
    await syncMailbox(box);

    // The server renumbers the folder: same emails, new UIDs, new UIDVALIDITY.
    const renumbered = new FakeMailbox(2);
    renumbered.nextUid = 100;
    renumbered.deliver(email({ messageId: 'a@vendor.example' }));
    renumbered.deliver(email({ messageId: 'b@vendor.example' }));
    renumbered.deliver(email({ messageId: 'c@vendor.example' }));

    expect(await syncMailbox(renumbered)).toEqual({ duplicate: 2, stored: 1 });
    expect(renumbered.searches[0]).toHaveProperty('since');
    expect(await EmailReply.count()).toBe(3);
    const state = await MailIngestState.findByPk('INBOX');
    expect([Number(state.uid_validity), Number(state.last_uid)]).toEqual([2, 102]);
  });

  test('stops between emails when asked (shutdown), leaving the rest for later', async () => {
    const box = new FakeMailbox();
    box.deliver(email());
    box.deliver(email());
    let processed = 0;
    const counting = { ...box, search: box.search.bind(box), fetchRaw: (uid) => (processed++, box.fetchRaw(uid)) };

    await syncMailbox(counting, { shouldStop: () => processed >= 1 });

    expect(await EmailReply.count()).toBe(1);
    expect(await cursor()).toBe(1);
  });
});

describe('requeuePendingReplies', () => {
  test('queues replies still waiting to be scored, and nothing else', async () => {
    for (const [status, n] of [['pending', 1], ['completed', 2], ['sender_mismatch', 3], ['failed', 4], ['pending', 5]]) {
      await EmailReply.create({
        message_id: `r${n}@x.example`,
        vendor_email: 'sales@acme.example',
        body: 'x',
        procurement_request_id: rfp.id,
        ai_status: status,
      });
    }

    expect(await requeuePendingReplies()).toBe(2);
    expect(emailQueue.add.mock.calls.map((c) => c[2].jobId)).toEqual(['reply-1', 'reply-5']);
  });
});
