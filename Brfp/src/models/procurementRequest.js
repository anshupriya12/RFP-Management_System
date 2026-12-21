const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const STATUSES = ['draft', 'approved', 'sent', 'closed', 'awarded', 'cancelled'];

const userRef = () => ({
  type: DataTypes.INTEGER,
  allowNull: true,
  references: { model: 'users', key: 'id' },
  onDelete: 'SET NULL',
  onUpdate: 'CASCADE',
});

const ProcurementRequest = sequelize.define(
  'ProcurementRequest',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    // "RFP-2026-0012": creation year and id (see services/rfpService.js).
    reference: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: 'procurement_requests_reference_key',
    },
    title: {
      type: DataTypes.STRING(200),
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM(...STATUSES),
      allowNull: false,
      defaultValue: 'draft',
    },
    // The AI draft (P1.3 job): pending → processing → ready | failed.
    ai_draft_status: {
      type: DataTypes.ENUM('pending', 'processing', 'ready', 'failed'),
      allowNull: false,
      defaultValue: 'ready',
    },
    user_prompt: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    template_fields: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    // The RFP's narrative content (was ai_response before P1.1). Since P1.3 a list of
    // { key, title, content, source }; older RFPs hold an object (see services/rfpContent.js).
    sections: {
      type: DataTypes.JSONB,
      allowNull: false,
    },
    // Information the buyer still has to provide (filled by P1.3).
    open_questions: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    currency: {
      type: DataTypes.CHAR(3),
      allowNull: true,
    },
    budget_amount: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: true,
    },
    submission_deadline: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    // A fresh object for each column: Sequelize writes into attribute definitions.
    created_by: userRef(),
    approved_by: userRef(),
    approved_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    // Still the source for mail matching; replaced by rfp_invitations in P1.5.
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

ProcurementRequest.STATUSES = STATUSES;

module.exports = ProcurementRequest;
