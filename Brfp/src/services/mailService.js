// Sends one email over SMTP. The connection is created on the first send, so only the process
// that sends (the worker) needs SMTP settings; errors propagate to the caller
// (workers/sendInvitation.js), which decides whether to retry.
const nodemailer = require('nodemailer');
const { smtpConfig, mailConfig } = require('../config/env');

let transporter = null;

// options: { to, subject, html, text, replyTo, messageId }. messageId is chosen by the caller
// ("<...@...>") so it is known, and saved, before the email leaves.
async function sendMail(options) {
  transporter ??= nodemailer.createTransport(smtpConfig());
  const info = await transporter.sendMail({
    from: mailConfig().from,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text,
    replyTo: options.replyTo,
    messageId: options.messageId,
  });

  return info.messageId.replace(/[<>]/g, '').trim().toLowerCase();
}

module.exports = sendMail;
