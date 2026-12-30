import crypto from 'node:crypto';
import express, { type Express } from 'express';
import {
  isWhopWebhookTimestampFresh,
  normalizeWhopLedgerBalances,
  normalizeWhopPayout,
  normalizeWhopTransfer,
  reconcileWhopClips,
  sanitizeClipMatchInputs,
  summarizeDerivedBalances,
  type WhopAccountSummary,
  type WhopBalanceSummary,
  type WhopPayoutRecord,
  type WhopStatusResponse,
  type WhopSyncResult,
  type WhopTransferRecord,
  type WhopWebhookEventSummary,
} from '../src/utils/whopHelpers.ts';
import { getRedirectUri, isAllowedRequestOrigin } from './oauthHelpers.ts';

const WHOP_PROD_BASE_URL = 'https://api.whop.com/api/v1';
const WHOP_SANDBOX_BASE_URL = 'https://sandbox-api.whop.com/api/v1';
const WHOP_API_VERSION_DATE = '2026-07-01';
const WHOP_FETCH_TIMEOUT_MS = 12_000;
const MAX_WEBHOOK_EVENTS = 50;
const LEDGER_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

const recentWebhookEvents: WhopWebhookEventSummary[] = [];

function getWhopConfig() {
  const apiKey = process.env.WHOP_API_KEY?.trim() || '';
  const ledgerAccountId = process.env.WHOP_LEDGER_ACCOUNT_ID?.trim() || '';
  const webhookSecret = process.env.WHOP_WEBHOOK_SECRET?.trim() || '';
  const sandbox = process.env.WHOP_API_SANDBOX?.trim().toLowerCase() === 'true';
  return {
    apiKey,
    ledgerAccountId,
    webhookSecret,
    sandbox,
    baseUrl: sandbox ? WHOP_SANDBOX_BASE_URL : WHOP_PROD_BASE_URL,
  };
}

function isAllowedWhopOrigin(req: express.Request): boolean {
  const originHeader = req.headers.origin;
  if (isAllowedRequestOrigin(originHeader)) return true;
  if (!originHeader) return false;

  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      return false;
    }
    const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
    const requestHost = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
    return Boolean(requestHost && parsedOrigin.host.toLowerCase() === requestHost);
  } catch {
    return false;
  }
}

interface WhopFetchResult<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

async function fetchWhopJson<T = unknown>(
  baseUrl: string,
  apiKey: string,
  endpointPath: string
): Promise<WhopFetchResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WHOP_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}${endpointPath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Api-Version-Date': WHOP_API_VERSION_DATE,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const body = isJson ? await res.json().catch(() => null) : null;

    if (!res.ok) {
      let msg = `Whop API responded with HTTP ${res.status}.`;
      if (body && typeof body === 'object') {
        const errField = (body as Record<string, unknown>).error;
        if (typeof errField === 'string' && errField.trim()) {
          msg = errField.trim().slice(0, 180);
        } else if (errField && typeof errField === 'object') {
          const nested = (errField as Record<string, unknown>).message;
          if (typeof nested === 'string' && nested.trim()) {
            msg = nested.trim().slice(0, 180);
          }
        }
      }
      return { ok: false, status: res.status, error: msg };
    }

    return { ok: true, status: res.status, data: body as T };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: aborted ? 504 : 502,
      error: aborted
        ? 'Timed out while contacting the Whop API.'
        : 'Network error while contacting the Whop API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractWhopList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const data = (payload as Record<string, unknown>).data;
    if (Array.isArray(data)) return data;
    const items = (payload as Record<string, unknown>).items;
    if (Array.isArray(items)) return items;
  }
  return [];
}

function normalizeWhopAccount(payload: unknown): WhopAccountSummary | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const obj = payload as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 120) : undefined;
  const name =
    typeof obj.name === 'string'
      ? obj.name.trim().slice(0, 120)
      : typeof obj.title === 'string'
        ? obj.title.trim().slice(0, 120)
        : undefined;
  const username =
    typeof obj.username === 'string'
      ? obj.username.trim().slice(0, 80)
      : undefined;
  if (!id && !name && !username) return null;
  return { id, name, username };
}

function safeCompareBuffers(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyWhopWebhookSignature(
  rawBody: Buffer,
  headers: express.Request['headers'],
  secret: string
): boolean {
  if (!secret || rawBody.length === 0) return false;

  const directSigHeader = (
    headers['whop-signature'] ||
    headers['x-whop-signature'] ||
    ''
  )
    .toString()
    .trim();

  if (directSigHeader) {
    const cleanedHex = directSigHeader.replace(/^sha256=/i, '').trim();
    if (/^[0-9a-f]{64}$/i.test(cleanedHex)) {
      const expectedHex = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');
      if (
        safeCompareBuffers(
          Buffer.from(cleanedHex.toLowerCase(), 'hex'),
          Buffer.from(expectedHex, 'hex')
        )
      ) {
        return true;
      }
    }
  }

  // Standard Webhooks verification (used by Whop v1 webhooks)
  const webhookId = (headers['webhook-id'] || '').toString().trim();
  const webhookTs = (headers['webhook-timestamp'] || '').toString().trim();
  const webhookSigHeader = (
    headers['webhook-signature'] ||
    directSigHeader
  )
    .toString()
    .trim();

  if (webhookId && webhookTs && webhookSigHeader) {
    if (!isWhopWebhookTimestampFresh(webhookTs)) {
      return false;
    }
    const keyBytes = secret.startsWith('whsec_')
      ? Buffer.from(secret.slice('whsec_'.length), 'base64')
      : Buffer.from(secret, 'utf8');
    const signedPayload = `${webhookId}.${webhookTs}.${rawBody.toString('utf8')}`;
    const expectedBase64 = crypto
      .createHmac('sha256', keyBytes)
      .update(signedPayload)
      .digest('base64');

    const candidates = webhookSigHeader
      .split(/\s+/)
      .map((part) => part.trim())
      .filter((part) => part.startsWith('v1,'))
      .map((part) => part.slice(3));

    const expectedBuf = Buffer.from(expectedBase64, 'utf8');
    for (const candidate of candidates) {
      if (safeCompareBuffers(Buffer.from(candidate, 'utf8'), expectedBuf)) {
        return true;
      }
    }
  }

  return false;
}

function recordWebhookEventSummary(parsed: unknown): WhopWebhookEventSummary {
  const obj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const data =
    obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : {};

  const eventType =
    typeof obj.type === 'string' && obj.type.trim()
      ? obj.type.trim().slice(0, 80)
      : typeof obj.action === 'string' && obj.action.trim()
        ? obj.action.trim().slice(0, 80)
        : 'whop.event';
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().slice(0, 100)
      : crypto.randomUUID();
  const resourceId =
    typeof data.id === 'string' && data.id.trim()
      ? data.id.trim().slice(0, 120)
      : undefined;
  const status =
    typeof data.status === 'string' && data.status.trim()
      ? data.status.trim().slice(0, 40)
      : undefined;

  const summary: WhopWebhookEventSummary = {
    id,
    eventType,
    resourceId,
    status,
    receivedAt: new Date().toISOString(),
  };
  recentWebhookEvents.unshift(summary);
  if (recentWebhookEvents.length > MAX_WEBHOOK_EVENTS) {
    recentWebhookEvents.length = MAX_WEBHOOK_EVENTS;
  }
  return summary;
}

export function registerWhopRoutes(app: Express): void {
  const rawWebhookParser = express.raw({
    type: 'application/json',
    limit: '256kb',
  });

  app.get('/api/whop/status', (req, res) => {
    const cfg = getWhopConfig();
    let webhookUrl = getRedirectUri('/api/whop/webhook');
    const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
    const requestHost = rawHost.split(',')[0]?.trim();
    if (!process.env.APP_URL?.trim() && requestHost) {
      const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .toString()
        .split(',')[0]
        ?.trim();
      if (proto === 'http' || proto === 'https') {
        webhookUrl = `${proto}://${requestHost}/api/whop/webhook`;
      }
    }
    const status: WhopStatusResponse = {
      configured: Boolean(cfg.apiKey),
      sandbox: cfg.sandbox,
      hasLedgerAccountId: Boolean(cfg.ledgerAccountId && LEDGER_ID_RE.test(cfg.ledgerAccountId)),
      hasWebhookSecret: Boolean(cfg.webhookSecret),
      webhookUrl,
      recentWebhookEventsCount: recentWebhookEvents.length,
      lastWebhookAt: recentWebhookEvents[0]?.receivedAt,
    };
    res.json(status);
  });

  app.get('/api/whop/events', (req, res) => {
    if (req.headers.origin && !isAllowedWhopOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    res.json({
      events: recentWebhookEvents,
      total: recentWebhookEvents.length,
    });
  });

  app.post('/api/whop/sync', async (req, res) => {
    if (!isAllowedWhopOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }

    const cfg = getWhopConfig();
    if (!cfg.apiKey) {
      res.status(503).json({
        error:
          'Whop API is not configured. Add WHOP_API_KEY in Settings > Secrets to enable direct syncing.',
        configured: false,
      });
      return;
    }

    const body = (req.body ?? {}) as { clips?: unknown };
    const clipInputs = sanitizeClipMatchInputs(body.clips);
    const warnings: string[] = [];

    const hasValidLedgerId =
      Boolean(cfg.ledgerAccountId) && LEDGER_ID_RE.test(cfg.ledgerAccountId);
    if (cfg.ledgerAccountId && !hasValidLedgerId) {
      warnings.push('WHOP_LEDGER_ACCOUNT_ID format is invalid; skipped direct ledger balance fetch.');
    }

    const [accountRes, payoutsRes, transfersRes, ledgerRes] = await Promise.all([
      fetchWhopJson(cfg.baseUrl, cfg.apiKey, '/accounts/me'),
      fetchWhopJson(cfg.baseUrl, cfg.apiKey, '/payouts?first=50'),
      fetchWhopJson(cfg.baseUrl, cfg.apiKey, '/transfers?first=50'),
      hasValidLedgerId
        ? fetchWhopJson(
            cfg.baseUrl,
            cfg.apiKey,
            `/ledger_accounts/${encodeURIComponent(cfg.ledgerAccountId)}`
          )
        : Promise.resolve<WhopFetchResult | null>(null),
    ]);

    if (
      accountRes.status === 401 ||
      payoutsRes.status === 401 ||
      transfersRes.status === 401
    ) {
      res.status(401).json({
        error: 'Whop rejected WHOP_API_KEY (HTTP 401). Check your secret key and permissions.',
      });
      return;
    }

    const account = accountRes.ok ? normalizeWhopAccount(accountRes.data) : null;
    if (!accountRes.ok) {
      warnings.push(`Account lookup unavailable (${accountRes.status}).`);
    }

    const payouts: WhopPayoutRecord[] = [];
    if (payoutsRes.ok) {
      for (const item of extractWhopList(payoutsRes.data)) {
        const normalized = normalizeWhopPayout(item);
        if (normalized) payouts.push(normalized);
      }
    } else {
      warnings.push(
        payoutsRes.error || `Could not fetch payouts (HTTP ${payoutsRes.status}).`
      );
    }

    const transfers: WhopTransferRecord[] = [];
    if (transfersRes.ok) {
      for (const item of extractWhopList(transfersRes.data)) {
        const normalized = normalizeWhopTransfer(item);
        if (normalized) transfers.push(normalized);
      }
    } else {
      warnings.push(
        transfersRes.error || `Could not fetch transfers (HTTP ${transfersRes.status}).`
      );
    }

    const derivedBalances = summarizeDerivedBalances(transfers, payouts);
    let balances: WhopBalanceSummary = derivedBalances;

    if (ledgerRes) {
      if (ledgerRes.ok) {
        const parsedLedger = normalizeWhopLedgerBalances(ledgerRes.data);
        if (parsedLedger) {
          balances = {
            ...parsedLedger,
            totalTransferredUsd: derivedBalances.totalTransferredUsd,
            totalPaidOutUsd: derivedBalances.totalPaidOutUsd,
          };
        } else {
          warnings.push('Ledger account response did not include balance entries; showing derived transfer/payout totals.');
        }
      } else {
        warnings.push(
          ledgerRes.error ||
            `Could not read ledger account balance (HTTP ${ledgerRes.status}); showing derived totals.`
        );
      }
    }

    if (!accountRes.ok && !payoutsRes.ok && !transfersRes.ok && (!ledgerRes || !ledgerRes.ok)) {
      res.status(502).json({
        error: 'Unable to reach Whop API endpoints. Verify your key scopes and try again.',
        warnings,
      });
      return;
    }

    const clipUpdates = reconcileWhopClips(clipInputs, transfers, payouts);

    if (clipInputs.length > 0 && (payouts.length > 0 || transfers.length > 0) && clipUpdates.length === 0) {
      warnings.push(
        'Fetched real Whop records, but none matched your clips by metadata.clipId, permalink, or campaign name.'
      );
    }

    const result: WhopSyncResult = {
      syncedAt: new Date().toISOString(),
      sandbox: cfg.sandbox,
      account,
      balances,
      payouts,
      transfers,
      clipUpdates,
      warnings,
    };

    res.json(result);
  });

  app.post('/api/whop/webhook', rawWebhookParser, (req, res) => {
    const cfg = getWhopConfig();
    if (!cfg.webhookSecret) {
      res.status(503).json({
        error: 'WHOP_WEBHOOK_SECRET is not configured.',
      });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifyWhopWebhookSignature(rawBody, req.headers, cfg.webhookSecret)) {
      res.status(401).json({ error: 'Invalid Whop webhook signature.' });
      return;
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ error: 'Invalid JSON webhook payload.' });
      return;
    }

    const summary = recordWebhookEventSummary(parsed);
    res.json({ ok: true, received: summary.id, eventType: summary.eventType });
  });
}
