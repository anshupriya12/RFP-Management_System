// Mail ingestion process: watches the company mailbox over IMAP, stores vendor replies and
// queues them for the worker. Run exactly ONE copy: two would read the same emails.
require('dotenv').config();
const { runProcess } = require('./process/lifecycle');

runProcess({
  name: 'mail-ingest',
  start: async () => {
    const connection = require('./config/redis');
    const emailQueue = require('./queue/emailQueue');
    const { startImapListener, stopImapListener } = require('./services/imapService');

    startImapListener();

    return [
      { name: 'imap', close: () => stopImapListener() },
      { name: 'queue', close: () => emailQueue.close() },
      { name: 'redis', close: () => connection.quit() },
    ];
  },
});
