const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// A weighted evaluation criterion of an RFP (price, delivery, ...). The database keeps each
// weight within 0–100 (CHECK constraint in migration 0005); the sum of 100 is checked in code.
const EvaluationCriterion = sequelize.define(
  'EvaluationCriterion',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    rfp_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'procurement_requests', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    key: { type: DataTypes.STRING, allowNull: false },
    weight: { type: DataTypes.DECIMAL(5, 2), allowNull: false, validate: { min: 0, max: 100 } },
    method: { type: DataTypes.STRING, allowNull: false },
    params: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  {
    tableName: 'evaluation_criteria',
    timestamps: true,
    indexes: [{ name: 'evaluation_criteria_rfp_id_key', unique: true, fields: ['rfp_id', 'key'] }],
  }
);

module.exports = EvaluationCriterion;
