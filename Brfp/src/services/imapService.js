// The IMAP connection for mail ingestion: connect, reconnect with backoff, and stop.
// What to do with the mail is in mailSync.js; this file only adapts node-imap to its
// mailbox interface.
const Imap = require('imap');
const { imapConfig } = require('../config/env');
const { syncMailbox, createSyncRunner } = require('./mailSync');
const logger = require('../utils/logger').child({ module: 'imap' });

const MAILBOX = 'INBOX';
const MAX_DELAY = 60 * 1000;
// New mail normally arrives as an IDLE "mail" event; the poll also retries after a failed sync.
const POLL_INTERVAL = 60 * 1000;

let imap = null;
let mailbox = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let pollTimer = null;
let stopped = true;

const runner = createSyncRunner(() =>
  mailbox && imap?.state === 'authenticated' ? syncMailbox(mailbox, { shouldStop: () => stopped }) : undefined
);

function startImapListener() {
  stopped = false;
  connect();
}

function connect() {
  const connection = new Imap(imapConfig());
  imap = connection;
  let failed = false;

  // A broken connection reports itself several times (error, then end, then close). Only the
  // first one schedules a reconnect, so there is never more than one new connection.
  const fail = (reason, err) => {
    if (failed || stopped) return;
    failed = true;
    if (err) logger.error({ err, reason }, 'IMAP error');
    else logger.warn({ reason }, 'IMAP connection ended');
    scheduleReconnect(connection);
  };

  // Permanent: an 'error' event with no listener would crash the process.
  connection.on('error', (err) => fail('error', err));
  connection.once('end', () => fail('end'));
  connection.once('close', () => fail('close'));
  connection.once('ready', () => onReady(connection, fail));
  connection.connect();
}

function scheduleReconnect(connection) {
  clearInterval(pollTimer);
  mailbox = null;
  try {
    connection.end();
  } catch {
    // already closed
  }
  reconnectAttempts++;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_DELAY);
  reconnectTimer = setTimeout(connect, delay);
}

function onReady(connection, fail) {
  reconnectAttempts = 0;
  // Read-only: fetching never sets the \Seen flag, so people using the mailbox see no change.
  connection.openBox(MAILBOX, true, (err, box) => {
    if (err) {
      fail('openBox', err);
      return;
    }
    mailbox = imapMailbox(connection, box);
    logger.info({ mailbox: mailbox.name }, 'Mailbox open');
    connection.on('mail', () => runner.request());
    pollTimer = setInterval(() => runner.request(), POLL_INTERVAL);
    runner.request();
  });
}

// node-imap's callback API → the promise-based mailbox interface mailSync.js expects.
// search() and fetch() in node-imap work with UIDs.
function imapMailbox(connection, box) {
  return {
    name: box.name || MAILBOX,
    uidValidity: Number(box.uidvalidity),

    search: (criteria) =>
      new Promise((resolve, reject) => {
        const query = criteria.since ? [['SINCE', criteria.since]] : [['UID', `${criteria.afterUid + 1}:*`]];
        connection.search(query, (err, uids) => (err ? reject(err) : resolve(uids || [])));
      }),

    // The raw email as bytes. Decoding each network chunk to text separately would garble
    // characters split across two chunks; mailparser decodes the whole message correctly.
    fetchRaw: (uid) =>
      new Promise((resolve, reject) => {
        const chunks = [];
        let fetchDone = false;
        let messageDone = true; // stays true if the message no longer exists
        const finish = () => fetchDone && messageDone && resolve(Buffer.concat(chunks));

        const fetch = connection.fetch(uid, { bodies: '', markSeen: false });
        fetch.on('message', (msg) => {
          messageDone = false;
          msg.on('body', (stream) => stream.on('data', (chunk) => chunks.push(chunk)));
          msg.once('end', () => {
            messageDone = true;
            finish();
          });
        });
        fetch.once('error', reject);
        fetch.once('end', () => {
          fetchDone = true;
          finish();
        });
      }),
  };
}

// Stops for good: no reconnects or polls, the current email is finished (the sync stops after
// it), then the connection is closed.
async function stopImapListener() {
  stopped = true;
  clearTimeout(reconnectTimer);
  clearInterval(pollTimer);

  await runner.idle();

  const connection = imap;
  imap = null;
  mailbox = null;
  if (connection && connection.state !== 'disconnected') {
    await new Promise((resolve) => {
      connection.once('close', resolve);
      connection.end();
    });
  }
}

module.exports = { startImapListener, stopImapListener };
