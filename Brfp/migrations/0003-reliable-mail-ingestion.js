// P0.8 reliable mail ingestion:
// - email_replies.message_id: the email's Message-ID, UNIQUE, so one email is never stored twice.
//   Existing rows get "legacy:<id>": their real Message-ID was never stored, and hashing their
//   content could collide, because duplicates are exactly what the old code could create.
// - email_replies.subject: VARCHAR(255) → TEXT (a long subject made the save fail).
// - mail_ingest_state: per mailbox, the last processed IMAP UID (and the UIDVALIDITY it belongs to).
const { QueryTypes } = require('sequelize');

async function up({ context: { sequelize } }) {
  await sequelize.transaction(async (transaction) => {
    const run = (sql) => sequelize.query(sql, { transaction });

    await run(`ALTER TABLE email_replies ADD COLUMN message_id TEXT`);
    await run(`UPDATE email_replies SET message_id = 'legacy:' || id`);
    await run(`ALTER TABLE email_replies ALTER COLUMN message_id SET NOT NULL`);
    await run(`ALTER TABLE email_replies ADD CONSTRAINT email_replies_message_id_key UNIQUE (message_id)`);

    await run(`ALTER TABLE email_replies ALTER COLUMN subject TYPE TEXT`);

    await run(`
      CREATE TABLE mail_ingest_state (
        mailbox TEXT PRIMARY KEY,
        uid_validity BIGINT NOT NULL,
        last_uid BIGINT NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL
      )`);
  });
}

// Undo is refused when it would lose information: real Message-IDs, or subjects that no longer
// fit in 255 characters. (Dropping the cursor is safe: ingestion falls back to a date search and
// the unique Message-ID check is gone with it, so this is for development only.)
async function down({ context: { sequelize } }) {
  await sequelize.transaction(async (transaction) => {
    const [{ real, long }] = await sequelize.query(
      `SELECT count(*) FILTER (WHERE message_id NOT LIKE 'legacy:%')::int AS real,
              count(*) FILTER (WHERE length(subject) > 255)::int AS long
       FROM email_replies`,
      { type: QueryTypes.SELECT, transaction }
    );
    if (real > 0 || long > 0) {
      throw new Error(
        `Refusing to undo 0003: ${real} reply(ies) have a real Message-ID and ${long} a subject over 255 characters.`
      );
    }

    const run = (sql) => sequelize.query(sql, { transaction });
    await run(`DROP TABLE mail_ingest_state`);
    await run(`ALTER TABLE email_replies ALTER COLUMN subject TYPE VARCHAR(255)`);
    await run(`ALTER TABLE email_replies DROP COLUMN message_id`);
  });
}

module.exports = { up, down };
