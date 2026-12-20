// Runs once before the integration suite: creates the test database if needed.
const { Client } = require('pg');
const cfg = require('./testDbConfig');

module.exports = async () => {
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

  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      cfg.TEST_DB_NAME,
    ]);
    if (rowCount === 0) {
      // Identifier is validated in testDbConfig (must end in _test); quote it anyway.
      await client.query(`CREATE DATABASE "${cfg.TEST_DB_NAME.replace(/"/g, '""')}"`);
    }
  } finally {
    await client.end();
  }
};
