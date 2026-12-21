// The parts of an RFP invitation email that are not its body (P1.4), and how SMTP errors are
// classified. Pure functions: no I/O.
const crypto = require('crypto');

const SUBJECT_MAX = 200;

// "RFP-2026-0012: 50 laptops". Line breaks are removed: a subject is a single header line.
function invitationSubject(rfp) {
  const subject = `${rfp.reference}: ${rfp.title || ''}`.replace(/\s+/g, ' ').trim();
  return subject.length > SUBJECT_MAX ? `${subject.slice(0, SUBJECT_MAX - 1)}…` : subject;
}

// A random token for the reply address: 80 bits, lowercase hex, because some mail systems
// change the case of addresses.
function newReplyToken() {
  return crypto.randomBytes(10).toString('hex');
}

const domainOf = (address) => {
  const at = String(address || '').lastIndexOf('@');
  return at > 0 ? address.slice(at + 1).toLowerCase() : null;
};

// buyer@company.com + token → buyer+rfp-<token>@company.com. Mail to a plus-address arrives in
// the same mailbox (Gmail, Outlook.com, Fastmail…), and the token identifies the invitation
// even when a vendor's mail client drops the In-Reply-To header. Matching on it is P1.5.
// null (no Reply-To header) when switched off or the sender address is unusable.
function replyToAddress(from, token, enabled) {
  const domain = domainOf(from);
  if (!enabled || !domain || !token) return null;
  const local = from.slice(0, from.lastIndexOf('@')).split('+')[0];
  return local ? `${local}+rfp-${token}@${domain}` : null;
}

// A Message-ID chosen before sending, so it is saved even if the process stops right after the
// email leaves: "<rfp-2026-0012.42.1f3a…@company.com>". Unique per attempt.
function newMessageId(rfp, invitationId, from) {
  const domain = domainOf(from) || 'rfp.invalid';
  const random = crypto.randomBytes(8).toString('hex');
  return `<${rfp.reference.toLowerCase()}.${invitationId}.${random}@${domain}>`;
}

// How a failed send is recorded. Permanent errors (the server refused the message, the
// recipient or our login) are not retried: sending again gets the same answer. Connection
// problems, timeouts and 4xx replies ("try again later") are temporary.
function classifySmtpError(err) {
  if (err?.code === 'EAUTH') return { code: 'SMTP_AUTH_FAILED', permanent: true };
  if (err?.code === 'EENVELOPE' && !err.responseCode) return { code: 'SMTP_REJECTED', permanent: true };
  if (err?.responseCode >= 500 && err.responseCode < 600) return { code: 'SMTP_REJECTED', permanent: true };
  return { code: 'SMTP_ERROR', permanent: false };
}

module.exports = { invitationSubject, newReplyToken, replyToAddress, newMessageId, classifySmtpError };
