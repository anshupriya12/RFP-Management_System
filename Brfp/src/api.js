// API process: serves the HTTP API for the frontend. Runs no background jobs and does not
// read the mailbox (see worker.js and mailIngest.js). Safe to run several copies.
require('dotenv').config();
const { runProcess } = require('./process/lifecycle');

runProcess({
  name: 'api',
  start: async (logger) => {
    const app = require('./app');
    const port = Number(process.env.PORT || 5000);

    const server = await new Promise((resolve, reject) => {
      const s = app.listen(port, () => resolve(s));
      s.once('error', reject);
    });
    logger.info({ port: server.address().port }, 'API server listening');

    return [
      {
        // Stops accepting connections and waits for requests in progress to finish.
        name: 'http server',
        close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
      },
      { name: 'session store', close: () => require('./config/session').closeSessionStore() },
      { name: 'draft queue', close: () => require('./queue/draftQueue').closeDraftQueue() },
      { name: 'invitation queue', close: () => require('./queue/invitationQueue').closeInvitationQueue() },
    ];
  },
});
