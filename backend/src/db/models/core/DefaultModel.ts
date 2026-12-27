import knexFactory, { type Knex } from 'knex';
import { Model } from 'objection';
import { loadConfig } from '../../../config.js';

let pool: Knex | null = null;

/**
 * Sole runtime Knex pool binding (BIE v3.1.4 invariant).
 * All runtime queries, upserts, aggregations, and transactions MUST execute
 * through Objection.js models (`Model.query(trx)` / `DefaultModel.transaction()`).
 */
export function db(): Knex {
  if (!pool) {
    const cfg = loadConfig();
    pool = knexFactory({
      client: 'mysql2',
      connection: {
        host: cfg.mysql.host,
        port: cfg.mysql.port,
        database: cfg.mysql.database,
        user: cfg.mysql.user,
        password: cfg.mysql.password,
        supportBigNumbers: true,
        bigNumberStrings: true,
        dateStrings: true,
        timezone: 'Z',
        charset: 'utf8mb4',
      },
      pool: {
        min: cfg.mysql.poolMin,
        max: cfg.mysql.poolMax,
      },
    });
    DefaultModel.knex(pool);
  }
  return pool;
}

export function bindCustomKnexForTests(customKnex: Knex): void {
  pool = customKnex;
  DefaultModel.knex(customKnex);
}

export async function destroyDb(): Promise<void> {
  if (pool) {
    const toDestroy = pool;
    pool = null;
    await toDestroy.destroy();
  }
}

/**
 * Explicit MySQL TINYINT(1) boolean normalization (never `!== false`).
 */
export function isMySqlTinyIntTrue(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

export class DefaultModel extends Model {
  static get useLimitInFirst(): boolean {
    return true;
  }
}

export default DefaultModel;
