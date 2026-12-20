// Integration tests: need PostgreSQL from docker-compose.yml (`docker compose up -d`).
// Run with `npm run test:integration`. They use a separate `rfp_test` database
// that is created if missing and reset before every run, so dev data is never touched.
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/integration'],
  clearMocks: true,
  globalSetup: '<rootDir>/tests/support/integrationGlobalSetup.js',
  setupFiles: ['<rootDir>/tests/support/integrationEnv.js'],
  moduleNameMapper: {
    '^uuid$': '<rootDir>/tests/support/uuid.js',
  },
};
