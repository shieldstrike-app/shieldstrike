import knexFactory from 'knex';
import config from '../knexfile.js';

async function main(): Promise<void> {
  const direction = process.argv[2] || 'latest';
  const knex = knexFactory(config);
  try {
    if (direction === 'rollback') {
      const [batchNo, log] = await knex.migrate.rollback();
      process.stdout.write(`Rolled back batch ${batchNo}: ${log.length} migration(s)\n`);
    } else {
      const [batchNo, log] = await knex.migrate.latest();
      process.stdout.write(`Applied batch ${batchNo}: ${log.length} migration(s)\n`);
    }
  } finally {
    await knex.destroy();
  }
}

main().catch((err) => {
  process.stderr.write(`Migration failed: ${err instanceof Error ? err.name : 'UnknownError'}\n`);
  process.exit(1);
});
