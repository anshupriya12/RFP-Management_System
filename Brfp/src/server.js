require('dotenv').config();
const app = require('./app');
const { sequelize } = require('./config/db');
const logger = require('./utils/logger');
const { createMigrator } = require('./db/migrator');

require('./models/vendorModel');
require('./models/conversationModel');
require('./models/EmailReply');
require('./models/procurementRequest');
require('./models/templateModal');
require('./models/index');

const { startImapListener } = require('./services/imapService');
require('./workers/emailWorker');

const PORT = process.env.PORT || 5000;

(async () => {
  try {
    startImapListener();
    await sequelize.authenticate();
    logger.info('Database connected');

    // The schema is managed by migrations (Brfp/migrations), never changed at startup.
    const pending = await createMigrator(sequelize).pending();
    if (pending.length) {
      logger.fatal(
        { pending: pending.map((m) => m.name) },
        `Database has ${pending.length} pending migration(s): run "npm run db:migrate"`
      );
      process.exit(1);
    }

    app.listen(PORT, () => {
      logger.info({ port: Number(PORT) }, 'API server listening');
    });
  } catch (error) {
    logger.fatal({ err: error }, 'Server startup failed');
    process.exit(1);
  }
})();
