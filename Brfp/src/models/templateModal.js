// The 13-checkbox RFP template (before P1.3). No longer used by the app; the table and its data
// are kept (data is dropped only after confirmation).
const { sequelize } = require('../config/db');
const { DataTypes } = require('sequelize');

const Template = sequelize.define('ProcurementTemplate', {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  fields: {
    type: DataTypes.JSONB,
    allowNull: true,
  },
});

module.exports = Template;
