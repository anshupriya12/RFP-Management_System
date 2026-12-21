// Runs in every integration test file before the app is loaded. Point the app's own
// db config (src/config/db.js) at the test database. dotenv never overrides variables
// that are already set, so a developer's Brfp/.env cannot redirect tests to dev data.
const cfg = require('./testDbConfig');

process.env.DB_NAME = cfg.TEST_DB_NAME;
process.env.DB_HOST = cfg.host;
process.env.DB_PORT = String(cfg.port);
process.env.DB_USER = cfg.user;
process.env.DB_PASSWORD = cfg.password;

// Redis database 15, not 0: tests that run a worker must never take jobs from the dev queue.
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379/15';

// Received emails and attachments go to a throwaway folder, never the developer's storage/.
process.env.STORAGE_DIR = require('./testStorage').TEST_STORAGE_DIR;
