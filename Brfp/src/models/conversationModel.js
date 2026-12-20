const { DataTypes, UUID } = require('sequelize');
const { sequelize } = require('../config/db');

const Conversation = sequelize.define(
  'Conversation',
  {
    conversation_id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      allowNull: false,
      unique: true,
    },
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },

    step: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    expires_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    vendor_name: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    vendor_email: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isEmail: { msg: 'Invalid email format' },
      },
    },
  },
  {
    tableName: 'conversations',
    timestamps: true,
  }
);

module.exports = Conversation;
