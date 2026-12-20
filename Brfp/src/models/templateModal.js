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
