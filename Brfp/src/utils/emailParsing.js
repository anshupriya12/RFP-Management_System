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

function extractReplyOnly(text) {
  if (!text) return '';
  const replySeparators = ['\nOn ', '\n> ', 'wrote:', '-----Original Message-----'];
  let reply = text;
  for (const sep of replySeparators) {
    const index = reply.indexOf(sep);
    if (index !== -1) {
      reply = reply.substring(0, index);
      break;
    }
  }
  return reply.trim();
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
  findMatchingRequest,
};
