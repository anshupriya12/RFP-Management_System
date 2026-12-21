// P1.4: invitations are sent by a background job. 'sending' marks the moment between handing the
// email to the SMTP server and recording the result, so a job that stopped there is never
// sent twice (workers/sendInvitation.js).
async function up({ context: { sequelize } }) {
  // ADD VALUE cannot be undone inside the same transaction, and needs none: it changes no rows.
  await sequelize.query(`ALTER TYPE "enum_rfp_invitations_status" ADD VALUE IF NOT EXISTS 'sending' AFTER 'queued'`);
}

// PostgreSQL cannot remove an enum value, so the type is rebuilt without it. Refused while an
// invitation is 'sending': that state exists nowhere else.
async function down({ context: { sequelize, Sequelize } }) {
  const [{ n }] = await sequelize.query(
    `SELECT count(*)::int AS n FROM rfp_invitations WHERE status = 'sending'`,
    { type: Sequelize.QueryTypes.SELECT }
  );
  if (n > 0) throw new Error(`Refusing to undo 0007: ${n} invitation(s) are being sent.`);

  await sequelize.transaction(async (transaction) => {
    const q = (sql) => sequelize.query(sql, { transaction });
    await q(`ALTER TABLE rfp_invitations ALTER COLUMN status DROP DEFAULT`);
    await q(`ALTER TYPE "enum_rfp_invitations_status" RENAME TO "enum_rfp_invitations_status_old"`);
    await q(`CREATE TYPE "enum_rfp_invitations_status" AS ENUM ('queued', 'sent', 'failed', 'responded')`);
    await q(
      `ALTER TABLE rfp_invitations ALTER COLUMN status TYPE "enum_rfp_invitations_status" USING status::text::"enum_rfp_invitations_status"`
    );
    await q(`ALTER TABLE rfp_invitations ALTER COLUMN status SET DEFAULT 'queued'`);
    await q(`DROP TYPE "enum_rfp_invitations_status_old"`);
  });
}

module.exports = { up, down };
