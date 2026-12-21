const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One page of text read from a document (P1.6): a PDF page, a DOCX section, up to 200 rows of a
// sheet, or the email body. `locator` says where it is, for citations ("page 4",
// "Prices!A1:F200"). `low_text` marks a page with almost no text (scanned), for OCR later.
const DocumentPage = sequelize.define(
  'DocumentPage',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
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
  },
  {
    tableName: 'document_pages',
    timestamps: true,
    indexes: [
      {
        name: 'document_pages_document_id_position',
        unique: true,
        fields: ['document_id', 'position'],
      },
    ],
  }
);

module.exports = DocumentPage;
