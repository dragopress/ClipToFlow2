import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type OAuthProviderId = 'facebook' | 'instagram' | 'tiktok' | 'youtube' | 'aistudio';

export interface OAuthProviderSpec {
  id: OAuthProviderId;
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  configIdEnv?: string;
  clientIdParam: 'client_id' | 'client_key';
  consoleUrl: string;
  usePkce?: boolean;
  extraAuthParams?: Record<string, string>;
}

export const OAUTH_PROVIDERS: Record<OAuthProviderId, OAuthProviderSpec> = {
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    scope: 'public_profile',
    clientIdEnv: 'FACEBOOK_CLIENT_ID',
    clientSecretEnv: 'FACEBOOK_CLIENT_SECRET',
    clientIdParam: 'client_id',
    consoleUrl: 'https://developers.facebook.com/apps/',
  },
  instagram: {
    id: 'instagram',
    label: 'Instagram',
    authorizeUrl: 'https://www.facebook.com/v27.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v27.0/oauth/access_token',
    scope:
      'instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_insights,pages_show_list,pages_read_engagement',
    clientIdEnv: 'INSTAGRAM_CLIENT_ID',
    clientSecretEnv: 'INSTAGRAM_CLIENT_SECRET',
    configIdEnv: 'INSTAGRAM_CONFIG_ID',
    clientIdParam: 'client_id',
    consoleUrl: 'https://developers.facebook.com/apps/',
    extraAuthParams: {
      display: 'page',
      extras: JSON.stringify({ setup: { channel: 'IG_API_ONBOARDING' } }),
    },
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    authorizeUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scope: 'user.info.basic',
    clientIdEnv: 'TIKTOK_CLIENT_KEY',
    clientSecretEnv: 'TIKTOK_CLIENT_SECRET',
    clientIdParam: 'client_key',
    consoleUrl: 'https://developers.tiktok.com/apps/',
  },
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope:
      'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly openid profile',
    clientIdEnv: 'YOUTUBE_CLIENT_ID',
    clientSecretEnv: 'YOUTUBE_CLIENT_SECRET',
    clientIdParam: 'client_id',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
    extraAuthParams: { access_type: 'offline', prompt: 'consent' },
  },
  aistudio: {
    id: 'aistudio',
    label: 'AI Studio',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'openid profile email',
    clientIdEnv: 'GOOGLE_OAUTH_CLIENT_ID',
    clientSecretEnv: 'GOOGLE_OAUTH_CLIENT_SECRET',
    clientIdParam: 'client_id',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
    extraAuthParams: { prompt: 'select_account' },
  },
};

export function isOAuthProviderId(value: string): value is OAuthProviderId {
  return value in OAUTH_PROVIDERS;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

interface PendingStateEntry {
  provider: OAuthProviderId;
  nonceHash: string;
  codeVerifier?: string;
  expiresAt: number;
}

export interface ConnectedInstagramPage {
  pageId: string;
  pageName: string;
  instagramBusinessAccountId?: string;
  instagramUsername?: string;
}

export interface ConnectedAccountInfo {
  provider: OAuthProviderId;
  displayName?: string;
  accountId?: string;
  pageId?: string;
  pageName?: string;
  instagramBusinessAccountId?: string;
  pages?: ConnectedInstagramPage[];
  connectedAt: string;
}

interface ProviderSessionRecord {
  accessToken: string;
  pageTokens?: Record<string, string>;
  account: ConnectedAccountInfo;
}

interface SessionEntry {
  providers: Partial<Record<OAuthProviderId, ProviderSessionRecord>>;
  expiresAt: number;
}

interface RuntimeCredentialRecord {
  clientId: string;
  clientSecret: string;
  configId?: string;
  updatedAt: string;
}

const RUNTIME_CREDS_FILE = path.resolve(process.cwd(), '.oauth.local.json');

const globalStore = globalThis as typeof globalThis & {
  __clipflowOAuthPendingStates?: Map<string, PendingStateEntry>;
  __clipflowOAuthSessions?: Map<string, SessionEntry>;
  __clipflowOAuthRuntimeCreds?: Partial<Record<OAuthProviderId, RuntimeCredentialRecord>>;
  __clipflowOAuthRuntimeCredsLoaded?: boolean;
};

const pendingStates: Map<string, PendingStateEntry> = (globalStore.__clipflowOAuthPendingStates ??= new Map());
const sessions: Map<string, SessionEntry> = (globalStore.__clipflowOAuthSessions ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

function getRuntimeCredsStore(): Partial<Record<OAuthProviderId, RuntimeCredentialRecord>> {
  if (!globalStore.__clipflowOAuthRuntimeCreds) {
    globalStore.__clipflowOAuthRuntimeCreds = {};
  }
  if (!globalStore.__clipflowOAuthRuntimeCredsLoaded) {
    globalStore.__clipflowOAuthRuntimeCredsLoaded = true;
    try {
      if (fs.existsSync(RUNTIME_CREDS_FILE)) {
        const raw = JSON.parse(fs.readFileSync(RUNTIME_CREDS_FILE, 'utf8')) as unknown;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
            if (!isOAuthProviderId(k) || !v || typeof v !== 'object') continue;
            const rec = v as Partial<RuntimeCredentialRecord>;
            const clientId = sanitizeOAuthCredential(rec.clientId);
            const clientSecret = sanitizeOAuthCredential(rec.clientSecret);
            const configId = sanitizeOAuthCredential(rec.configId) ?? undefined;
            if (clientId && clientSecret) {
              globalStore.__clipflowOAuthRuntimeCreds[k] = {
                clientId,
                clientSecret,
                ...(configId ? { configId } : {}),
                updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
              };
            }
          }
        }
      }
    } catch {
      // Ignore unreadable/corrupt local creds file and keep in-memory store empty
    }
  }
  return globalStore.__clipflowOAuthRuntimeCreds;
}

function persistRuntimeCreds(store: Partial<Record<OAuthProviderId, RuntimeCredentialRecord>>): void {
  try {
    const tmpPath = `${RUNTIME_CREDS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, RUNTIME_CREDS_FILE);
  } catch {
    // Non-fatal in read-only runtimes; credentials stay active in memory
  }
}

export function sanitizeOAuthCredential(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

export function maskOAuthClientId(clientId: string): string {
  if (clientId.length <= 6) return '••••';
  return `••••${clientId.slice(-4)}`;
}

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function createOAuthState(
  provider: OAuthProviderId,
  codeVerifier?: string
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    provider,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { ok: true; provider: OAuthProviderId; codeVerifier?: string } | { ok: false } {
  if (!incomingState || !cookieNonce) return { ok: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { ok: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { ok: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const matched =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!matched) return { ok: false };

  return {
    ok: true,
    provider: entry.provider,
    codeVerifier: entry.codeVerifier,
  };
}

export function saveProviderSession(
  existingSessionId: string | undefined,
  provider: OAuthProviderId,
  accessToken: string,
  account: ConnectedAccountInfo,
  pageTokens?: Record<string, string>
): string {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  const sessionId =
    existingSessionId && sessions.has(existingSessionId)
      ? existingSessionId
      : crypto.randomBytes(32).toString('hex');

  if (!sessions.has(sessionId)) {
    while (sessions.size >= MAX_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (!oldestKey) break;
      sessions.delete(oldestKey);
    }
  }

  const prev = sessions.get(sessionId);
  sessions.set(sessionId, {
    providers: {
      ...(prev?.providers ?? {}),
      [provider]: { accessToken, pageTokens, account },
    },
    expiresAt: now + SESSION_TTL_MS,
  });
  return sessionId;
}

export function selectInstagramPageInSession(
  sessionId: string | undefined,
  pageId: string
): ConnectedAccountInfo | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  const rec = entry.providers.instagram;
  if (!rec?.account.pages?.length) return null;
  const target = rec.account.pages.find((p) => p.pageId === pageId);
  if (!target) return null;
  rec.account = {
    ...rec.account,
    pageId: target.pageId,
    pageName: target.pageName,
    instagramBusinessAccountId: target.instagramBusinessAccountId,
    accountId: target.instagramBusinessAccountId || target.pageId,
    displayName: target.instagramUsername ? `@${target.instagramUsername}` : target.pageName,
  };
  return rec.account;
}

export function getConnectedAccounts(
  sessionId: string | undefined
): Partial<Record<OAuthProviderId, ConnectedAccountInfo>> {
  if (!sessionId) return {};
  const entry = sessions.get(sessionId);
  if (!entry) return {};
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return {};
  }
  const result: Partial<Record<OAuthProviderId, ConnectedAccountInfo>> = {};
  for (const [k, rec] of Object.entries(entry.providers) as Array<
    [OAuthProviderId, ProviderSessionRecord | undefined]
  >) {
    if (rec?.account) result[k] = rec.account;
  }
  return result;
}

export function getProviderSessionRecord(
  sessionId: string | undefined,
  provider: OAuthProviderId
): ProviderSessionRecord | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry.providers[provider] ?? null;
}

export function removeProviderFromSession(
  sessionId: string | undefined,
  provider?: OAuthProviderId
): void {
  if (!sessionId) return;
  if (!provider) {
    sessions.delete(sessionId);
    return;
  }
  const entry = sessions.get(sessionId);
  if (!entry) return;
  delete entry.providers[provider];
  if (Object.keys(entry.providers).length === 0) {
    sessions.delete(sessionId);
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  provider?: OAuthProviderId,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider,
        error: errorMessage || 'Authentication failed',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window will close automatically.'
    : 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>ClipFlow OAuth</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

export function setRuntimeProviderCredentials(
  providerId: OAuthProviderId,
  rawClientId: unknown,
  rawClientSecret: unknown,
  options?: { persist?: boolean; configId?: unknown }
): { ok: true; clientIdHint: string; hasConfigId: boolean } | { ok: false; error: string } {
  const clientId = sanitizeOAuthCredential(rawClientId);
  const clientSecret = sanitizeOAuthCredential(rawClientSecret);
  if (!clientId || !clientSecret) {
    return { ok: false, error: 'Both Client ID and Client Secret are required and must be valid single-line values.' };
  }
  const configId = sanitizeOAuthCredential(options?.configId) ?? undefined;
  const store = getRuntimeCredsStore();
  store[providerId] = {
    clientId,
    clientSecret,
    ...(configId ? { configId } : {}),
    updatedAt: new Date().toISOString(),
  };
  if (options?.persist !== false) {
    persistRuntimeCreds(store);
  }
  return { ok: true, clientIdHint: maskOAuthClientId(clientId), hasConfigId: Boolean(configId) };
}

export function clearRuntimeProviderCredentials(
  providerId: OAuthProviderId,
  options?: { persist?: boolean }
): void {
  const store = getRuntimeCredsStore();
  delete store[providerId];
  if (options?.persist !== false) {
    persistRuntimeCreds(store);
  }
}

export function resolveProviderCredentials(providerId: OAuthProviderId): {
  clientId: string;
  clientSecret: string;
  configId?: string;
  source: 'env' | 'settings';
} | null {
  const spec = OAUTH_PROVIDERS[providerId];
  const envConfigId = spec.configIdEnv ? process.env[spec.configIdEnv]?.trim() || undefined : undefined;
  const envId = process.env[spec.clientIdEnv]?.trim();
  const envSecret = process.env[spec.clientSecretEnv]?.trim();
  const saved = getRuntimeCredsStore()[providerId];
  if (envId && envSecret) {
    return {
      clientId: envId,
      clientSecret: envSecret,
      configId: envConfigId ?? saved?.configId,
      source: 'env',
    };
  }
  if (saved?.clientId && saved.clientSecret) {
    return {
      clientId: saved.clientId,
      clientSecret: saved.clientSecret,
      configId: envConfigId ?? saved.configId,
      source: 'settings',
    };
  }
  return null;
}

export function getProviderConfigStatus(providerId: OAuthProviderId): {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  envVars: [string, string];
  clientIdHint: string | null;
  hasConfigId: boolean;
  configIdHint: string | null;
  scope: string;
  consoleUrl: string;
} {
  const spec = OAUTH_PROVIDERS[providerId];
  const resolved = resolveProviderCredentials(providerId);
  const envConfigId = spec.configIdEnv ? process.env[spec.configIdEnv]?.trim() || undefined : undefined;
  const effectiveConfigId = resolved?.configId ?? envConfigId;
  return {
    configured: Boolean(resolved),
    source: resolved?.source ?? 'none',
    envVars: [spec.clientIdEnv, spec.clientSecretEnv],
    clientIdHint: resolved ? maskOAuthClientId(resolved.clientId) : null,
    hasConfigId: Boolean(effectiveConfigId),
    configIdHint: effectiveConfigId ? maskOAuthClientId(effectiveConfigId) : null,
    scope: spec.scope,
    consoleUrl: spec.consoleUrl,
  };
}
