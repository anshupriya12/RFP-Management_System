// Worker process: drafts RFPs, sends RFP invitations, reads the text of received documents and
// scores vendor replies queued by mail ingestion. Safe to run several copies:
// BullMQ hands each job to exactly one worker.
require('dotenv').config();
const { runProcess } = require('./process/lifecycle');

runProcess({
  name: 'worker',
  start: async (logger) => {
    const connection = require('./config/redis');
    const {
      createWorker,
      createDraftWorker,
      createInvitationWorker,
      createDocumentWorker,
    } = require('./workers/emailWorker');
    const { requeuePendingDocuments, closeDocumentQueue } = require('./queue/documentQueue');

    const worker = createWorker();
    const draftWorker = createDraftWorker();
    const invitationWorker = createInvitationWorker();
    const documentWorker = createDocumentWorker();
    await Promise.all([
      worker.waitUntilReady(),
      draftWorker.waitUntilReady(),
      invitationWorker.waitUntilReady(),
      documentWorker.waitUntilReady(),
    ]);

    const requeued = await requeuePendingDocuments();
    if (requeued)
      logger.info({ documents: requeued }, 'Queued documents whose text was not read yet');

    return [
      // Each stops taking new jobs and waits for the jobs already running to finish.
      { name: 'job worker', close: () => worker.close() },
      { name: 'draft worker', close: () => draftWorker.close() },
      { name: 'invitation worker', close: () => invitationWorker.close() },
      { name: 'document worker', close: () => documentWorker.close() },
      { name: 'document queue', close: () => closeDocumentQueue() },
      { name: 'redis', close: () => connection.quit() },
    ];
  },
});
