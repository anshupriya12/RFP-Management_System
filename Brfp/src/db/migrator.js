// Database migrations with Umzug (the engine sequelize-cli uses). Migration files live in
// Brfp/migrations/, run in file-name order, and are recorded in the SequelizeMeta table.
// Each file exports up/down functions receiving { context: { queryInterface, sequelize, Sequelize } }.
const path = require('path');
const { Sequelize } = require('sequelize');
const { Umzug, SequelizeStorage } = require('umzug');
const logger = require('../utils/logger').child({ module: 'migrations' });

const MIGRATIONS_DIR = path.join(__dirname, '../../migrations');

// `db` defaults to the app's connection; tests pass their own to migrate other databases.
function createMigrator(db = require('../config/db').sequelize) {
  return new Umzug({
    migrations: {
      // Forward slashes: the glob library does not accept Windows separators.
      glob: ['*.js', { cwd: MIGRATIONS_DIR.replace(/\\/g, '/') }],
    },
    context: { queryInterface: db.getQueryInterface(), sequelize: db, Sequelize },
    storage: new SequelizeStorage({ sequelize: db }),
    logger: {
      info: (event) => logger.info(event, 'migration'),
      warn: (event) => logger.warn(event, 'migration'),
      error: (event) => logger.error(event, 'migration'),
      debug: (event) => logger.debug(event, 'migration'),
    },
  });
}

module.exports = { createMigrator, MIGRATIONS_DIR };
