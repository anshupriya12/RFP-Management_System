const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One part of a received email (P1.5): its body, or one attachment. Attachments that break the
// rules (type, size, count) are recorded as 'rejected' with a reason, and their bytes are not
// kept. Stored files live in file storage under storage_key (services/storage.js); the body's
// text is email_replies.body, so it has no storage_key.
const Document = sequelize.define(
  'Document',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    // Null when the email is not (yet) part of a proposal: unmatched or from an unexpected sender.
    proposal_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'proposals', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    email_reply_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'email_replies', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    source: { type: DataTypes.ENUM('email_body', 'attachment', 'upload'), allowNull: false },
    // As the vendor named it. Shown and used in downloads, never as a path.
    filename: { type: DataTypes.TEXT, allowNull: true },
    // What the email said the type was, and what the bytes are (null when not recognised).
    declared_mime_type: { type: DataTypes.STRING, allowNull: true },
    mime_type: { type: DataTypes.STRING, allowNull: true },
    size_bytes: { type: DataTypes.INTEGER, allowNull: false },
    sha256: { type: DataTypes.STRING(64), allowNull: false },
    storage_key: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.ENUM('stored', 'rejected'), allowNull: false },
    // type_not_allowed | type_mismatch | macros_not_allowed | too_large | empty | too_many_files
    reject_reason: { type: DataTypes.STRING, allowNull: true },
    // Text extraction (P1.6, workers/documentProcess.js): null for rejected files and until
    // queued; pending → ok | low_text (some pages look scanned) | failed (with text_error).
    text_status: { type: DataTypes.ENUM('pending', 'ok', 'low_text', 'failed'), allowNull: true },
    text_error: { type: DataTypes.STRING, allowNull: true },
    page_count: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: 'documents',
    timestamps: true,
    indexes: [
      { name: 'documents_proposal_id', fields: ['proposal_id'] },
      { name: 'documents_email_reply_id', fields: ['email_reply_id'] },
    ],
  }
);

module.exports = Document;
