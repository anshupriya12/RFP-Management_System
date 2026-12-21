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
      type: DataTypes.TEXT,
      allowNull: true,
    },

    // The email's Message-ID (normalised), or "sha256:<hash of the raw email>" when it has none.
    // UNIQUE: the same email is never stored twice. Rows from before P0.8 hold "legacy:<id>".
    message_id: {
      type: DataTypes.TEXT,
      allowNull: false,
      unique: 'email_replies_message_id_key',
    },

    body: {
      type: DataTypes.TEXT('long'),
      allowNull: false,
    },

    procurement_request_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    // The invitation this reply answers (P1.1); null for senders the RFP was not sent to.
    invitation_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'rfp_invitations', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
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

    // pending → processing → completed | failed, or not scored: sender_mismatch (the sender is
    // not the vendor the RFP was sent to) or unmatched (no RFP found).
    ai_status: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'pending',
    },

    // How the email was tied to an invitation (P1.5): matched, unmatched (it looks like an RFP
    // reply but matches none) or sender_mismatch (it matches, but the sender is not the vendor).
    match_status: {
      type: DataTypes.ENUM('matched', 'unmatched', 'sender_mismatch'),
      allowNull: false,
      defaultValue: 'matched',
    },

    // The original email in file storage (services/storage.js); null for replies before P1.5.
    raw_storage_key: {
      type: DataTypes.TEXT,
      allowNull: true,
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
    indexes: [
      { name: 'email_replies_procurement_request_id', fields: ['procurement_request_id'] },
      { name: 'email_replies_invitation_id', fields: ['invitation_id'] },
    ],
  }
);

module.exports = EmailReply;
