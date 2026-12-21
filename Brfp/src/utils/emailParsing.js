// Pure helpers for reading vendor reply emails. No I/O, so they can be unit-tested
// without IMAP, Redis or a database.

function normalizeMessageId(id) {
  if (!id || typeof id !== 'string') return null;
  return id.replace(/[<>]/g, '').trim().toLowerCase();
}

function normalizeMessageIds(value) {
  if (!value) return [];

  const items = Array.isArray(value) ? value : String(value).split(/\s+/);

  return items.map(normalizeMessageId).filter(Boolean);
}

// Quote headers that mark where the quoted earlier message starts. Each must be on a line of
// its own, so ordinary sentences ("On delivery, we will…") are never mistaken for one.
const QUOTE_HEADERS = [
  // Gmail, Apple Mail, Thunderbird: "On Mon, 21 Dec 2026 at 10:00, Buyer <b@x> wrote:".
  // Mail clients wrap long headers, so allow up to two more lines before "wrote:", but only
  // non-empty lines that don't start with "On " themselves; otherwise a sentence like
  // "On delivery we…" a few lines above a real header would be taken as its start.
  /^On [^\n]*(?:\n(?!On )[^\n]+){0,2}?wrote:[ \t]*$/m,
  // Outlook (older): "-----Original Message-----"
  /^-{2,}[ \t]*Original Message[ \t]*-{2,}[ \t]*$/im,
  // Outlook: a "From:" line followed within a few lines by "Sent:" or "Date:".
  /^From:[^\n]*\n(?:[^\n]*\n){0,3}?(?:Sent|Date):/m,
];

// Start of a block of ">"-quoted lines that runs to the end of the message, or -1.
// Quotes in the middle (inline replies) are kept: the vendor's answers sit between them.
function trailingQuoteStart(text) {
  const lines = text.split('\n');
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line === '') continue;
    if (!line.startsWith('>')) break;
    start = i;
  }
  return start === -1 ? -1 : lines.slice(0, start).join('\n').length;
}

// The vendor's new text, without the quoted message it replies to. Cuts at the earliest quote
// header in the text. If nothing would be left (a reply with only quoted text), keeps it all:
// losing part of a proposal is worse than showing some quoted text.
function extractReplyOnly(text) {
  if (!text) return '';
  const normalised = text.replace(/\r\n/g, '\n');

  const headers = QUOTE_HEADERS.map((re) => normalised.search(re)).filter((i) => i >= 0);
  let reply = headers.length ? normalised.slice(0, Math.min(...headers)) : normalised;

  // Then drop a block of ">" lines left at the end (quoted text with or without a header).
  const quoteStart = trailingQuoteStart(reply);
  if (quoteStart >= 0) reply = reply.slice(0, quoteStart);

  return reply.trim() || normalised.trim();
}

// The id an email is stored under: its Message-ID, or a hash of the raw email when it has none,
// so a second delivery of the same email is still recognised.
function emailIdentity(parsedMessageId, raw) {
  const id = normalizeMessageId(parsedMessageId);
  if (id) return id;
  return `sha256:${require('crypto').createHash('sha256').update(raw).digest('hex')}`;
}

// Whether the sender is one of the vendors the RFP was sent to (sent_vendors holds addresses).
function isInvitedSender(from, sentVendors) {
  if (!from || !Array.isArray(sentVendors)) return false;
  const sender = from.trim().toLowerCase();
  return sentVendors.some((email) => typeof email === 'string' && email.trim().toLowerCase() === sender);
}

// Returns the first procurement request whose sent Message-IDs appear in the
// reply's In-Reply-To / References headers, or null if none match.
function findMatchingRequest(requests, referenceIds) {
  for (const req of requests) {
    const storedIds = Array.isArray(req.email_message_id)
      ? req.email_message_id.map(normalizeMessageId)
      : [];

    if (storedIds.some((id) => referenceIds.includes(id))) {
      return req;
    }
  }
  return null;
}

module.exports = {
  normalizeMessageId,
  normalizeMessageIds,
  extractReplyOnly,
  emailIdentity,
  isInvitedSender,
  findMatchingRequest,
};
