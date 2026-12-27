import { raw } from 'objection';
import BlocklistRelease from '../db/models/BlocklistRelease.js';
import { db } from '../db/models/core/DefaultModel.js';

export interface HealthSnapshot {
  readonly status: 'ok' | 'degraded';
  readonly db: 'ok' | 'unreachable';
  readonly uptimeSec: number;
}

export interface ServerTimeSnapshot {
  readonly utcEpochMs: number;
  readonly iso: string;
}

export async function defaultCheckDbReachable(): Promise<boolean> {
  try {
    db();
    await BlocklistRelease.query().select(raw('1 as ok')).limit(1).first();
    return true;
  } catch {
    return false;
  }
}

export async function getHealthSnapshot(
  checkDbReachable: () => Promise<boolean> = defaultCheckDbReachable,
): Promise<HealthSnapshot> {
  const dbOk = await checkDbReachable();
  return {
    status: dbOk ? 'ok' : 'degraded',
    db: dbOk ? 'ok' : 'unreachable',
    uptimeSec: Math.floor(process.uptime()),
  };
}

export function getAuthoritativeTime(nowMs: number = Date.now()): ServerTimeSnapshot {
  return {
    utcEpochMs: nowMs,
    iso: new Date(nowMs).toISOString(),
  };
}
