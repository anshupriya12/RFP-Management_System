// Baseline: the schema that `sequelize.sync()` created before migrations existed (P0.6).
// - Empty database: creates the five tables.
// - Database created earlier by sync(): all five tables exist, so it is adopted unchanged.
// - Only some tables exist: stops, because the state is unknown and guessing could lose data.

const { QueryTypes } = require('sequelize');

const TABLES = ['ProcurementTemplates', 'conversations', 'email_replies', 'procurement_requests', 'vendors'];

async function existingTables(sequelize, transaction) {
  // Aliased: Sequelize reshapes results of queries that look like its own "show tables" query.
  const rows = await sequelize.query(
    `SELECT table_name::text AS name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN (:tables)`,
    { replacements: { tables: TABLES }, type: QueryTypes.SELECT, transaction }
  );
  return rows.map((r) => r.name);
}

async function up({ context: { sequelize } }) {
  await sequelize.transaction(async (transaction) => {
    const existing = await existingTables(sequelize, transaction);

    if (existing.length === TABLES.length) return; // adopted as-is
    if (existing.length > 0) {
      throw new Error(
        `Baseline migration found only some tables (${existing.join(', ')}). ` +
          'Restore the missing tables or start from an empty database.'
      );
    }

    const run = (sql) => sequelize.query(sql, { transaction });

    await run(`
      CREATE TABLE "ProcurementTemplates" (
        id SERIAL PRIMARY KEY,
        fields JSONB,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`);

    await run(`
      CREATE TABLE conversations (
        conversation_id UUID NOT NULL UNIQUE,
        id SERIAL PRIMARY KEY,
        step INTEGER NOT NULL,
        expires_at TIMESTAMP WITH TIME ZONE,
        vendor_name VARCHAR(255),
        vendor_email VARCHAR(255),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`);

    await run(`
      CREATE TABLE procurement_requests (
        id SERIAL PRIMARY KEY,
        user_prompt TEXT NOT NULL,
        template_fields JSON NOT NULL,
        ai_response JSON NOT NULL,
        sent_vendors JSON DEFAULT '[]'::json,
        email_message_id JSON DEFAULT '[]'::json,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`);

    await run(`
      CREATE TABLE email_replies (
        id SERIAL PRIMARY KEY,
        vendor_email VARCHAR(255) NOT NULL,
        subject VARCHAR(255),
        body TEXT NOT NULL,
        procurement_request_id INTEGER
          REFERENCES procurement_requests (id) ON UPDATE CASCADE ON DELETE SET NULL,
        ai_score NUMERIC(4, 2),
        ai_reason TEXT,
        ai_status VARCHAR(255) NOT NULL DEFAULT 'pending',
        received_at TIMESTAMP WITH TIME ZONE NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`);

    await run(`
      CREATE TABLE vendors (
        id SERIAL PRIMARY KEY,
        vendor_name VARCHAR(255) NOT NULL,
        vendor_email VARCHAR(255) NOT NULL UNIQUE,
        description TEXT NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`);
  });
}

// Undoing the baseline drops every table, so it is refused while any of them holds data.
async function down({ context: { sequelize } }) {
  await sequelize.transaction(async (transaction) => {
    const existing = await existingTables(sequelize, transaction);

    for (const table of existing) {
      const [{ count }] = await sequelize.query(`SELECT count(*)::int AS count FROM "${table}"`, {
        type: QueryTypes.SELECT,
        transaction,
      });
      if (count > 0) {
        throw new Error(`Refusing to undo the baseline: table "${table}" has ${count} row(s).`);
      }
    }

    // email_replies first: it references procurement_requests.
    for (const table of ['email_replies', 'procurement_requests', 'vendors', 'conversations', 'ProcurementTemplates']) {
      await sequelize.query(`DROP TABLE IF EXISTS "${table}"`, { transaction });
    }
  });
}

module.exports = { up, down };
