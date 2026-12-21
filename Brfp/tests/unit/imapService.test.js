// processEmail: how an incoming reply is stored and queued. IMAP, the queue and the
// database are mocked.

jest.mock('imap', () => jest.fn());
jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});
jest.mock('../../src/queue/emailQueue', () => ({ add: jest.fn() }));
jest.mock('../../src/models/EmailReply', () => ({ create: jest.fn() }));
jest.mock('../../src/models/procurementRequest', () => ({ findAll: jest.fn() }));

const emailQueue = require('../../src/queue/emailQueue');
const EmailReply = require('../../src/models/EmailReply');
const ProcurementRequest = require('../../src/models/procurementRequest');
const { processEmail } = require('../../src/services/imapService');
const logger = require('../../src/utils/logger');

const loggedText = () =>
  JSON.stringify(['debug', 'info', 'warn', 'error'].flatMap((level) => logger[level].mock.calls));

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
  expect(logger.error).not.toHaveBeenCalled();
  expect(logger.warn).toHaveBeenCalledWith('Reply does not reference any sent RFP; ignored');
});

test('logs ids only, never the text of the vendor email', async () => {
  await processEmail(parsedReply());

  expect(logger.info).toHaveBeenCalledWith({ rfpId: 3, replyId: 17 }, 'Vendor reply saved');
  expect(loggedText()).not.toContain('$900');
});
