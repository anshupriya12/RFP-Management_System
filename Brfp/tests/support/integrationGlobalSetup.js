// Runs once before the integration suite: creates the test database if needed, resets it,
// and builds the schema with the real migrations, so every run also tests the migrations.
const { Client } = require('pg');
const { Sequelize } = require('sequelize');
const cfg = require('./testDbConfig');

async function connectAdmin() {
  const client = new Client({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.adminDatabase,
  });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `Cannot reach PostgreSQL at ${cfg.host}:${cfg.port} (${err.code || err.message}). ` +
        'Start it with `docker compose up -d` from the repository root.'
    );
  }
  return client;
}

module.exports = async () => {
  // Files stored by the previous run.
  require('fs').rmSync(require('./testStorage').TEST_STORAGE_DIR, { recursive: true, force: true });

  const admin = await connectAdmin();
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [cfg.TEST_DB_NAME]);
    if (rowCount === 0) {
      // Identifier is validated in testDbConfig (must end in _test); quote it anyway.
      await admin.query(`CREATE DATABASE "${cfg.TEST_DB_NAME.replace(/"/g, '""')}"`);
    }
  } finally {
    await admin.end();
  }

  const db = new Sequelize(cfg.TEST_DB_NAME, cfg.user, cfg.password, {
    host: cfg.host,
    port: cfg.port,
    dialect: 'postgres',
    logging: false,
  });
  try {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
    const { createMigrator } = require('../../src/db/migrator');
    await createMigrator(db).up();
  } finally {
    await db.close();
  }
};
