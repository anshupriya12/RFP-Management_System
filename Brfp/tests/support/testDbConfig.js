// Connection settings for integration tests. Defaults match docker-compose.yml;
// CI or a developer can override them with TEST_DB_* variables.
const TEST_DB_NAME = process.env.TEST_DB_NAME || 'rfp_test';

if (!/_test$/.test(TEST_DB_NAME)) {
  // Integration tests drop every table; refuse anything that is not a test database.
  throw new Error(`Refusing to run integration tests against "${TEST_DB_NAME}": name must end in _test`);
}

module.exports = {
  TEST_DB_NAME,
  host: process.env.TEST_DB_HOST || 'localhost',
  port: Number(process.env.TEST_DB_PORT || 5432),
  user: process.env.TEST_DB_USER || 'rfp',
  password: process.env.TEST_DB_PASSWORD || 'rfp_dev_password',
  // Existing database used only to issue CREATE DATABASE.
  adminDatabase: process.env.TEST_DB_ADMIN_DATABASE || 'postgres',
};
