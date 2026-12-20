const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const ProcurementRequest = sequelize.define(
  'ProcurementRequest',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    user_prompt: {
      type: DataTypes.TEXT,
      allowNull: false,
    },

    template_fields: {
      type: DataTypes.JSON,
      allowNull: false,
    },

    ai_response: {
      type: DataTypes.JSON,
      allowNull: false,
    },

    sent_vendors: {
      type: DataTypes.JSON,
      allowNull: true,
      defaultValue: [],
    },

    email_message_id: {
      type: DataTypes.JSON,
      allowNull: true,
      defaultValue: [],
    },
  },
  {
    tableName: 'procurement_requests',
    timestamps: true,
  }
);

module.exports = ProcurementRequest;
