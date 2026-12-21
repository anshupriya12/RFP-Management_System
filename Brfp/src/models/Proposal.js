const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One vendor's proposal for one RFP (P1.5). Every reply from that vendor to that RFP adds its
// documents here, so a revised quote does not create a second proposal.
// received → processing → needs_review → verified, or failed (P1.6 onwards).
const Proposal = sequelize.define(
  'Proposal',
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
    invitation_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'rfp_invitations', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    status: {
      type: DataTypes.ENUM('received', 'processing', 'needs_review', 'verified', 'failed'),
      allowNull: false,
      defaultValue: 'received',
    },
    reviewed_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    reviewed_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'proposals',
    timestamps: true,
    indexes: [{ name: 'proposals_rfp_id_vendor_id', unique: true, fields: ['rfp_id', 'vendor_id'] }],
  }
);

module.exports = Proposal;
