// P1.3: RFP drafting runs as a background job; ai_draft_status shows where it is.
// Existing RFPs were drafted synchronously before this, so they are 'ready'.
async function up({ context: { queryInterface, Sequelize } }) {
  const { DataTypes } = Sequelize;
  await queryInterface.addColumn('procurement_requests', 'ai_draft_status', {
    type: DataTypes.ENUM('pending', 'processing', 'ready', 'failed'),
    allowNull: false,
    defaultValue: 'ready',
  });
}

// Refused while a draft is running or has failed: that state exists nowhere else.
async function down({ context: { queryInterface, sequelize, Sequelize } }) {
  const [{ n }] = await sequelize.query(
    `SELECT count(*)::int AS n FROM procurement_requests WHERE ai_draft_status <> 'ready'`,
    { type: Sequelize.QueryTypes.SELECT }
  );
  if (n > 0) throw new Error(`Refusing to undo 0006: ${n} RFP(s) have a draft that is not ready.`);

  await sequelize.transaction(async (transaction) => {
    await queryInterface.removeColumn('procurement_requests', 'ai_draft_status', { transaction });
    await sequelize.query('DROP TYPE IF EXISTS "enum_procurement_requests_ai_draft_status"', { transaction });
  });
}

module.exports = { up, down };
