// Command line for migrations: npm run db:migrate | db:migrate:undo | db:status
require('dotenv').config();
const { sequelize } = require('../src/config/db');
const { createMigrator } = require('../src/db/migrator');

async function main(command) {
  const migrator = createMigrator(sequelize);

  if (command === 'up') {
    const applied = await migrator.up();
    console.log(applied.length ? `Applied: ${applied.map((m) => m.name).join(', ')}` : 'Already up to date');
  } else if (command === 'down') {
    const reverted = await migrator.down();
    console.log(reverted.length ? `Reverted: ${reverted.map((m) => m.name).join(', ')}` : 'Nothing to revert');
  } else if (command === 'status') {
    const executed = await migrator.executed();
    const pending = await migrator.pending();
    console.log(`Executed (${executed.length}): ${executed.map((m) => m.name).join(', ') || '-'}`);
    console.log(`Pending  (${pending.length}): ${pending.map((m) => m.name).join(', ') || '-'}`);
  } else {
    throw new Error(`Unknown command "${command}". Use up, down or status.`);
  }
}

main(process.argv[2])
  .catch((err) => {
    console.error(`Migration failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
