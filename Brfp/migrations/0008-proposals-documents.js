// P1.5 inbound pipeline: a proposal per (RFP, vendor), the documents it is made of, and how each
// received email was matched.
//
// Existing data is kept and carried over:
// - email_replies.match_status: 'sender_mismatch' where scoring was refused for that reason,
//   'matched' for everything else (until now only matched replies were stored);
// - one proposal per invitation that has a matched reply;
// - one 'email_body' document per stored reply (its text stays in email_replies.body).
async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes } = Sequelize;
  const timestamps = {
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
  };

  await sequelize.transaction(async (transaction) => {
    const q = (sql) => sequelize.query(sql, { transaction });

    // --- email_replies --------------------------------------------------------------------
    await queryInterface.addColumn(
      'email_replies',
      'match_status',
      {
        type: DataTypes.ENUM('matched', 'unmatched', 'sender_mismatch'),
        allowNull: false,
        defaultValue: 'matched',
      },
      { transaction }
    );
    await q(`UPDATE email_replies SET match_status = 'sender_mismatch' WHERE ai_status = 'sender_mismatch'`);
    await queryInterface.addColumn('email_replies', 'raw_storage_key', { type: DataTypes.TEXT, allowNull: true }, { transaction });

    // --- proposals ------------------------------------------------------------------------
    await queryInterface.createTable(
      'proposals',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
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
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('proposals', ['rfp_id', 'vendor_id'], {
      unique: true,
      name: 'proposals_rfp_id_vendor_id',
      transaction,
    });

    // --- documents ------------------------------------------------------------------------
    await queryInterface.createTable(
      'documents',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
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
        filename: { type: DataTypes.TEXT, allowNull: true },
        declared_mime_type: { type: DataTypes.STRING, allowNull: true },
        mime_type: { type: DataTypes.STRING, allowNull: true },
        size_bytes: { type: DataTypes.INTEGER, allowNull: false },
        sha256: { type: DataTypes.STRING(64), allowNull: false },
        storage_key: { type: DataTypes.TEXT, allowNull: true },
        status: { type: DataTypes.ENUM('stored', 'rejected'), allowNull: false },
        reject_reason: { type: DataTypes.STRING, allowNull: true },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('documents', ['proposal_id'], { name: 'documents_proposal_id', transaction });
    await queryInterface.addIndex('documents', ['email_reply_id'], { name: 'documents_email_reply_id', transaction });

    // --- backfill -------------------------------------------------------------------------
    await q(`
      INSERT INTO proposals (rfp_id, vendor_id, invitation_id, status, "createdAt", "updatedAt")
      SELECT i.rfp_id, i.vendor_id, i.id, 'received', min(r."createdAt"), now()
      FROM rfp_invitations i
      JOIN email_replies r ON r.invitation_id = i.id AND r.match_status = 'matched'
      GROUP BY i.id`);
    await q(`
      INSERT INTO documents (proposal_id, email_reply_id, source, mime_type, size_bytes, sha256, status, "createdAt", "updatedAt")
      SELECT p.id, r.id, 'email_body', 'text/plain', octet_length(r.body),
             encode(sha256(convert_to(r.body, 'UTF8')), 'hex'), 'stored', r."createdAt", now()
      FROM email_replies r
      LEFT JOIN proposals p ON p.invitation_id = r.invitation_id AND r.match_status = 'matched'`);
  });
}

// Refused while it would lose information that exists nowhere else: stored attachments,
// unmatched emails, raw emails, or proposals someone has worked on. What the backfill created
// can be rebuilt, so it may go.
async function down({ context: { queryInterface, sequelize, Sequelize } }) {
  const [counts] = await sequelize.query(
    `SELECT
       (SELECT count(*)::int FROM documents WHERE source <> 'email_body') AS documents,
       (SELECT count(*)::int FROM email_replies WHERE match_status = 'unmatched' OR raw_storage_key IS NOT NULL) AS emails,
       (SELECT count(*)::int FROM proposals WHERE status <> 'received' OR reviewed_by IS NOT NULL) AS proposals`,
    { type: Sequelize.QueryTypes.SELECT }
  );
  const kept = Object.entries(counts).filter(([, n]) => n > 0);
  if (kept.length) {
    throw new Error(`Refusing to undo 0008: ${kept.map(([what, n]) => `${what} has ${n} row(s)`).join(', ')}.`);
  }

  await sequelize.transaction(async (transaction) => {
    await queryInterface.dropTable('documents', { transaction });
    await queryInterface.dropTable('proposals', { transaction });
    await queryInterface.removeColumn('email_replies', 'raw_storage_key', { transaction });
    await queryInterface.removeColumn('email_replies', 'match_status', { transaction });
    for (const type of [
      'enum_documents_source',
      'enum_documents_status',
      'enum_proposals_status',
      'enum_email_replies_match_status',
    ]) {
      await sequelize.query(`DROP TYPE IF EXISTS "${type}"`, { transaction });
    }
  });
}

module.exports = { up, down };
