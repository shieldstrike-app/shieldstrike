import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const parentDir = path.resolve(__dirname, '..');
export const BACKEND_ROOT =
  path.basename(parentDir) === 'dist' ? path.resolve(parentDir, '..') : parentDir;

export interface BackendConfig {
  readonly nodeEnv: string;
  readonly host: string;
  readonly port: number;
  readonly appOrigin: string;
  readonly mysql: {
    readonly host: string;
    readonly port: number;
    readonly database: string;
    readonly user: string;
    readonly password: string;
    readonly poolMin: number;
    readonly poolMax: number;
  };
  readonly telegramBotToken: string;
  readonly smtp: {
    readonly host: string;
    readonly port: number;
    readonly secure: boolean;
    readonly user: string;
    readonly pass: string;
    readonly from: string;
  };
  readonly fcm: {
    readonly projectId: string;
    readonly serviceAccountPath: string;
  };
  readonly paths: {
    readonly compiledBlocklistGz: string;
    readonly communityBlocklistTxt: string;
    readonly contentDir: string;
  };
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BackendConfig {
  return {
    nodeEnv: env.NODE_ENV || 'development',
    host: env.HOST || '127.0.0.1',
    port: parseIntEnv(env.PORT, 4000, 1, 65535),
    appOrigin: env.APP_ORIGIN || 'https://shieldstrike.is-a.dev',
    mysql: {
      host: env.MYSQL_HOST || '127.0.0.1',
      port: parseIntEnv(env.MYSQL_PORT, 3306, 1, 65535),
      database: env.MYSQL_DATABASE || 'shieldstrike',
      user: env.MYSQL_USER || 'shieldstrike_app',
      password: env.MYSQL_PASSWORD || '',
      poolMin: parseIntEnv(env.MYSQL_POOL_MIN, 2, 0, 50),
      poolMax: parseIntEnv(env.MYSQL_POOL_MAX, 10, 1, 100),
    },
    telegramBotToken: (env.TELEGRAM_BOT_TOKEN || '').trim(),
    smtp: {
      host: (env.SMTP_HOST || '').trim(),
      port: parseIntEnv(env.SMTP_PORT, 587, 1, 65535),
      secure: env.SMTP_SECURE === 'true',
      user: (env.SMTP_USER || '').trim(),
      pass: env.SMTP_PASS || '',
      from: (env.SMTP_FROM || '').trim(),
    },
    fcm: {
      projectId: (env.FCM_PROJECT_ID || '').trim(),
      serviceAccountPath: (env.FCM_SERVICE_ACCOUNT_JSON_PATH || '').trim(),
    },
    paths: {
      compiledBlocklistGz: path.join(BACKEND_ROOT, 'data', 'compiled', 'blocklist_latest.json.gz'),
      communityBlocklistTxt: path.join(BACKEND_ROOT, 'data', 'community-blocklist.txt'),
      contentDir: path.join(BACKEND_ROOT, 'data', 'content'),
    },
  };
}
