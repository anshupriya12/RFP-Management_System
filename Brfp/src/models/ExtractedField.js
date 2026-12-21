const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One value found in a proposal by an extraction run (P1.7), with its evidence: the document,
// the locator inside it ("page 4", "Prices!A1:C200") and the vendor's words. `verification` is
// computed by code (services/extraction/verify.js), never by the model:
// verified | quote_not_found | inconsistent | missing; conflicting is reserved for a later
// prompt; human_verified / human_edited are set in review (P1.8, services/extraction/review.js).
// After a review, value / unit / verification are the reviewed result; ai_value / ai_unit /
// ai_verification keep what the AI and code produced (null until a person changes the field).
// field_key: a commercial or terms field (total_price, delivery_days…), line_item (item_index
// is its row), or requirement (requirement_id says which; item_index is its position).
const ExtractedField = sequelize.define(
  'ExtractedField',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    extraction_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'proposal_extractions', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    proposal_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'proposals', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    field_key: { type: DataTypes.STRING, allowNull: false },
    item_index: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    requirement_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'rfp_requirements', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    value: { type: DataTypes.JSONB, allowNull: true },
    unit: { type: DataTypes.STRING, allowNull: true },
    evidence_document_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'documents', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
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
    ai_value: { type: DataTypes.JSONB, allowNull: true },
    ai_unit: { type: DataTypes.STRING, allowNull: true },
    ai_verification: {
      type: DataTypes.ENUM('verified', 'quote_not_found', 'inconsistent', 'conflicting', 'missing'),
      allowNull: true,
    },
    reviewed_by_user_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
    review_note: { type: DataTypes.STRING(500), allowNull: true },
  },
  {
    tableName: 'extracted_fields',
    timestamps: true,
    indexes: [
      {
        name: 'extracted_fields_extraction_id_field_key_item_index',
        unique: true,
        fields: ['extraction_id', 'field_key', 'item_index'],
      },
      { name: 'extracted_fields_proposal_id', fields: ['proposal_id'] },
    ],
  }
);

module.exports = ExtractedField;
