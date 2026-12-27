import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as initialMigration from '../db/migrations/20261226000001_init_zero_pii_schema.js';
import BlocklistRelease from '../src/db/models/BlocklistRelease.js';
import BlocklistReport from '../src/db/models/BlocklistReport.js';
import { isMySqlTinyIntTrue } from '../src/db/models/core/DefaultModel.js';
import DailyCohortStat, { ALLOWED_STREAK_BUCKETS } from '../src/db/models/DailyCohortStat.js';
import { normalizeDomain, pruneCoveredSubdomains } from '../src/lib/domain.js';
import { loadContentBundle } from '../src/services/contentService.js';
import { broadcastCohortTopic, createFcmOAuthJwt } from '../src/services/fcm-topic.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');

const FORBIDDEN_PERSIAN_PHRASES = [
  'پناهگاه شبانه',
  'قفل اصطکاک',
  'موانع دفع‌شده',
  'نبض بهبودی',
] as const;

describe('Objection.js models, Knex migrations, domain utils, content hygiene, and FCM JWT', () => {
  it('defines exact table names, PK columns, and safe MySQL TINYINT(1) normalization', () => {
    expect(DailyCohortStat.tableName).toBe('daily_cohort_stats');
    expect(DailyCohortStat.idColumn).toEqual(['stat_date_utc', 'streak_bucket', 'locale']);
    expect(BlocklistReport.tableName).toBe('blocklist_reports');
    expect(BlocklistReport.idColumn).toBe('id');
    expect(BlocklistRelease.tableName).toBe('blocklist_releases');
    expect(BlocklistRelease.idColumn).toBe('id');

    expect(typeof initialMigration.up).toBe('function');
    expect(typeof initialMigration.down).toBe('function');

    expect(isMySqlTinyIntTrue(1)).toBe(true);
    expect(isMySqlTinyIntTrue(true)).toBe(true);
    expect(isMySqlTinyIntTrue('1')).toBe(true);
    expect(isMySqlTinyIntTrue(0)).toBe(false);
    expect(isMySqlTinyIntTrue(false)).toBe(false);
    expect(isMySqlTinyIntTrue(null)).toBe(false);
    expect(isMySqlTinyIntTrue(undefined)).toBe(false);
  });

  it('normalizes domains and prunes redundant subdomains accurately', () => {
    expect(normalizeDomain('https://WWW.Example.COM:8080/path?q=1')).toBe('example.com');
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('127.0.0.1')).toBeNull();
    expect(normalizeDomain('not a domain')).toBeNull();

    const pruned = pruneCoveredSubdomains([
      'example.com',
      'm.example.com',
      'cdn.deep.example.com',
      'sub.other.org',
      'deep.sub.other.org',
      'other.net',
    ]);
    expect(pruned).toEqual(['example.com', 'other.net', 'sub.other.org']);
  });

  it('ships >= 30 bilingual lessons covering all 8 cohorts with zero forbidden phrases', async () => {
    const contentDir = path.join(BACKEND_ROOT, 'data', 'content');
    const fa = await loadContentBundle(contentDir, 'fa');
    const en = await loadContentBundle(contentDir, 'en');

    expect(fa.bundle.lessons.length).toBeGreaterThanOrEqual(30);
    expect(en.bundle.lessons.length).toBe(fa.bundle.lessons.length);

    const faCohorts = new Set(fa.bundle.lessons.map((l) => l.cohort));
    const enCohorts = new Set(en.bundle.lessons.map((l) => l.cohort));
    for (const bucket of ALLOWED_STREAK_BUCKETS) {
      expect(faCohorts.has(bucket), `fa missing cohort ${bucket}`).toBe(true);
      expect(enCohorts.has(bucket), `en missing cohort ${bucket}`).toBe(true);
    }

    for (const lesson of fa.bundle.lessons) {
      const combined = `${lesson.notificationTitle} ${lesson.title} ${lesson.body} ${lesson.action}`;
      for (const forbidden of FORBIDDEN_PERSIAN_PHRASES) {
        expect(combined).not.toContain(forbidden);
      }
      expect(lesson.notificationTitle.length).toBeGreaterThan(5);
    }
  });

  it('validates backend/is-a-dev-register.json syntax, valid IPv4, and absence of placeholders', async () => {
    const raw = await fs.readFile(path.join(BACKEND_ROOT, 'is-a-dev-register.json'), 'utf8');
    expect(raw).not.toContain('YOUR_');

    const parsed = JSON.parse(raw) as {
      repo?: string;
      owner?: { username?: string; email?: string };
      records?: { A?: string[] };
    };
    expect(parsed.owner?.username).toBeTruthy();
    expect(parsed.records?.A?.length).toBeGreaterThan(0);

    for (const ip of parsed.records?.A ?? []) {
      const octets = ip.split('.').map(Number);
      expect(octets).toHaveLength(4);
      expect(octets.every((o) => Number.isInteger(o) && o >= 0 && o <= 255)).toBe(true);
    }
  });

  it('signs valid RS256 OAuth2 JWTs and enforces cohort topic naming for FCM HTTP v1 broadcasts', async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const serviceAccount = {
      client_email: 'shieldstrike-test@example.iam.gserviceaccount.com',
      private_key: privateKey,
    };

    const jwt = createFcmOAuthJwt(serviceAccount, 1_750_000_000);
    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigBuf = Buffer.from(parts[2]!.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    expect(verifier.verify(publicKey, sigBuf)).toBe(true);

    await expect(
      broadcastCohortTopic({
        projectId: 'test-project',
        serviceAccount,
        topic: 'invalid-topic',
        title: 'Note',
        body: 'Body',
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_FCM_TOPIC' });
  });
});
