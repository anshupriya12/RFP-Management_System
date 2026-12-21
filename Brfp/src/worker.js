// Worker process: scores vendor replies queued by mail ingestion. Safe to run several copies:
// BullMQ hands each job to exactly one worker.
require('dotenv').config();
const { runProcess } = require('./process/lifecycle');

runProcess({
  name: 'worker',
  start: async () => {
    const connection = require('./config/redis');
    const { createWorker } = require('./workers/emailWorker');

    const worker = createWorker();
    await worker.waitUntilReady();

    return [
      // Stops taking new jobs and waits for the jobs already running to finish.
      { name: 'job worker', close: () => worker.close() },
      { name: 'redis', close: () => connection.quit() },
    ];
  },
});
