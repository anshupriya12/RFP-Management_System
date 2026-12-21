// Shared startup and shutdown for the three processes (api.js, worker.js, mailIngest.js).
//
// Startup:  connect to the database → refuse to run with pending migrations → start the role.
// Shutdown: on SIGTERM (Docker, CI) or SIGINT (Ctrl+C), close what the role opened, in order,
//           then the database, and exit 0. If that takes longer than the timeout, exit 1 and
//           log what was still open, so a stuck connection can never keep a process alive.
const { sequelize } = require('../config/db');
const { createMigrator } = require('../db/migrator');
const baseLogger = require('../utils/logger');

// Associations between models, needed by every role.
require('../models/index');

const SHUTDOWN_TIMEOUT_MS = 10_000;

// `start(logger)` starts the role and returns what to close on shutdown, in order:
// [{ name, close: () => Promise }]. `exit` and `signals` are replaceable for tests.
function runProcess({
  name,
  start,
  shutdownTimeoutMs = SHUTDOWN_TIMEOUT_MS,
  exit = (code) => process.exit(code),
  signals = process,
}) {
  const logger = baseLogger.child({ process: name });
  let resources = [];
  let stopping = null;

  function shutdown(reason) {
    if (stopping) return stopping; // a second Ctrl+C does not start a second shutdown
    stopping = (async () => {
      logger.info({ reason }, 'Shutting down');
      const pending = [...resources, { name: 'database', close: () => sequelize.close() }];

      const timer = setTimeout(() => {
        logger.error({ stillOpen: pending.map((r) => r.name) }, 'Shutdown timed out');
        exit(1);
      }, shutdownTimeoutMs);
      timer.unref();

      let failed = false;
      while (pending.length) {
        const resource = pending[0];
        try {
          await resource.close();
        } catch (err) {
          failed = true;
          logger.error({ err, resource: resource.name }, 'Could not close resource');
        }
        pending.shift();
      }

      clearTimeout(timer);
      logger.info('Stopped');
      exit(failed ? 1 : 0);
    })();
    return stopping;
  }

  signals.once('SIGTERM', () => shutdown('SIGTERM'));
  signals.once('SIGINT', () => shutdown('SIGINT'));

  const ready = (async () => {
    try {
      await sequelize.authenticate();

      // The schema is managed by migrations (Brfp/migrations), never changed at startup.
      const pendingMigrations = await createMigrator(sequelize).pending();
      if (pendingMigrations.length) {
        logger.fatal(
          { pending: pendingMigrations.map((m) => m.name) },
          `Database has ${pendingMigrations.length} pending migration(s): run "npm run db:migrate"`
        );
        exit(1);
        return false;
      }

      resources = await start(logger);
      logger.info('Ready');
      return true;
    } catch (err) {
      logger.fatal({ err }, 'Startup failed');
      exit(1);
      return false;
    }
  })();

  return { ready, shutdown };
}

module.exports = { runProcess, SHUTDOWN_TIMEOUT_MS };
