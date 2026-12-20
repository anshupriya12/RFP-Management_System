// Unit tests: no Docker, no network. Run with `npm test`.
// Integration tests live in tests/integration and use jest.integration.config.js.
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/unit'],
  clearMocks: true,
  moduleNameMapper: {
    '^uuid$': '<rootDir>/tests/support/uuid.js',
  },
};
