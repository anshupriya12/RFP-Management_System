// P1.8 human review: a person confirms or corrects each extracted value. `value`, `unit` and
// `verification` then hold the reviewed result (what evaluation reads); the AI's original is
// kept in ai_value / ai_unit / ai_verification, written the first time a person changes the
// field. Who and when: reviewed_by_user_id, reviewed_at, review_note. Every change is also in
// audit_logs.
const CODE_STATUSES = ['verified', 'quote_not_found', 'inconsistent', 'conflicting', 'missing'];

async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes } = Sequelize;
  const columns = {
    ai_value: { type: DataTypes.JSONB, allowNull: true },
    ai_unit: { type: DataTypes.STRING, allowNull: true },
    ai_verification: { type: DataTypes.ENUM(...CODE_STATUSES), allowNull: true },
    reviewed_by_user_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
    review_note: { type: DataTypes.STRING(500), allowNull: true },
  };
  await sequelize.transaction(async (transaction) => {
    for (const [name, spec] of Object.entries(columns))
      await queryInterface.addColumn('extracted_fields', name, spec, { transaction });
  });
}

// Refused once a person has reviewed a field: undoing would lose their work and the AI's
// original values.
async function down({ context: { queryInterface, sequelize } }) {
  const [[{ n }]] = await sequelize.query(
    'SELECT count(*)::int AS n FROM extracted_fields WHERE reviewed_at IS NOT NULL'
  );
  if (n > 0) throw new Error(`Refusing to undo 0011: ${n} extracted field(s) have been reviewed.`);
  await sequelize.transaction(async (transaction) => {
    for (const name of [
      'review_note',
      'reviewed_at',
      'reviewed_by_user_id',
      'ai_verification',
      'ai_unit',
      'ai_value',
    ])
      await queryInterface.removeColumn('extracted_fields', name, { transaction });
    await sequelize.query('DROP TYPE IF EXISTS "enum_extracted_fields_ai_verification"', {
      transaction,
    });
  });
}

module.exports = { up, down };
