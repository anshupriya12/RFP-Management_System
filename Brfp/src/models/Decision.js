const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const OUTCOMES = ['award', 'reject_all', 'rebid'];

const fk = (model, allowNull = false) => ({
  type: DataTypes.INTEGER,
  allowNull,
  references: { model, key: 'id' },
  onDelete: 'RESTRICT',
  onUpdate: 'CASCADE',
});

// What a person decided about an RFP and why (P1.10). One per RFP; never updated.
const Decision = sequelize.define(
  'Decision',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    rfp_id: fk('procurement_requests'),
    evaluation_id: fk('evaluations', true), // the evaluation it was based on
    recommended_proposal_id: fk('proposals', true), // what the system recommended then
    selected_proposal_id: fk('proposals', true), // null unless the outcome is 'award'
    outcome: { type: DataTypes.ENUM(...OUTCOMES), allowNull: false },
    is_override: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    reason: { type: DataTypes.TEXT, allowNull: true },
    decided_by: fk('users'),
  },
  {
    tableName: 'decisions',
    timestamps: true,
    updatedAt: false,
    indexes: [{ name: 'decisions_rfp_id', unique: true, fields: ['rfp_id'] }],
  }
);

Decision.OUTCOMES = OUTCOMES;

module.exports = Decision;
