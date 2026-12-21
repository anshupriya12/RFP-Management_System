// P1.1 data model v2 (core tables): RFP metadata, requirements, evaluation criteria,
// per-vendor invitations, AI call log and an append-only audit log.
//
// Existing data is kept:
// - procurement_requests.ai_response is renamed to `sections` (and becomes jsonb);
// - reference, title and status are derived from each existing row;
// - one invitation per (RFP, registered vendor) in sent_vendors; replies are linked to them.
// sent_vendors and email_message_id stay: mail matching reads them until P1.5.
const logger = require('../src/utils/logger').child({ module: 'migrations' });

const RFP_STATUSES = ['draft', 'approved', 'sent', 'closed', 'awarded', 'cancelled'];

async function up({ context: { queryInterface, sequelize, Sequelize } }) {
  const { DataTypes, QueryTypes } = Sequelize;
  const timestamps = {
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
  };

  await sequelize.transaction(async (transaction) => {
    const q = (sql, options = {}) => sequelize.query(sql, { transaction, ...options });
    const addColumn = (table, column, spec) => queryInterface.addColumn(table, column, spec, { transaction });

    // --- procurement_requests -------------------------------------------------------------
    await queryInterface.renameColumn('procurement_requests', 'ai_response', 'sections', { transaction });
    await q('ALTER TABLE procurement_requests ALTER COLUMN sections TYPE jsonb USING sections::jsonb');

    // Added nullable, filled in, then made NOT NULL.
    await addColumn('procurement_requests', 'reference', { type: DataTypes.STRING, allowNull: true });
    await addColumn('procurement_requests', 'title', { type: DataTypes.STRING(200), allowNull: true });
    await addColumn('procurement_requests', 'status', {
      type: DataTypes.ENUM(...RFP_STATUSES),
      allowNull: false,
      defaultValue: 'draft',
    });
    await q(`
      UPDATE procurement_requests SET
        reference = 'RFP-' || extract(year FROM "createdAt")::int || '-' || lpad(id::text, greatest(4, length(id::text)), '0'),
        title = coalesce(nullif(left(btrim(split_part(user_prompt, E'\\n', 1)), 200), ''), 'RFP ' || id),
        status = CASE
          WHEN json_typeof(sent_vendors) <> 'array' THEN 'draft'
          WHEN json_array_length(sent_vendors) > 0 THEN 'sent'
          ELSE 'draft'
        END::"enum_procurement_requests_status"`);
    await q('ALTER TABLE procurement_requests ALTER COLUMN reference SET NOT NULL');
    await q('ALTER TABLE procurement_requests ALTER COLUMN title SET NOT NULL');
    await queryInterface.addConstraint('procurement_requests', {
      type: 'unique',
      fields: ['reference'],
      name: 'procurement_requests_reference_key',
      transaction,
    });

    await addColumn('procurement_requests', 'open_questions', {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    });
    await addColumn('procurement_requests', 'currency', { type: DataTypes.CHAR(3), allowNull: true });
    await addColumn('procurement_requests', 'budget_amount', { type: DataTypes.DECIMAL(14, 2), allowNull: true });
    await addColumn('procurement_requests', 'submission_deadline', { type: DataTypes.DATE, allowNull: true });
    // A fresh object per column: Sequelize writes into attribute definitions.
    const userRef = () => ({
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await addColumn('procurement_requests', 'created_by', userRef());
    await addColumn('procurement_requests', 'approved_by', userRef());
    await addColumn('procurement_requests', 'approved_at', { type: DataTypes.DATE, allowNull: true });

    const rfpRef = () => ({
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: 'procurement_requests', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    });

    // --- rfp_requirements -----------------------------------------------------------------
    await queryInterface.createTable(
      'rfp_requirements',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        rfp_id: rfpRef(),
        position: { type: DataTypes.INTEGER, allowNull: false },
        category: {
          type: DataTypes.ENUM('technical', 'commercial', 'delivery', 'warranty', 'payment'),
          allowNull: false,
        },
        description: { type: DataTypes.TEXT, allowNull: false },
        is_mandatory: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        metric_key: { type: DataTypes.STRING, allowNull: true },
        comparator: { type: DataTypes.ENUM('>=', '<=', '=', 'includes'), allowNull: true },
        target_value: { type: DataTypes.JSONB, allowNull: true },
        unit: { type: DataTypes.STRING, allowNull: true },
        source: { type: DataTypes.ENUM('ai', 'user'), allowNull: false },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('rfp_requirements', ['rfp_id'], {
      name: 'rfp_requirements_rfp_id',
      transaction,
    });

    // --- evaluation_criteria --------------------------------------------------------------
    await queryInterface.createTable(
      'evaluation_criteria',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        rfp_id: rfpRef(),
        key: { type: DataTypes.STRING, allowNull: false },
        weight: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
        method: { type: DataTypes.STRING, allowNull: false },
        params: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addIndex('evaluation_criteria', ['rfp_id', 'key'], {
      unique: true,
      name: 'evaluation_criteria_rfp_id_key',
      transaction,
    });
    // Not expressible in a Sequelize model: listed in MIGRATION_ONLY in migrations.test.js.
    await q(
      'ALTER TABLE evaluation_criteria ADD CONSTRAINT evaluation_criteria_weight_range CHECK (weight >= 0 AND weight <= 100)'
    );

    // --- rfp_invitations ------------------------------------------------------------------
    await queryInterface.createTable(
      'rfp_invitations',
      {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
        rfp_id: rfpRef(),
        vendor_id: {
          type: DataTypes.INTEGER,
          allowNull: false,
          references: { model: 'vendors', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        status: {
          type: DataTypes.ENUM('queued', 'sent', 'failed', 'responded'),
          allowNull: false,
          defaultValue: 'queued',
        },
        outbound_message_id: { type: DataTypes.TEXT, allowNull: true },
        reply_token: { type: DataTypes.STRING, allowNull: true },
        sent_at: { type: DataTypes.DATE, allowNull: true },
        error_code: { type: DataTypes.STRING, allowNull: true },
        ...timestamps,
      },
      { transaction }
    );
    await queryInterface.addConstraint('rfp_invitations', {
      type: 'unique',
      fields: ['outbound_message_id'],
      name: 'rfp_invitations_outbound_message_id_key',
      transaction,
    });
    await queryInterface.addConstraint('rfp_invitations', {
      type: 'unique',
      fields: ['reply_token'],
      name: 'rfp_invitations_reply_token_key',
      transaction,
    });
    await queryInterface.addIndex('rfp_invitations', ['rfp_id', 'vendor_id'], {
      unique: true,
      name: 'rfp_invitations_rfp_id_vendor_id',
      transaction,
    });

    await addColumn('email_replies', 'invitation_id', {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: 'rfp_invitations', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    });
    await queryInterface.addIndex('email_replies', ['invitation_id'], {
      name: 'email_replies_invitation_id',
      transaction,
    });

    // Backfill: one invitation per RFP and registered vendor it was sent to. The old
    // Message-ID list cannot be paired with vendors (it was deduplicated and unordered),
    // so outbound_message_id stays empty for these; matching still uses the list.
    await q(`
      INSERT INTO rfp_invitations (rfp_id, vendor_id, status, "createdAt", "updatedAt")
      SELECT DISTINCT p.id, v.id, 'sent'::"enum_rfp_invitations_status", p."updatedAt", now()
      FROM procurement_requests p
      CROSS JOIN LATERAL json_array_elements_text(
        CASE WHEN json_typeof(p.sent_vendors) = 'array' THEN p.sent_vendors ELSE '[]'::json END
      ) AS sent(email)
      JOIN vendors v ON lower(v.vendor_email) = lower(btrim(sent.email))`);

    const [{ unregistered }] = await q(
      `SELECT count(*)::int AS unregistered
       FROM procurement_requests p
       CROSS JOIN LATERAL json_array_elements_text(
         CASE WHEN json_typeof(p.sent_vendors) = 'array' THEN p.sent_vendors ELSE '[]'::json END
       ) AS sent(email)
       WHERE NOT EXISTS (SELECT 1 FROM vendors v WHERE lower(v.vendor_email) = lower(btrim(sent.email)))`,
      { type: QueryTypes.SELECT }
    );
    if (unregistered > 0) {
      logger.warn(
        { unregistered },
        'Some sent_vendors addresses match no vendor; they stay in sent_vendors only'
      );
    }

    await q(`
      UPDATE email_replies r SET invitation_id = i.id
      FROM rfp_invitations i JOIN vendors v ON v.id = i.vendor_id
      WHERE i.rfp_id = r.procurement_request_id
        AND lower(v.vendor_email) = lower(r.vendor_email)
        AND r.ai_status <> 'sender_mismatch'`);
    await q(`
      UPDATE rfp_invitations i SET status = 'responded'
      WHERE EXISTS (SELECT 1 FROM email_replies r WHERE r.invitation_id = i.id)`);

    // --- ai_calls -------------------------------------------------------------------------
    await queryInterface.createTable(
      'ai_calls',
      {
        id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
        purpose: { type: DataTypes.STRING, allowNull: false },
        prompt_id: { type: DataTypes.STRING, allowNull: false },
        prompt_version: { type: DataTypes.STRING, allowNull: false },
        model: { type: DataTypes.STRING, allowNull: false },
        status: {
          type: DataTypes.ENUM('ok', 'error', 'invalid_output', 'timeout'),
          allowNull: false,
        },
        error_code: { type: DataTypes.STRING, allowNull: true },
        input_tokens: { type: DataTypes.INTEGER, allowNull: true },
        output_tokens: { type: DataTypes.INTEGER, allowNull: true },
        latency_ms: { type: DataTypes.INTEGER, allowNull: false },
        entity_type: { type: DataTypes.STRING, allowNull: true },
        entity_id: { type: DataTypes.INTEGER, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false },
      },
      { transaction }
    );
    await queryInterface.addIndex('ai_calls', ['entity_type', 'entity_id'], {
      name: 'ai_calls_entity_type_entity_id',
      transaction,
    });

    // --- audit_logs (append-only) -----------------------------------------------------------
    await queryInterface.createTable(
      'audit_logs',
      {
        id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
        actor_user_id: {
          type: DataTypes.INTEGER,
          allowNull: true, // null for actions by the system (workers, mail ingestion)
          references: { model: 'users', key: 'id' },
          onDelete: 'RESTRICT',
          onUpdate: 'CASCADE',
        },
        action: { type: DataTypes.STRING, allowNull: false },
        entity_type: { type: DataTypes.STRING, allowNull: false },
        entity_id: { type: DataTypes.INTEGER, allowNull: true },
        before: { type: DataTypes.JSONB, allowNull: true },
        after: { type: DataTypes.JSONB, allowNull: true },
        reason: { type: DataTypes.TEXT, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false },
      },
      { transaction }
    );
    await queryInterface.addIndex('audit_logs', ['entity_type', 'entity_id'], {
      name: 'audit_logs_entity_type_entity_id',
      transaction,
    });
    // Rows can be added and read, never changed or deleted, whichever database user connects.
    // TRUNCATE is still allowed so test suites can reset the database.
    await q(`
      CREATE FUNCTION audit_logs_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP;
      END $$`);
    await q(`
      CREATE TRIGGER audit_logs_append_only
      BEFORE UPDATE OR DELETE ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only()`);
  });
}

// Undo is refused when it would lose information that exists nowhere else.
async function down({ context: { queryInterface, sequelize, Sequelize } }) {
  const { QueryTypes } = Sequelize;
  const count = async (sql) =>
    (await sequelize.query(`SELECT count(*)::int AS n FROM (${sql}) x`, { type: QueryTypes.SELECT }))[0].n;

  const blockers = {
    rfp_requirements: await count('SELECT 1 FROM rfp_requirements'),
    evaluation_criteria: await count('SELECT 1 FROM evaluation_criteria'),
    ai_calls: await count('SELECT 1 FROM ai_calls'),
    audit_logs: await count('SELECT 1 FROM audit_logs'),
    // Backfilled invitations can be rebuilt from sent_vendors; these could not.
    invitations_with_send_details: await count(`
      SELECT 1 FROM rfp_invitations
      WHERE outbound_message_id IS NOT NULL OR reply_token IS NOT NULL OR error_code IS NOT NULL
         OR status IN ('queued', 'failed')`),
    rfps_with_new_details: await count(`
      SELECT 1 FROM procurement_requests
      WHERE created_by IS NOT NULL OR approved_by IS NOT NULL OR approved_at IS NOT NULL
         OR currency IS NOT NULL OR budget_amount IS NOT NULL OR submission_deadline IS NOT NULL
         OR open_questions <> '[]'::jsonb OR status NOT IN ('draft', 'sent')`),
  };
  const nonEmpty = Object.entries(blockers).filter(([, n]) => n > 0);
  if (nonEmpty.length) {
    throw new Error(
      `Refusing to undo 0005: ${nonEmpty.map(([what, n]) => `${what} has ${n} row(s)`).join(', ')}.`
    );
  }

  await sequelize.transaction(async (transaction) => {
    const q = (sql) => sequelize.query(sql, { transaction });
    await q('DROP TABLE audit_logs');
    await q('DROP FUNCTION audit_logs_append_only()');
    await q('DROP TABLE ai_calls');
    await queryInterface.removeColumn('email_replies', 'invitation_id', { transaction });
    await q('DROP TABLE rfp_invitations');
    await q('DROP TABLE evaluation_criteria');
    await q('DROP TABLE rfp_requirements');
    for (const column of [
      'approved_at',
      'approved_by',
      'created_by',
      'submission_deadline',
      'budget_amount',
      'currency',
      'open_questions',
      'status',
      'title',
      'reference',
    ]) {
      await queryInterface.removeColumn('procurement_requests', column, { transaction });
    }
    await q('ALTER TABLE procurement_requests ALTER COLUMN sections TYPE json USING sections::json');
    await queryInterface.renameColumn('procurement_requests', 'sections', 'ai_response', { transaction });
    for (const type of [
      'enum_procurement_requests_status',
      'enum_rfp_requirements_category',
      'enum_rfp_requirements_comparator',
      'enum_rfp_requirements_source',
      'enum_rfp_invitations_status',
      'enum_ai_calls_status',
    ]) {
      await q(`DROP TYPE IF EXISTS "${type}"`);
    }
  });
}

module.exports = { up, down };
