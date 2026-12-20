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
      type: DataTypes.DECIMAL(3, 2),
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
  }
);

module.exports = EmailReply;
