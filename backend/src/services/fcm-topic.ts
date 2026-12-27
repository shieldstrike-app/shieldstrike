import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { AppError } from '../lib/AppError.js';

export interface FcmServiceAccount {
  readonly client_email: string;
  readonly private_key: string;
  readonly token_uri?: string;
}

export interface FcmTopicBroadcastInput {
  readonly projectId: string;
  readonly serviceAccount: FcmServiceAccount;
  readonly topic: string;
  readonly title: string;
  readonly body: string;
  readonly data?: Record<string, string>;
}

const VALID_TOPIC_RE = /^cohort_[a-z0-9_]{2,48}$/;
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';

function base64UrlEncode(input: Buffer | string): string {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Signs a short-lived RS256 OAuth2 service-account JWT using Node's native crypto module.
 */
export function createFcmOAuthJwt(
  serviceAccount: FcmServiceAccount,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: FCM_SCOPE,
      aud: serviceAccount.token_uri || DEFAULT_TOKEN_URI,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(serviceAccount.private_key));
  return `${signingInput}.${signature}`;
}

export async function loadFcmServiceAccount(filePath: string): Promise<FcmServiceAccount> {
  if (!filePath) {
    throw new AppError(503, 'FCM_NOT_CONFIGURED');
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<FcmServiceAccount>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new AppError(500, 'FCM_SERVICE_ACCOUNT_INVALID');
  }
  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key,
    token_uri: parsed.token_uri || DEFAULT_TOKEN_URI,
  };
}

async function fetchOAuthAccessToken(
  serviceAccount: FcmServiceAccount,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const assertion = createFcmOAuthJwt(serviceAccount);
  const tokenUri = serviceAccount.token_uri || DEFAULT_TOKEN_URI;
  const form = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetchFn(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new AppError(502, 'FCM_OAUTH_FAILED');
  }
  const json = (await res.json()) as { access_token?: unknown };
  if (typeof json.access_token !== 'string' || !json.access_token) {
    throw new AppError(502, 'FCM_OAUTH_TOKEN_MISSING');
  }
  return json.access_token;
}

/**
 * Broadcasts a neutral stealth notification to an anonymous cohort FCM topic (HTTP v1 API).
 * Zero device tokens or user identifiers are ever stored or addressed.
 */
export async function broadcastCohortTopic(
  input: FcmTopicBroadcastInput,
  fetchFn: typeof fetch = fetch,
): Promise<{ messageName: string }> {
  if (!VALID_TOPIC_RE.test(input.topic)) {
    throw new AppError(400, 'INVALID_FCM_TOPIC');
  }
  if (!input.projectId.trim()) {
    throw new AppError(503, 'FCM_NOT_CONFIGURED');
  }

  const accessToken = await fetchOAuthAccessToken(input.serviceAccount, fetchFn);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(input.projectId)}/messages:send`;

  const response = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        topic: input.topic,
        notification: {
          title: input.title,
          body: input.body,
        },
        android: {
          priority: 'normal',
          notification: {
            visibility: 'PRIVATE',
          },
        },
        ...(input.data ? { data: input.data } : {}),
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new AppError(502, 'FCM_BROADCAST_FAILED');
  }

  const body = (await response.json()) as { name?: unknown };
  return {
    messageName: typeof body.name === 'string' ? body.name : 'sent',
  };
}
