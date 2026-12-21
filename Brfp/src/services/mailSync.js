// Mail ingestion logic, independent of the IMAP library so it can be tested with a fake mailbox.
//
// Where it got to is stored per mailbox as an IMAP UID cursor (mail_ingest_state): every message
// in a folder has a UID that only grows, so "everything after the last UID" is exactly the mail
// not yet looked at. Read/unread flags are never used or changed, so the mailbox looks the same
// to the people who use it, and mail read by a person before ingestion saw it is not lost.
//
// A mailbox is: { name, uidValidity, search({ afterUid } | { since }) → UIDs, fetchRaw(uid) → Buffer }.
const { Op, UniqueConstraintError } = require('sequelize');
const { simpleParser } = require('mailparser');
const EmailReply = require('../models/EmailReply');
const ProcurementRequest = require('../models/procurementRequest');
const MailIngestState = require('../models/MailIngestState');
const { queueReplyAnalysis } = require('../queue/replyJobs');
const { findInvitation } = require('./rfpService');
const {
  normalizeMessageIds,
  extractReplyOnly,
  emailIdentity,
  isInvitedSender,
  findMatchingRequest,
} = require('../utils/emailParsing');
const logger = require('../utils/logger').child({ module: 'mail-sync' });

const DAY_MS = 24 * 60 * 60 * 1000;

// Stores one raw email if it is a reply to a sent RFP. Returns what happened, for logs and tests.
// Throws only on errors worth retrying (database, Redis); the caller then stops and retries later.
async function ingestEmail(raw) {
  let parsed;
  try {
    parsed = await simpleParser(raw);
  } catch (err) {
    // Retrying would fail the same way; skip it rather than block every email after it.
    logger.warn({ err, size: raw.length }, 'Email could not be parsed; skipped');
    return 'unparseable';
  }

  const messageId = emailIdentity(parsed.messageId, raw);
  const from = parsed.from?.value?.[0]?.address;
  if (!from) return 'no_sender';

  const referenceIds = [
    ...new Set([...normalizeMessageIds(parsed.inReplyTo), ...normalizeMessageIds(parsed.references)]),
  ];
  if (referenceIds.length === 0) return 'not_a_reply';

  const requests = await ProcurementRequest.findAll({ where: { email_message_id: { [Op.ne]: null } } });
  const request = findMatchingRequest(requests, referenceIds);
  if (!request) return 'unrelated';

  const existing = await EmailReply.findOne({ where: { message_id: messageId } });
  if (existing) {
    // Saved before but perhaps never queued (Redis was down, or the process stopped in between).
    if (existing.ai_status === 'pending') await queueReplyAnalysis(existing);
    logger.info({ rfpId: request.id, replyId: existing.id }, 'Email already stored; skipped');
    return 'duplicate';
  }

  const invited = isInvitedSender(from, request.sent_vendors);
  // The per-vendor invitation (P1.1); null for senders who are not registered vendors.
  const invitation = invited ? await findInvitation(request.id, from) : null;
  let reply;
  try {
    reply = await EmailReply.create({
      invitation_id: invitation?.id ?? null,
      message_id: messageId,
      vendor_email: from,
      subject: parsed.subject || '',
      body: extractReplyOnly(parsed.text || ''),
      received_at: parsed.date || new Date(),
      procurement_request_id: request.id,
      ai_status: invited ? 'pending' : 'sender_mismatch',
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return 'duplicate'; // stored by a concurrent run
    throw err;
  }

  if (!invited) {
    logger.warn({ rfpId: request.id, replyId: reply.id }, 'Reply from a sender the RFP was not sent to; not scored');
    return 'sender_mismatch';
  }

  if (invitation && invitation.status !== 'responded') await invitation.update({ status: 'responded' });

  await queueReplyAnalysis(reply);
  logger.info({ rfpId: request.id, replyId: reply.id, invitationId: invitation?.id }, 'Vendor reply saved');
  return 'stored';
}

// Where to start when there is no usable cursor (first run, or the server changed UIDVALIDITY):
// the day before the oldest RFP. IMAP SINCE has day precision; duplicates are skipped anyway.
async function fallbackSince() {
  const oldest = await ProcurementRequest.min('createdAt');
  return new Date((oldest ? new Date(oldest) : new Date()).getTime() - DAY_MS);
}

// Processes every message after the cursor, in UID order, moving the cursor after each one.
// If one fails with a retryable error, it stops there: the next sync starts from that message.
// `shouldStop()` is checked between messages, so shutdown waits for one email, not the backlog.
async function syncMailbox(mailbox, { shouldStop = () => false } = {}) {
  const state = await MailIngestState.findByPk(mailbox.name);
  const cursorValid = state && Number(state.uid_validity) === mailbox.uidValidity;

  let uids;
  if (cursorValid) {
    const lastUid = Number(state.last_uid);
    // "UID n:*" always returns the newest message, even when its UID is below n.
    uids = (await mailbox.search({ afterUid: lastUid })).filter((uid) => uid > lastUid);
  } else {
    if (state) logger.warn({ mailbox: mailbox.name }, 'Mailbox UIDVALIDITY changed; searching by date instead');
    uids = await mailbox.search({ since: await fallbackSince() });
  }
  uids.sort((a, b) => a - b);

  const counts = {};
  for (const uid of uids) {
    if (shouldStop()) break;
    const outcome = await ingestEmail(await mailbox.fetchRaw(uid));
    counts[outcome] = (counts[outcome] || 0) + 1;
    await MailIngestState.upsert({ mailbox: mailbox.name, uid_validity: mailbox.uidValidity, last_uid: uid });
  }

  if (uids.length) logger.info({ mailbox: mailbox.name, messages: uids.length, ...counts }, 'Mailbox synced');
  return counts;
}

// Runs syncs one at a time. A request during a sync schedules exactly one more sync after it,
// so new mail that arrives mid-sync is never missed and two syncs never overlap.
function createSyncRunner(sync) {
  let running = null;
  let again = false;

  function request() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await sync();
        } catch (err) {
          logger.error({ err }, 'Mailbox sync failed; will retry');
        }
      } while (again);
      running = null;
    })();
    return running;
  }

  // Resolves when no sync is running (used on shutdown).
  const idle = () => running || Promise.resolve();

  return { request, idle };
}

module.exports = { ingestEmail, syncMailbox, createSyncRunner };
