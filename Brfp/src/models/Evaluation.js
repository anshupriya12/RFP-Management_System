const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One run of the evaluation engine for an RFP (P1.9). `config` is the snapshot it used
// (weights, parameters, requirements, what the formulas compared against); `inputs_hash`
// tells whether today's inputs still match it. Runs are kept; the latest is current.
const Evaluation = sequelize.define(
  'Evaluation',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    rfp_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'procurement_requests', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    engine_version: { type: DataTypes.STRING, allowNull: false },
    config: { type: DataTypes.JSONB, allowNull: false },
    inputs_hash: { type: DataTypes.STRING(64), allowNull: false },
    recommended_proposal_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'proposals', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    created_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
  },
  {
    tableName: 'evaluations',
    timestamps: true,
    indexes: [{ name: 'evaluations_rfp_id', fields: ['rfp_id'] }],
  }
);

module.exports = Evaluation;
