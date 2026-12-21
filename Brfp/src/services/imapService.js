// The IMAP connection for mail ingestion: connect, reconnect with backoff, and stop.
// What to do with the mail is in mailSync.js; this file only adapts imapflow (P1.5; node-imap
// before) to its mailbox interface.
const { ImapFlow } = require('imapflow');
const { imapConfig } = require('../config/env');
const { syncMailbox, createSyncRunner } = require('./mailSync');
const logger = require('../utils/logger').child({ module: 'imap' });

const MAILBOX = 'INBOX';
const MAX_DELAY = 60 * 1000;
// New mail normally arrives as an "exists" event while the connection IDLEs; the poll also
// retries after a failed sync.
const POLL_INTERVAL = 60 * 1000;

let client = null;
let mailbox = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let pollTimer = null;
let stopped = true;

const runner = createSyncRunner(() =>
  mailbox && client?.usable ? syncMailbox(mailbox, { shouldStop: () => stopped }) : undefined
);

function startImapListener() {
  stopped = false;
  connect();
}

function connect() {
  const connection = new ImapFlow(imapConfig());
  client = connection;
  let failed = false;

  // A broken connection can report itself more than once (error, then close). Only the first
  // report schedules a reconnect, so there is never more than one new connection. Reports from
  // a connection that is no longer the current one (closed late, after a restart) are ignored.
  const fail = (reason, err) => {
    if (failed || stopped || connection !== client) return;
    failed = true;
    if (err) logger.error({ err, reason }, 'IMAP error');
    else logger.warn({ reason }, 'IMAP connection ended');
    scheduleReconnect(connection);
  };

  // Permanent: an 'error' event with no listener would crash the process.
  connection.on('error', (err) => fail('error', err));
  connection.on('close', () => fail('close'));
  connection.connect().then(
    () => onReady(connection, fail),
    (err) => fail('connect', err)
  );
}

function scheduleReconnect(connection) {
  clearInterval(pollTimer);
  mailbox = null;
  try {
    connection.close();
  } catch {
    // already closed
  }
  reconnectAttempts++;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_DELAY);
  reconnectTimer = setTimeout(connect, delay);
}

async function onReady(connection, fail) {
  reconnectAttempts = 0;
  let box;
  try {
    // Read-only (EXAMINE): fetching never sets the \Seen flag, so people using the mailbox see
    // no change.
    box = await connection.mailboxOpen(MAILBOX, { readOnly: true });
  } catch (err) {
    fail('mailboxOpen', err);
    return;
  }
  if (stopped || connection !== client) return;
  mailbox = imapMailbox(connection, box);
  logger.info({ mailbox: mailbox.name }, 'Mailbox open');
  connection.on('exists', () => runner.request());
  pollTimer = setInterval(() => runner.request(), POLL_INTERVAL);
  runner.request();
}

// imapflow → the mailbox interface mailSync.js expects. Every call works with UIDs.
function imapMailbox(connection, box) {
  return {
    name: box.path || MAILBOX,
    uidValidity: Number(box.uidValidity),

    search: async (criteria) => {
      const query = criteria.since ? { since: criteria.since } : { uid: `${criteria.afterUid + 1}:*` };
      return (await connection.search(query, { uid: true })) || [];
    },

    // The raw email as bytes (mailparser decodes it); empty if the message no longer exists.
    fetchRaw: async (uid) => {
      const message = await connection.fetchOne(String(uid), { source: true }, { uid: true });
      return message?.source || Buffer.alloc(0);
    },
  };
}

// Stops for good: no reconnects or polls, the current email is finished (the sync stops after
// it), then the connection is closed.
async function stopImapListener() {
  stopped = true;
  clearTimeout(reconnectTimer);
  clearInterval(pollTimer);

  await runner.idle();

  const connection = client;
  client = null;
  mailbox = null;
  if (!connection) return;
  if (connection.usable) {
    try {
      await connection.logout();
      return;
    } catch {
      // fall through: close the socket
    }
  }
  connection.close();
}

module.exports = { startImapListener, stopImapListener };
