// Worker process: drafts RFPs, sends RFP invitations and scores vendor replies queued by mail ingestion. Safe to run several copies:
// BullMQ hands each job to exactly one worker.
require('dotenv').config();
const { runProcess } = require('./process/lifecycle');

runProcess({
  name: 'worker',
  start: async () => {
    const connection = require('./config/redis');
    const { createWorker, createDraftWorker, createInvitationWorker } = require('./workers/emailWorker');

    const worker = createWorker();
    const draftWorker = createDraftWorker();
    const invitationWorker = createInvitationWorker();
    await Promise.all([worker.waitUntilReady(), draftWorker.waitUntilReady(), invitationWorker.waitUntilReady()]);

    return [
      // Each stops taking new jobs and waits for the jobs already running to finish.
      { name: 'job worker', close: () => worker.close() },
      { name: 'draft worker', close: () => draftWorker.close() },
      { name: 'invitation worker', close: () => invitationWorker.close() },
      { name: 'redis', close: () => connection.quit() },
    ];
  },
});
