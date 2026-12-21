const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One requirement of an RFP, e.g. "RAM >= 16 GB" (filled by P1.3, assessed in P1.7–P1.9).
const RfpRequirement = sequelize.define(
  'RfpRequirement',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    rfp_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'procurement_requests', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    position: { type: DataTypes.INTEGER, allowNull: false },
    category: {
      type: DataTypes.ENUM('technical', 'commercial', 'delivery', 'warranty', 'payment'),
      allowNull: false,
    },
    description: { type: DataTypes.TEXT, allowNull: false },
    is_mandatory: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    metric_key: { type: DataTypes.STRING, allowNull: true }, // e.g. "ram_gb"
    comparator: { type: DataTypes.ENUM('>=', '<=', '=', 'includes'), allowNull: true },
    target_value: { type: DataTypes.JSONB, allowNull: true },
    unit: { type: DataTypes.STRING, allowNull: true },
    source: { type: DataTypes.ENUM('ai', 'user'), allowNull: false },
  },
  {
    tableName: 'rfp_requirements',
    timestamps: true,
    indexes: [{ name: 'rfp_requirements_rfp_id', fields: ['rfp_id'] }],
  }
);

module.exports = RfpRequirement;
