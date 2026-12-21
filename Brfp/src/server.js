require('dotenv').config();
const app = require('./app');
const { sequelize } = require('./config/db');
const logger = require('./utils/logger');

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

    await sequelize.sync({ alter: true });
    logger.info('Models synced');

    app.listen(PORT, () => {
      logger.info({ port: Number(PORT) }, 'API server listening');
    });
  } catch (error) {
    logger.fatal({ err: error }, 'Server startup failed');
    process.exit(1);
  }
})();
