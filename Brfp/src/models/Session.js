const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// Login sessions, written by connect-pg-simple (config/session.js) in its own table layout.
// Modelled here so the schema test checks it and users' sessions can be ended (userService).
const Session = sequelize.define(
  'Session',
  {
    sid: {
      type: DataTypes.STRING,
      primaryKey: true,
    },
    sess: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    expire: {
      type: DataTypes.DATE(6),
      allowNull: false,
    },
  },
  {
    tableName: 'session',
    timestamps: false,
    indexes: [{ name: 'IDX_session_expire', fields: ['expire'] }],
  }
);

module.exports = Session;
