require('dotenv').config();
const app = require('./app');
const { sequelize } = require('./config/db');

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
    console.log('DB connected');

    await sequelize.sync({ alter: true });
    console.log('Models synced');

    app.listen(PORT, () => {
      console.log(`Server running on ${PORT}`);
    });
  } catch (error) {
    console.error('Server startup failed:', error);
    process.exit(1);
  }
})();
