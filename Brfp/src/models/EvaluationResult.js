const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One proposal in one evaluation (P1.9): ranked (rank, total), disqualified (reasons) or
// excluded (not reviewed yet). `requirements` is the result for each RFP requirement and
// `inputs` the values used, with the id of each extracted field.
const EvaluationResult = sequelize.define(
  'EvaluationResult',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    evaluation_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'evaluations', key: 'id' },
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
    status: { type: DataTypes.ENUM('ranked', 'disqualified', 'excluded'), allowNull: false },
    rank: { type: DataTypes.INTEGER, allowNull: true },
    total: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
    reasons: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    requirements: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    inputs: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  {
    tableName: 'evaluation_results',
    timestamps: true,
    indexes: [
      {
        name: 'evaluation_results_evaluation_id_proposal_id',
        unique: true,
        fields: ['evaluation_id', 'proposal_id'],
      },
    ],
  }
);

module.exports = EvaluationResult;
