/**
 * Zero-PII structured logger.
 * Strips any accidental sensitive or identifying keys (IPs, headers, emails, chat IDs,
 * OTPs, tokens, cookies, raw DB messages) before serializing operational log lines.
 */

const FORBIDDEN_LOG_KEYS = new Set([
  'ip',
  'remoteaddress',
  'x-forwarded-for',
  'x-real-ip',
  'user-agent',
  'useragent',
  'destination',
  'email',
  'chatid',
  'chat_id',
  'otp',
  'code_plain',
  'token',
  'password',
  'pass',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
  'rawbody',
  'anon_id',
  'anonid',
]);

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (FORBIDDEN_LOG_KEYS.has(key.toLowerCase())) {
      continue;
    }
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = value;
    }
  }
  return clean;
}

function emit(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>): void {
  if (process.env.NODE_ENV === 'test' && level === 'info') {
    return;
  }
  const line = JSON.stringify({
    level,
    ts: new Date().toISOString(),
    event,
    ...sanitizeMeta(meta),
  });
  if (level === 'error') {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

export const logger = {
  info: (event: string, meta?: Record<string, unknown>) => emit('info', event, meta),
  warn: (event: string, meta?: Record<string, unknown>) => emit('warn', event, meta),
  error: (event: string, meta?: Record<string, unknown>) => emit('error', event, meta),
};
