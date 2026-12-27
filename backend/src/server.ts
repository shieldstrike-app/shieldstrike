import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { db, destroyDb } from './db/models/core/DefaultModel.js';
import { logger } from './lib/logger.js';

async function start(): Promise<void> {
  const config = loadConfig();

  // Initialize sole Knex pool binding once on startup
  db();

  const { app, waitForInFlightDrain } = createApp({ config });
  const server = app.listen(config.port, config.host, () => {
    logger.info('server.listening', {
      host: config.host,
      port: config.port,
      nodeEnv: config.nodeEnv,
    });
  });

  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('server.shutdown_start', { signal });

    try {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await waitForInFlightDrain(10_000);
    } finally {
      // BIE v3.1.4 invariant: destroy MySQL pool LAST after intake stops and in-flight work settles.
      await destroyDb();
      logger.info('server.shutdown_complete', { signal });
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

start().catch(async (err) => {
  logger.error('server.boot_failed', {
    errName: err instanceof Error ? err.name : 'UnknownError',
  });
  await destroyDb();
  process.exit(1);
});
