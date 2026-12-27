-- ShieldStrike Zero-PII MySQL 8+ Initial Schema
-- Strictly zero personal identifiers, zero IPs, zero browsing URLs.

CREATE DATABASE IF NOT EXISTS shieldstrike
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE shieldstrike;

-- 1. Daily aggregate cohort telemetry (strictly non-identifying buckets)
CREATE TABLE IF NOT EXISTS daily_cohort_stats (
  stat_date_utc DATE NOT NULL,
  streak_bucket ENUM('0d','1-3d','4-7d','8-14d','15-30d','31-60d','61-90d','90d+') NOT NULL,
  locale ENUM('fa','en') NOT NULL,
  active_heartbeats INT UNSIGNED NOT NULL DEFAULT 0,
  urges_blocked_total BIGINT UNSIGNED NOT NULL DEFAULT 0,
  lock_bypass_attempts_total BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (stat_date_utc, streak_bucket, locale)
) ENGINE=InnoDB;

-- 2. Anonymous community blocklist domain reports (moderation queue)
CREATE TABLE IF NOT EXISTS blocklist_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  domain_normalized VARCHAR(255) NOT NULL,
  category ENUM('adult','gambling','social_trigger','other') NOT NULL DEFAULT 'adult',
  report_count INT UNSIGNED NOT NULL DEFAULT 1,
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  is_published TINYINT(1) NOT NULL DEFAULT 0,
  first_reported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_reported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_domain_normalized (domain_normalized),
  KEY idx_status_published (status, is_published)
) ENGINE=InnoDB;

-- 3. Compiled blocklist release metadata (for ETag / SHA-256 verification)
CREATE TABLE IF NOT EXISTS blocklist_releases (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  version VARCHAR(32) NOT NULL,
  sha256_hex CHAR(64) NOT NULL,
  domain_count INT UNSIGNED NOT NULL,
  gzip_bytes INT UNSIGNED NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_version (version),
  KEY idx_active (is_active)
) ENGINE=InnoDB;
