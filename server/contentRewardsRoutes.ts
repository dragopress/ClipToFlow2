/**
 * Content Rewards creator integration for ClipFlow (ported from CampaignForge's
 * oauth_cr.py — the only CR connection verified against the live endpoints).
 *
 * What this gives ClipFlow: the signed-in creator's JOINED campaigns from
 * api.contentrewards.com — real briefs, rules, pay and submission windows —
 * instead of LLM-guessed inspections.
 *
 * Flow: dynamic client registration (RFC 7591, no secret) against
 * id.contentrewards.com, PKCE S256 authorization, refresh tokens, then MCP
 * tools/call (protocol 2026-07-28, Mcp-Method/Mcp-Name headers) as the creator:
 * list_my_campaigns, list_campaign_resources, get_me.
 *
 * Tokens live in data/content-rewards.json (server-side only, gitignored).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Express, Request, Response } from 'express';

const ID_BASE = 'https://id.contentrewards.com';
const MCP_URL = 'https://mcp.contentrewards.com/mcp';
const MCP_PROTOCOL = '2026-07-28';
const MCP_META = {
  'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL,
  'io.modelcontextprotocol/clientCapabilities': {},
};
const SCOPES =
  'org:read campaigns:read submissions:read earnings:read my_submissions:write';

const STORE_PATH = path.resolve(process.cwd(), 'data', 'content-rewards.json');

interface CrStore {
  clientId?: string;
  redirectUris?: string[];
  pkceVerifier?: string;
  oauthState?: string;
  accessToken?: string;
  refreshToken?: string;
  accessExpiresAt?: number;
  scopes?: string;
  me?: unknown;
}

function readStore(): CrStore {
  try {
    return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeStore(store: CrStore): void {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
}

function isSignedIn(): boolean {
  return Boolean(readStore().refreshToken);
}

function callbackUrl(): string {
  const base =
    process.env.PUBLIC_BASE_URL ||
    `http://localhost:${Number(process.env.PORT) || 3000}`;
  return `${base.replace(/\/+$/, '')}/auth/cr/callback`;
}

// ---------- dynamic client registration (RFC 7591) ----------

async function ensureRegistered(): Promise<{ clientId: string } | { error: string }> {
  const store = readStore();
  if (store.clientId) return { clientId: store.clientId };
  const uris = [callbackUrl(), 'http://localhost:3000/auth/cr/callback'];
  try {
    const res = await fetch(`${ID_BASE}/oauth2/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: [...new Set(uris)],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    if (res.status !== 201 && res.status !== 200) {
      const text = await res.text();
      return { error: `registration failed (${res.status}): ${text.slice(0, 200)}` };
    }
    const reg = (await res.json()) as { client_id: string };
    store.clientId = reg.client_id;
    store.redirectUris = [...new Set(uris)];
    writeStore(store);
    return { clientId: reg.client_id };
  } catch (err) {
    return { error: `registration request failed: ${String(err)}` };
  }
}

// ---------- PKCE ----------

function pkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(36).toString('base64url');
  const challenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest('base64url');
  return { verifier, challenge };
}

// ---------- token exchange ----------

async function exchange(
  grantType: 'authorization_code' | 'refresh_token',
  grant: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const store = readStore();
  if (!store.clientId) return { ok: false, error: 'not registered yet' };
  if (grantType === 'authorization_code' && !store.pkceVerifier) {
    return { ok: false, error: 'missing PKCE verifier — restart sign-in' };
  }
  const body = new URLSearchParams({
    grant_type: grantType,
    client_id: store.clientId,
    redirect_uri: callbackUrl(),
    ...(grantType === 'authorization_code'
      ? { code: grant, code_verifier: store.pkceVerifier ?? '' }
      : { refresh_token: grant }),
  });
  try {
    const res = await fetch(`${ID_BASE}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (res.status !== 200) {
      const err = (await res.json().catch(() => ({}))) as {
        error_description?: string;
      };
      return {
        ok: false,
        error: `token exchange failed (${res.status}): ${err.error_description || ''}`,
      };
    }
    const t = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    store.accessToken = t.access_token;
    if (t.refresh_token) store.refreshToken = t.refresh_token;
    store.accessExpiresAt = Date.now() + (t.expires_in ?? 600) * 1000;
    store.scopes = t.scope ?? '';
    writeStore(store);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `token request failed: ${String(err)}` };
  }
}

async function accessToken(forceRefresh = false): Promise<string | null> {
  const store = readStore();
  if (!store.refreshToken) return null;
  const fresh =
    store.accessToken && (store.accessExpiresAt ?? 0) - 30_000 > Date.now();
  if (!forceRefresh && fresh) return store.accessToken!;
  const res = await exchange('refresh_token', store.refreshToken);
  if (!res.ok) return null;
  return readStore().accessToken ?? null;
}

// ---------- MCP client (Streamable HTTP, protocol 2026-07-28) ----------

interface McpResult {
  ok: boolean;
  result?: any;
  error?: string;
  detail?: string;
}

async function mcpCall(
  tool: string,
  args: Record<string, unknown>,
  intent: string
): Promise<McpResult> {
  let token = await accessToken();
  if (!token) return { ok: false, error: 'not signed in' };
  const payload = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: tool,
      arguments: { ...args, intent },
      _meta: MCP_META,
    },
  };
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': MCP_PROTOCOL,
    'Mcp-Method': 'tools/call',
    'Mcp-Name': tool,
  };
  try {
    let res = await fetch(MCP_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      token = await accessToken(true);
      if (!token) return { ok: false, error: 'session expired — reconnect' };
      res = await fetch(MCP_URL, {
        method: 'POST',
        headers: { ...headers, Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
    }
    if (res.status !== 200) {
      const text = await res.text();
      return { ok: false, error: `MCP ${res.status}`, detail: text.slice(0, 300) };
    }
    const body = (await res.json()) as {
      result?: { isError?: boolean; structuredContent?: any; content?: Array<{ text?: string }> };
    };
    if (body.result?.isError) {
      return {
        ok: false,
        error: 'tool error',
        detail: body.result?.content?.[0]?.text?.slice(0, 300),
      };
    }
    if (body.result?.structuredContent != null) {
      return { ok: true, result: body.result.structuredContent };
    }
    const text = body.result?.content?.[0]?.text ?? '{}';
    try {
      return { ok: true, result: JSON.parse(text) };
    } catch {
      return { ok: true, result: body.result };
    }
  } catch (err) {
    return { ok: false, error: `MCP request failed: ${String(err)}` };
  }
}

export async function listMyCampaigns(): Promise<McpResult> {
  const out: any[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res = await mcpCall(
      'list_my_campaigns',
      { limit: 25, ...(cursor ? { cursor } : {}) },
      'List the campaigns this creator joined, with their briefs and pay rates.'
    );
    if (!res.ok) return res;
    const data = res.result ?? {};
    out.push(...(data.data ?? data.campaigns ?? []).filter((c: any) => c != null));
    if (!data.has_more) break;
    cursor = data.next_cursor;
  }
  return { ok: true, result: out };
}

// ---------- deterministic brief -> inspection (ported from CampaignForge) ----------

function deriveRules(text: string): {
  requiredHashtags: string[];
  bannedContentRules: string[];
  aiVideoAllowed: boolean;
  submissionWindowMin?: number;
} {
  const hashtags = [...new Set((text.match(/#[A-Za-z0-9_]{2,40}/g) ?? []).map((t) => t))].sort();
  const banned: string[] = [];
  for (const raw of text.split(/\n+|(?<=[.!?])\s+/)) {
    const s = raw.trim();
    if (!s || s.length > 160) continue;
    const low = s.toLowerCase();
    if (/\b(no|never|don'?t|avoid|banned|forbidden|must not|not allowed|without|prohibited|do not)\b/.test(low)) {
      const m = low.match(
        /(?:no|never|don'?t|avoid|banned|forbidden|prohibited|do not|must not|not allowed)\s+(.{4,90})/
      );
      const phrase = (m ? m[1] : s).replace(/[ .,;]+$/, '');
      if (phrase) banned.push(phrase.slice(0, 90));
    }
  }
  const aiOk =
    /\bai[- ](?:made|generated|video)\b[^.]{0,80}\b(?:is\s+)?(?:allowed|ok|permitted|explicitly allowed)\b/i.test(
      text
    ) || /\bai video explicitly allowed\b/i.test(text);
  const wm =
    text.match(/submit[^.]{0,60}?within\s+(\d{1,3})\s*(?:min|minute)/i) ??
    text.match(/(\d{1,3})\s*(?:min|minute)s?\s*(?:of|after)\s*post/i);
  return {
    requiredHashtags: hashtags,
    bannedContentRules: [...new Set(banned)].slice(0, 20),
    aiVideoAllowed: aiOk,
    submissionWindowMin: wm ? Number(wm[1]) : undefined,
  };
}

function campaignToInspection(campaign: any, url: string): Record<string, unknown> {
  const text: string = campaign?.description ?? '';
  const rules = deriveRules(text);
  const platforms: Array<{ rate?: { value?: number }; country_rates?: unknown }> =
    (campaign?.platforms ?? []).filter((p: any) => p != null);
  const rates = platforms
    .map((p) => (p.country_rates ? undefined : p.rate?.value))
    .filter((v): v is number => typeof v === 'number');
  const cpmUsd = rates.length ? Math.max(...rates) / 100 : undefined;
  return {
    title: String(campaign?.name ?? 'Content Rewards campaign'),
    url,
    license: 'Content Rewards campaign you joined (live brief via creator sign-in)',
    permission: true,
    cpmUsd,
    submissionWindowMin: rules.submissionWindowMin,
    requiredHashtags: rules.requiredHashtags,
    bannedContentRules: rules.bannedContentRules,
    rulesSummary: text.slice(0, 2000),
    urlAccessible: true,
    checkedAt: new Date().toISOString(),
    aiVideoAllowed: rules.aiVideoAllowed,
    checks: [
      {
        id: 'cr_live_brief',
        label: 'Brief read live from your Content Rewards sign-in',
        passed: true,
        detail: 'No AI guessing: rules come from the actual campaign brief.',
      },
    ],
    suggestedTopics: [],
    referenceMaterials: [],
  };
}

function parseCampaignId(input: string): string | null {
  const m = input.match(/cmp_[A-Za-z0-9]+/);
  if (m) return m[0];
  const m2 = input.match(/campaigns?\/([A-Za-z0-9_-]+)/);
  if (m2) return m2[1];
  if (/^[A-Za-z0-9_-]{6,}$/.test(input.trim())) return input.trim();
  return null;
}

// ---------- routes ----------

export function registerContentRewardsRoutes(app: Express): void {
  app.get('/auth/cr/login', async (_req: Request, res: Response) => {
    const reg = await ensureRegistered();
    if ('error' in reg) {
      res.status(500).json({ error: reg.error });
      return;
    }
    const store = readStore();
    const { verifier, challenge } = pkcePair();
    store.pkceVerifier = verifier;
    store.oauthState = crypto.randomBytes(18).toString('base64url');
    writeStore(store);
    const q = [
      'response_type=code',
      `client_id=${encodeURIComponent(reg.clientId)}`,
      `redirect_uri=${encodeURIComponent(callbackUrl())}`,
      `scope=${encodeURIComponent(SCOPES)}`,
      `code_challenge=${encodeURIComponent(challenge)}`,
      'code_challenge_method=S256',
      `state=${encodeURIComponent(store.oauthState)}`,
      `resource=${encodeURIComponent(MCP_URL)}`,
    ].join('&');
    res.redirect(`${ID_BASE}/oauth2/authorize?${q}`);
  });

  app.get('/auth/cr/callback', async (req: Request, res: Response) => {
    const { code, state } = req.query as { code?: string; state?: string };
    const store = readStore();
    if (!code || !state || state !== store.oauthState) {
      res.status(400).json({ error: 'state mismatch or missing code — restart sign-in' });
      return;
    }
    const result = await exchange('authorization_code', code);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const me = await mcpCall('get_me', {}, 'Identify the connected account.');
    const s = readStore();
    if (me.ok) s.me = me.result;
    delete s.oauthState;
    delete s.pkceVerifier;
    writeStore(s);
    res.redirect('/?cr_connected=1');
  });

  app.get('/api/cr/status', (_req: Request, res: Response) => {
    const s = readStore();
    res.json({
      signedIn: Boolean(s.refreshToken),
      me: s.me ?? null,
      clientId: s.clientId ?? null,
      scopes: s.scopes ?? null,
    });
  });

  app.post('/api/cr/logout', async (_req: Request, res: Response) => {
    const s = readStore();
    if (s.refreshToken && s.clientId) {
      try {
        await fetch(`${ID_BASE}/oauth2/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token: s.refreshToken,
            client_id: s.clientId,
          }),
        });
      } catch {
        /* revocation best-effort */
      }
    }
    delete s.accessToken;
    delete s.refreshToken;
    delete s.accessExpiresAt;
    delete s.me;
    writeStore(s);
    res.json({ signedIn: false });
  });

  app.get('/api/cr/my-campaigns', async (_req: Request, res: Response) => {
    if (!isSignedIn()) {
      res.status(401).json({ error: 'not signed in — open /auth/cr/login' });
      return;
    }
    const result = await listMyCampaigns();
    if (!result.ok) {
      res
        .status(502)
        .json({ error: result.error, detail: result.detail ?? '', campaigns: [] });
      return;
    }
    res.json({ campaigns: result.result });
  });

  /**
   * Live campaign inspection from the creator's joined campaigns — same payload
   * shape as /api/inspect-campaign, so the CampaignImportModal consumes it
   * unchanged. Call this first; fall back to the Gemini route when it 401s.
   */
  app.post('/api/cr/inspect', async (req: Request, res: Response) => {
    if (!isSignedIn()) {
      res.status(401).json({ error: 'not signed in', fallback: 'inspect-campaign' });
      return;
    }
    const url = String(req.body?.url ?? '').trim();
    const cid = parseCampaignId(url);
    if (!cid) {
      res.status(400).json({ error: 'no campaign id found in that link' });
      return;
    }
    const mine = await listMyCampaigns();
    if (!mine.ok) {
      res.status(502).json({ error: mine.error, detail: mine.detail ?? '' });
      return;
    }
    const campaigns: any[] = mine.result;
    const match =
      campaigns.find((c) => c?.id === cid) ??
      campaigns.find(
        (c) =>
          cid.toLowerCase().includes(String(c?.name ?? '').toLowerCase()) ||
          String(c?.name ?? '')
            .toLowerCase()
            .split(' ')[0] === cid.toLowerCase()
      );
    if (!match) {
      res.status(404).json({
        error:
          'campaign not found among your joined campaigns (join it in the Content Rewards app first)',
        fallback: 'inspect-campaign',
      });
      return;
    }
    res.json(campaignToInspection(match, url));
  });
}
