const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// Who did what to which record. Append-only: a trigger (migration 0005) rejects UPDATE and
// DELETE, so rows are only ever created and read.
const AuditLog = sequelize.define(
  'AuditLog',
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    // Null for actions by the system (workers, mail ingestion).
    actor_user_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    },
    action: { type: DataTypes.STRING, allowNull: false }, // e.g. "rfp.approve"
    entity_type: { type: DataTypes.STRING, allowNull: false },
    entity_id: { type: DataTypes.INTEGER, allowNull: true },
    before: { type: DataTypes.JSONB, allowNull: true },
    after: { type: DataTypes.JSONB, allowNull: true },
    reason: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: 'audit_logs',
    timestamps: true,
    updatedAt: false,
    indexes: [{ name: 'audit_logs_entity_type_entity_id', fields: ['entity_type', 'entity_id'] }],
  }
);

module.exports = AuditLog;
