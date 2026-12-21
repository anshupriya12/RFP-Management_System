const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One LLM call: written by the AI gateway (P1.2). Never stores prompt or output text.
const AiCall = sequelize.define(
  'AiCall',
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    purpose: { type: DataTypes.STRING, allowNull: false },
    prompt_id: { type: DataTypes.STRING, allowNull: false },
    prompt_version: { type: DataTypes.STRING, allowNull: false },
    model: { type: DataTypes.STRING, allowNull: false },
    status: { type: DataTypes.ENUM('ok', 'error', 'invalid_output', 'timeout'), allowNull: false },
    error_code: { type: DataTypes.STRING, allowNull: true },
    input_tokens: { type: DataTypes.INTEGER, allowNull: true },
    output_tokens: { type: DataTypes.INTEGER, allowNull: true },
    latency_ms: { type: DataTypes.INTEGER, allowNull: false },
    // The record the call was for, e.g. ('procurement_request', 7).
    entity_type: { type: DataTypes.STRING, allowNull: true },
    entity_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: 'ai_calls',
    timestamps: true,
    updatedAt: false,
    indexes: [{ name: 'ai_calls_entity_type_entity_id', fields: ['entity_type', 'entity_id'] }],
  }
);

module.exports = AiCall;
