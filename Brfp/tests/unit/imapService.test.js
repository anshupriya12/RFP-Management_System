// processEmail: how an incoming reply is stored and queued. IMAP, the queue and the
// database are mocked.

jest.mock('imap', () => jest.fn());
jest.mock('../../src/queue/emailQueue', () => ({ add: jest.fn() }));
jest.mock('../../src/models/EmailReply', () => ({ create: jest.fn() }));
jest.mock('../../src/models/procurementRequest', () => ({ findAll: jest.fn() }));

const emailQueue = require('../../src/queue/emailQueue');
const EmailReply = require('../../src/models/EmailReply');
const ProcurementRequest = require('../../src/models/procurementRequest');
const { processEmail } = require('../../src/services/imapService');

function parsedReply(fields = {}) {
  return {
    date: new Date(Date.now() + 60_000), // after the listener started
    from: { value: [{ address: 'sales@vendor.example' }] },
    subject: 'Re: Request For Proposal',
    text: 'We offer $900 per unit.\n\nOn Mon, Buyer wrote:\n> quote please',
    inReplyTo: '<sent-1@smtp.example.com>',
    ...fields,
  };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  ProcurementRequest.findAll.mockResolvedValue([
    { id: 3, email_message_id: ['sent-1@smtp.example.com'] },
  ]);
  EmailReply.create.mockResolvedValue({ id: 17 });
});

test('stores a matched reply and queues one job for that reply', async () => {
  await processEmail(parsedReply());

  expect(EmailReply.create).toHaveBeenCalledWith(
    expect.objectContaining({
      vendor_email: 'sales@vendor.example',
      body: 'We offer $900 per unit.',
      procurement_request_id: 3,
    })
  );
  expect(emailQueue.add).toHaveBeenCalledWith(
    'email-replies',
    { reply_id: 17, proc_id: 3 },
    expect.objectContaining({
      jobId: 'reply-17',
      attempts: 3,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    })
  );
});

test('ignores a reply that matches no sent RFP, without storing or queueing it', async () => {
  await processEmail(parsedReply({ inReplyTo: '<unrelated@other.example>' }));

  expect(EmailReply.create).not.toHaveBeenCalled();
  expect(emailQueue.add).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
});
