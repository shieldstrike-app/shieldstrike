import { strict as assert } from 'node:assert';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface HttpContractResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export interface HttpContractCase {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  status: number;
  check?: (res: HttpContractResponse) => void | Promise<void>;
}

export interface CheckHttpOptions {
  timeoutMs?: number;
  maxBytes?: number;
  allowUnspecifiedHost?: boolean;
}

type ServerLike = {
  address: () => string | AddressInfo | null;
};

/**
 * Self-contained loopback HTTP contract helper for isolated integration tests.
 * Requires an explicit loopback address (127.0.0.1 / ::1). For Ultimate Express
 * listeners whose address() omits host, pass `{ allowUnspecifiedHost: true }`
 * only after binding 127.0.0.1 explicitly.
 */
export async function checkHttp(
  server: ServerLike | Partial<AddressInfo>,
  cases: readonly HttpContractCase[],
  { timeoutMs = 2000, maxBytes = 65536, allowUnspecifiedHost = false }: CheckHttpOptions = {},
): Promise<number> {
  const rawAddr =
    typeof (server as ServerLike)?.address === 'function'
      ? (server as ServerLike).address()
      : (server as Partial<AddressInfo>);
  const addr = typeof rawAddr === 'object' && rawAddr !== null ? rawAddr : null;

  if (!addr || !Number.isInteger(addr.port) || (addr.port ?? 0) < 1) {
    throw new Error('Use an isolated HTTP server listening on loopback (127.0.0.1 / ::1)');
  }

  let host = addr.address;
  if (host === undefined) {
    if (!allowUnspecifiedHost) {
      throw new Error(
        'Server address() omitted host; bind 127.0.0.1 explicitly and pass { allowUnspecifiedHost: true }',
      );
    }
    host = '127.0.0.1';
  }
  if (host !== '127.0.0.1' && host !== '::1') {
    throw new Error('Use an isolated HTTP server listening on loopback (127.0.0.1 / ::1)');
  }

  for (const n of [timeoutMs, maxBytes]) {
    if (!Number.isSafeInteger(n) || n < 1 || n > 2_147_483_647) {
      throw new RangeError('Invalid bound');
    }
  }
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error('Provide at least one case');
  }

  for (const [i, c] of cases.entries()) {
    const label = `HTTP case ${i + 1}`;
    if (!Number.isInteger(c.status) || typeof c.path !== 'string' || !/^\/(?!\/)/.test(c.path)) {
      throw new Error(`${label} needs an origin path and expected status`);
    }
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await new Promise<HttpContractResponse>((resolve, reject) => {
      const req = request(
        {
          hostname: host,
          port: addr.port,
          path: c.path,
          method: c.method ?? 'GET',
          headers: c.headers ?? {},
          agent: false,
          signal,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('error', reject);
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) {
              reject(new Error(`${label} exceeded response limit`));
              res.destroy();
            } else {
              chunks.push(chunk);
            }
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
          res.on('close', () => {
            if (!res.complete) {
              reject(new Error(`${label} incomplete response`));
            }
          });
        },
      );
      req.on('error', reject);
      req.on('upgrade', (_res, socket) => {
        socket.destroy();
        reject(new Error(`${label} unexpected protocol upgrade`));
      });
      req.end(c.body);
    });
    assert.equal(response.status, c.status, `${label} status mismatch`);
    if (c.check) {
      await c.check(response);
    }
  }
  return cases.length;
}
