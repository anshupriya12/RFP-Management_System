// P1.6 text extraction: each stored document is read into pages of text with a locator
// ("page 4", "Prices!A1:F200"), and the document records how that went.
//
// Documents stored before this migration start with text_status null; the worker queues them
// when it starts (workers/documentProcess.js), like any document still waiting.
async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes } = Sequelize;
  await sequelize.transaction(async (transaction) => {
    const addColumn = (column, spec) =>
      queryInterface.addColumn('documents', column, spec, { transaction });
    await addColumn('text_status', {
      type: DataTypes.ENUM('pending', 'ok', 'low_text', 'failed'),
      allowNull: true,
    });
    await addColumn('text_error', { type: DataTypes.STRING, allowNull: true });
    await addColumn('page_count', { type: DataTypes.INTEGER, allowNull: true });

    await queryInterface.createTable(
      'document_pages',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        document_id: {
          type: DataTypes.INTEGER,
          allowNull: false,
          references: { model: 'documents', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        position: { type: DataTypes.INTEGER, allowNull: false },
        locator: { type: DataTypes.STRING, allowNull: false },
        content: { type: DataTypes.TEXT, allowNull: false },
        char_count: { type: DataTypes.INTEGER, allowNull: false },
        low_text: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
      },
      { transaction }
    );
    await queryInterface.addIndex('document_pages', ['document_id', 'position'], {
      unique: true,
      name: 'document_pages_document_id_position',
      transaction,
    });
  });
}

// Refused while extracted text exists: it would have to be extracted again.
async function down({ context: { queryInterface, sequelize, Sequelize } }) {
  const [{ n }] = await sequelize.query('SELECT count(*)::int AS n FROM document_pages', {
    type: Sequelize.QueryTypes.SELECT,
  });
  if (n > 0) throw new Error(`Refusing to undo 0009: document_pages has ${n} row(s).`);

  await sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('document_pages', { transaction });
    for (const column of ['page_count', 'text_error', 'text_status']) {
      await queryInterface.removeColumn('documents', column, { transaction });
    }
    await sequelize.query('DROP TYPE IF EXISTS "enum_documents_text_status"', { transaction });
  });
}

module.exports = { up, down };
