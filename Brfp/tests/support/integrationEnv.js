// Runs in every integration test file before the app is loaded. Point the app's own
// db config (src/config/db.js) at the test database. dotenv never overrides variables
// that are already set, so a developer's Brfp/.env cannot redirect tests to dev data.
const cfg = require('./testDbConfig');

process.env.DB_NAME = cfg.TEST_DB_NAME;
process.env.DB_HOST = cfg.host;
process.env.DB_PORT = String(cfg.port);
process.env.DB_USER = cfg.user;
process.env.DB_PASSWORD = cfg.password;
