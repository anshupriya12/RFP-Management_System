const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// Where mail ingestion got to in each mailbox folder. IMAP UIDs only grow within one
// UIDVALIDITY; if the server changes UIDVALIDITY the stored UID means nothing any more.
const MailIngestState = sequelize.define(
  'MailIngestState',
  {
    mailbox: {
      type: DataTypes.TEXT,
      primaryKey: true,
    },
    uid_validity: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
    last_uid: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
  },
  {
    tableName: 'mail_ingest_state',
    timestamps: true,
  }
);

module.exports = MailIngestState;
