const nodemailer = require('nodemailer');
const { smtpConfig } = require('../config/env');
const logger = require('../utils/logger').child({ module: 'mail' });

const transporter = nodemailer.createTransport(smtpConfig());

transporter
  .verify()
  .then(() => logger.info('SMTP connection verified'))
  .catch((err) => logger.error({ err }, 'SMTP connection failed'));


// Errors propagate to the caller, which logs them with the RFP and vendor ids.
async function sendMail(options) {
  const info = await transporter.sendMail({
    from: process.env.SMTP_USER,
    to: options.to,
    subject: options.subject,
    html: options.html,
  });

  return info.messageId.replace(/[<>]/g, '').trim().toLowerCase();
}

module.exports = sendMail;
