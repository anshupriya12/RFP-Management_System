const nodemailer = require('nodemailer');
const ProcurementRequest = require('../models/procurementRequest');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: true,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

transporter
  .verify()
  .then(() => console.log('Mailer connected'))
  .catch((err) => console.error('Mailer error:', err));


async function sendMail(options) {
  try {
    const info = await transporter.sendMail({
      from: process.env.SMTP_USER,
      to: options.to,
      subject: options.subject,
      html: options.html,
    });

    const messageId = info.messageId.replace(/[<>]/g, '').trim().toLowerCase();

    console.log('Saved Message-ID:', messageId);

    return messageId;
  } catch (error) {
    console.error('Send mail error:', error);
    throw error;
  }
}

module.exports = sendMail;
