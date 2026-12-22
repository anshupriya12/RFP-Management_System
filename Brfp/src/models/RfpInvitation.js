const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One RFP sent (or to be sent) to one vendor. queued → sent | failed; sent → responded.
const RfpInvitation = sequelize.define(
  'RfpInvitation',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    rfp_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'procurement_requests', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    vendor_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'vendors', key: 'id' },
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    },
    status: {
      type: DataTypes.ENUM('queued', 'sending', 'sent', 'failed', 'responded'),
      allowNull: false,
      defaultValue: 'queued',
    },
    // Message-ID of the email sent; null for invitations from before P1.1.
    outbound_message_id: {
      type: DataTypes.TEXT,
      allowNull: true,
      unique: 'rfp_invitations_outbound_message_id_key',
    },
    // Plus-address token for reply matching (P1.4).
    reply_token: {
      type: DataTypes.STRING,
      allowNull: true,
      unique: 'rfp_invitations_reply_token_key',
    },
    // The address it was sent to: the vendor's address may change later (P1.11).
    sent_to_email: { type: DataTypes.STRING, allowNull: true },
    sent_at: { type: DataTypes.DATE, allowNull: true },
    error_code: { type: DataTypes.STRING, allowNull: true },
  },
  {
    tableName: 'rfp_invitations',
    timestamps: true,
    indexes: [{ name: 'rfp_invitations_rfp_id_vendor_id', unique: true, fields: ['rfp_id', 'vendor_id'] }],
  }
);

module.exports = RfpInvitation;
