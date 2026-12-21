// A BullMQ queue used by the API, opened on first use rather than at start-up: the API needs
// Redis only for the requests that queue work, and closes the queue (and its own Redis
// connection) on shutdown. Used by draftQueue.js and invitationQueue.js.
const { Queue } = require('bullmq');
const { Redis } = require('ioredis');
const { redisUrl } = require('../config/env');

function lazyQueue(name) {
  let queue = null;
  let connection = null;

  function get() {
    if (!queue) {
      // maxRetriesPerRequest: null is required by BullMQ.
      connection = new Redis(redisUrl(), { maxRetriesPerRequest: null });
      queue = new Queue(name, { connection });
    }
    return queue;
  }

  async function close() {
    if (!queue) return;
    const [q, c] = [queue, connection];
    queue = null;
    connection = null;
    await q.close();
    await c.quit();
  }

  return { get, close };
}

module.exports = { lazyQueue };
