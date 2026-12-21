const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const EmailReply = sequelize.define(
  'EmailReply',
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },

    vendor_email: {
      type: DataTypes.STRING,
      allowNull: false,
      validate: {
        isEmail: { msg: 'Invalid email format' },
      },
    },

    subject: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    body: {
      type: DataTypes.TEXT('long'),
      allowNull: false,
    },

    procurement_request_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    ai_score: {
      // 4,2 so that a score of 10.00 fits (3,2 stops at 9.99).
      type: DataTypes.DECIMAL(4, 2),
      allowNull: true,
    },

    ai_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    ai_status: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'pending',
    },

    received_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: 'email_replies',
    timestamps: true,
    // Created by migrations/0002; declared here so the models match the migrated schema.
    indexes: [{ name: 'email_replies_procurement_request_id', fields: ['procurement_request_id'] }],
  }
);

module.exports = EmailReply;
