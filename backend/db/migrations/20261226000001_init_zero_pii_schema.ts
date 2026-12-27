import type { Knex } from 'knex';

/**
 * Initial Zero-PII MySQL 8+ schema migrated cleanly from backend/sql/001_init.sql.
 * Strictly zero personal identifiers, zero client IPs, zero browsing URLs.
 */
export async function up(knex: Knex): Promise<void> {
  // 1. Daily aggregate cohort telemetry (keyed solely by non-identifying coarse buckets)
  await knex.schema.createTable('daily_cohort_stats', (t) => {
    t.date('stat_date_utc').notNullable();
    t.enu('streak_bucket', ['0d', '1-3d', '4-7d', '8-14d', '15-30d', '31-60d', '61-90d', '90d+'], {
      useNative: true,
      enumName: 'streak_bucket_enum',
    }).notNullable();
    t.enu('locale', ['fa', 'en'], {
      useNative: true,
      enumName: 'locale_enum',
    }).notNullable();
    t.integer('active_heartbeats').unsigned().notNullable().defaultTo(0);
    t.bigInteger('urges_blocked_total').unsigned().notNullable().defaultTo(0);
    t.bigInteger('lock_bypass_attempts_total').unsigned().notNullable().defaultTo(0);
    t.timestamp('updated_at').notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
    t.primary(['stat_date_utc', 'streak_bucket', 'locale']);
    t.engine('InnoDB');
    t.charset('utf8mb4');
    t.collate('utf8mb4_unicode_ci');
  });

  // 2. Anonymous community blocklist domain reports (moderation queue)
  await knex.schema.createTable('blocklist_reports', (t) => {
    t.bigIncrements('id').unsigned().primary();
    t.string('domain_normalized', 255).notNullable();
    t.enu('category', ['adult', 'gambling', 'social_trigger', 'other'], {
      useNative: true,
      enumName: 'report_category_enum',
    })
      .notNullable()
      .defaultTo('adult');
    t.integer('report_count').unsigned().notNullable().defaultTo(1);
    t.enu('status', ['pending', 'approved', 'rejected'], {
      useNative: true,
      enumName: 'report_status_enum',
    })
      .notNullable()
      .defaultTo('pending');
    t.specificType('is_published', 'TINYINT(1)').notNullable().defaultTo(0);
    t.timestamp('first_reported_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_reported_at')
      .notNullable()
      .defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
    t.unique(['domain_normalized'], { indexName: 'uq_domain_normalized' });
    t.index(['status', 'is_published'], 'idx_status_published');
    t.engine('InnoDB');
    t.charset('utf8mb4');
    t.collate('utf8mb4_unicode_ci');
  });

  // 3. Compiled blocklist release metadata (for ETag / SHA-256 verification)
  await knex.schema.createTable('blocklist_releases', (t) => {
    t.increments('id').unsigned().primary();
    t.string('version', 32).notNullable();
    t.specificType('sha256_hex', 'CHAR(64)').notNullable();
    t.integer('domain_count').unsigned().notNullable();
    t.integer('gzip_bytes').unsigned().notNullable();
    t.specificType('is_active', 'TINYINT(1)').notNullable().defaultTo(1);
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.unique(['version'], { indexName: 'uq_version' });
    t.index(['is_active'], 'idx_active');
    t.engine('InnoDB');
    t.charset('utf8mb4');
    t.collate('utf8mb4_unicode_ci');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('blocklist_releases');
  await knex.schema.dropTableIfExists('blocklist_reports');
  await knex.schema.dropTableIfExists('daily_cohort_stats');
}
