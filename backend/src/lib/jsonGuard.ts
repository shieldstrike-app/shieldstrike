import type { IncomingMessage } from 'node:http';
import { AppError } from './AppError.js';

export const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KiB hard cap

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively verifies that a parsed JSON value contains no prototype-pollution keys
 * (`__proto__`, `constructor`, `prototype`).
 */
export function assertNoDangerousKeys(value: unknown, depth = 0): void {
  if (depth > 20) {
    throw new AppError(400, 'PAYLOAD_TOO_DEEP');
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoDangerousKeys(item, depth + 1);
    }
    return;
  }
  const keys = Object.getOwnPropertyNames(value);
  for (const key of keys) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      throw new AppError(400, 'INVALID_PAYLOAD_KEYS');
    }
    assertNoDangerousKeys((value as Record<string, unknown>)[key], depth + 1);
  }
}

/**
 * Parses a JSON text payload with a strict 64 KiB byte limit and rejects dangerous keys
 * during parsing so prototype pollution cannot occur at any layer.
 */
export function parseSafeJson(rawText: string): unknown {
  const byteLength = Buffer.byteLength(rawText, 'utf8');
  if (byteLength > MAX_JSON_BODY_BYTES) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE');
  }
  if (rawText.trim().length === 0) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText, (key, value) => {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        throw new AppError(400, 'INVALID_PAYLOAD_KEYS');
      }
      return value;
    });
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(400, 'INVALID_JSON');
  }
  assertNoDangerousKeys(parsed);
  return parsed;
}

/**
 * Reads an HTTP request body up to MAX_JSON_BODY_BYTES, aborting immediately on overflow.
 */
export async function readBoundedRawBody(
  req: IncomingMessage,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<Buffer> {
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE');
    }
  }

  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      total += buf.length;
      if (total > maxBytes) {
        fail(new AppError(413, 'PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });

    req.on('aborted', () => {
      fail(new AppError(400, 'REQUEST_ABORTED'));
    });

    req.on('error', () => {
      fail(new AppError(400, 'REQUEST_STREAM_ERROR'));
    });
  });
}
