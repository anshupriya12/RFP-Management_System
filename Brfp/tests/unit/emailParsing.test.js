const { simpleParser } = require('mailparser');
const {
  normalizeMessageId,
  normalizeMessageIds,
  extractReplyOnly,
  emailIdentity,
  isInvitedSender,
  findMatchingRequest,
} = require('../../src/utils/emailParsing');

describe('normalizeMessageId', () => {
  test('strips angle brackets, trims and lowercases', () => {
    expect(normalizeMessageId(' <ABC.123@Mail.Example.COM> ')).toBe('abc.123@mail.example.com');
  });

  test('returns null for empty or non-string input', () => {
    expect(normalizeMessageId('')).toBeNull();
    expect(normalizeMessageId(null)).toBeNull();
    expect(normalizeMessageId(42)).toBeNull();
  });
});

describe('normalizeMessageIds', () => {
  test('splits a References header string on whitespace', () => {
    expect(normalizeMessageIds('<a@x.com> <B@X.com>\n\t<c@x.com>')).toEqual([
      'a@x.com',
      'b@x.com',
      'c@x.com',
    ]);
  });

  test('accepts an array (mailparser returns arrays for multiple references)', () => {
    expect(normalizeMessageIds(['<a@x.com>', '<b@x.com>'])).toEqual(['a@x.com', 'b@x.com']);
  });

  test('returns an empty array for missing headers', () => {
    expect(normalizeMessageIds(undefined)).toEqual([]);
    expect(normalizeMessageIds('')).toEqual([]);
  });
});

describe('findMatchingRequest', () => {
  const requests = [
    { id: 1, email_message_id: ['first@smtp.example.com'] },
    { id: 2, email_message_id: ['<SECOND@smtp.example.com>', 'third@smtp.example.com'] },
    { id: 3, email_message_id: null },
  ];

  test('matches a reply to the RFP whose sent Message-ID it references', () => {
    expect(findMatchingRequest(requests, ['third@smtp.example.com']).id).toBe(2);
  });

  test('normalises stored IDs before comparing', () => {
    expect(findMatchingRequest(requests, ['second@smtp.example.com']).id).toBe(2);
  });

  test('returns null when no RFP matches', () => {
    expect(findMatchingRequest(requests, ['unrelated@other.com'])).toBeNull();
  });

  test('ignores requests without a Message-ID array', () => {
    expect(findMatchingRequest([{ id: 9, email_message_id: 'x@y.com' }], ['x@y.com'])).toBeNull();
  });
});

describe('extractReplyOnly', () => {
  test('keeps only the new text above a Gmail-style quote header', () => {
    const text =
      'We can supply 50 units at $1,200 each.\n\nOn Mon, 21 Dec 2026 at 10:00, Buyer <buyer@example.com> wrote:\n> Please quote for 50 laptops';
    expect(extractReplyOnly(text)).toBe('We can supply 50 units at $1,200 each.');
  });

  test('cuts at an Outlook "Original Message" separator', () => {
    const text = 'Pricing is attached.\n\n-----Original Message-----\nFrom: Buyer';
    expect(extractReplyOnly(text)).toBe('Pricing is attached.');
  });

  test('cuts at quoted lines', () => {
    expect(extractReplyOnly('Yes, we agree.\n> Can you deliver in 30 days?')).toBe('Yes, we agree.');
  });

  test('returns an empty string for empty input', () => {
    expect(extractReplyOnly('')).toBe('');
    expect(extractReplyOnly(undefined)).toBe('');
  });

  test('does not cut a normal sentence that starts with "On"', () => {
    const text = 'Thanks.\nOn pricing, we offer $1,100 per unit.';
    expect(extractReplyOnly(text)).toBe(text);
  });

  test('cuts at the earliest quote marker in the text', () => {
    const text = 'Offer: $900 per unit.\n> earlier message\nOn Mon, Buyer wrote:\n> older';
    expect(extractReplyOnly(text)).toBe('Offer: $900 per unit.');
  });

  test('keeps a line starting with "On" even when the message also has a real quote header', () => {
    const text =
      'Price: $900.\nOn delivery we install and train your staff.\n\nOn Mon, 21 Dec 2026 at 10:00, Buyer <b@x.example> wrote:\n> Please quote';
    expect(extractReplyOnly(text)).toBe('Price: $900.\nOn delivery we install and train your staff.');
  });

  test('recognises a quote header that the mail client wrapped over two lines', () => {
    const text = 'Agreed.\n\nOn Mon, 21 Dec 2026 at 10:00, Procurement Team\n<procurement@buyer.example> wrote:\n> Please quote';
    expect(extractReplyOnly(text)).toBe('Agreed.');
  });

  test('cuts at an Outlook From/Sent block', () => {
    const text =
      'Quote attached: $1,050 per unit.\n\n________________________________\nFrom: Buyer <b@x.example>\nSent: Monday, 21 December 2026 10:00\nTo: Vendor\nSubject: RFP';
    expect(extractReplyOnly(text)).toBe('Quote attached: $1,050 per unit.\n\n________________________________');
  });

  test('keeps inline answers between quoted lines', () => {
    const text = '> Price per unit?\n$900\n> Delivery time?\n30 days';
    expect(extractReplyOnly(text)).toBe(text);
  });

  test('keeps everything when the message is only quoted text', () => {
    expect(extractReplyOnly('> only a quote')).toBe('> only a quote');
  });

  test('handles Windows line endings', () => {
    expect(extractReplyOnly('Yes.\r\n\r\nOn Mon, Buyer wrote:\r\n> q')).toBe('Yes.');
  });
});

describe('emailIdentity', () => {
  test('uses the normalised Message-ID', () => {
    expect(emailIdentity('<ABC@Vendor.Example>', Buffer.from('x'))).toBe('abc@vendor.example');
  });

  test('falls back to a hash of the raw email, the same for the same bytes', () => {
    const a = emailIdentity(undefined, Buffer.from('raw email'));
    expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(emailIdentity('', Buffer.from('raw email'))).toBe(a);
    expect(emailIdentity(undefined, Buffer.from('other email'))).not.toBe(a);
  });
});

describe('isInvitedSender', () => {
  test('matches an invited vendor address, ignoring case and spaces', () => {
    expect(isInvitedSender('Sales@Acme.Example', [' sales@acme.example '])).toBe(true);
  });

  test('rejects anyone else, and bad input', () => {
    expect(isInvitedSender('ceo@acme.example', ['sales@acme.example'])).toBe(false);
    expect(isInvitedSender(undefined, ['sales@acme.example'])).toBe(false);
    expect(isInvitedSender('sales@acme.example', null)).toBe(false);
  });
});

describe('HTML-only replies (checks a claim in the analysis PDF)', () => {
  // The PDF says HTML-only replies get an empty body. mailparser actually converts HTML to text.
  test('mailparser produces a text body from an HTML-only email', async () => {
    const raw = [
      'From: Vendor <sales@vendor.example>',
      'To: buyer@example.com',
      'Subject: Re: Request For Proposal',
      'In-Reply-To: <abc@smtp.example.com>',
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>We offer <b>50 laptops</b> at $1,200 each.</p>',
    ].join('\r\n');

    const parsed = await simpleParser(raw);

    expect(extractReplyOnly(parsed.text)).toBe('We offer 50 laptops at $1,200 each.');
    expect(normalizeMessageIds(parsed.inReplyTo)).toEqual(['abc@smtp.example.com']);
  });
});
