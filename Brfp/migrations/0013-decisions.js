// P1.10: what a person decided about an RFP and why. One decision per RFP, never changed.
// Foreign keys are RESTRICT: a decision and what it was based on cannot be deleted away.
async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes } = Sequelize;
  const fk = (model, allowNull = false) => ({
    type: DataTypes.INTEGER,
    allowNull,
    references: { model, key: 'id' },
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  });

  await sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'decisions',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        rfp_id: fk('procurement_requests'),
        evaluation_id: fk('evaluations', true),
        recommended_proposal_id: fk('proposals', true),
        selected_proposal_id: fk('proposals', true),
        outcome: { type: DataTypes.ENUM('award', 'reject_all', 'rebid'), allowNull: false },
        is_override: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        reason: { type: DataTypes.TEXT, allowNull: true },
        decided_by: fk('users'),
        createdAt: { type: DataTypes.DATE, allowNull: false },
      },
      { transaction }
    );
    await queryInterface.addIndex('decisions', ['rfp_id'], {
      name: 'decisions_rfp_id',
      unique: true,
      transaction,
    });
    // An award names its proposal and evaluation; the other outcomes select nobody.
    await sequelize.query(
      `ALTER TABLE decisions ADD CONSTRAINT decisions_award_has_proposal CHECK (
         (outcome = 'award' AND selected_proposal_id IS NOT NULL AND evaluation_id IS NOT NULL)
         OR (outcome <> 'award' AND selected_proposal_id IS NULL AND NOT is_override))`,
      { transaction }
    );
    // Overriding, rejecting all and rebidding need a reason of at least 20 characters.
    await sequelize.query(
      `ALTER TABLE decisions ADD CONSTRAINT decisions_reason_given CHECK (
         (outcome = 'award' AND NOT is_override)
         OR (reason IS NOT NULL AND char_length(btrim(reason)) >= 20))`,
      { transaction }
    );
  });
}

// Refused while any decision exists: it is the record of why a vendor was chosen.
async function down({ context: { queryInterface, sequelize } }) {
  const [[{ n }]] = await sequelize.query('SELECT count(*)::int AS n FROM decisions');
  if (n > 0) throw new Error(`Refusing to undo 0013: decisions has ${n} row(s).`);
  await sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('decisions', { transaction });
    await sequelize.query('DROP TYPE IF EXISTS "enum_decisions_outcome"', { transaction });
  });
}

module.exports = { up, down };
