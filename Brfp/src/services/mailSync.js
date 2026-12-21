// Mail ingestion logic, independent of the IMAP library so it can be tested with a fake mailbox.
// What happens to each email is in ingest/ingestEmail.js.
//
// Where it got to is stored per mailbox as an IMAP UID cursor (mail_ingest_state): every message
// in a folder has a UID that only grows, so "everything after the last UID" is exactly the mail
// not yet looked at. Read/unread flags are never used or changed, so the mailbox looks the same
// to the people who use it, and mail read by a person before ingestion saw it is not lost.
//
// A mailbox is: { name, uidValidity, search({ afterUid } | { since }) → UIDs, fetchRaw(uid) → Buffer }.
const ProcurementRequest = require('../models/procurementRequest');
const MailIngestState = require('../models/MailIngestState');
const { ingestEmail } = require('./ingest/ingestEmail');
const logger = require('../utils/logger').child({ module: 'mail-sync' });

const DAY_MS = 24 * 60 * 60 * 1000;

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
