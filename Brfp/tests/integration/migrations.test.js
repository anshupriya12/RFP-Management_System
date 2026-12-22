// The migrations themselves, on throwaway databases:
// - they build exactly the schema the models describe (so models and migrations cannot drift);
// - up → down → up works on an empty database;
// - a database created earlier by sync() is adopted with its data;
// - the baseline refuses to drop tables that hold data, or to guess about a partial schema.

const SYNC_DB = 'rfp_mig_sync_test';
const MIGRATED_DB = 'rfp_mig_up_test';
const PARTIAL_DB = 'rfp_mig_partial_test';
const BACKFILL_DB = 'rfp_mig_backfill_test';

// The app's models connect to DB_NAME when first loaded: point them at the sync() database.
process.env.DB_NAME = SYNC_DB;

const { Client } = require('pg');
const { Sequelize } = require('sequelize');
const cfg = require('../support/testDbConfig');
const { createMigrator } = require('../../src/db/migrator');

const connect = (database) =>
  new Sequelize(database, cfg.user, cfg.password, {
    host: cfg.host,
    port: cfg.port,
    dialect: 'postgres',
    logging: false,
  });

async function recreateDatabases(names) {
  const admin = new Client({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.adminDatabase });
  await admin.connect();
  try {
    for (const name of names) {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.query(`CREATE DATABASE "${name}"`);
    }
  } finally {
    await admin.end();
  }
}

// Schema objects a Sequelize model cannot express, so only the migrations create them.
// They are compared separately (see "objects only migrations can create").
const MIGRATION_ONLY_CONSTRAINTS = [
  'evaluation_criteria_weight_range',
  'decisions_award_has_proposal',
  'decisions_reason_given',
];

// Everything that defines the schema, in a stable order (SequelizeMeta is bookkeeping).
async function schemaOf(db) {
  const select = (sql) => db.query(sql, { type: Sequelize.QueryTypes.SELECT });
  return {
    columns: await select(`
      SELECT table_name, column_name, data_type, character_maximum_length, numeric_precision,
             numeric_scale, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> 'SequelizeMeta'
      ORDER BY table_name, column_name`),
    constraints: await select(`
      SELECT conrelid::regclass::text AS table_name, conname, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE connamespace = 'public'::regnamespace AND conrelid::regclass::text <> '"SequelizeMeta"'
        AND conname NOT IN (${MIGRATION_ONLY_CONSTRAINTS.map((c) => `'${c}'`).join(', ')})
      ORDER BY 1, 2`),
    indexes: await select(`
      SELECT tablename, indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public' AND tablename <> 'SequelizeMeta'
      ORDER BY 1, 2`),
  };
}

const tablesIn = async (db) =>
  (await db.query(`SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`, {
    type: Sequelize.QueryTypes.SELECT,
  })).map((r) => r.name);

let syncDb; // the app's own connection, through the models
let migratedDb;
let Vendor;

beforeAll(async () => {
  await recreateDatabases([SYNC_DB, MIGRATED_DB, PARTIAL_DB, BACKFILL_DB]);

  ({ sequelize: syncDb } = require('../../src/config/db'));
  ['vendorModel', 'EmailReply', 'MailIngestState', 'User', 'Session', 'procurementRequest', 'templateModal',
   'RfpRequirement', 'EvaluationCriterion', 'RfpInvitation', 'AiCall', 'AuditLog', 'Proposal', 'Document', 'DocumentPage', 'ProposalExtraction', 'ExtractedField', 'Evaluation', 'EvaluationResult', 'EvaluationScore', 'Decision', 'index'].forEach((m) =>
    require(`../../src/models/${m}`)
  );
  Vendor = require('../../src/models/vendorModel');
  await syncDb.sync({ force: true }); // what the app did before P0.6

  migratedDb = connect(MIGRATED_DB);
  await createMigrator(migratedDb).up();
}, 30_000); // rebuilds four databases and runs every migration: can pass 5 s on a busy machine

afterAll(async () => {
  await syncDb.close();
  await migratedDb.close();
});

test('the migrations build exactly the schema the models describe', async () => {
  const fromMigrations = await schemaOf(migratedDb);
  const fromModels = await schemaOf(syncDb);

  expect(fromMigrations.columns.length).toBeGreaterThan(30);
  expect(fromMigrations.indexes.map((i) => i.indexname)).toContain('email_replies_procurement_request_id');
  expect(fromMigrations).toEqual(fromModels);
});

test('objects only migrations can create: the weight range check and the audit-log trigger', async () => {
  const select = (sql) => migratedDb.query(sql, { type: Sequelize.QueryTypes.SELECT });

  expect(await select(`SELECT conname FROM pg_constraint WHERE conname = 'evaluation_criteria_weight_range'`)).toHaveLength(1);
  expect(
    await select(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'audit_logs'::regclass AND NOT tgisinternal`)
  ).toEqual([{ tgname: 'audit_logs_append_only' }]);
});

test('up → down → up on an empty database ends with the same schema', async () => {
  const migrator = createMigrator(migratedDb);
  const before = await schemaOf(migratedDb);

  await migrator.down({ to: 0 });
  expect(await tablesIn(migratedDb)).toEqual(['SequelizeMeta']);
  expect(await migrator.executed()).toEqual([]);

  await migrator.up();
  expect(await schemaOf(migratedDb)).toEqual(before);
});

test('a database built by the app before P0.6 is adopted, and its data is kept', async () => {
  // Before P0.6 the app built its tables with sync(); that schema is exactly 0001-baseline
  // (proved when P0.6 was written). Rebuild it that way, with no migration history.
  await syncDb.query('DROP SCHEMA public CASCADE');
  await syncDb.query('CREATE SCHEMA public');
  await createMigrator(syncDb).up({ to: '0001-baseline.js' });
  await syncDb.query('DROP TABLE "SequelizeMeta"');

  // In SQL: the model already has columns the old table does not.
  await syncDb.query(`INSERT INTO vendors (vendor_name, vendor_email, description, "createdAt", "updatedAt")
    VALUES ('Acme', 'sales@acme.example', 'IT', now(), now())`);
  await syncDb.query(`
    INSERT INTO email_replies (vendor_email, subject, body, received_at, "createdAt", "updatedAt")
    VALUES ('sales@acme.example', 'Re: RFP', 'Our offer', now(), now(), now()),
           ('sales@acme.example', 'Re: RFP', 'Our offer', now(), now(), now())`); // a duplicate, as the old code could store

  const applied = await createMigrator(syncDb).up();

  expect(applied.map((m) => m.name)).toEqual([
    '0001-baseline.js',
    '0002-index-email-replies-procurement-request-id.js',
    '0003-reliable-mail-ingestion.js',
    '0004-users-and-sessions.js',
    '0005-data-model-v2.js',
    '0006-rfp-drafting.js',
    '0007-invitation-sending.js',
    '0008-proposals-documents.js',
    '0009-document-text.js',
    '0010-proposal-extraction.js',
    '0011-field-review.js',
    '0012-evaluations.js',
    '0013-decisions.js',
    '0014-vendor-management.js',
  ]);
  expect(await Vendor.count()).toBe(1);
  const replies = await syncDb.query('SELECT id, message_id FROM email_replies ORDER BY id', {
    type: Sequelize.QueryTypes.SELECT,
  });
  expect(replies.map((r) => r.message_id)).toEqual(replies.map((r) => `legacy:${r.id}`));
  expect(await schemaOf(syncDb)).toEqual(await schemaOf(migratedDb));
});

test('undoing 0003 is refused once replies carry real Message-IDs', async () => {
  const migrator = createMigrator(syncDb);
  await syncDb.query(`UPDATE email_replies SET message_id = 'real-1@vendor.example' WHERE id = (SELECT min(id) FROM email_replies)`);

  // Reverts 0004 (no users yet), then stops at 0003.
  await expect(migrator.down({ to: '0003-reliable-mail-ingestion.js' })).rejects.toThrow(
    /Refusing to undo 0003: 1 reply\(ies\) have a real Message-ID/
  );
  expect((await migrator.executed()).map((m) => m.name)).toContain('0003-reliable-mail-ingestion.js');

  await syncDb.query(`UPDATE email_replies SET message_id = 'legacy:' || id`);
  await migrator.up();
});

test('undoing 0004 is refused while user accounts exist', async () => {
  const migrator = createMigrator(syncDb);
  await syncDb.query(
    `INSERT INTO users (email, name, role, password_hash, "createdAt", "updatedAt") VALUES ('a@x.example', 'A', 'admin', 'x', now(), now())`
  );

  // 0005 is undone first (its tables are empty), then 0004 refuses.
  await expect(migrator.down({ to: '0004-users-and-sessions.js' })).rejects.toThrow(/Refusing to undo 0004: users has 1 row/);
  expect((await migrator.executed()).map((m) => m.name)).toContain('0004-users-and-sessions.js');

  await syncDb.query('DELETE FROM users');
  await migrator.up();
});

test('undoing the baseline is refused while tables hold data', async () => {
  const migrator = createMigrator(syncDb);

  await expect(migrator.down({ to: 0 })).rejects.toThrow(/Refusing to undo the baseline: table "\w+" has \d+ row/);

  expect(await Vendor.count()).toBe(1);
  // 0014 to 0002 were undone before the baseline refused; up() puts them back.
  expect((await migrator.executed()).map((m) => m.name)).toEqual(['0001-baseline.js']);
  await migrator.up();
  expect(await schemaOf(syncDb)).toEqual(await schemaOf(migratedDb));
});

test('a database with only some of the tables is not touched', async () => {
  const partial = connect(PARTIAL_DB);
  try {
    await partial.query('CREATE TABLE vendors (id SERIAL PRIMARY KEY)');

    await expect(createMigrator(partial).up()).rejects.toThrow(/found only some tables \(vendors\)/);
    expect(await tablesIn(partial)).toEqual(['SequelizeMeta', 'vendors']);
  } finally {
    await partial.close();
  }
});

describe('0005 data model v2', () => {
  let db;
  const select = (sql) => db.query(sql, { type: Sequelize.QueryTypes.SELECT });

  // A database as it was before P1.1, with data written the old way.
  beforeAll(async () => {
    db = connect(BACKFILL_DB);
    await createMigrator(db).up({ to: '0004-users-and-sessions.js' });
    await db.query(`
      INSERT INTO vendors (id, vendor_name, vendor_email, description, "createdAt", "updatedAt") VALUES
        (1, 'Acme', 'sales@acme.example', 'IT', now(), now()),
        (2, 'Globex', 'RFP@Globex.example', 'IT', now(), now());
      INSERT INTO procurement_requests (id, user_prompt, template_fields, ai_response, sent_vendors, email_message_id, "createdAt", "updatedAt") VALUES
        (7, E'  50 laptops, 16 GB RAM\nDelivery in 30 days', '{}', '{"title":"Laptops"}',
         '["sales@acme.example", "rfp@globex.example", "gone@nowhere.example"]', '["<m1@x>", "<m2@x>"]',
         '2026-03-04', '2026-03-05'),
        (12345, '', '{}', '{}', '[]', '[]', '2025-12-31', '2025-12-31'),
        (9, 'Chairs', '{}', '{}', NULL, NULL, '2026-01-01', '2026-01-01');
      INSERT INTO email_replies (message_id, vendor_email, subject, body, procurement_request_id, ai_status, received_at, "createdAt", "updatedAt") VALUES
        ('r1@acme', 'sales@acme.example', 'Re: RFP', 'Offer', 7, 'completed', now(), now(), now()),
        ('r2@stranger', 'x@stranger.example', 'Re: RFP', 'Hi', 7, 'sender_mismatch', now(), now(), now());`);
    await createMigrator(db).up();
  });

  afterAll(() => db.close());

  test('existing RFPs get a reference, a title and a status; their data is kept', async () => {
    const rows = await select(
      `SELECT id, reference, title, status, sections, sent_vendors, email_message_id FROM procurement_requests ORDER BY id`
    );
    expect(rows).toEqual([
      {
        id: 7,
        reference: 'RFP-2026-0007',
        title: '50 laptops, 16 GB RAM',
        status: 'sent',
        sections: { title: 'Laptops' }, // was ai_response, now jsonb
        sent_vendors: ['sales@acme.example', 'rfp@globex.example', 'gone@nowhere.example'],
        email_message_id: ['<m1@x>', '<m2@x>'],
      },
      { id: 9, reference: 'RFP-2026-0009', title: 'Chairs', status: 'draft', sections: {}, sent_vendors: null, email_message_id: null },
      // Long ids are not cut to four digits; an empty prompt still gets a title.
      { id: 12345, reference: 'RFP-2025-12345', title: 'RFP 12345', status: 'draft', sections: {}, sent_vendors: [], email_message_id: [] },
    ]);
  });

  test('one invitation per registered vendor, matched case-insensitively; replies are linked', async () => {
    const invitations = await select(
      `SELECT rfp_id, vendor_id, status, outbound_message_id FROM rfp_invitations ORDER BY vendor_id`
    );
    expect(invitations).toEqual([
      { rfp_id: 7, vendor_id: 1, status: 'responded', outbound_message_id: null },
      { rfp_id: 7, vendor_id: 2, status: 'sent', outbound_message_id: null },
    ]);

    const replies = await select(
      `SELECT r.message_id, i.vendor_id FROM email_replies r LEFT JOIN rfp_invitations i ON i.id = r.invitation_id ORDER BY r.message_id`
    );
    expect(replies).toEqual([
      { message_id: 'r1@acme', vendor_id: 1 },
      { message_id: 'r2@stranger', vendor_id: null }, // not invited: no invitation
    ]);
  });

  test('audit_logs rows cannot be changed or deleted', async () => {
    await db.query(
      `INSERT INTO audit_logs (action, entity_type, entity_id, "createdAt") VALUES ('rfp.approve', 'procurement_request', 7, now())`
    );

    await expect(db.query(`UPDATE audit_logs SET reason = 'edited'`)).rejects.toThrow(/append-only: UPDATE is not allowed/);
    await expect(db.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only: DELETE is not allowed/);
    expect(await select('SELECT action, reason FROM audit_logs')).toEqual([{ action: 'rfp.approve', reason: null }]);
  });

  test('a weight outside 0–100 is rejected by the database', async () => {
    await expect(
      db.query(`INSERT INTO evaluation_criteria (rfp_id, key, weight, method, "createdAt", "updatedAt") VALUES (7, 'price', 120, 'lowest', now(), now())`)
    ).rejects.toThrow(/evaluation_criteria_weight_range/);
  });

  test('undo is refused while it would lose information, and restores the old columns when it would not', async () => {
    const migrator = createMigrator(db);
    await expect(migrator.down({ to: '0005-data-model-v2.js' })).rejects.toThrow(/Refusing to undo 0005: audit_logs has 1 row/);

    await db.query('TRUNCATE audit_logs'); // TRUNCATE is allowed (test resets)
    await db.query(`UPDATE rfp_invitations SET outbound_message_id = '<new@x>' WHERE vendor_id = 2`);
    await expect(migrator.down({ to: '0005-data-model-v2.js' })).rejects.toThrow(/invitations_with_send_details has 1 row/);

    await db.query(`UPDATE rfp_invitations SET outbound_message_id = NULL`);
    await migrator.down({ to: '0005-data-model-v2.js' });
    const [rfp] = await select('SELECT ai_response, sent_vendors FROM procurement_requests WHERE id = 7');
    expect(rfp).toEqual({
      ai_response: { title: 'Laptops' },
      sent_vendors: ['sales@acme.example', 'rfp@globex.example', 'gone@nowhere.example'],
    });

    await migrator.up(); // and the backfill gives the same result again
    expect(await select('SELECT count(*)::int AS n FROM rfp_invitations')).toEqual([{ n: 2 }]);
  });

  test('0007: undo is refused while an invitation is being sent, and keeps the other statuses', async () => {
    const migrator = createMigrator(db);
    await db.query(`UPDATE rfp_invitations SET status = 'sending' WHERE vendor_id = 2`);
    await expect(migrator.down({ to: '0007-invitation-sending.js' })).rejects.toThrow(/Refusing to undo 0007: 1 invitation/);

    await db.query(`UPDATE rfp_invitations SET status = 'failed' WHERE vendor_id = 2`);
    await migrator.down({ to: '0007-invitation-sending.js' });
    expect(await select('SELECT vendor_id, status FROM rfp_invitations ORDER BY vendor_id')).toEqual([
      { vendor_id: 1, status: 'responded' },
      { vendor_id: 2, status: 'failed' },
    ]);
    await expect(db.query(`UPDATE rfp_invitations SET status = 'sending'`)).rejects.toThrow(/invalid input value for enum/);

    await migrator.up();
    await db.query(`UPDATE rfp_invitations SET status = 'sending' WHERE vendor_id = 2`);
  });

  test('0008: replies get a match status; each responding vendor a proposal; each reply a body document', async () => {
    expect(await select('SELECT message_id, match_status, raw_storage_key FROM email_replies ORDER BY message_id')).toEqual([
      { message_id: 'r1@acme', match_status: 'matched', raw_storage_key: null },
      { message_id: 'r2@stranger', match_status: 'sender_mismatch', raw_storage_key: null },
    ]);
    expect(await select('SELECT rfp_id, vendor_id, status FROM proposals')).toEqual([{ rfp_id: 7, vendor_id: 1, status: 'received' }]);
    expect(
      await select(`
        SELECT r.message_id, d.source, d.proposal_id IS NOT NULL AS in_proposal, d.size_bytes, d.sha256, d.storage_key, d.status
        FROM documents d JOIN email_replies r ON r.id = d.email_reply_id ORDER BY r.message_id`)
    ).toEqual([
      {
        message_id: 'r1@acme',
        source: 'email_body',
        in_proposal: true,
        size_bytes: 5,
        // sha256 of "Offer", as the app computes it
        sha256: require('crypto').createHash('sha256').update('Offer').digest('hex'),
        storage_key: null,
        status: 'stored',
      },
      { message_id: 'r2@stranger', source: 'email_body', in_proposal: false, size_bytes: 2, sha256: expect.stringMatching(/^[0-9a-f]{64}$/), storage_key: null, status: 'stored' },
    ]);
  });

  test('0008: undo is refused while attachments or unmatched emails exist, and the backfill is repeatable', async () => {
    const migrator = createMigrator(db);
    await db.query(`
      INSERT INTO documents (source, filename, size_bytes, sha256, storage_key, status, "createdAt", "updatedAt")
      VALUES ('attachment', 'quote.pdf', 10, repeat('a', 64), 'files/aa/x', 'stored', now(), now())`);
    await expect(migrator.down({ to: '0008-proposals-documents.js' })).rejects.toThrow(/Refusing to undo 0008: documents has 1 row/);

    await db.query(`DELETE FROM documents WHERE source = 'attachment'`);
    await migrator.down({ to: '0008-proposals-documents.js' });
    expect(await tablesIn(db)).not.toContain('proposals');

    await migrator.up();
    expect(await select('SELECT count(*)::int AS n FROM proposals')).toEqual([{ n: 1 }]);
    expect(await select('SELECT count(*)::int AS n FROM documents')).toEqual([{ n: 2 }]);
  });

  test('0009: documents start without a text status; undo is refused while extracted pages exist', async () => {
    const migrator = createMigrator(db);
    expect(await select('SELECT DISTINCT text_status, page_count FROM documents')).toEqual([{ text_status: null, page_count: null }]);

    const [{ id }] = await select('SELECT min(id) AS id FROM documents');
    await db.query(`
      INSERT INTO document_pages (document_id, position, locator, content, char_count, "createdAt", "updatedAt")
      VALUES (${id}, 1, 'email body', 'Offer', 5, now(), now())`);
    await expect(db.query(`
      INSERT INTO document_pages (document_id, position, locator, content, char_count, "createdAt", "updatedAt")
      VALUES (${id}, 1, 'email body', 'again', 5, now(), now())`)).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
    await expect(migrator.down({ to: '0009-document-text.js' })).rejects.toThrow(/Refusing to undo 0009: document_pages has 1 row/);

    await db.query('DELETE FROM document_pages');
    await migrator.down({ to: '0009-document-text.js' });
    expect(await tablesIn(db)).not.toContain('document_pages');
    await migrator.up();
  });

  test('0010: undo is refused while an extraction exists', async () => {
    const migrator = createMigrator(db);
    const [{ id }] = await select('SELECT min(id) AS id FROM proposals');
    await db.query(`
      INSERT INTO proposal_extractions (proposal_id, status, prompt_id, prompt_version, model, input_hash, page_count, input_chars, "createdAt", "updatedAt")
      VALUES (${id}, 'succeeded', 'extract_proposal', 'v1', 'm', '${'a'.repeat(64)}', 1, 10, now(), now())`);
    await expect(migrator.down({ to: '0010-proposal-extraction.js' })).rejects.toThrow(/Refusing to undo 0010: proposal_extractions has 1 row/);

    await db.query('DELETE FROM proposal_extractions');
    await migrator.down({ to: '0010-proposal-extraction.js' });
    expect(await tablesIn(db)).not.toContain('extracted_fields');
    await migrator.up();
  });

  test('0011: undo is refused once a field has been reviewed', async () => {
    const migrator = createMigrator(db);
    const [{ id }] = await select('SELECT min(id) AS id FROM proposals');
    const [{ id: runId }] = await select(`
      INSERT INTO proposal_extractions (proposal_id, status, prompt_id, prompt_version, model, input_hash, page_count, input_chars, "createdAt", "updatedAt")
      VALUES (${id}, 'succeeded', 'extract_proposal', 'v1', 'm', '${'b'.repeat(64)}', 1, 10, now(), now()) RETURNING id`);
    await db.query(`
      INSERT INTO extracted_fields (extraction_id, proposal_id, field_key, value, verification, ai_value, ai_verification, reviewed_at, "createdAt", "updatedAt")
      VALUES (${runId}, ${id}, 'total_price', '900', 'human_edited', '950', 'inconsistent', now(), now(), now())`);
    await expect(migrator.down({ to: '0011-field-review.js' })).rejects.toThrow(/Refusing to undo 0011: 1 extracted field\(s\) have been reviewed/);

    await db.query('UPDATE extracted_fields SET reviewed_at = NULL');
    await migrator.down({ to: '0011-field-review.js' });
    const [{ n }] = await select(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'extracted_fields' AND column_name = 'ai_value'`);
    expect(n).toBe(0);
    expect(await select('SELECT count(*)::int AS n FROM extracted_fields')).toEqual([{ n: 1 }]);
    await migrator.up();
    await db.query('DELETE FROM proposal_extractions');
  });

  test('0012: undo is refused while an evaluation exists', async () => {
    const migrator = createMigrator(db);
    const [{ id }] = await select('SELECT min(id) AS id FROM procurement_requests');
    await db.query(`
      INSERT INTO evaluations (rfp_id, engine_version, config, inputs_hash, "createdAt", "updatedAt")
      VALUES (${id}, 'v1', '{}', '${'c'.repeat(64)}', now(), now())`);
    await expect(migrator.down({ to: '0012-evaluations.js' })).rejects.toThrow(/Refusing to undo 0012: evaluations has 1 row/);

    await db.query('DELETE FROM evaluations');
    await migrator.down({ to: '0012-evaluations.js' });
    expect(await tablesIn(db)).not.toContain('evaluation_scores');
    await migrator.up();
  });

  test('0013: the database itself refuses an incomplete or a second decision; undo is refused while one exists', async () => {
    const migrator = createMigrator(db);
    const [{ id }] = await select('SELECT min(id) AS id FROM procurement_requests');
    const [{ id: userId }] = await select(`
      INSERT INTO users (email, name, role, password_hash, "createdAt", "updatedAt")
      VALUES ('decider@x.example', 'D', 'buyer', 'x', now(), now()) RETURNING id`);
    const insert = (outcome, reason) =>
      db.query(
        `INSERT INTO decisions (rfp_id, outcome, reason, decided_by, "createdAt") VALUES (${id}, :outcome, :reason, ${userId}, now())`,
        { replacements: { outcome, reason } }
      );
    await expect(insert('award', null)).rejects.toThrow(/decisions_award_has_proposal/);
    await expect(insert('reject_all', 'too short')).rejects.toThrow(/decisions_reason_given/);
    await insert('reject_all', 'No vendor meets the mandatory requirements');
    await expect(insert('rebid', 'No vendor meets the mandatory requirements')).rejects.toThrow();

    await expect(migrator.down({ to: '0013-decisions.js' })).rejects.toThrow(/Refusing to undo 0013: decisions has 1 row/);

    await db.query('DELETE FROM decisions');
    await migrator.down({ to: '0013-decisions.js' });
    expect(await tablesIn(db)).not.toContain('decisions');
    await migrator.up();
    await db.query(`DELETE FROM users WHERE id = ${userId}`);
  });

  test('0014: vendors stay active, sent invitations get the address they went to', async () => {
    expect(await select('SELECT DISTINCT is_active FROM vendors')).toEqual([{ is_active: true }]);
    expect(await select('SELECT vendor_id, sent_to_email FROM rfp_invitations ORDER BY vendor_id')).toEqual([
      { vendor_id: 1, sent_to_email: 'sales@acme.example' },
      { vendor_id: 2, sent_to_email: 'RFP@Globex.example' },
    ]);
    expect(await tablesIn(db)).not.toContain('conversations');
    await expect(
      db.query(`INSERT INTO vendors (id, vendor_name, vendor_email, description, "createdAt", "updatedAt") VALUES (50, 'X', 'SALES@acme.example', 'x', now(), now())`)
    ).rejects.toMatchObject({ parent: { constraint: 'vendors_vendor_email_lower' } });
  });

  test('0014: refused, changing nothing, while emails clash or a chat holds an unregistered vendor', async () => {
    const migrator = createMigrator(db);
    await migrator.down({ to: '0014-vendor-management.js' });
    const vendor = (email) =>
      db.query(`INSERT INTO vendors (id, vendor_name, vendor_email, description, "createdAt", "updatedAt") VALUES (50, 'X', '${email}', 'x', now(), now())`);
    const chat = (uuid, email) =>
      db.query(`INSERT INTO conversations (conversation_id, step, vendor_name, vendor_email, "createdAt", "updatedAt")
        VALUES ('00000000-0000-4000-8000-00000000000${uuid}', 2, 'X', ${email ? `'${email}'` : 'NULL'}, now(), now())`);

    await vendor('SALES@acme.example');
    await expect(migrator.up()).rejects.toThrow(/same email apart from capitals: ids \(1, 50\)/);
    await db.query(`DELETE FROM vendors WHERE vendor_email = 'SALES@acme.example'`);

    await chat(1, 'New@vendor.example');
    await chat(2, 'rfp@globex.example'); // finished: registered, with other capitals
    await chat(3, null); // stopped after the name
    await expect(migrator.up()).rejects.toThrow(/conversations has 1 unfinished chat/);
    expect(await select('SELECT count(*)::int AS n FROM conversations')).toEqual([{ n: 3 }]);

    await db.query(`DELETE FROM conversations WHERE vendor_email = 'New@vendor.example'`);
    await migrator.up();
    expect(await tablesIn(db)).not.toContain('conversations');
  });

  test('0014: undo is refused when it would forget an inactive vendor or an earlier address', async () => {
    const migrator = createMigrator(db);
    const undo = () => migrator.down({ to: '0014-vendor-management.js' });
    await db.query('UPDATE vendors SET is_active = false WHERE id = 1');
    await expect(undo()).rejects.toThrow(/1 inactive vendor\(s\), 0 invitation/);
    await db.query(`UPDATE vendors SET is_active = true, vendor_email = 'new@acme.example' WHERE id = 1`);
    await expect(undo()).rejects.toThrow(/0 inactive vendor\(s\), 1 invitation/);
    await db.query(`UPDATE vendors SET vendor_email = 'sales@acme.example' WHERE id = 1`);
    await undo();
    expect(await tablesIn(db)).toContain('conversations');
    await migrator.up();
  });
});
