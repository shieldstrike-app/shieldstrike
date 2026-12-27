import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Knex } from 'knex';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createKnexConfig(): Knex.Config {
  return {
    client: 'mysql2',
    connection: {
      host: process.env.MYSQL_HOST || '127.0.0.1',
      port: Number(process.env.MYSQL_PORT || 3306),
      database: process.env.MYSQL_DATABASE || 'shieldstrike',
      user: process.env.MYSQL_USER || 'shieldstrike_app',
      password: process.env.MYSQL_PASSWORD || '',
      supportBigNumbers: true,
      bigNumberStrings: true,
      dateStrings: true,
      timezone: 'Z',
      charset: 'utf8mb4',
    },
    pool: {
      min: Number(process.env.MYSQL_POOL_MIN || 2),
      max: Number(process.env.MYSQL_POOL_MAX || 10),
    },
    migrations: {
      directory: path.join(__dirname, 'db', 'migrations'),
      tableName: 'knex_migrations',
      loadExtensions: ['.ts', '.js'],
    },
  };
}

const config: Knex.Config = createKnexConfig();

export default config;
