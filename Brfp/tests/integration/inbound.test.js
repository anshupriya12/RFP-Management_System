// The P1.5 inbound pipeline against the real test database and file storage, with a fake
// mailbox and the queue mocked: matching replies to invitations, proposals, attachments,
// the sender check, unmatched mail, and what happens when something fails part-way.
const fs = require('fs');
const MailComposer = require('nodemailer/lib/mail-composer');

jest.mock('../../src/queue/emailQueue', () => ({ add: jest.fn() }));
// Text extraction has its own tests (documentProcess.test.js); here only the queueing call.
jest.mock('../../src/queue/documentQueue', () => ({ queueDocuments: jest.fn(async () => {}) }));
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});

const { sequelize } = require('../../src/config/db');
const { EmailReply, Vendor, RfpInvitation, Proposal, Document } = require('../../src/models/index');
const { createRfp } = require('../../src/services/rfpService');
const { ingestEmail } = require('../../src/services/ingest/ingestEmail');
const { syncMailbox } = require('../../src/services/mailSync');
const storage = require('../../src/services/storage');
const emailQueue = require('../../src/queue/emailQueue');
const { queueDocuments } = require('../../src/queue/documentQueue');
const logger = require('../../src/utils/logger');
const files = require('../support/sampleFiles');

const TOKEN = 'a1b2c3d4e5f60718293a';
const OUTBOUND = 'rfp-2026-0001.1.0123456789abcdef@company.example';

let rfp;
let acme;
let invitation;
let counter = 0;

// A reply email built with nodemailer's MIME composer, as a real mail client would send it.
async function email({
  from = 'sales@acme.example',
  to = `buyer+rfp-${TOKEN}@company.example`,
  inReplyTo = OUTBOUND,
  subject = 'Re: RFP-2026-0001: 50 laptops',
  text = 'Our offer is attached.',
  attachments = [],
  messageId,
} = {}) {
  counter += 1;
  return new MailComposer({
    from,
    to,
    subject,
    text,
    html: attachments.some((a) => a.cid) ? `<p>${text}</p><img src="cid:logo">` : undefined,
    messageId: messageId || `<reply-${counter}@vendor.example>`,
    inReplyTo: inReplyTo ? `<${inReplyTo}>` : undefined,
    references: inReplyTo ? `<${inReplyTo}>` : undefined,
    attachments,
    date: new Date('2026-12-22T10:00:00Z'),
  })
    .compile()
    .build();
}

const readStored = (key) => fs.readFileSync(storage.pathOf(key));
const documents = () => Document.findAll({ order: [['id', 'ASC']] });

beforeEach(async () => {
  await sequelize.query(
    'TRUNCATE documents, proposals, email_replies, rfp_invitations, procurement_requests, vendors, mail_ingest_state RESTART IDENTITY CASCADE'
  );
  rfp = await createRfp({ userPrompt: '50 laptops', templateFields: {}, sections: {} });
  await rfp.update({ status: 'sent' });
  acme = await Vendor.create({
    vendor_name: 'Acme',
    vendor_email: 'sales@acme.example',
    description: 'IT',
  });
  invitation = await RfpInvitation.create({
    rfp_id: rfp.id,
    vendor_id: acme.id,
    status: 'sent',
    outbound_message_id: OUTBOUND,
    reply_token: TOKEN,
  });
  emailQueue.add.mockReset().mockResolvedValue({});
  queueDocuments.mockClear();
  logger.info.mockClear();
  logger.warn.mockClear();
});

afterAll(() => sequelize.close());

describe('matching a reply to its invitation', () => {
  test('by the reply headers: the reply, a proposal and its body document are stored', async () => {
    const raw = await email({ to: 'buyer@company.example' });
    expect(await ingestEmail(raw)).toBe('stored');

    const [reply] = await EmailReply.findAll();
    expect(reply).toMatchObject({
      invitation_id: invitation.id,
      procurement_request_id: rfp.id,
      match_status: 'matched',
      ai_status: 'pending',
    });
    expect(readStored(reply.raw_storage_key)).toEqual(raw); // the original email, byte for byte

    const [proposal] = await Proposal.findAll();
    expect(proposal).toMatchObject({
      rfp_id: rfp.id,
      vendor_id: acme.id,
      invitation_id: invitation.id,
      status: 'received',
    });
    expect(await documents()).toEqual([
      expect.objectContaining({
        source: 'email_body',
        proposal_id: proposal.id,
        email_reply_id: reply.id,
        storage_key: null,
        status: 'stored',
      }),
    ]);
    expect((await invitation.reload()).status).toBe('responded');
    expect(emailQueue.add).toHaveBeenCalledWith(
      'email-replies',
      { reply_id: reply.id, proc_id: rfp.id },
      expect.anything()
    );
  });

  test('by the reply token alone: a new email (no reply headers) to the plus-address', async () => {
    expect(await ingestEmail(await email({ inReplyTo: null, subject: 'Quotation' }))).toBe(
      'stored'
    );
    expect((await EmailReply.findOne()).invitation_id).toBe(invitation.id);
  });

  test('the token is also found in Cc and Delivered-To', async () => {
    const raw = Buffer.concat([
      Buffer.from(`Delivered-To: buyer+rfp-${TOKEN}@company.example\r\n`),
      await email({ to: 'buyer@company.example', inReplyTo: null, subject: 'Quotation' }),
    ]);
    expect(await ingestEmail(raw)).toBe('stored');
  });

  test('a reply to a re-sent invitation whose old Message-ID was replaced still matches by token', async () => {
    await invitation.update({ outbound_message_id: 'newer@company.example' });
    expect(await ingestEmail(await email())).toBe('stored');
    expect((await EmailReply.findOne()).invitation_id).toBe(invitation.id);
  });

  test('legacy: an RFP sent before P1.4 matches through its old lists, and gets a proposal', async () => {
    await invitation.update({ outbound_message_id: null, reply_token: null });
    await rfp.update({
      sent_vendors: ['sales@acme.example'],
      email_message_id: ['<old-1@buyer.example>'],
    });

    expect(
      await ingestEmail(
        await email({ to: 'buyer@company.example', inReplyTo: 'old-1@buyer.example' })
      )
    ).toBe('stored');
    expect((await Proposal.findOne()).vendor_id).toBe(acme.id);
  });

  test('two emails from one vendor make one proposal with the documents of both', async () => {
    await ingestEmail(
      await email({ attachments: [{ filename: 'quote.pdf', content: files.pdf }] })
    );
    const [proposal] = await Proposal.findAll();
    await proposal.update({ status: 'needs_review' });

    await ingestEmail(
      await email({
        text: 'Revised offer.',
        attachments: [
          { filename: 'quote-v2.pdf', content: Buffer.concat([files.pdf, Buffer.from('v2')]) },
        ],
      })
    );

    expect(await Proposal.count()).toBe(1);
    expect((await proposal.reload()).status).toBe('received'); // something new to review
    expect((await documents()).map((d) => [d.proposal_id, d.source, d.filename])).toEqual([
      [proposal.id, 'email_body', null],
      [proposal.id, 'attachment', 'quote.pdf'],
      [proposal.id, 'email_body', null],
      [proposal.id, 'attachment', 'quote-v2.pdf'],
    ]);
  });

  test('the same email twice is stored once, with no second set of documents', async () => {
    const raw = await email({
      messageId: '<same@vendor.example>',
      attachments: [{ filename: 'quote.pdf', content: files.pdf }],
    });
    expect(await ingestEmail(raw)).toBe('stored');
    expect(await ingestEmail(raw)).toBe('duplicate');
    expect(await EmailReply.count()).toBe(1);
    expect(await Document.count()).toBe(2);
  });
});

describe('attachments', () => {
  test('allowed files are stored under their sha256, with exactly the bytes received', async () => {
    await ingestEmail(
      await email({
        attachments: [
          { filename: 'quote.pdf', content: files.pdf, contentType: 'application/pdf' },
          { filename: 'offer.docx', content: files.docx },
          { filename: 'prices.xlsx', content: files.xlsx },
          { filename: 'prices.csv', content: files.csv },
        ],
      })
    );

    const attachments = (await documents()).filter((d) => d.source === 'attachment');
    expect(attachments.map((d) => [d.filename, d.status, d.mime_type])).toEqual([
      ['quote.pdf', 'stored', 'application/pdf'],
      [
        'offer.docx',
        'stored',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ],
      [
        'prices.xlsx',
        'stored',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ],
      ['prices.csv', 'stored', 'text/csv'],
    ]);
    for (const [doc, content] of [
      [attachments[0], files.pdf],
      [attachments[1], files.docx],
      [attachments[2], files.xlsx],
      [attachments[3], files.csv],
    ]) {
      expect(readStored(doc.storage_key)).toEqual(content);
      expect(doc.sha256).toBe(storage.sha256(content));
      expect(doc.size_bytes).toBe(content.length);
    }
    expect(attachments[0].declared_mime_type).toBe('application/pdf');
  });

  test('files that break the rules are recorded as rejected, and their bytes are not kept', async () => {
    process.env.MAIL_MAX_ATTACHMENT_MB = '1';
    try {
      await ingestEmail(
        await email({
          attachments: [
            { filename: 'quote.pdf', content: files.exe },
            { filename: 'offer.docm', content: files.docm },
            { filename: 'big.pdf', content: Buffer.concat([files.pdf, Buffer.alloc(1024 * 1024)]) },
            { filename: 'empty.pdf', content: Buffer.alloc(0) },
            { filename: 'old.doc', content: files.oleDoc },
          ],
        })
      );
    } finally {
      delete process.env.MAIL_MAX_ATTACHMENT_MB;
    }

    const rejected = (await documents()).filter((d) => d.source === 'attachment');
    expect(rejected.map((d) => [d.filename, d.status, d.reject_reason, d.storage_key])).toEqual([
      ['quote.pdf', 'rejected', 'type_mismatch', null],
      ['offer.docm', 'rejected', 'macros_not_allowed', null],
      ['big.pdf', 'rejected', 'too_large', null],
      ['empty.pdf', 'rejected', 'empty', null],
      ['old.doc', 'rejected', 'type_not_allowed', null],
    ]);
    // Nothing but the raw email was written to storage.
    expect(
      fs.existsSync(
        storage.pathOf(
          `files/${storage.sha256(files.exe).slice(0, 2)}/${storage.sha256(files.exe)}`
        )
      )
    ).toBe(false);
    // The reply itself is still stored and scored.
    expect((await EmailReply.findOne()).ai_status).toBe('pending');
    // Only the body has text to read: rejected files are never queued for extraction.
    expect(rejected.map((d) => d.text_status)).toEqual([null, null, null, null, null]);
    const body = (await documents()).find((d) => d.source === 'email_body');
    expect(body.text_status).toBe('pending');
    expect(queueDocuments).toHaveBeenCalledWith([body.id]);
  });

  test('more files than the limit: the extra ones are rejected', async () => {
    process.env.MAIL_MAX_ATTACHMENTS = '2';
    try {
      const attachments = [1, 2, 3].map((n) => ({
        filename: `q${n}.pdf`,
        content: Buffer.concat([files.pdf, Buffer.from(String(n))]),
      }));
      await ingestEmail(await email({ attachments }));
    } finally {
      delete process.env.MAIL_MAX_ATTACHMENTS;
    }
    const attachments = (await documents()).filter((d) => d.source === 'attachment');
    expect(attachments.map((d) => d.reject_reason)).toEqual([null, null, 'too_many_files']);
    // The body and the two stored files wait for text extraction, queued after the commit.
    const all = await documents();
    expect(all.map((d) => d.text_status)).toEqual(['pending', 'pending', 'pending', null]);
    expect(queueDocuments).toHaveBeenCalledTimes(1);
    expect(queueDocuments).toHaveBeenCalledWith(all.slice(0, 3).map((d) => d.id));
  });

  test('images embedded in the HTML body (signature logos) are not recorded', async () => {
    await ingestEmail(
      await email({
        attachments: [
          { filename: 'logo.png', content: files.png, cid: 'logo' },
          { filename: 'quote.pdf', content: files.pdf },
        ],
      })
    );
    expect((await documents()).map((d) => d.filename)).toEqual([null, 'quote.pdf']);
  });

  test('logs counts, never file names or the email text', async () => {
    await ingestEmail(
      await email({
        text: 'Secret price 123456',
        attachments: [{ filename: 'acme-secret-quote.pdf', content: files.pdf }],
      })
    );
    const logged = JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls]);
    expect(logged).not.toContain('acme-secret-quote');
    expect(logged).not.toContain('123456');
    expect(logged).toContain('"attachmentsStored":1');
  });
});

describe('the sender check', () => {
  test('a colleague at the vendor’s company domain is accepted', async () => {
    expect(await ingestEmail(await email({ from: 'ceo@acme.example' }))).toBe('stored');
    expect(await Proposal.count()).toBe(1);
  });

  test('anyone else is kept for the buyer, without a proposal or scoring', async () => {
    expect(
      await ingestEmail(
        await email({
          from: 'mallory@evil.example',
          attachments: [{ filename: 'quote.pdf', content: files.pdf }],
        })
      )
    ).toBe('sender_mismatch');

    const [reply] = await EmailReply.findAll();
    expect(reply).toMatchObject({
      match_status: 'sender_mismatch',
      ai_status: 'sender_mismatch',
      invitation_id: null,
      procurement_request_id: rfp.id,
    });
    expect(await Proposal.count()).toBe(0);
    expect((await documents()).map((d) => d.proposal_id)).toEqual([null, null]);
    // Their text is still read, ready if the buyer accepts the email.
    expect(queueDocuments).toHaveBeenCalledWith((await documents()).map((d) => d.id));
    expect((await invitation.reload()).status).toBe('sent');
    expect(emailQueue.add).not.toHaveBeenCalled();
  });

  test('after the vendor’s address changes, both the old and the new one are accepted', async () => {
    await invitation.update({ sent_to_email: 'acme@old-domain.example' });
    await acme.update({ vendor_email: 'sales@new-domain.example', is_active: false });
    expect(await ingestEmail(await email({ from: 'acme@old-domain.example' }))).toBe('stored');
    expect(await ingestEmail(await email({ from: 'sales@new-domain.example' }))).toBe('stored');
    expect(await ingestEmail(await email({ from: 'x@other.example' }))).toBe('sender_mismatch');
    expect(await Proposal.count()).toBe(1); // both belong to the same vendor's proposal
  });

  test('legacy: a reply from the address the RFP went to still finds the vendor', async () => {
    await invitation.update({ outbound_message_id: null, reply_token: null, sent_to_email: 'Sales@acme.example' });
    await acme.update({ vendor_email: 'sales@new-domain.example' });
    await rfp.update({ sent_vendors: ['sales@acme.example'], email_message_id: ['<old-1@buyer.example>'] });
    expect(
      await ingestEmail(await email({ to: 'buyer@company.example', inReplyTo: 'old-1@buyer.example' }))
    ).toBe('stored');
    expect((await Proposal.findOne()).vendor_id).toBe(acme.id);
  });

  test('on a public mail domain, a different address is not accepted', async () => {
    await acme.update({ vendor_email: 'acme.sales@gmail.com' });
    expect(await ingestEmail(await email({ from: 'someone.else@gmail.com' }))).toBe(
      'sender_mismatch'
    );
  });
});

describe('mail that matches no invitation', () => {
  test('sent to an unknown reply address: kept as unmatched', async () => {
    const raw = await email({
      to: 'buyer+rfp-ffffffffffffffffffff@company.example',
      inReplyTo: null,
      subject: 'Offer',
    });
    expect(await ingestEmail(raw)).toBe('unmatched');

    const [reply] = await EmailReply.findAll();
    expect(reply).toMatchObject({
      match_status: 'unmatched',
      ai_status: 'unmatched',
      procurement_request_id: null,
    });
    expect(readStored(reply.raw_storage_key)).toEqual(raw);
    expect(emailQueue.add).not.toHaveBeenCalled();
  });

  test('an RFP reference in the subject: kept as unmatched', async () => {
    expect(
      await ingestEmail(
        await email({
          to: 'buyer@company.example',
          inReplyTo: null,
          subject: 'Question about RFP-2026-0099',
        })
      )
    ).toBe('unmatched');
  });

  test('other mail is not stored at all, not even its raw copy', async () => {
    const newsletter = await email({
      from: 'news@shop.example',
      to: 'buyer@company.example',
      inReplyTo: null,
      subject: 'Winter sale',
    });
    expect(await ingestEmail(newsletter)).toBe('not_a_reply');
    const otherThread = await email({
      from: 'friend@other.example',
      to: 'buyer@company.example',
      inReplyTo: 'unrelated@x.example',
      subject: 'Re: lunch',
    });
    expect(await ingestEmail(otherThread)).toBe('unrelated');

    expect(await EmailReply.count()).toBe(0);
    expect(
      fs.existsSync(
        storage.pathOf(
          `raw/${storage.sha256(newsletter).slice(0, 2)}/${storage.sha256(newsletter)}.eml`
        )
      )
    ).toBe(false);
  });
});

describe('failures part-way through', () => {
  const box = (messages) => ({
    name: 'INBOX',
    uidValidity: 1,
    search: async () => messages.map((_, i) => i + 1),
    fetchRaw: async (uid) => messages[uid - 1],
  });

  test('a database failure while saving documents stores nothing, keeps the cursor, and the retry succeeds', async () => {
    const raw = await email({ attachments: [{ filename: 'quote.pdf', content: files.pdf }] });
    const bulkCreate = jest
      .spyOn(Document, 'bulkCreate')
      .mockRejectedValueOnce(new Error('connection terminated'));

    await expect(syncMailbox(box([raw]))).rejects.toThrow('connection terminated');
    expect(await EmailReply.count()).toBe(0); // the whole transaction was rolled back
    expect(queueDocuments).not.toHaveBeenCalled(); // nothing is queued for rows that do not exist
    expect(await Proposal.count()).toBe(0);
    expect((await invitation.reload()).status).toBe('sent');
    bulkCreate.mockRestore();

    expect(await syncMailbox(box([raw]))).toEqual({ stored: 1 });
    expect(await Document.count()).toBe(2);
    expect(
      readStored((await Document.findOne({ where: { source: 'attachment' } })).storage_key)
    ).toEqual(files.pdf);
  });

  test('a storage failure stops before anything is written to the database', async () => {
    const put = jest
      .spyOn(storage, 'put')
      .mockRejectedValueOnce(
        Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
      );
    await expect(ingestEmail(await email())).rejects.toThrow('no space left');
    expect(await EmailReply.count()).toBe(0);
    put.mockRestore();
  });
});
