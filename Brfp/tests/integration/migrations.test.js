// The migrations themselves, on throwaway databases:
// - they build exactly the schema the models describe (so models and migrations cannot drift);
// - up → down → up works on an empty database;
// - a database created earlier by sync() is adopted with its data;
// - the baseline refuses to drop tables that hold data, or to guess about a partial schema.

const SYNC_DB = 'rfp_mig_sync_test';
const MIGRATED_DB = 'rfp_mig_up_test';
const PARTIAL_DB = 'rfp_mig_partial_test';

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
  await recreateDatabases([SYNC_DB, MIGRATED_DB, PARTIAL_DB]);

  ({ sequelize: syncDb } = require('../../src/config/db'));
  ['vendorModel', 'conversationModel', 'EmailReply', 'procurementRequest', 'templateModal', 'index'].forEach((m) =>
    require(`../../src/models/${m}`)
  );
  Vendor = require('../../src/models/vendorModel');
  await syncDb.sync({ force: true }); // what the app did before P0.6

  migratedDb = connect(MIGRATED_DB);
  await createMigrator(migratedDb).up();
});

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

test('up → down → up on an empty database ends with the same schema', async () => {
  const migrator = createMigrator(migratedDb);
  const before = await schemaOf(migratedDb);

  await migrator.down({ to: 0 });
  expect(await tablesIn(migratedDb)).toEqual(['SequelizeMeta']);
  expect(await migrator.executed()).toEqual([]);

  await migrator.up();
  expect(await schemaOf(migratedDb)).toEqual(before);
});

test('a database created by sync() before P0.6 is adopted, and its data is kept', async () => {
  // The index is declared on the model now, so sync() creates it; the old code never did.
  await syncDb.query('DROP INDEX email_replies_procurement_request_id');
  await Vendor.create({ vendor_name: 'Acme', vendor_email: 'sales@acme.example', description: 'IT' });
  const migrator = createMigrator(syncDb);

  const applied = await migrator.up();

  expect(applied.map((m) => m.name)).toEqual([
    '0001-baseline.js',
    '0002-index-email-replies-procurement-request-id.js',
  ]);
  expect(await Vendor.count()).toBe(1);
  expect(await schemaOf(syncDb)).toEqual(await schemaOf(migratedDb));
});

test('undoing the baseline is refused while tables hold data', async () => {
  const migrator = createMigrator(syncDb);

  await expect(migrator.down({ to: 0 })).rejects.toThrow(/Refusing to undo the baseline: table "vendors" has 1 row/);

  expect(await Vendor.count()).toBe(1);
  // 0002 (the index) was undone before the baseline refused; up() puts it back.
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
