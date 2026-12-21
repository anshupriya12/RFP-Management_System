const { Redis } = require('ioredis');
const { redisUrl } = require('./env');

// maxRetriesPerRequest: null is required by BullMQ.
const connection = new Redis(redisUrl(), {
  maxRetriesPerRequest: null,
});

module.exports = connection;
