const {
  invitationSubject,
  newReplyToken,
  replyToAddress,
  newMessageId,
  classifySmtpError,
} = require('../../src/services/invitationEmail');

const rfp = { reference: 'RFP-2026-0012', title: '50 laptops' };

describe('invitationSubject', () => {
  test('starts with the reference', () => {
    expect(invitationSubject(rfp)).toBe('RFP-2026-0012: 50 laptops');
  });

  test('is one line, whatever the title contains', () => {
    expect(invitationSubject({ ...rfp, title: 'Laptops\r\nBcc: victim@example.com' })).toBe('RFP-2026-0012: Laptops Bcc: victim@example.com');
  });

  test('is cut to 200 characters', () => {
    const subject = invitationSubject({ ...rfp, title: 'x'.repeat(500) });
    expect(subject).toHaveLength(200);
    expect(subject.endsWith('…')).toBe(true);
  });
});

test('reply tokens are random, lowercase hex, 80 bits', () => {
  const tokens = new Set(Array.from({ length: 50 }, newReplyToken));
  expect(tokens.size).toBe(50);
  for (const t of tokens) expect(t).toMatch(/^[0-9a-f]{20}$/);
});

describe('replyToAddress', () => {
  test('adds +rfp-<token> to the sender address', () => {
    expect(replyToAddress('buyer@company.com', 'abc123', true)).toBe('buyer+rfp-abc123@company.com');
  });

  test('replaces an existing plus tag instead of adding a second one', () => {
    expect(replyToAddress('buyer+procurement@company.com', 'abc123', true)).toBe('buyer+rfp-abc123@company.com');
  });

  test.each([
    ['switched off', 'buyer@company.com', 'abc', false],
    ['no token', 'buyer@company.com', null, true],
    ['no sender', undefined, 'abc', true],
    ['not an address', 'buyer', 'abc', true],
  ])('null when %s', (_, from, token, enabled) => {
    expect(replyToAddress(from, token, enabled)).toBeNull();
  });
});

describe('newMessageId', () => {
  test('names the RFP and invitation, is unique, and uses the sender domain', () => {
    const a = newMessageId(rfp, 42, 'Buyer@Company.COM');
    expect(a).toMatch(/^<rfp-2026-0012\.42\.[0-9a-f]{16}@company\.com>$/);
    expect(newMessageId(rfp, 42, 'buyer@company.com')).not.toBe(a);
  });

  test('works without a sender address', () => {
    expect(newMessageId(rfp, 1, undefined)).toMatch(/@rfp\.invalid>$/);
  });
});

describe('classifySmtpError', () => {
  test.each([
    ['550 mailbox unavailable', { responseCode: 550, code: 'EENVELOPE' }, 'SMTP_REJECTED', true],
    ['554 message rejected', { responseCode: 554, code: 'EMESSAGE' }, 'SMTP_REJECTED', true],
    ['bad login', { responseCode: 535, code: 'EAUTH' }, 'SMTP_AUTH_FAILED', true],
    ['no recipients', { code: 'EENVELOPE' }, 'SMTP_REJECTED', true],
    ['421 try again later', { responseCode: 421, code: 'EENVELOPE' }, 'SMTP_ERROR', false],
    ['451 temporary failure', { responseCode: 451, code: 'EMESSAGE' }, 'SMTP_ERROR', false],
    ['connection refused', { code: 'ECONNECTION' }, 'SMTP_ERROR', false],
    ['timeout', { code: 'ETIMEDOUT' }, 'SMTP_ERROR', false],
    ['anything else', new Error('boom'), 'SMTP_ERROR', false],
  ])('%s → %s', (_, err, code, permanent) => {
    expect(classifySmtpError(err)).toEqual({ code, permanent });
  });
});
