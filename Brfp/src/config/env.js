// Connection settings read from environment variables, with development defaults.
// Functions (not constants) so they read process.env when called, after dotenv has loaded.
const path = require('path');

const positiveInt = (value, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

function corsOrigins() {
  return (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function redisUrl() {
  return process.env.REDIS_URL || 'redis://127.0.0.1:6379';
}

// Certificates are always verified. If a network or antivirus intercepts TLS with its own
// certificate, trust that certificate with NODE_EXTRA_CA_CERTS (set in the shell before Node
// starts, not in .env) instead of disabling checks.
function imapConfig() {
  const host = process.env.IMAP_HOST || 'imap.gmail.com';
  return {
    host,
    port: Number(process.env.IMAP_PORT || 993),
    secure: true,
    auth: {
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
    },
    tls: { servername: host },
    // imapflow's own protocol log is off: it can include message data. Errors reach our logger
    // through the 'error' event (services/imapService.js).
    logger: false,
  };
}

function smtpConfig() {
  const port = Number(process.env.SMTP_PORT || 465);
  // Port 465 uses TLS from the start; 587 upgrades with STARTTLS, so secure must be false there.
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  return {
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  };
}

// Outgoing RFP emails (P1.4). From is the SMTP account. Replies go to the same mailbox with a
// "+rfp-<token>" plus-address when MAIL_REPLY_PLUS_ADDRESSING is not 'false' (turn it off for
// mail providers without plus-addressing). The worker sends at most MAIL_SEND_PER_MINUTE emails.
function mailConfig() {
  return {
    from: process.env.SMTP_USER,
    replyPlusAddressing: process.env.MAIL_REPLY_PLUS_ADDRESSING !== 'false',
    sendPerMinute: positiveInt(process.env.MAIL_SEND_PER_MINUTE, 20),
  };
}

// Where received emails and attachments are kept (P1.5). Every process that reads or writes
// them (API, worker, mail ingestion) must see the same folder; in Docker it is a shared volume.
function storageDir() {
  return path.resolve(process.env.STORAGE_DIR || path.join(__dirname, '../../storage'));
}

// Limits for attachments on received emails. Larger files, and files past the count, are
// recorded as rejected instead of stored.
function attachmentLimits() {
  return {
    maxBytes: positiveInt(process.env.MAIL_MAX_ATTACHMENT_MB, 20) * 1024 * 1024,
    maxFiles: positiveInt(process.env.MAIL_MAX_ATTACHMENTS, 20),
  };
}

module.exports = { corsOrigins, redisUrl, imapConfig, smtpConfig, mailConfig, storageDir, attachmentLimits };
