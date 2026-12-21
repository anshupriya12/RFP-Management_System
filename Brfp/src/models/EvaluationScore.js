const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One criterion's score for one proposal in one evaluation (P1.9): 0–100, its weight, the
// weighted points, the explanation of the calculation and anything flagged for a person.
const EvaluationScore = sequelize.define(
  'EvaluationScore',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    result_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'evaluation_results', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    criterion_key: { type: DataTypes.STRING, allowNull: false },
    weight: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
    score: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
    weighted: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
    explanation: { type: DataTypes.TEXT, allowNull: false },
    flags: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  {
    tableName: 'evaluation_scores',
    timestamps: true,
    indexes: [
      {
        name: 'evaluation_scores_result_id_criterion_key',
        unique: true,
        fields: ['result_id', 'criterion_key'],
      },
    ],
  }
);

module.exports = EvaluationScore;
