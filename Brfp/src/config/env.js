// Connection settings read from environment variables, with development defaults.
// Functions (not constants) so they read process.env when called, after dotenv has loaded.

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
    user: process.env.IMAP_USER,
    password: process.env.IMAP_PASS,
    host,
    port: Number(process.env.IMAP_PORT || 993),
    tls: true,
    tlsOptions: { servername: host },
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
  const perMinute = Number(process.env.MAIL_SEND_PER_MINUTE || 20);
  return {
    from: process.env.SMTP_USER,
    replyPlusAddressing: process.env.MAIL_REPLY_PLUS_ADDRESSING !== 'false',
    sendPerMinute: Number.isInteger(perMinute) && perMinute > 0 ? perMinute : 20,
  };
}

module.exports = { corsOrigins, redisUrl, imapConfig, smtpConfig, mailConfig };
