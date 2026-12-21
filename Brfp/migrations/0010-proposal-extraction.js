// P1.7 structured extraction: one row per extraction run of a proposal, and the fields it
// found, each with its evidence (document, locator, quote) and a verification status set by
// code (services/extraction/verify.js). Runs are kept: a revised quote adds a run, and the
// latest successful run is the current one.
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

  await sequelize.transaction(async (transaction) => {
    await queryInterface.createTable(
      'proposal_extractions',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        proposal_id: fk('proposals', 'CASCADE'),
        status: { type: DataTypes.ENUM('succeeded', 'failed'), allowNull: false },
        error_code: { type: DataTypes.STRING, allowNull: true },
        prompt_id: { type: DataTypes.STRING, allowNull: false },
        prompt_version: { type: DataTypes.STRING, allowNull: false },
        model: { type: DataTypes.STRING, allowNull: false },
        input_hash: { type: DataTypes.STRING(64), allowNull: false },
        page_count: { type: DataTypes.INTEGER, allowNull: false },
        input_chars: { type: DataTypes.INTEGER, allowNull: false },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('proposal_extractions', ['proposal_id', 'input_hash'], {
      name: 'proposal_extractions_proposal_id_input_hash',
      transaction,
    });

    await queryInterface.createTable(
      'extracted_fields',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        extraction_id: fk('proposal_extractions', 'CASCADE'),
        proposal_id: fk('proposals', 'CASCADE'),
        field_key: { type: DataTypes.STRING, allowNull: false },
        item_index: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        requirement_id: fk('rfp_requirements', 'SET NULL', true),
        value: { type: DataTypes.JSONB, allowNull: true },
        unit: { type: DataTypes.STRING, allowNull: true },
        evidence_document_id: fk('documents', 'SET NULL', true),
        evidence_locator: { type: DataTypes.STRING, allowNull: true },
        evidence_quote: { type: DataTypes.TEXT, allowNull: true },
        verification: {
          type: DataTypes.ENUM(
            'verified',
            'quote_not_found',
            'inconsistent',
            'conflicting',
            'missing',
            'human_verified',
            'human_edited'
          ),
          allowNull: false,
        },
        verification_note: { type: DataTypes.STRING, allowNull: true },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex(
      'extracted_fields',
      ['extraction_id', 'field_key', 'item_index'],
      {
        unique: true,
        name: 'extracted_fields_extraction_id_field_key_item_index',
        transaction,
      }
    );
    await queryInterface.addIndex('extracted_fields', ['proposal_id'], {
      name: 'extracted_fields_proposal_id',
      transaction,
    });
  });
}

// Refused while any extraction exists: its AI calls cost money and its fields may be reviewed.
async function down({ context: { queryInterface, sequelize, Sequelize } }) {
  const [{ n }] = await sequelize.query('SELECT count(*)::int AS n FROM proposal_extractions', {
    type: Sequelize.QueryTypes.SELECT,
  });
  if (n > 0) throw new Error(`Refusing to undo 0010: proposal_extractions has ${n} row(s).`);

  await sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('extracted_fields', { transaction });
    await queryInterface.dropTable('proposal_extractions', { transaction });
    for (const type of ['enum_extracted_fields_verification', 'enum_proposal_extractions_status']) {
      await sequelize.query(`DROP TYPE IF EXISTS "${type}"`, { transaction });
    }
  });
}

module.exports = { up, down };
