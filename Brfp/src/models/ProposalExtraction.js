const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One extraction run of a proposal (P1.7, workers/proposalExtract.js). input_hash identifies
// what the model was given (prompt version, model, requirements, page texts): a run with the
// same hash is never repeated. The latest succeeded run is the proposal's current extraction.
const ProposalExtraction = sequelize.define(
  'ProposalExtraction',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    proposal_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'proposals', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    status: { type: DataTypes.ENUM('succeeded', 'failed'), allowNull: false },
    // input_too_large | no_text | ai_<code> (from AiError) when status is failed.
    error_code: { type: DataTypes.STRING, allowNull: true },
    prompt_id: { type: DataTypes.STRING, allowNull: false },
    prompt_version: { type: DataTypes.STRING, allowNull: false },
    model: { type: DataTypes.STRING, allowNull: false },
    input_hash: { type: DataTypes.STRING(64), allowNull: false },
    page_count: { type: DataTypes.INTEGER, allowNull: false },
    input_chars: { type: DataTypes.INTEGER, allowNull: false },
  },
  {
    tableName: 'proposal_extractions',
    timestamps: true,
    indexes: [
      {
        name: 'proposal_extractions_proposal_id_input_hash',
        fields: ['proposal_id', 'input_hash'],
      },
    ],
  }
);

module.exports = ProposalExtraction;
