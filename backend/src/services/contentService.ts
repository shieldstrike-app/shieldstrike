import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { StreakBucket } from '../db/models/DailyCohortStat.js';
import { AppError } from '../lib/AppError.js';

export type ContentLocale = 'fa' | 'en';

export interface MicroLesson {
  readonly id: string;
  readonly day: number;
  readonly cohort: StreakBucket;
  readonly topic: string;
  readonly notificationTitle: string;
  readonly title: string;
  readonly body: string;
  readonly action: string;
}

export interface ContentBundle {
  readonly version: string;
  readonly locale: ContentLocale;
  readonly lessons: readonly MicroLesson[];
}

export interface LoadedContentBundle {
  readonly rawJson: string;
  readonly bundle: ContentBundle;
  readonly etag: string;
}

const bundleCache = new Map<string, LoadedContentBundle>();

export function clearContentCacheForTests(): void {
  bundleCache.clear();
}

export async function loadContentBundle(
  contentDir: string,
  locale: ContentLocale,
): Promise<LoadedContentBundle> {
  const filePath = path.join(contentDir, `lessons.${locale}.json`);
  const cached = bundleCache.get(filePath);
  if (cached) {
    return cached;
  }

  let rawJson: string;
  try {
    rawJson = await fs.readFile(filePath, 'utf8');
  } catch {
    throw new AppError(503, 'CONTENT_BUNDLE_UNAVAILABLE');
  }

  let parsed: ContentBundle;
  try {
    parsed = JSON.parse(rawJson) as ContentBundle;
  } catch {
    throw new AppError(500, 'CONTENT_BUNDLE_INVALID');
  }

  const sha256 = crypto.createHash('sha256').update(rawJson, 'utf8').digest('hex');
  const loaded: LoadedContentBundle = {
    rawJson,
    bundle: parsed,
    etag: `"${sha256}"`,
  };
  bundleCache.set(filePath, loaded);
  return loaded;
}
