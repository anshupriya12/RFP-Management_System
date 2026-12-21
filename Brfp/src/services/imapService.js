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
const { imapConfig } = require('../config/env');
const logger = require('../utils/logger').child({ module: 'imap' });

const SERVICE_START_TIME = new Date();

let imap;
let reconnectAttempts = 0;
let reconnectTimer = null;
let stopped = false;
const inFlight = new Set(); // emails being parsed and saved right now
const MAX_DELAY = 60 * 1000;

function startImapListener() {
  stopped = false;
  connect();
}

function connect() {
  imap = new Imap(imapConfig());

  imap.once('ready', onReady);

  imap.on('error', (err) => {
    logger.error({ err }, 'IMAP error');
    reconnect();
  });

  imap.once('end', () => {
    logger.warn('IMAP connection ended');
    reconnect();
  });

  imap.connect();
}

function onReady() {
  reconnectAttempts = 0;
  imap.openBox('INBOX', false, (err, box) => {
    if (err) {
      logger.error({ err }, 'Failed to open INBOX');
      reconnect();
      return;
    }
    checkNewMail();
    imap.on('mail', () => checkNewMail());
  });
}

function reconnect() {
  if (stopped) return;
  try {
    imap.removeAllListeners();
    imap.end();
  } catch {}
  reconnectAttempts++;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_DELAY);
  reconnectTimer = setTimeout(connect, delay);
}

// Stops listening: no reconnects, the connection is closed, and emails already being saved
// are finished first, so shutdown never leaves a half-processed reply.
async function stopImapListener() {
  stopped = true;
  clearTimeout(reconnectTimer);

  const connection = imap;
  if (connection) {
    connection.removeAllListeners();
    connection.on('error', () => {}); // errors while closing are expected and harmless
    if (connection.state !== 'disconnected') {
      await new Promise((resolve) => {
        connection.once('close', resolve);
        connection.end();
      });
    }
  }

  await Promise.allSettled([...inFlight]);
}

function checkNewMail() {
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
  msg.once('end', () => {
    const work = (async () => {
      try {
        const parsed = await simpleParser(raw);
        await processEmail(parsed);
      } catch (e) {
        logger.error({ err: e }, 'Mail parse failed');
      }
    })();
    inFlight.add(work);
    work.finally(() => inFlight.delete(work));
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

    logger.debug({ referenceCount: referenceIds.length }, 'Matching reply to a sent RFP');

    if (referenceIds.length === 0) {
      logger.warn('Reply has no In-Reply-To or References headers; ignored');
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
      logger.warn('Reply does not reference any sent RFP; ignored');
      return;
    }

    const savedReply = await EmailReply.create({
      vendor_email: from,
      subject: parsed.subject || '',
      body: cleanReply,
      received_at: emailDate,
      procurement_request_id: matchedRequest.id,
    });

    logger.info({ rfpId: matchedRequest.id, replyId: savedReply.id }, 'Vendor reply saved');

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
    logger.error({ err }, 'Failed to process email');
  }
}

module.exports = { startImapListener, stopImapListener, processEmail };
