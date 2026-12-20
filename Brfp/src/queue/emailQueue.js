const { Queue } = require('bullmq');
const connection = require('../config/redis');

const emailQueue = new Queue('email-replies', {
  connection,
});

module.exports = emailQueue;
