const fs = require('fs');
const path = require('path');
const { corsOrigins, redisUrl, imapConfig, smtpConfig, mailConfig, storageDir, attachmentLimits } = require('../../src/config/env');

const KEYS = ['CORS_ORIGIN', 'REDIS_URL', 'IMAP_HOST', 'IMAP_PORT', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'MAIL_REPLY_PLUS_ADDRESSING', 'MAIL_SEND_PER_MINUTE', 'STORAGE_DIR', 'MAIL_MAX_ATTACHMENT_MB', 'MAIL_MAX_ATTACHMENTS'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  KEYS.forEach((k) => delete process.env[k]);
});
afterEach(() => {
  KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
});

test('defaults match the local development setup', () => {
  expect(corsOrigins()).toEqual(['http://localhost:5173']);
  expect(redisUrl()).toBe('redis://127.0.0.1:6379');
  expect(imapConfig()).toMatchObject({ host: 'imap.gmail.com', port: 993, secure: true, tls: { servername: 'imap.gmail.com' }, logger: false });
  expect(smtpConfig()).toMatchObject({ port: 465, secure: true });
});

test('reads settings from the environment', () => {
  process.env.CORS_ORIGIN = 'https://rfp.example.com, http://localhost:5173';
  process.env.REDIS_URL = 'redis://redis:6379';
  process.env.IMAP_HOST = 'imap.example.com';
  process.env.IMAP_PORT = '1993';
  process.env.SMTP_PORT = '587';

  expect(corsOrigins()).toEqual(['https://rfp.example.com', 'http://localhost:5173']);
  expect(redisUrl()).toBe('redis://redis:6379');
  expect(imapConfig()).toMatchObject({
    host: 'imap.example.com',
    port: 1993,
    tls: { servername: 'imap.example.com' },
  });
  expect(smtpConfig()).toMatchObject({ port: 587, secure: false });
});

test('SMTP_SECURE overrides the port-based default', () => {
  process.env.SMTP_PORT = '587';
  process.env.SMTP_SECURE = 'true';
  expect(smtpConfig().secure).toBe(true);
});

test('outgoing mail settings: plus-addressing on and 20 emails a minute unless configured', () => {
  expect(mailConfig()).toEqual({ from: undefined, replyPlusAddressing: true, sendPerMinute: 20 });

  process.env.SMTP_USER = 'buyer@company.example';
  process.env.MAIL_REPLY_PLUS_ADDRESSING = 'false';
  process.env.MAIL_SEND_PER_MINUTE = '5';
  expect(mailConfig()).toEqual({ from: 'buyer@company.example', replyPlusAddressing: false, sendPerMinute: 5 });

  process.env.MAIL_SEND_PER_MINUTE = 'lots';
  expect(mailConfig().sendPerMinute).toBe(20);
});

test('IMAP certificate checking is never switched off', () => {
  expect(imapConfig().tls).not.toHaveProperty('rejectUnauthorized');
});

test('no source file disables TLS certificate checks', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        const text = fs.readFileSync(full, 'utf8');
        if (/NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized\s*:\s*false/.test(text)) offenders.push(full);
      }
    }
  };
  walk(path.join(__dirname, '../../src'));
  expect(offenders).toEqual([]);
});

test('file storage: Brfp/storage unless STORAGE_DIR is set, always an absolute path', () => {
  const path = require('path');
  expect(storageDir()).toBe(path.resolve(__dirname, '../../storage'));
  process.env.STORAGE_DIR = 'some/relative/dir';
  expect(path.isAbsolute(storageDir())).toBe(true);
});

test('attachment limits: 20 MB and 20 files unless configured; bad values fall back', () => {
  expect(attachmentLimits()).toEqual({ maxBytes: 20 * 1024 * 1024, maxFiles: 20 });
  process.env.MAIL_MAX_ATTACHMENT_MB = '5';
  process.env.MAIL_MAX_ATTACHMENTS = '3';
  expect(attachmentLimits()).toEqual({ maxBytes: 5 * 1024 * 1024, maxFiles: 3 });
  process.env.MAIL_MAX_ATTACHMENT_MB = '-1';
  process.env.MAIL_MAX_ATTACHMENTS = 'lots';
  expect(attachmentLimits()).toEqual({ maxBytes: 20 * 1024 * 1024, maxFiles: 20 });
});
