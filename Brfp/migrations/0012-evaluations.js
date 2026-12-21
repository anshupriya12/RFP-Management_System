// P1.9 deterministic evaluation: each run of the engine (src/evaluation/engine.js) is stored
// with a snapshot of what it used, so an evaluation can always be explained later, even after
// a weight, a requirement or a reviewed value changed. Runs are kept; the latest is current.
async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes } = Sequelize;
  const timestamps = {
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
  };
  const fk = (model, onDelete, allowNull = false) => ({
    type: DataTypes.INTEGER,
    allowNull,
    references: { model, key: 'id' },
    onDelete,
    onUpdate: 'CASCADE',
  });
  const id = { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false };

  await sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'evaluations',
      {
        id,
        rfp_id: fk('procurement_requests', 'CASCADE'),
        engine_version: { type: DataTypes.STRING, allowNull: false },
        config: { type: DataTypes.JSONB, allowNull: false },
        inputs_hash: { type: DataTypes.STRING(64), allowNull: false },
        recommended_proposal_id: fk('proposals', 'SET NULL', true),
        created_by: fk('users', 'SET NULL', true),
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('evaluations', ['rfp_id'], {
      name: 'evaluations_rfp_id',
      transaction,
    });
    await queryInterface.createTable(
      'evaluation_results',
      {
        id,
        evaluation_id: fk('evaluations', 'CASCADE'),
        proposal_id: fk('proposals', 'CASCADE'),
        status: {
          type: DataTypes.ENUM('ranked', 'disqualified', 'excluded'),
          allowNull: false,
        },
        rank: { type: DataTypes.INTEGER, allowNull: true },
        total: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
        reasons: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        requirements: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        inputs: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('evaluation_results', ['evaluation_id', 'proposal_id'], {
      name: 'evaluation_results_evaluation_id_proposal_id',
      unique: true,
      transaction,
    });
    await queryInterface.createTable(
      'evaluation_scores',
      {
        id,
        result_id: fk('evaluation_results', 'CASCADE'),
        criterion_key: { type: DataTypes.STRING, allowNull: false },
        weight: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
        score: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
        weighted: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
        explanation: { type: DataTypes.TEXT, allowNull: false },
        flags: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('evaluation_scores', ['result_id', 'criterion_key'], {
      name: 'evaluation_scores_result_id_criterion_key',
      unique: true,
      transaction,
    });
  });
}

// Refused while any evaluation exists: they are the record of how proposals were compared.
async function down({ context: { queryInterface, sequelize } }) {
  const [[{ n }]] = await sequelize.query('SELECT count(*)::int AS n FROM evaluations');
  if (n > 0) throw new Error(`Refusing to undo 0012: evaluations has ${n} row(s).`);
  await sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('evaluation_scores', { transaction });
    await queryInterface.dropTable('evaluation_results', { transaction });
    await queryInterface.dropTable('evaluations', { transaction });
    await sequelize.query('DROP TYPE IF EXISTS "enum_evaluation_results_status"', { transaction });
  });
}

module.exports = { up, down };
