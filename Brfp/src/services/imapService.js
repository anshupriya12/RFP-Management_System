const Imap = require('imap');
const { simpleParser } = require('mailparser');
const EmailReply = require('../models/EmailReply');
const ProcurementRequest = require('../models/procurementRequest');
const emailQueue = require('../queue/emailQueue');
const { Op } = require('sequelize');
const {
  normalizeMessageIds,
  extractReplyOnly,
  findMatchingRequest,
} = require('../utils/emailParsing');

const SERVICE_START_TIME = new Date();
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const IMAP_CONFIG = {
  user: process.env.IMAP_USER,
  password: process.env.IMAP_PASS,
  host: 'imap.gmail.com',
  port: 993,
  tls: true,
  tlsOptions: {
    rejectUnauthorized: false,
    servername: 'imap.gmail.com',
  },
};

let imap;
let reconnectAttempts = 0;
const MAX_DELAY = 60 * 1000;

function startImapListener() {
  imap = new Imap(IMAP_CONFIG);

  imap.once('ready', onReady);

  imap.on('error', (err) => {
    console.error('IMAP error:', err.message);
    reconnect();
  });

  imap.once('end', () => {
    console.warn('IMAP connection ended');
    reconnect();
  });

  imap.connect();
}

function onReady() {
  reconnectAttempts = 0;
  imap.openBox('INBOX', false, (err, box) => {
    if (err) {
      console.error('Failed to open INBOX:', err.message);
      reconnect();
      return;
    }
    checkNewMail();
    imap.on('mail', () => checkNewMail());
  });
}

function reconnect() {
  try {
    imap.removeAllListeners();
    imap.end();
  } catch {}
  reconnectAttempts++;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_DELAY);
  setTimeout(() => startImapListener(), delay);
}

function checkNewMail() {
  console.log('iamp working');
  if (!imap || imap.state !== 'authenticated') return;

  const sinceDate = SERVICE_START_TIME.toUTCString();
  imap.search(['UNSEEN', ['SINCE', sinceDate]], (err, results) => {
    if (err || !results || results.length === 0) return;
    const fetch = imap.fetch(results, { bodies: '', markSeen: true });
    fetch.on('message', handleMessage);
  });
}

function handleMessage(msg) {
  let raw = '';
  msg.on('body', (stream) => {
    stream.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
  });
  msg.once('end', async () => {
    try {
      const parsed = await simpleParser(raw);
      await processEmail(parsed);
    } catch (e) {
      console.error('Mail parse failed:', e.message);
    }
  });
}

async function processEmail(parsed) {
  try {
    const emailDate = parsed.date ? new Date(parsed.date) : new Date();
    if (emailDate < SERVICE_START_TIME) return;

    const from = parsed.from?.value?.[0]?.address;
    if (!from) return;

    const cleanReply = extractReplyOnly(parsed.text || '');

    let referenceIds = [
      ...normalizeMessageIds(parsed.inReplyTo),
      ...normalizeMessageIds(parsed.references),
    ];

    referenceIds = [...new Set(referenceIds)];

    console.log('Searching DB for normalized references:', referenceIds);

    if (referenceIds.length === 0) {
      console.warn('No valid references found in email headers.');
      return;
    }

    const allRequests = await ProcurementRequest.findAll({
      where: {
        email_message_id: {
          [Op.ne]: null,
        },
      },
    });

    const matchedRequest = findMatchingRequest(allRequests, referenceIds);

    if (!matchedRequest) {
      console.warn('Reply does not reference any sent RFP; ignored.');
      return;
    }

    const savedReply = await EmailReply.create({
      vendor_email: from,
      subject: parsed.subject || '',
      body: cleanReply,
      received_at: emailDate,
      procurement_request_id: matchedRequest.id,
    });

    console.log(`Reply saved! Request ID: ${matchedRequest.id} | Reply ID: ${savedReply.id}`);

    // One job per reply. The job id makes BullMQ ignore a second job for the same reply.
    await emailQueue.add(
      'email-replies',
      { reply_id: savedReply.id, proc_id: matchedRequest.id },
      {
        jobId: `reply-${savedReply.id}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      }
    );
  } catch (err) {
    console.error('Failed to process email:', err);
  }
}

module.exports = { startImapListener, processEmail };
