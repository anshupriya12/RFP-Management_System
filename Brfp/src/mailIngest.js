// Mail ingestion process: watches the company mailbox over IMAP, stores vendor replies and
// queues them for the worker. Run exactly ONE copy: two would read the same emails.
require('dotenv').config();
const { runProcess } = require('./process/lifecycle');

runProcess({
  name: 'mail-ingest',
  start: async (logger) => {
    const connection = require('./config/redis');
    const emailQueue = require('./queue/emailQueue');
    const { startImapListener, stopImapListener } = require('./services/imapService');
    const { requeuePendingReplies } = require('./queue/replyJobs');
    const { closeDocumentQueue } = require('./queue/documentQueue');

    const requeued = await requeuePendingReplies();
    if (requeued) logger.info({ replies: requeued }, 'Queued replies that were still waiting to be scored');

    startImapListener();

    return [
      { name: 'imap', close: () => stopImapListener() },
      { name: 'queue', close: () => emailQueue.close() },
      { name: 'document queue', close: () => closeDocumentQueue() },
      { name: 'redis', close: () => connection.quit() },
    ];
  },
});
