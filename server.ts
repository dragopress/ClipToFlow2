import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { validatePublicCampaignUrl } from './src/utils/campaign.ts';
import { buildWeeklySlots, computeTopicDistribution } from './src/utils/topicAutomation.ts';
import {
  normalizeContentPackScenes,
  normalizeContentPackTopic,
} from './src/utils/contentPack.ts';
import {
  buildOfflineVisualBackgroundPlan,
  normalizeVisualBackgroundPlan,
  VISUAL_MOTIF_LIST,
} from './src/utils/visualBgGenerator.ts';
import { buildAutoSourceFromLink } from './src/utils/campaignTopics.ts';
import {
  extractReferenceMaterialsFromHtml,
  extractReferenceMaterialsFromText,
  mergeReferenceMaterials,
  resolveDirectDownloadUrl,
  sanitizeDownloadFilename,
  sanitizeReferenceMaterials,
} from './src/utils/referenceMaterials.ts';
import { buildOfflineVideoMoments, isDirectVideoUrl } from './src/utils/videoLinks.ts';
import {
  clearRuntimeProviderCredentials,
  consumeOAuthState,
  createOAuthState,
  generatePkcePair,
  getConnectedAccounts,
  getProviderConfigStatus,
  getProviderSessionRecord,
  getRedirectUri,
  isAllowedRequestOrigin,
  isOAuthProviderId,
  OAUTH_PROVIDERS,
  parseCookieHeader,
  removeProviderFromSession,
  renderOAuthCallbackHtml,
  resolveProviderCredentials,
  saveProviderSession,
  selectInstagramPageInSession,
  SESSION_COOKIE_NAME,
  setRuntimeProviderCredentials,
  STATE_COOKIE_NAME,
  type ConnectedInstagramPage,
  type OAuthProviderId,
} from './server/oauthHelpers.ts';
import { registerAiFeatureRoutes } from './server/aiFeatures.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_TOPICS = new Set(['cosmos', 'evolution', 'morality', 'miracles', 'other']);
const ALLOWED_LANGUAGES = new Set(['en', 'ar', 'both']);
const ALLOWED_STYLES = new Set(['cosmos', 'soundwave', 'minimal', 'debate_split']);

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```json\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1] : (raw.match(/\{[\s\S]*\}/)?.[0] ?? raw);
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function mapGeminiErrorStatus(message: string): number {
  if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) return 429;
  if (
    message.includes('503') ||
    message.includes('UNAVAILABLE') ||
    message.includes('high demand')
  ) {
    return 503;
  }
  if (message.includes('403') || message.includes('API_KEY_INVALID')) return 403;
  return 500;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

let geminiHeliumCooldownUntil = 0;

function markGeminiHeliumCooldown(message: string): void {
  if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
    geminiHeliumCooldownUntil = Date.now() + 5 * 60_000;
  }
}

function isGeminiHeliumCoolingDown(): boolean {
  return Date.now() < geminiHeliumCooldownUntil;
}

async function startServer() {
  const app = express();
  // Trust Nginx reverse proxy so Secure + SameSite=None OAuth cookies persist in iframe
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));

  const SESSION_COOKIE_OPTS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const STATE_COOKIE_OPTS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  async function exchangeMetaLongLivedToken(
    clientId: string,
    clientSecret: string,
    shortLivedToken: string
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const qs = new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: clientId,
        client_secret: clientSecret,
        fb_exchange_token: shortLivedToken,
      });
      const r = await fetch(`https://graph.facebook.com/v27.0/oauth/access_token?${qs.toString()}`, {
        signal: controller.signal,
      });
      if (!r.ok) return shortLivedToken;
      const d = (await r.json()) as { access_token?: string };
      return d.access_token || shortLivedToken;
    } catch {
      return shortLivedToken;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchInstagramBusinessAccounts(accessToken: string): Promise<{
    displayName?: string;
    accountId?: string;
    pageId?: string;
    pageName?: string;
    instagramBusinessAccountId?: string;
    pages: ConnectedInstagramPage[];
    pageTokens: Record<string, string>;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      // Primary discovery for Instagram API with Unified Login (Business Integration System User token)
      const assignedRes = await fetch(
        'https://graph.facebook.com/v27.0/me/assigned_instagram_accounts?fields=id,username',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        }
      );
      if (assignedRes.ok) {
        const assignedJson = (await assignedRes.json()) as {
          data?: Array<{ id?: string; username?: string }>;
        };
        const assigned = Array.isArray(assignedJson.data)
          ? assignedJson.data.filter((ig) => Boolean(ig?.id))
          : [];
        if (assigned.length > 0) {
          const pages: ConnectedInstagramPage[] = assigned.map((ig) => ({
            pageId: ig.id!,
            pageName: ig.username ? `@${ig.username}` : `Instagram ${ig.id}`,
            instagramBusinessAccountId: ig.id!,
            instagramUsername: ig.username,
          }));
          const first = pages[0];
          return {
            displayName: first.instagramUsername ? `@${first.instagramUsername}` : first.pageName,
            accountId: first.instagramBusinessAccountId,
            pageId: first.pageId,
            pageName: first.pageName,
            instagramBusinessAccountId: first.instagramBusinessAccountId,
            pages,
            pageTokens: {},
          };
        }
      }

      // Fallback discovery for Facebook Login for Business (Page-linked IG accounts)
      let r = await fetch(
        'https://graph.facebook.com/v27.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        }
      );
      if (!r.ok) {
        r = await fetch(
          'https://graph.facebook.com/v27.0/me/accounts?fields=id,name,access_token,instagram_business_account',
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: controller.signal,
          }
        );
      }
      if (!r.ok) {
        return { pages: [], pageTokens: {} };
      }
      const d = (await r.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          access_token?: string;
          instagram_business_account?: { id?: string; username?: string };
        }>;
      };
      const rawPages = Array.isArray(d.data) ? d.data : [];
      const pages: ConnectedInstagramPage[] = [];
      const pageTokens: Record<string, string> = {};

      for (const p of rawPages) {
        if (!p.id) continue;
        const igId = p.instagram_business_account?.id;
        let igUsername = p.instagram_business_account?.username;
        if (igId && !igUsername) {
          try {
            const igRes = await fetch(
              `https://graph.facebook.com/v27.0/${encodeURIComponent(igId)}?fields=id,username`,
              {
                headers: { Authorization: `Bearer ${p.access_token || accessToken}` },
                signal: controller.signal,
              }
            );
            if (igRes.ok) {
              const igJson = (await igRes.json()) as { username?: string };
              igUsername = igJson.username;
            }
          } catch {
            // Keep IG ID even if username lookup fails
          }
        }
        pages.push({
          pageId: p.id,
          pageName: p.name || `Page ${p.id}`,
          instagramBusinessAccountId: igId,
          instagramUsername: igUsername,
        });
        if (p.access_token) {
          pageTokens[p.id] = p.access_token;
        }
      }

      const preferred = pages.find((p) => Boolean(p.instagramBusinessAccountId)) ?? pages[0];
      return {
        displayName: preferred
          ? preferred.instagramUsername
            ? `@${preferred.instagramUsername}`
            : preferred.pageName
          : undefined,
        accountId: preferred?.instagramBusinessAccountId || preferred?.pageId,
        pageId: preferred?.pageId,
        pageName: preferred?.pageName,
        instagramBusinessAccountId: preferred?.instagramBusinessAccountId,
        pages,
        pageTokens,
      };
    } catch {
      return { pages: [], pageTokens: {} };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchProviderProfile(
    provider: OAuthProviderId,
    accessToken: string
  ): Promise<{
    displayName?: string;
    accountId?: string;
    pageId?: string;
    pageName?: string;
    instagramBusinessAccountId?: string;
    pages?: ConnectedInstagramPage[];
    pageTokens?: Record<string, string>;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      if (provider === 'facebook') {
        const r = await fetch('https://graph.facebook.com/v27.0/me?fields=id,name', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        });
        if (!r.ok) return {};
        const d = (await r.json()) as { id?: string; name?: string };
        return { accountId: d.id, displayName: d.name };
      }
      if (provider === 'instagram') {
        return await fetchInstagramBusinessAccounts(accessToken);
      }
      if (provider === 'tiktok') {
        const r = await fetch(
          'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: controller.signal,
          }
        );
        if (!r.ok) return {};
        const d = (await r.json()) as { data?: { user?: { open_id?: string; display_name?: string } } };
        return {
          accountId: d.data?.user?.open_id,
          displayName: d.data?.user?.display_name,
        };
      }
      if (provider === 'youtube') {
        const r = await fetch(
          'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: controller.signal,
          }
        );
        if (!r.ok) return {};
        const d = (await r.json()) as {
          items?: Array<{ id?: string; snippet?: { title?: string } }>;
        };
        const first = d.items?.[0];
        return { accountId: first?.id, displayName: first?.snippet?.title };
      }
      if (provider === 'aistudio') {
        const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        });
        if (!r.ok) return {};
        const d = (await r.json()) as { sub?: string; email?: string; name?: string };
        return { accountId: d.sub, displayName: d.name || d.email };
      }
      return {};
    } catch {
      return {};
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/auth/status', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const connectedMap = getConnectedAccounts(cookies[SESSION_COOKIE_NAME]);
    const redirectUri = getRedirectUri('/auth/callback');
    const providers = (Object.keys(OAUTH_PROVIDERS) as OAuthProviderId[]).reduce(
      (acc, id) => {
        const cfg = getProviderConfigStatus(id);
        const account = connectedMap[id] ?? null;
        acc[id] = {
          ...cfg,
          connected: Boolean(account),
          account,
        };
        return acc;
      },
      {} as Record<
        OAuthProviderId,
        ReturnType<typeof getProviderConfigStatus> & {
          connected: boolean;
          account: ReturnType<typeof getConnectedAccounts>[OAuthProviderId] | null;
        }
      >
    );
    res.json({ redirectUri, providers });
  });

  app.get('/api/publish/readiness', (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const sessionId = cookies[SESSION_COOKIE_NAME];
    const igRec = getProviderSessionRecord(sessionId, 'instagram');
    const ttRec = getProviderSessionRecord(sessionId, 'tiktok');
    const ytRec = getProviderSessionRecord(sessionId, 'youtube');
    res.json({
      instagram: {
        connected: Boolean(igRec?.accessToken),
        ready: Boolean(igRec?.accessToken && igRec.account.instagramBusinessAccountId),
        displayName: igRec?.account.displayName ?? null,
        accountId: igRec?.account.instagramBusinessAccountId ?? null,
        pageName: igRec?.account.pageName ?? null,
      },
      tiktok: {
        connected: Boolean(ttRec?.accessToken),
        ready: Boolean(ttRec?.accessToken),
        displayName: ttRec?.account.displayName ?? null,
        accountId: ttRec?.account.accountId ?? null,
      },
      youtube: {
        connected: Boolean(ytRec?.accessToken),
        ready: Boolean(ytRec?.accessToken),
        displayName: ytRec?.account.displayName ?? null,
        accountId: ytRec?.account.accountId ?? null,
      },
    });
  });

  registerAiFeatureRoutes(app);

  app.post('/api/publish/instagram', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const igRec = getProviderSessionRecord(cookies[SESSION_COOKIE_NAME], 'instagram');
    if (!igRec?.accessToken) {
      res.status(401).json({
        error: 'Instagram is not connected. Open Settings → Account Connections to sign in.',
      });
      return;
    }
    const igUserId = igRec.account.instagramBusinessAccountId;
    if (!igUserId) {
      res.status(400).json({
        error: 'No Instagram Business account is linked to your selected Facebook Page.',
      });
      return;
    }
    const body = req.body ?? {};
    const mediaUrlRaw = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
    const mediaType = body.mediaType === 'image' ? 'image' : 'video';
    const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 2200) : '';
    const urlCheck = validatePublicCampaignUrl(mediaUrlRaw);
    if (!urlCheck.ok || !urlCheck.normalized || !urlCheck.normalized.startsWith('https://')) {
      res.status(400).json({
        error: 'Provide a public https:// media URL (MP4 for Reels or JPG/PNG for posts).',
      });
      return;
    }
    const pageToken =
      (igRec.account.pageId && igRec.pageTokens?.[igRec.account.pageId]) || igRec.accessToken;

    try {
      const containerParams = new URLSearchParams();
      containerParams.set('caption', caption);
      containerParams.set('access_token', pageToken);
      if (mediaType === 'image') {
        containerParams.set('image_url', urlCheck.normalized);
      } else {
        containerParams.set('media_type', 'REELS');
        containerParams.set('video_url', urlCheck.normalized);
        containerParams.set('share_to_feed', 'true');
      }

      const createRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: containerParams.toString(),
        }
      );
      const createData = (await createRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!createRes.ok || !createData.id) {
        res.status(502).json({
          error:
            createData.error?.message ||
            'Instagram rejected the media container. Verify the URL is publicly accessible and instagram_content_publish permission is granted.',
        });
        return;
      }

      const publishParams = new URLSearchParams();
      publishParams.set('creation_id', createData.id);
      publishParams.set('access_token', pageToken);
      const pubRes = await fetch(
        `https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media_publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: publishParams.toString(),
        }
      );
      const pubData = (await pubRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!pubRes.ok || !pubData.id) {
        res.status(202).json({
          ok: true,
          pending: true,
          containerId: createData.id,
          message:
            pubData.error?.message ||
            'Instagram is still processing this video container. Check your Instagram account shortly.',
        });
        return;
      }

      let permalink: string | undefined;
      try {
        const linkRes = await fetch(
          `https://graph.facebook.com/v22.0/${encodeURIComponent(pubData.id)}?fields=permalink&access_token=${encodeURIComponent(pageToken)}`
        );
        const linkData = (await linkRes.json().catch(() => ({}))) as { permalink?: string };
        if (typeof linkData.permalink === 'string' && linkData.permalink.startsWith('https://')) {
          permalink = linkData.permalink;
        }
      } catch {
        // Optional permalink lookup
      }

      res.json({
        ok: true,
        id: pubData.id,
        containerId: createData.id,
        permalink,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach Instagram Graph API.',
      });
    }
  });

  app.post('/api/publish/tiktok', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const ttRec = getProviderSessionRecord(cookies[SESSION_COOKIE_NAME], 'tiktok');
    if (!ttRec?.accessToken) {
      res.status(401).json({
        error: 'TikTok is not connected. Open Settings → Account Connections to sign in.',
      });
      return;
    }
    const body = req.body ?? {};
    const mediaUrlRaw = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
    const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 2200) : '';
    const mode = body.mode === 'direct' ? 'direct' : 'draft';
    const privacyLevel =
      body.privacyLevel === 'PUBLIC_TO_EVERYONE' ||
      body.privacyLevel === 'MUTUAL_FOLLOW_FRIENDS' ||
      body.privacyLevel === 'SELF_ONLY'
        ? body.privacyLevel
        : 'SELF_ONLY';

    const urlCheck = validatePublicCampaignUrl(mediaUrlRaw);
    if (!urlCheck.ok || !urlCheck.normalized || !urlCheck.normalized.startsWith('https://')) {
      res.status(400).json({
        error: 'Provide a public https:// MP4 video URL from a verified domain.',
      });
      return;
    }

    const endpoint =
      mode === 'direct'
        ? 'https://open.tiktokapis.com/v2/post/publish/video/init/'
        : 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/';

    const payload =
      mode === 'direct'
        ? {
            post_info: {
              title: caption,
              privacy_level: privacyLevel,
              disable_duet: false,
              disable_comment: false,
              disable_stitch: false,
            },
            source_info: {
              source: 'PULL_FROM_URL',
              video_url: urlCheck.normalized,
            },
          }
        : {
            source_info: {
              source: 'PULL_FROM_URL',
              video_url: urlCheck.normalized,
            },
          };

    try {
      const apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ttRec.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify(payload),
      });
      const data = (await apiRes.json().catch(() => ({}))) as {
        data?: { publish_id?: string };
        error?: { code?: string; message?: string };
      };
      if (!apiRes.ok || (data.error?.code && data.error.code !== 'ok')) {
        res.status(502).json({
          error:
            data.error?.message ||
            'TikTok rejected the publish request. Verify video.publish/video.upload scopes and domain verification.',
        });
        return;
      }
      res.json({
        ok: true,
        publishId: data.data?.publish_id ?? null,
        mode,
        status: mode === 'draft' ? 'sent_to_inbox' : 'processing',
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach TikTok Content Posting API.',
      });
    }
  });

  app.post('/api/auth/:provider/config', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const providerId = req.params.provider;
    if (!isOAuthProviderId(providerId)) {
      res.status(404).json({ error: 'Unknown OAuth provider.' });
      return;
    }
    const body = (req.body ?? {}) as {
      clientId?: unknown;
      clientSecret?: unknown;
      configId?: unknown;
    };
    const saved = setRuntimeProviderCredentials(providerId, body.clientId, body.clientSecret, {
      configId: body.configId,
    });
    if (!saved.ok) {
      res.status(400).json({ error: saved.error });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const account = getConnectedAccounts(cookies[SESSION_COOKIE_NAME])[providerId] ?? null;
    res.json({
      ok: true,
      provider: providerId,
      status: {
        ...getProviderConfigStatus(providerId),
        connected: Boolean(account),
        account,
      },
    });
  });

  app.delete('/api/auth/:provider/config', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const providerId = req.params.provider;
    if (!isOAuthProviderId(providerId)) {
      res.status(404).json({ error: 'Unknown OAuth provider.' });
      return;
    }
    clearRuntimeProviderCredentials(providerId);
    const cookies = parseCookieHeader(req.headers.cookie);
    removeProviderFromSession(cookies[SESSION_COOKIE_NAME], providerId);
    res.json({
      ok: true,
      provider: providerId,
      status: {
        ...getProviderConfigStatus(providerId),
        connected: false,
        account: null,
      },
    });
  });

  app.get('/api/auth/:provider/url', (req, res) => {
    const providerId = req.params.provider;
    if (!isOAuthProviderId(providerId)) {
      res.status(404).json({ error: 'Unknown OAuth provider.' });
      return;
    }

    const spec = OAUTH_PROVIDERS[providerId];
    const creds = resolveProviderCredentials(providerId);
    const redirectUri = getRedirectUri('/auth/callback');

    if (!creds) {
      res.json({
        configured: false,
        provider: providerId,
        envVars: [spec.clientIdEnv, spec.clientSecretEnv],
        redirectUri,
      });
      return;
    }
    const { clientId, configId } = creds;

    const pkce = spec.usePkce ? generatePkcePair() : undefined;
    const { state, nonce } = createOAuthState(providerId, pkce?.codeVerifier);

    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_OPTS,
      maxAge: 10 * 60 * 1000,
    });

    const params =
      providerId === 'instagram' && configId
        ? new URLSearchParams({
            [spec.clientIdParam]: clientId,
            config_id: configId,
            redirect_uri: redirectUri,
            response_type: 'code',
            display: 'popup',
            state,
          })
        : new URLSearchParams({
            [spec.clientIdParam]: clientId,
            redirect_uri: redirectUri,
            response_type: 'code',
            scope: spec.scope,
            state,
            ...(spec.extraAuthParams ?? {}),
          });

    if (pkce) {
      params.set('code_challenge', pkce.codeChallenge);
      params.set('code_challenge_method', 'S256');
    }

    res.json({
      configured: true,
      provider: providerId,
      url: `${spec.authorizeUrl}?${params.toString()}`,
      redirectUri,
    });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDescription =
      typeof req.query['error_description'] === 'string'
        ? req.query['error_description']
        : typeof req.query['error_reason'] === 'string'
          ? req.query['error_reason']
          : undefined;
    const safeError = (errorDescription || error)?.trim().slice(0, 220);
    const rawCode = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    // Meta occasionally appends "#_" to the authorization code query parameter
    const code = rawCode ? rawCode.replace(/#_$/, '').trim() : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const cookies = parseCookieHeader(req.headers.cookie);
    const stateNonce = cookies[STATE_COOKIE_NAME];

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTS);

    const stateResult = consumeOAuthState(state, stateNonce);
    if (error || !code || !stateResult.ok) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            stateResult.ok ? stateResult.provider : undefined,
            safeError || 'Invalid or expired OAuth state'
          )
        );
      return;
    }

    const { provider, codeVerifier } = stateResult;
    const spec = OAUTH_PROVIDERS[provider];
    const creds = resolveProviderCredentials(provider);
    if (!creds) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, provider, 'Provider credentials are no longer configured'));
      return;
    }
    const { clientId, clientSecret } = creds;
    const redirectUri = getRedirectUri('/auth/callback');

    try {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        [spec.clientIdParam]: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      });
      if (codeVerifier) {
        form.set('code_verifier', codeVerifier);
      }

      const tokenResp = await fetch(spec.tokenUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form,
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        data?: { access_token?: string };
        error?: string | { message?: string };
        error_description?: string;
      };
      const shortAccessToken = tokenData.access_token || tokenData.data?.access_token;
      if (!tokenResp.ok || !shortAccessToken) {
        const metaErr =
          typeof tokenData.error === 'object' ? tokenData.error?.message : tokenData.error;
        throw new Error(tokenData.error_description || metaErr || 'Token exchange failed');
      }

      const accessToken =
        provider === 'instagram' && !creds.configId
          ? await exchangeMetaLongLivedToken(clientId, clientSecret, shortAccessToken)
          : shortAccessToken;

      const profile = await fetchProviderProfile(provider, accessToken);
      const nextSessionId = saveProviderSession(
        cookies[SESSION_COOKIE_NAME],
        provider,
        accessToken,
        {
          provider,
          displayName: profile.displayName,
          accountId: profile.accountId,
          pageId: profile.pageId,
          pageName: profile.pageName,
          instagramBusinessAccountId: profile.instagramBusinessAccountId,
          pages: profile.pages,
          connectedAt: new Date().toISOString(),
        },
        profile.pageTokens
      );

      res.cookie(SESSION_COOKIE_NAME, nextSessionId, {
        ...SESSION_COOKIE_OPTS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true, provider));
    } catch (err) {
      console.error(`OAuth callback error (${provider}):`, err);
      // Never return 502/503/504 from /auth/callback (Nginx intercepts them with warmup.html)
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, provider, 'Token exchange failed'));
    }
  });

  app.post('/api/auth/instagram/select-page', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId.trim() : '';
    if (!pageId) {
      res.status(400).json({ error: 'Missing pageId.' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const updated = selectInstagramPageInSession(cookies[SESSION_COOKIE_NAME], pageId);
    if (!updated) {
      res.status(404).json({ error: 'Selected Page was not found in your active session.' });
      return;
    }
    res.json({ ok: true, account: updated });
  });

  app.post('/api/auth/:provider/disconnect', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const providerId = req.params.provider;
    if (!isOAuthProviderId(providerId)) {
      res.status(404).json({ error: 'Unknown OAuth provider.' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    removeProviderFromSession(cookies[SESSION_COOKIE_NAME], providerId);
    res.json({ ok: true, provider: providerId });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    removeProviderFromSession(cookies[SESSION_COOKIE_NAME]);
    res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTS);
    res.json({ ok: true });
  });

  app.post('/api/draft-hook', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets, or continue editing offline.',
      });
      return;
    }

    const body = req.body ?? {};
    const transcript = typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 6000) : '';
    const topic = typeof body.topic === 'string' && ALLOWED_TOPICS.has(body.topic) ? body.topic : 'other';
    const language = typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language) ? body.language : 'both';

    const bannedWords = Array.isArray(body.bannedWords)
      ? body.bannedWords
          .filter((w: unknown): w is string => typeof w === 'string')
          .map((w: string) => w.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 300)
      : [];

    if (!transcript) {
      res.status(400).json({ error: 'Please provide a transcript snippet first.' });
      return;
    }

    const langInstruction =
      language === 'ar'
        ? 'Write all 3 hooks and the caption in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write all 3 hooks and the caption in clear, natural English.'
          : 'Write 2 hooks in clear English and 1 hook in natural Moroccan Darija / Arabic. Write the caption in English with an optional short Arabic question.';

    const systemInstruction = `You edit short respectful Instagram Reels from permitted religious and scientific debate footage.
Rules:
1. Return exactly 3 question-first hooks. Each hook MUST be 80 characters or fewer and contain a question (? or ؟) or question opener.
2. NEVER declare a winner, mock either side, use clickbait, or take a stance.
3. NEVER use any word from this banned list: ${bannedWords.join(', ')}.
4. Keep the caption 1-2 neutral sentences ending with "Do you agree? Comment below".
5. ${langInstruction}`;

    const prompt = `Topic: ${topic}
Transcript excerpt:
${transcript}

Generate 3 neutral question-first hooks, 1 neutral Instagram caption, and a brief note explaining how both viewpoints are kept balanced.`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              hooks: {
                type: 'array',
                items: { type: 'string' },
                description: 'Exactly 3 neutral question-first hooks, each <= 80 characters.',
              },
              caption: {
                type: 'string',
                description: '1-2 neutral lines ending with Do you agree? Comment below',
              },
              neutralityNote: {
                type: 'string',
                description: 'One short sentence explaining why the draft stays neutral.',
              },
            },
            required: ['hooks', 'caption', 'neutralityNote'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'The model returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        hooks?: unknown;
        caption?: unknown;
        neutralityNote?: unknown;
      };

      const hooks = Array.isArray(parsed.hooks)
        ? parsed.hooks
            .filter((h): h is string => typeof h === 'string')
            .map((h) => h.trim())
            .filter(Boolean)
            .slice(0, 3)
        : [];
      const caption = typeof parsed.caption === 'string' ? parsed.caption.trim() : '';
      const neutralityNote = typeof parsed.neutralityNote === 'string' ? parsed.neutralityNote.trim() : '';

      res.json({ hooks, caption, neutralityNote });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to generate hook draft right now.';
      const status =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('503') || message.includes('UNAVAILABLE') || message.includes('high demand')
            ? 503
            : message.includes('403') || message.includes('API_KEY_INVALID')
              ? 403
              : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/find-moments', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Secrets to enable AI moment finding.',
      });
      return;
    }

    const body = req.body ?? {};
    const transcript = typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 45000) : '';
    const topicFocus =
      typeof body.topicFocus === 'string' && (body.topicFocus === 'any' || ALLOWED_TOPICS.has(body.topicFocus))
        ? body.topicFocus
        : 'any';
    const language =
      typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? body.language
        : 'both';
    const requestedCount = Number(body.maxMoments);
    const maxMoments = Number.isFinite(requestedCount)
      ? Math.min(5, Math.max(1, Math.round(requestedCount)))
      : 3;

    const bannedWords = Array.isArray(body.bannedWords)
      ? body.bannedWords
          .filter((w: unknown): w is string => typeof w === 'string')
          .map((w: string) => w.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 300)
      : [];

    if (transcript.length < 30) {
      res.status(400).json({ error: 'Please paste or upload a longer debate transcript (at least 30 characters).' });
      return;
    }

    const langRule =
      language === 'ar'
        ? 'Write hooks and captions in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write hooks and captions in clear, neutral English.'
          : 'Mix English and Moroccan Darija/Arabic hooks neutrally. End captions with "Do you agree? Comment below".';

    const topicRule =
      topicFocus === 'any'
        ? 'Choose the strongest debate topic per moment from: cosmos, evolution, morality, miracles, other.'
        : `Prioritize moments matching topic "${topicFocus}" when present.`;

    const systemInstruction = `You analyze permitted religious and scientific debate transcripts to find the best 25-40 second vertical Instagram Reel moments.
Rules:
1. Return up to ${maxMoments} distinct, high-interest moments with realistic startSec/endSec matching the transcript timestamps (or estimated seconds if plain text).
2. Each moment duration (endSec - startSec) should be between 25 and 40 seconds (minimum 15, maximum 45).
3. Every hook MUST be <= 80 characters, question-first (? or ؟), strictly neutral, and NEVER declare a winner or mock anyone.
4. NEVER use any banned word: ${bannedWords.join(', ')}.
5. ${topicRule}
6. ${langRule}
7. Give each moment a balanceScore from 1 to 10 indicating how fairly both sides are represented.`;

    const prompt = `Analyze this debate transcript and extract the best ${maxMoments} neutral clip moments:

${transcript}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              moments: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    startSec: { type: 'number' },
                    endSec: { type: 'number' },
                    topic: {
                      type: 'string',
                      enum: ['cosmos', 'evolution', 'morality', 'miracles', 'other'],
                    },
                    hook: { type: 'string' },
                    caption: { type: 'string' },
                    transcriptSnippet: { type: 'string' },
                    balanceScore: { type: 'number' },
                    reason: { type: 'string' },
                  },
                  required: [
                    'startSec',
                    'endSec',
                    'topic',
                    'hook',
                    'caption',
                    'transcriptSnippet',
                    'balanceScore',
                    'reason',
                  ],
                },
              },
            },
            required: ['moments'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'The model returned an empty response. Please try again.' });
        return;
      }

      const parsed = JSON.parse(raw) as { moments?: unknown };
      const rawList = Array.isArray(parsed.moments) ? parsed.moments : [];

      const moments = rawList
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .slice(0, maxMoments)
        .map((m) => {
          const startSec = Math.max(0, Math.round(Number(m.startSec) || 0));
          const rawEnd = Math.round(Number(m.endSec) || startSec + 32);
          const durationSec = Math.min(45, Math.max(15, rawEnd - startSec));
          const endSec = startSec + durationSec;
          const topic =
            typeof m.topic === 'string' && ALLOWED_TOPICS.has(m.topic) ? m.topic : 'other';
          const balanceScore = Math.min(10, Math.max(1, Math.round(Number(m.balanceScore) || 7)));

          return {
            startSec,
            endSec,
            durationSec,
            topic,
            hook: typeof m.hook === 'string' ? m.hook.trim().slice(0, 120) : '',
            caption: typeof m.caption === 'string' ? m.caption.trim() : '',
            transcriptSnippet:
              typeof m.transcriptSnippet === 'string' ? m.transcriptSnippet.trim() : '',
            balanceScore,
            reason: typeof m.reason === 'string' ? m.reason.trim() : '',
          };
        })
        .filter((m) => m.hook.length > 0 && m.transcriptSnippet.length > 0);

      res.json({ moments });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to analyze transcript right now.';
      res.status(mapGeminiErrorStatus(message)).json({ error: message });
    }
  });

  async function fetchPublicPageHtml(
    startUrl: string,
    maxBytes = 250_000,
    timeoutMs = 4500
  ): Promise<string | null> {
    let currentUrl = startUrl;
    for (let hop = 0; hop < 4; hop += 1) {
      const check = validatePublicCampaignUrl(currentUrl);
      if (!check.ok || !check.normalized) return null;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(check.normalized, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'ClipFlow/1.0 (+campaign-reference-check)',
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) return null;
          currentUrl = new URL(location, check.normalized).toString();
          continue;
        }

        if (!resp.ok) return null;
        const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
        if (
          contentType &&
          !contentType.includes('text/html') &&
          !contentType.includes('application/xhtml+xml') &&
          !contentType.includes('text/plain')
        ) {
          return null;
        }

        if (!resp.body) {
          const text = await resp.text();
          return text.slice(0, maxBytes);
        }

        const reader = resp.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = maxBytes - total;
          if (value.byteLength > remaining) {
            chunks.push(value.subarray(0, remaining));
            total += remaining;
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
          total += value.byteLength;
        }
        return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  function summarizeReferenceMaterials(refs: Array<{ kind: 'doc' | 'video' | 'image' }>): string {
    const docs = refs.filter((r) => r.kind === 'doc').length;
    const videos = refs.filter((r) => r.kind === 'video').length;
    const images = refs.filter((r) => r.kind === 'image').length;
    const parts: string[] = [];
    if (docs > 0) parts.push(`${docs} doc${docs === 1 ? '' : 's'}`);
    if (videos > 0) parts.push(`${videos} video${videos === 1 ? '' : 's'}`);
    if (images > 0) parts.push(`${images} image${images === 1 ? '' : 's'}`);
    return parts.join(', ');
  }

  const ALLOWED_PROXY_IMAGE_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
  ]);
  const ALLOWED_PROXY_VIDEO_TYPES = new Set([
    'video/mp4',
    'video/x-m4v',
    'video/webm',
    'video/quicktime',
    'video/x-matroska',
    'video/x-msvideo',
    'video/mpeg',
    'video/ogg',
  ]);

  const ALLOWED_DOWNLOAD_DOC_TYPES = new Set([
    'application/pdf',
    'application/zip',
    'application/x-zip',
    'application/x-zip-compressed',
    'text/plain',
    'text/csv',
  ]);

  const GENERIC_BINARY_TYPES = new Set([
    '',
    'application/octet-stream',
    'application/binary',
    'application/force-download',
    'application/x-download',
    'binary/octet-stream',
  ]);

  function inferSafeMediaMimeFromFilename(nameOrPath: string): string | null {
    const clean = nameOrPath.split('?')[0].split('#')[0].trim().toLowerCase();
    if (clean.endsWith('.mp4') || clean.endsWith('.m4v')) return 'video/mp4';
    if (clean.endsWith('.webm')) return 'video/webm';
    if (clean.endsWith('.mov')) return 'video/quicktime';
    if (clean.endsWith('.mkv')) return 'video/x-matroska';
    if (clean.endsWith('.avi')) return 'video/x-msvideo';
    if (clean.endsWith('.mpeg') || clean.endsWith('.mpg')) return 'video/mpeg';
    if (clean.endsWith('.png')) return 'image/png';
    if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
    if (clean.endsWith('.webp')) return 'image/webp';
    if (clean.endsWith('.gif')) return 'image/gif';
    if (clean.endsWith('.avif')) return 'image/avif';
    if (clean.endsWith('.pdf')) return 'application/pdf';
    if (clean.endsWith('.zip')) return 'application/zip';
    return null;
  }

  function inferSafeMediaMimeFromUrl(urlStr: string): string | null {
    try {
      const parsed = new URL(urlStr);
      const fromPath = inferSafeMediaMimeFromFilename(parsed.pathname);
      if (fromPath) return fromPath;
      const dlParam = parsed.searchParams.get('filename') ?? parsed.searchParams.get('file');
      if (dlParam) return inferSafeMediaMimeFromFilename(dlParam);
      return null;
    } catch {
      return null;
    }
  }

  function inferSafeMediaMimeFromContentDisposition(header: string | null): string | null {
    if (!header) return null;
    const utf8Match = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
    if (utf8Match?.[1]) {
      try {
        const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
        const inferred = inferSafeMediaMimeFromFilename(decoded);
        if (inferred) return inferred;
      } catch {
        // ignore malformed percent-encoding
      }
    }
    const quotedMatch = header.match(/filename\s*=\s*"([^"\r\n]+)"/i);
    if (quotedMatch?.[1]) {
      const inferred = inferSafeMediaMimeFromFilename(quotedMatch[1]);
      if (inferred) return inferred;
    }
    const plainMatch = header.match(/filename\s*=\s*([^;\s\r\n]+)/i);
    if (plainMatch?.[1]) {
      const inferred = inferSafeMediaMimeFromFilename(plainMatch[1]);
      if (inferred) return inferred;
    }
    return null;
  }

  function inferSafeMediaMimeFromMagicBytes(buf: Buffer): string | null {
    if (buf.length < 12) return null;
    // MP4 / MOV / M4V (ISOBMFF 'ftyp' box at bytes 4..8)
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = buf.subarray(8, 12).toString('ascii');
      return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
    }
    // WebM / Matroska (EBML header)
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return 'video/webm';
    }
    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return 'image/png';
    }
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF
    if (buf.subarray(0, 4).toString('ascii') === 'GIF8') {
      return 'image/gif';
    }
    // WebP
    if (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
    // PDF
    if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
      return 'application/pdf';
    }
    // ZIP
    if (
      buf[0] === 0x50 &&
      buf[1] === 0x4b &&
      ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
    ) {
      return 'application/zip';
    }
    return null;
  }

  function isTrustedBinaryHost(urlStr: string): boolean {
    try {
      const host = new URL(urlStr).hostname.toLowerCase();
      return (
        host === 'drive.usercontent.google.com' ||
        host === 'dl.dropboxusercontent.com' ||
        host.endsWith('.dl.dropboxusercontent.com') ||
        host.endsWith('.dropboxusercontent.com') ||
        host === 'www.dropbox.com' ||
        host === 'dropbox.com' ||
        host.endsWith('.googleusercontent.com')
      );
    } catch {
      return false;
    }
  }

  async function fetchSafeRemoteAsset(
    startUrl: string,
    opts: { allowDocs: boolean; maxVideoBytes: number; timeoutMs: number; accept: string }
  ): Promise<
    | { ok: true; buffer: Buffer; contentType: string; finalUrl: string }
    | { ok: false; status: number; error: string }
  > {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    let currentUrl = startUrl;

    try {
      for (let hop = 0; hop < 6; hop += 1) {
        const check = validatePublicCampaignUrl(currentUrl);
        if (!check.ok || !check.normalized) {
          return { ok: false, status: 400, error: 'Blocked redirect destination.' };
        }

        const upstream = await fetch(check.normalized, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'ClipFlow/1.0 (+campaign-media-loader)',
            Accept: opts.accept,
          },
        });

        if (upstream.status >= 300 && upstream.status < 400) {
          const location = upstream.headers.get('location');
          if (!location) {
            return { ok: false, status: 502, error: 'Invalid redirect from remote host.' };
          }
          currentUrl = new URL(location, check.normalized).toString();
          continue;
        }

        if (!upstream.ok) {
          return { ok: false, status: 502, error: `Remote media host returned HTTP ${upstream.status}.` };
        }

        let rawContentType = (upstream.headers.get('content-type') ?? '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const isGenericBinary = GENERIC_BINARY_TYPES.has(rawContentType);
        const trustedBinaryHost = isTrustedBinaryHost(check.normalized);

        if (isGenericBinary) {
          const inferred =
            inferSafeMediaMimeFromContentDisposition(upstream.headers.get('content-disposition')) ??
            inferSafeMediaMimeFromUrl(check.normalized) ??
            inferSafeMediaMimeFromUrl(startUrl);
          if (inferred) {
            rawContentType = inferred;
          }
        }

        let isImage = ALLOWED_PROXY_IMAGE_TYPES.has(rawContentType);
        let isVideo = ALLOWED_PROXY_VIDEO_TYPES.has(rawContentType);
        let isDocOrZip = opts.allowDocs && ALLOWED_DOWNLOAD_DOC_TYPES.has(rawContentType);
        const canSniffMagic =
          isGenericBinary && !isImage && !isVideo && !isDocOrZip && (trustedBinaryHost || !opts.allowDocs);
        const isTrustedBin = opts.allowDocs && isGenericBinary && trustedBinaryHost;

        if (!isImage && !isVideo && !isDocOrZip && !isTrustedBin && !canSniffMagic) {
          return {
            ok: false,
            status: 415,
            error:
              rawContentType === 'text/html'
                ? 'This link returned a webpage (it may require login or confirmation). Open it directly to download.'
                : `Unsupported media type (${rawContentType || 'unknown'}) for automatic download.`,
          };
        }

        const maxBytes = isVideo || isTrustedBin || canSniffMagic || rawContentType.includes('zip')
          ? opts.maxVideoBytes
          : isDocOrZip
            ? 10 * 1024 * 1024
            : 5 * 1024 * 1024;
        const declaredLength = Number(upstream.headers.get('content-length') ?? '0');
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
          return {
            ok: false,
            status: 413,
            error: `Reference file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit. Open the link directly to download.`,
          };
        }

        if (!upstream.body) {
          return { ok: false, status: 502, error: 'Empty media response.' };
        }

        const reader = upstream.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return {
              ok: false,
              status: 413,
              error: `Reference file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit. Open the link directly to download.`,
            };
          }
          chunks.push(value);
        }

        const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));

        // Re-check generic binary responses (e.g., Dropbox application/binary) using file signatures
        if (isGenericBinary && !isImage && !isVideo && !isDocOrZip) {
          const sniffed = inferSafeMediaMimeFromMagicBytes(buffer);
          if (sniffed) {
            rawContentType = sniffed;
            isImage = ALLOWED_PROXY_IMAGE_TYPES.has(rawContentType);
            isVideo = ALLOWED_PROXY_VIDEO_TYPES.has(rawContentType);
            isDocOrZip = opts.allowDocs && ALLOWED_DOWNLOAD_DOC_TYPES.has(rawContentType);
          } else if (isTrustedBin) {
            rawContentType = 'application/octet-stream';
          }
        }

        if (!isImage && !isVideo && !isDocOrZip && !isTrustedBin) {
          return {
            ok: false,
            status: 415,
            error: 'Unsupported media type for automatic download. Open the link directly to save it.',
          };
        }

        return {
          ok: true,
          buffer,
          contentType: rawContentType === 'image/jpg' ? 'image/jpeg' : rawContentType,
          finalUrl: check.normalized,
        };
      }

      return { ok: false, status: 502, error: 'Too many redirects while fetching media.' };
    } catch {
      return { ok: false, status: 502, error: 'Unable to fetch remote reference media.' };
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/proxy-reference-media', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const initialCheck = validatePublicCampaignUrl(rawUrl);
    if (!initialCheck.ok || !initialCheck.normalized) {
      res.status(400).json({ error: initialCheck.reason || 'Invalid reference media URL.' });
      return;
    }

    const fetchTarget = resolveDirectDownloadUrl(initialCheck.normalized) ?? initialCheck.normalized;
    const result = await fetchSafeRemoteAsset(fetchTarget, {
      allowDocs: false,
      maxVideoBytes: 25 * 1024 * 1024,
      timeoutMs: 15000,
      accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,video/mp4,video/webm,video/quicktime,video/*;q=0.8',
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.setHeader('Content-Type', result.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.status(200).send(result.buffer);
  });

  app.get('/api/download-reference-media', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const initialCheck = validatePublicCampaignUrl(rawUrl);
    if (!initialCheck.ok || !initialCheck.normalized) {
      res.status(400).json({ error: initialCheck.reason || 'Invalid reference URL.' });
      return;
    }

    const downloadTarget = resolveDirectDownloadUrl(initialCheck.normalized);
    if (!downloadTarget) {
      res.status(422).json({
        error: 'This link points to a folder or streaming page. Open it directly to download the footage.',
      });
      return;
    }

    const result = await fetchSafeRemoteAsset(downloadTarget, {
      allowDocs: true,
      maxVideoBytes: 25 * 1024 * 1024,
      timeoutMs: 12000,
      accept: 'video/mp4,video/webm,video/quicktime,application/pdf,application/zip,image/*,*/*;q=0.5',
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const safeFilename = sanitizeDownloadFilename(
      rawTitle || 'clipflow-footage',
      result.contentType,
      result.finalUrl
    );
    const asciiFallback = safeFilename.replace(/[^\x20-\x7E]/g, '_') || 'clipflow-footage.bin';
    res.setHeader('Content-Type', result.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.status(200).send(result.buffer);
  });

  app.post('/api/inspect-campaign', async (req, res) => {
    const body = req.body ?? {};
    const urlCheck = validatePublicCampaignUrl(typeof body.url === 'string' ? body.url : '');
    if (!urlCheck.ok || !urlCheck.normalized) {
      res.status(400).json({ error: urlCheck.reason || 'Invalid campaign URL.' });
      return;
    }
    const rulesText =
      typeof body.rulesText === 'string' ? body.rulesText.trim().slice(0, 15000) : '';
    const rulesRefs = rulesText
      ? extractReferenceMaterialsFromText(rulesText, urlCheck.normalized)
      : [];
    const pageHtmlPromise = fetchPublicPageHtml(urlCheck.normalized);

    const ai = getGeminiClient();
    if (!ai) {
      const pageHtml = await pageHtmlPromise;
      const htmlRefs = pageHtml
        ? extractReferenceMaterialsFromHtml(pageHtml, urlCheck.normalized)
        : [];
      const referenceMaterials = mergeReferenceMaterials(htmlRefs, rulesRefs);
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Secrets to enable campaign inspection.',
        referenceMaterials,
      });
      return;
    }

    const systemInstruction = `You inspect Content Rewards, Whop, or podcast repost campaign pages and pasted campaign rules for ClipFlow (a respectful, neutral Instagram Reels studio).
Respond ONLY with a valid JSON object (no prose, no markdown fences) using this exact structure:
{
  "title": "short campaign or episode title",
  "license": "short repost permission/license description",
  "permission": true or false (true ONLY if page or pasted text clearly permits clipping/reposting; otherwise false),
  "cpmUsd": number or null,
  "submissionWindowMin": number or null (e.g., 30 if live link must be submitted within 30 minutes),
  "requiredHashtags": ["#tag1"],
  "bannedContentRules": ["short rule 1"],
  "rulesSummary": "1-2 concise plain sentences summarizing payout, format, and posting rules",
  "urlAccessible": true or false (true if you could actually read meaningful campaign details from the URL or pasted rulesText),
  "suggestedTopics": [
    { "label": "short 2-4 word topic name matching this campaign", "labelAr": "Arabic label", "tag": "#topic_short_slug" }
  ],
  "referenceMaterials": [
    { "url": "https://...", "kind": "doc" | "video" | "image", "title": "short label e.g. Brand Guidelines Doc, Raw Footage Folder, Logo Pack", "isSourceFootage": true or false }
  ],
  "checks": [
    { "label": "short check name", "status": "pass" | "warn" | "fail", "detail": "concise reason" }
  ]
}
Include 2-4 suggestedTopics specific to this campaign's subject matter, any public referenceMaterials (Google Docs, Drive folders, Notion briefs, Dropbox/Figma/PDF docs, source videos/footage, or brand logos/images/overlays) found on the page or in the rules text — setting "isSourceFootage": true on any link labelled as required source footage, raw clips, b-roll pack, or provided footage — and 4-6 checks covering: Repost permission, Vertical 9:16 format, Captions/watermark rules, Neutrality / no mocking policy, and Submission window/CPM.`;

    const promptParts = [`Campaign URL: ${urlCheck.normalized}`];
    if (rulesText) {
      promptParts.push(`Pasted campaign rules / description:\n${rulesText}`);
    } else {
      promptParts.push(
        'Fetch the campaign URL using url_context and extract the exact title, repost license, CPM, submission window, hashtags, banned content rules, any linked referenceMaterials (docs, videos, images), and compliance checks. If the page requires login or cannot be read, set urlAccessible to false and permission to false and explain that rules should be pasted.'
      );
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: promptParts.join('\n\n'),
        tools: [{ type: 'url_context' }],
      });

      let fullText = interaction.output_text?.trim() ?? '';
      if (!fullText && Array.isArray(interaction.steps)) {
        fullText = interaction.steps
          .filter((s) => s.type === 'model_output')
          .flatMap((s) => (Array.isArray(s.content) ? s.content : []))
          .filter(
            (c): c is { type: 'text'; text: string } =>
              c.type === 'text' && 'text' in c && typeof c.text === 'string'
          )
          .map((c) => c.text)
          .join('\n')
          .trim();
      }

      const parsed = extractJsonObject(fullText);
      if (!parsed) {
        res.status(502).json({
          error: 'Could not parse campaign details from that page. Paste the campaign rules text below and try again.',
        });
        return;
      }

      const urlAccessible = Boolean(parsed.urlAccessible || rulesText.length >= 25);
      // Never auto-permit an unreadable campaign URL without pasted proof/rules.
      const permission = urlAccessible ? Boolean(parsed.permission) : false;

      const cpmRaw = Number(parsed.cpmUsd);
      const cpmUsd =
        parsed.cpmUsd !== null && Number.isFinite(cpmRaw) && cpmRaw > 0
          ? Math.round(cpmRaw * 100) / 100
          : undefined;
      const winRaw = Number(parsed.submissionWindowMin);
      const submissionWindowMin =
        parsed.submissionWindowMin !== null && Number.isFinite(winRaw) && winRaw > 0
          ? Math.round(winRaw)
          : undefined;

      const requiredHashtags = Array.isArray(parsed.requiredHashtags)
        ? parsed.requiredHashtags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 12)
            .map((t) => (t.startsWith('#') ? t : `#${t}`))
        : [];

      const bannedContentRules = Array.isArray(parsed.bannedContentRules)
        ? parsed.bannedContentRules
            .filter((r): r is string => typeof r === 'string')
            .map((r) => r.trim())
            .filter(Boolean)
            .slice(0, 12)
        : [];

      const rawChecks = Array.isArray(parsed.checks) ? parsed.checks : [];
      const checks = rawChecks
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .slice(0, 8)
        .map((c) => ({
          label: typeof c.label === 'string' ? c.label.trim().slice(0, 60) : 'Rule check',
          status:
            c.status === 'pass' || c.status === 'warn' || c.status === 'fail'
              ? c.status
              : 'warn',
          detail: typeof c.detail === 'string' ? c.detail.trim().slice(0, 220) : '',
        }));

      if (!urlAccessible) {
        checks.unshift({
          label: 'Page access',
          status: 'warn',
          detail: 'This link may require login or block bots. Paste the campaign rules text to verify permission.',
        });
      }

      const hostnameLabel = new URL(urlCheck.normalized).hostname.replace(/^www\./, '');
      const title =
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim().slice(0, 140)
          : `${hostnameLabel} campaign`;
      const license =
        typeof parsed.license === 'string' && parsed.license.trim()
          ? parsed.license.trim().slice(0, 160)
          : permission
            ? `${hostnameLabel} — Repost permitted`
            : 'Needs manual verification before use';
      const rulesSummary =
        typeof parsed.rulesSummary === 'string' && parsed.rulesSummary.trim()
          ? parsed.rulesSummary.trim().slice(0, 420)
          : urlAccessible
            ? 'Campaign rules extracted. Review checklist before adding clips.'
            : 'Could not read campaign rules directly. Keep blocked until rules are pasted or verified.';

      const rawTopics = Array.isArray(parsed.suggestedTopics) ? parsed.suggestedTopics : [];
      const suggestedTopics = rawTopics
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .slice(0, 4)
        .map((t) => {
          const label = typeof t.label === 'string' ? t.label.trim().slice(0, 48) : '';
          const labelAr = typeof t.labelAr === 'string' ? t.labelAr.trim().slice(0, 48) : label;
          const rawTag = typeof t.tag === 'string' ? t.tag.trim() : '';
          const slug = (rawTag || label)
            .toLowerCase()
            .replace(/^#/, '')
            .replace(/^topic_/, '')
            .replace(/[^a-z0-9\u0600-\u06FF]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 32);
          return label && slug ? { label, labelAr: labelAr || label, tag: `#topic_${slug}` } : null;
        })
        .filter((t): t is { label: string; labelAr: string; tag: string } => Boolean(t));

      const pageHtml = await pageHtmlPromise;
      const htmlRefs = pageHtml
        ? extractReferenceMaterialsFromHtml(pageHtml, urlCheck.normalized)
        : [];
      const rawAiRefs = Array.isArray(parsed.referenceMaterials) ? parsed.referenceMaterials : [];
      const aiRefs = sanitizeReferenceMaterials(
        rawAiRefs
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => ({ ...r, source: 'ai' })),
        urlCheck.normalized
      );
      const referenceMaterials = mergeReferenceMaterials(htmlRefs, rulesRefs, aiRefs);

      if (referenceMaterials.length > 0 && !checks.some((c) => /reference/i.test(c.label))) {
        const footageCount = referenceMaterials.filter((r) => r.isSourceFootage).length;
        checks.push({
          label: 'Reference materials',
          status: footageCount > 0 ? 'warn' : 'pass',
          detail:
            footageCount > 0
              ? `Found ${summarizeReferenceMaterials(referenceMaterials)} (${footageCount} marked as required source footage).`
              : `Found ${summarizeReferenceMaterials(referenceMaterials)} ready to open or attach.`,
        });
      }

      res.json({
        title,
        url: urlCheck.normalized,
        license,
        permission,
        cpmUsd,
        submissionWindowMin,
        requiredHashtags,
        bannedContentRules,
        rulesSummary,
        urlAccessible,
        suggestedTopics,
        referenceMaterials,
        checkedAt: new Date().toISOString(),
        checks,
      });
    } catch (err: unknown) {
      const pageHtml = await pageHtmlPromise.catch(() => null);
      const htmlRefs = pageHtml
        ? extractReferenceMaterialsFromHtml(pageHtml, urlCheck.normalized)
        : [];
      const referenceMaterials = mergeReferenceMaterials(htmlRefs, rulesRefs);
      const message =
        err instanceof Error ? err.message : 'Unable to inspect campaign link right now.';
      res.status(mapGeminiErrorStatus(message)).json({ error: message, referenceMaterials });
    }
  });

  app.post('/api/generate-reel-script', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. You can still edit scenes manually and render a .webm video offline.',
      });
      return;
    }

    const body = req.body ?? {};
    const promptText =
      typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 4000) : '';
    const hookInput =
      typeof body.hook === 'string' ? body.hook.trim().slice(0, 120) : '';
    const topic =
      typeof body.topic === 'string' && ALLOWED_TOPICS.has(body.topic) ? body.topic : 'cosmos';
    const language =
      typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? body.language
        : 'both';
    const style =
      typeof body.style === 'string' && ALLOWED_STYLES.has(body.style)
        ? body.style
        : 'cosmos';
    const reqDuration = Number(body.durationSec);
    const durationSec = Number.isFinite(reqDuration)
      ? Math.min(45, Math.max(12, Math.round(reqDuration)))
      : 20;

    const bannedWords = Array.isArray(body.bannedWords)
      ? body.bannedWords
          .filter((w: unknown): w is string => typeof w === 'string')
          .map((w: string) => w.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 300)
      : [];

    if (!promptText && !hookInput) {
      res.status(400).json({ error: 'Describe the debate topic or provide a hook first.' });
      return;
    }

    const langRule =
      language === 'ar'
        ? 'Write the hook and all scene captions in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write the hook and all scene captions in crisp, natural English.'
          : 'Write a neutral question-first hook in English or Darija, and keep scene captions crisp and easy to read sound-off.';

    const systemInstruction = `You direct short respectful vertical 9:16 debate Reels for ClipFlow.
Return a structured 4-scene storyboard JSON spanning exactly 0 to ${durationSec} seconds:
1. Scene 1 (role: "hook"): first 2.5 to 3 seconds — neutral question-first hook (<= 80 chars, NEVER declare winner, NEVER mock).
2. Scene 2 (role: "side_a"): presents the first perspective fairly in concise sound-off captions (10-18 words).
3. Scene 3 (role: "side_b"): presents the second perspective fairly in concise sound-off captions (10-18 words).
4. Scene 4 (role: "ending"): open-ended respectful reflection ending with "Do you agree?" or Arabic equivalent.
NEVER use any banned word: ${bannedWords.join(', ')}.
${langRule}`;

    const userInput = `Topic: ${topic}
Visual style: ${style}
Target duration: ${durationSec}s
${hookInput ? `Preferred hook: ${hookInput}\n` : ''}Brief / excerpt:
${promptText || hookInput}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: userInput,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              hook: { type: 'string' },
              accentHex: { type: 'string' },
              bgHex: { type: 'string' },
              neutralityNote: { type: 'string' },
              scenes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    role: { type: 'string', enum: ['hook', 'side_a', 'side_b', 'ending'] },
                    startSec: { type: 'number' },
                    endSec: { type: 'number' },
                    label: { type: 'string' },
                    caption: { type: 'string' },
                    visualPrompt: { type: 'string' },
                  },
                  required: ['role', 'startSec', 'endSec', 'label', 'caption', 'visualPrompt'],
                },
              },
            },
            required: ['title', 'hook', 'neutralityNote', 'scenes'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'The model returned an empty script. Please try again.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        title?: unknown;
        hook?: unknown;
        accentHex?: unknown;
        bgHex?: unknown;
        neutralityNote?: unknown;
        scenes?: unknown;
      };

      const hexPattern = /^#[0-9a-fA-F]{6}$/;
      const accentHex =
        typeof parsed.accentHex === 'string' && hexPattern.test(parsed.accentHex.trim())
          ? parsed.accentHex.trim()
          : '#E8590C';
      const bgHex =
        typeof parsed.bgHex === 'string' && hexPattern.test(parsed.bgHex.trim())
          ? parsed.bgHex.trim()
          : '#0B1020';

      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
      const fallbackRoles = ['hook', 'side_a', 'side_b', 'ending'] as const;
      const hookDur = Math.min(3, Math.max(2, durationSec * 0.16));
      const endingDur = Math.min(3.5, Math.max(2, durationSec * 0.16));
      const bodyDur = (durationSec - hookDur - endingDur) / 2;
      const defaultWindows: Array<[number, number]> = [
        [0, Number(hookDur.toFixed(1))],
        [Number(hookDur.toFixed(1)), Number((hookDur + bodyDur).toFixed(1))],
        [Number((hookDur + bodyDur).toFixed(1)), Number((durationSec - endingDur).toFixed(1))],
        [Number((durationSec - endingDur).toFixed(1)), durationSec],
      ];

      const scenes = rawScenes
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .slice(0, 4)
        .map((s, idx) => {
          const role =
            s.role === 'hook' || s.role === 'side_a' || s.role === 'side_b' || s.role === 'ending'
              ? s.role
              : fallbackRoles[idx] ?? 'side_a';
          const [defStart, defEnd] = defaultWindows[idx] ?? [0, durationSec];
          return {
            role,
            startSec: defStart,
            endSec: defEnd,
            label:
              typeof s.label === 'string' && s.label.trim()
                ? s.label.trim().slice(0, 32)
                : role === 'hook'
                  ? 'HOOK'
                  : role === 'side_a'
                    ? 'SIDE A'
                    : role === 'side_b'
                      ? 'SIDE B'
                      : 'YOUR VIEW',
            caption: typeof s.caption === 'string' ? s.caption.trim().slice(0, 260) : '',
            visualPrompt:
              typeof s.visualPrompt === 'string' ? s.visualPrompt.trim().slice(0, 200) : '',
          };
        })
        .filter((s) => s.caption.length > 0);

      if (scenes.length === 0) {
        res.status(502).json({ error: 'Generated script contained no scenes. Please try again.' });
        return;
      }

      res.json({
        title: typeof parsed.title === 'string' ? parsed.title.trim().slice(0, 100) : 'Debate Reel',
        hook:
          typeof parsed.hook === 'string' && parsed.hook.trim()
            ? parsed.hook.trim().slice(0, 90)
            : scenes[0].caption.slice(0, 80),
        durationSec,
        style,
        accentHex,
        bgHex,
        scenes,
        neutralityNote:
          typeof parsed.neutralityNote === 'string' ? parsed.neutralityNote.trim() : '',
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate Reel script right now.';
      res.status(mapGeminiErrorStatus(message)).json({ error: message });
    }
  });

  app.post('/api/generate-slideshow', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Using offline slideshow generator instead.',
      });
      return;
    }

    const body = req.body ?? {};
    const sourceTitle =
      typeof body.sourceTitle === 'string' ? body.sourceTitle.trim().slice(0, 140) : '';
    const category =
      body.category === 'campaign' || body.category === 'debate' ? body.category : 'debate';
    const subjectSummary =
      typeof body.subjectSummary === 'string' ? body.subjectSummary.trim().slice(0, 1200) : '';
    const topicLabel =
      typeof body.topicLabel === 'string' ? body.topicLabel.trim().slice(0, 80) : '';
    const language =
      typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? body.language
        : 'en';
    const themeId =
      typeof body.themeId === 'string' &&
      ['midnight', 'warm_sand', 'editorial_slate', 'cobalt', 'forest'].includes(body.themeId)
        ? body.themeId
        : 'midnight';
    const reqCount = Number(body.slideCount);
    const slideCount = Number.isFinite(reqCount)
      ? Math.min(7, Math.max(4, Math.round(reqCount)))
      : 5;
    const bannedWords = Array.isArray(body.bannedWords)
      ? body.bannedWords
          .filter((w: unknown): w is string => typeof w === 'string')
          .map((w: string) => w.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 300)
      : [];
    const requiredHashtags = Array.isArray(body.requiredHashtags)
      ? body.requiredHashtags
          .filter((t: unknown): t is string => typeof t === 'string')
          .map((t: string) => t.trim().slice(0, 50))
          .filter((t: string) => t.startsWith('#'))
          .slice(0, 6)
      : [];

    if (!sourceTitle && !subjectSummary) {
      res.status(400).json({ error: 'Provide a Debate/Campaign title or summary first.' });
      return;
    }

    const langRule =
      language === 'ar'
        ? 'Write all slide badges, headlines, bodies, and caption in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write all slide badges, headlines, bodies, and caption in crisp, natural English.'
          : 'Write crisp neutral English headlines with accessible phrasing for bilingual audiences.';

    const systemInstruction = `You design respectful, neutral, vertical 9:16 social media carousel slideshows for ClipFlow.
First clearly explain what the ${category} is actually about (in subjectSummary and an "about" slide), then present two balanced perspectives fairly with zero mocking or winner-picking.
Generate EXACTLY ${slideCount} slides following this arc:
- Slide 1 (role: "hook"): neutral question-first hook (<= 80 chars).
- Middle slides (roles from "about", "side_a", "side_b", "question"): explain what the ${category} is about, key points, Perspective A, Perspective B, and open reflection.
- Final slide (role: "cta"): respectful question inviting comments + hashtags.
Keep every headline concise (<= 75 chars) and body concise (12-28 words) so it looks bold and uncluttered on 1080x1920 vertical slides.
NEVER use banned words: ${bannedWords.join(', ')}.
${langRule}`;

    const userInput = `Category: ${category}
Title: ${sourceTitle || topicLabel}
Linked topic: ${topicLabel || 'General'}
Required hashtags: ${requiredHashtags.join(' ') || 'none'}
Theme palette: ${themeId}
What we know so far:
${subjectSummary || sourceTitle}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: userInput,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              subjectSummary: { type: 'string' },
              themeId: {
                type: 'string',
                enum: ['midnight', 'warm_sand', 'editorial_slate', 'cobalt', 'forest'],
              },
              caption: { type: 'string' },
              hashtags: { type: 'array', items: { type: 'string' } },
              slides: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    role: {
                      type: 'string',
                      enum: ['hook', 'about', 'side_a', 'side_b', 'question', 'cta'],
                    },
                    badge: { type: 'string' },
                    headline: { type: 'string' },
                    body: { type: 'string' },
                    durationSec: { type: 'number' },
                    footerNote: { type: 'string' },
                  },
                  required: ['role', 'badge', 'headline', 'body', 'durationSec'],
                },
              },
            },
            required: ['title', 'subjectSummary', 'caption', 'hashtags', 'slides'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'The model returned an empty slideshow. Try again.' });
        return;
      }

      const parsed = JSON.parse(raw);
      res.json(parsed);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate slideshow right now.';
      res.status(mapGeminiErrorStatus(message)).json({ error: message });
    }
  });

  app.post('/api/plan-topics', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Secrets to enable AI topic automation.',
      });
      return;
    }

    const body = req.body ?? {};
    const rawWinner = typeof body.winningTheme === 'string' ? body.winningTheme : 'cosmos';
    const winningTheme =
      rawWinner === 'any' || ALLOWED_TOPICS.has(rawWinner)
        ? (rawWinner as 'any' | 'cosmos' | 'evolution' | 'morality' | 'miracles')
        : 'cosmos';
    const mode = body.mode === 'balanced' ? 'balanced' : 'double_down';
    const reqCount = Number(body.count);
    const count = Number.isFinite(reqCount) ? Math.min(7, Math.max(3, Math.round(reqCount))) : 5;
    const language =
      typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? body.language
        : 'both';
    const publishTimes = Array.isArray(body.publishTimes)
      ? body.publishTimes
          .filter((t: unknown): t is string => typeof t === 'string' && /^\d{1,2}:\d{2}$/.test(t.trim()))
          .map((t: string) => t.trim())
          .slice(0, 6)
      : ['12:00', '18:00', '21:00'];
    const existingHooks = Array.isArray(body.existingHooks)
      ? body.existingHooks
          .filter((h: unknown): h is string => typeof h === 'string')
          .map((h: string) => h.trim().slice(0, 100))
          .filter(Boolean)
          .slice(0, 20)
      : [];
    const customFocus =
      typeof body.customFocus === 'string' ? body.customFocus.trim().slice(0, 500) : '';
    const bannedWords = Array.isArray(body.bannedWords)
      ? body.bannedWords
          .filter((w: unknown): w is string => typeof w === 'string')
          .map((w: string) => w.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 300)
      : [];

    const rawCampaign =
      body.campaignContext && typeof body.campaignContext === 'object'
        ? (body.campaignContext as Record<string, unknown>)
        : null;
    const campaignTitle =
      rawCampaign && typeof rawCampaign.title === 'string'
        ? rawCampaign.title.trim().slice(0, 140)
        : '';
    const campaignRulesSummary =
      rawCampaign && typeof rawCampaign.rulesSummary === 'string'
        ? rawCampaign.rulesSummary.trim().slice(0, 420)
        : '';
    const campaignHashtags =
      rawCampaign && Array.isArray(rawCampaign.requiredHashtags)
        ? rawCampaign.requiredHashtags
            .filter((h): h is string => typeof h === 'string')
            .map((h) => h.trim())
            .filter(Boolean)
            .slice(0, 8)
            .map((h) => (h.startsWith('#') ? h : `#${h}`))
        : [];
    const campaignTopicsList =
      rawCampaign && Array.isArray(rawCampaign.topics)
        ? rawCampaign.topics
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().slice(0, 48))
            .filter(Boolean)
            .slice(0, 8)
        : [];
    const campaignBannedRules =
      rawCampaign && Array.isArray(rawCampaign.bannedContentRules)
        ? rawCampaign.bannedContentRules
            .filter((r): r is string => typeof r === 'string')
            .map((r) => r.trim().slice(0, 100))
            .filter(Boolean)
            .slice(0, 6)
        : [];

    const assignedTopics = computeTopicDistribution(winningTheme, count, mode);
    const slots = buildWeeklySlots(count, publishTimes);
    const planTemplate = assignedTopics
      .map((t, i) => `${i + 1}. ${slots[i].dayLabel} ${slots[i].scheduleSlot} — topic: ${campaignTopicsList.length > 0 ? campaignTopicsList[i % campaignTopicsList.length] : t}`)
      .join('\n');

    const langRule =
      language === 'ar'
        ? 'Write all hooks, angles, sideA, sideB, and captions in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write all hooks, angles, sideA, sideB, and captions in clear, respectful English.'
          : 'Mix crisp English and natural Moroccan Darija/Arabic hooks across the plan. Keep captions clear and neutral.';

    const campaignRuleBlock = campaignTitle
      ? `8. CAMPAIGN FOCUS: Every single planned Reel MUST belong to the campaign "${campaignTitle}". Include a concise "topicLabel" (2-4 words) for the specific sub-topic of that Reel and include required hashtags (${campaignHashtags.join(' ') || 'none'}). Follow campaign rules: ${campaignRulesSummary || 'respectful 9:16 clips'}. Avoid: ${campaignBannedRules.join('; ') || 'none'}.`
      : '';

    const systemInstruction = `You automate weekly Instagram Reel topic planning for ClipFlow (permitted debate / podcast / campaign clips).
Rules:
1. Return exactly ${count} fresh, non-repeating topics following the exact slot list below.
2. Every hook MUST be <= 80 characters, question-first (? or ؟), strictly neutral, and NEVER declare a winner or mock anyone.
3. sideA and sideB must each summarize one genuine perspective respectfully in 8-16 words.
4. caption must be 1-2 neutral sentences ending with "Do you agree? Comment below"${campaignHashtags.length > 0 ? ` and include ${campaignHashtags.join(' ')}` : ''}.
5. NEVER use any banned word: ${bannedWords.join(', ')}.
6. Do NOT repeat existing hooks: ${existingHooks.join(' | ') || 'none'}.
7. ${langRule}
${campaignRuleBlock}`;

    const userInput = `Mode: ${mode === 'double_down' ? 'Double down on winning theme (~70% winner, ~30% test)' : 'Balanced rotation across themes'}
Winning theme by comments: ${winningTheme}
${campaignTitle ? `Active Campaign: ${campaignTitle}\nCampaign Topics: ${campaignTopicsList.join(', ') || 'derive fresh topics from campaign'}\n` : ''}${customFocus ? `Extra focus note from creator: ${customFocus}\n` : ''}Required slot schedule:
${planTemplate}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: userInput,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    topic: {
                      type: 'string',
                      enum: ['cosmos', 'evolution', 'morality', 'miracles'],
                    },
                    topicLabel: { type: 'string' },
                    angle: { type: 'string' },
                    hook: { type: 'string' },
                    caption: { type: 'string' },
                    sideA: { type: 'string' },
                    sideB: { type: 'string' },
                    hashtags: {
                      type: 'array',
                      items: { type: 'string' },
                    },
                  },
                  required: ['topic', 'topicLabel', 'angle', 'hook', 'caption', 'sideA', 'sideB', 'hashtags'],
                },
              },
            },
            required: ['items'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'The model returned an empty topic plan. Please try again.' });
        return;
      }

      const parsed = JSON.parse(raw) as { items?: unknown };
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];

      const items = rawItems
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
        .slice(0, count)
        .map((it, idx) => {
          const fallbackTopic = assignedTopics[idx] ?? 'cosmos';
          const topic =
            it.topic === 'cosmos' ||
            it.topic === 'evolution' ||
            it.topic === 'morality' ||
            it.topic === 'miracles'
              ? it.topic
              : fallbackTopic;
          const slot = slots[idx] ?? { dayLabel: 'Mon', scheduleSlot: '12:00' };
          const hashtags = Array.isArray(it.hashtags)
            ? it.hashtags
                .filter((h): h is string => typeof h === 'string')
                .map((h) => h.trim())
                .filter(Boolean)
                .slice(0, 5)
                .map((h) => (h.startsWith('#') ? h : `#${h}`))
            : [];

          const rawTopicLabel =
            typeof it.topicLabel === 'string' && it.topicLabel.trim()
              ? it.topicLabel.trim().slice(0, 48)
              : campaignTopicsList.length > 0
                ? campaignTopicsList[idx % campaignTopicsList.length]
                : '';
          const topicSlug = rawTopicLabel
            .toLowerCase()
            .replace(/[^a-z0-9\u0600-\u06FF]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 32);
          const topicTag = topicSlug ? `#topic_${topicSlug}` : `#topic_${topic}`;

          return {
            id: `topic-${Date.now()}-${idx}`,
            dayLabel: slot.dayLabel,
            scheduleSlot: slot.scheduleSlot,
            topic,
            topicLabel: rawTopicLabel || undefined,
            topicTag: campaignTitle || rawTopicLabel ? topicTag : `#topic_${topic}`,
            campaignName: campaignTitle || undefined,
            angle: typeof it.angle === 'string' ? it.angle.trim().slice(0, 120) : '',
            hook: typeof it.hook === 'string' ? it.hook.trim().slice(0, 90) : '',
            caption: typeof it.caption === 'string' ? it.caption.trim().slice(0, 320) : '',
            sideA: typeof it.sideA === 'string' ? it.sideA.trim().slice(0, 200) : '',
            sideB: typeof it.sideB === 'string' ? it.sideB.trim().slice(0, 200) : '',
            hashtags: Array.from(
              new Set([topicTag, ...campaignHashtags, '#debate', ...hashtags])
            ).slice(0, 6),
          };
        })
        .filter((it) => it.hook.length > 0 && it.sideA.length > 0 && it.sideB.length > 0);

      if (items.length === 0) {
        res.status(502).json({ error: 'No valid topic ideas were generated. Try again.' });
        return;
      }

      res.json({ items, winningTheme, mode, count: items.length });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate weekly topic plan right now.';
      res.status(mapGeminiErrorStatus(message)).json({ error: message });
    }
  });

  app.post('/api/generate-content-pack', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Secrets to enable AI full-pack drafting.',
      });
      return;
    }

    const body = req.body ?? {};
    const rawTopicFocus = typeof body.topicFocus === 'string' ? body.topicFocus.trim() : 'any';
    const topicFocus =
      rawTopicFocus === 'any' || ALLOWED_TOPICS.has(rawTopicFocus) ? rawTopicFocus : 'any';
    const brief = typeof body.brief === 'string' ? body.brief.trim().slice(0, 2000) : '';
    const sourceTitle =
      typeof body.sourceTitle === 'string' ? body.sourceTitle.trim().slice(0, 160) : '';
    const existingEpisodeTranscript =
      typeof body.episodeTranscript === 'string'
        ? body.episodeTranscript.trim().slice(0, 20000)
        : '';
    const language =
      typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? body.language
        : 'both';
    const reqDuration = Number(body.durationSec);
    const durationSec = Number.isFinite(reqDuration)
      ? Math.min(45, Math.max(15, Math.round(reqDuration)))
      : 34;
    const isEpisodeMode = body.mode === 'episode';

    const bannedWords = Array.isArray(body.bannedWords)
      ? body.bannedWords
          .filter((w: unknown): w is string => typeof w === 'string')
          .map((w: string) => w.trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 300)
      : [];

    const langRule =
      language === 'ar'
        ? 'Write all hooks, transcripts, Instagram caption, and storyboard captions in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write all hooks, transcripts, Instagram caption, and storyboard captions in crisp, respectful English.'
          : 'Write 2 hooks in clear English and 1 hook in natural Moroccan Darija / Arabic. Keep episodeTranscript, captionTranscript, instagramCaption, and storyboardScenes clear, neutral, and easy to read sound-off.';

    const topicRule =
      topicFocus === 'any'
        ? 'Choose the single best fitting debate topic from: cosmos, evolution, morality, miracles.'
        : `Set topic to "${topicFocus}" and keep every field tightly focused on "${topicFocus}".`;

    const transcriptInstruction = existingEpisodeTranscript
      ? 'Base every field strictly on the provided episodeTranscript excerpt. Keep episodeTranscript concise and formatted with timestamps if present.'
      : isEpisodeMode
        ? 'Generate a realistic, balanced, timestamped debate episode transcript with 9-12 alternating lines using [MM:SS] format spanning roughly [00:00] to [02:30] so the creator can extract multiple 25-40s moments. Mark speaker perspectives neutrally (e.g., Speaker A / Speaker B).'
        : `Generate a concise, realistic, balanced timestamped debate excerpt in [MM:SS] format spanning 00:00 to 00:${String(durationSec).padStart(2, '0')} with 4-6 alternating lines (Speaker A / Speaker B).`;

    const systemInstruction = `You are ClipFlow's neutral Instagram Reels content-pack producer for permitted religious and scientific debates.
Generate ALL 6 synchronized assets in one strict JSON response:
1. topic: one of cosmos, evolution, morality, miracles, other. ${topicRule}
2. episodeTranscript: ${transcriptInstruction}
3. captionTranscript: concise spoken-style transcript (25-55 words, short sentences, NO timestamps, NO speaker prefixes) optimized for big 3-words-per-line yellow-karaoke captions.
4. hooks: exactly 3 neutral question-first hooks. Each MUST be <= 80 characters, contain ? or ؟, NEVER declare a winner, and NEVER mock anyone.
5. instagramCaption: 1-2 neutral sentences summarizing the question, ending with "Do you agree? Comment below".
6. hashtags: 4-6 respectful hashtags including #topic_<topic> and #debate.
7. storyboardScenes: exactly 4 contiguous scenes (role: "hook", "side_a", "side_b", "ending") spanning 0 to ${durationSec} seconds.
   - hook: first 2.5-3.5s question
   - side_a: calm summary of first perspective (10-18 words)
   - side_b: calm summary of second perspective (10-18 words)
   - ending: open-ended comment prompt
8. neutralityNote: one concise sentence explaining how balance is preserved.
CRITICAL: NEVER use any banned word: ${bannedWords.join(', ')}.
${langRule}`;

    const userInput = [
      `Topic focus: ${topicFocus}`,
      sourceTitle ? `Source: ${sourceTitle}` : '',
      `Target Reel duration: ${durationSec}s`,
      brief ? `Angle / brief: ${brief}` : '',
      existingEpisodeTranscript
        ? `Provided episode transcript:\n${existingEpisodeTranscript}`
        : 'No transcript provided yet — write a respectful, balanced debate dialogue first and synchronize every field to it.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: userInput,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              topic: {
                type: 'string',
                enum: ['cosmos', 'evolution', 'morality', 'miracles', 'other'],
              },
              episodeTranscript: { type: 'string' },
              captionTranscript: { type: 'string' },
              hooks: {
                type: 'array',
                items: { type: 'string' },
              },
              instagramCaption: { type: 'string' },
              hashtags: {
                type: 'array',
                items: { type: 'string' },
              },
              storyboardScenes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    role: { type: 'string', enum: ['hook', 'side_a', 'side_b', 'ending'] },
                    startSec: { type: 'number' },
                    endSec: { type: 'number' },
                    label: { type: 'string' },
                    caption: { type: 'string' },
                    visualPrompt: { type: 'string' },
                  },
                  required: ['role', 'startSec', 'endSec', 'label', 'caption', 'visualPrompt'],
                },
              },
              neutralityNote: { type: 'string' },
            },
            required: [
              'topic',
              'episodeTranscript',
              'captionTranscript',
              'hooks',
              'instagramCaption',
              'hashtags',
              'storyboardScenes',
              'neutralityNote',
            ],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'The model returned an empty content pack. Please try again.' });
        return;
      }

      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const resolvedTopic = normalizeContentPackTopic(
        parsed.topic,
        topicFocus === 'any' ? 'cosmos' : (topicFocus as 'cosmos' | 'evolution' | 'morality' | 'miracles')
      );

      const hooks = Array.isArray(parsed.hooks)
        ? parsed.hooks
            .filter((h): h is string => typeof h === 'string')
            .map((h) => h.trim().slice(0, 100))
            .filter(Boolean)
            .slice(0, 3)
        : [];

      const captionTranscript =
        typeof parsed.captionTranscript === 'string'
          ? parsed.captionTranscript.trim().slice(0, 800)
          : '';
      const episodeTranscript =
        typeof parsed.episodeTranscript === 'string' && parsed.episodeTranscript.trim()
          ? parsed.episodeTranscript.trim().slice(0, 12000)
          : existingEpisodeTranscript;
      const instagramCaption =
        typeof parsed.instagramCaption === 'string'
          ? parsed.instagramCaption.trim().slice(0, 500)
          : '';
      const rawTags = Array.isArray(parsed.hashtags)
        ? parsed.hashtags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 6)
            .map((t) => (t.startsWith('#') ? t : `#${t}`))
        : [];
      const hashtags = Array.from(
        new Set([`#topic_${resolvedTopic}`, '#debate', ...rawTags])
      ).slice(0, 8);
      const neutralityNote =
        typeof parsed.neutralityNote === 'string' ? parsed.neutralityNote.trim().slice(0, 260) : '';

      const storyboardScenes = normalizeContentPackScenes(
        parsed.storyboardScenes,
        durationSec,
        hooks[0] ?? '',
        captionTranscript
      );

      if (hooks.length === 0 && !episodeTranscript && !captionTranscript) {
        res.status(502).json({ error: 'Generated content pack was incomplete. Please try again.' });
        return;
      }

      res.json({
        topic: resolvedTopic,
        episodeTranscript,
        captionTranscript,
        hooks,
        instagramCaption,
        hashtags,
        storyboardScenes,
        neutralityNote,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate full content pack right now.';
      res.status(mapGeminiErrorStatus(message)).json({ error: message });
    }
  });

  app.post('/api/generate-bg-visual-plan', async (req, res) => {
    const body = req.body ?? {};
    const transcript =
      typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 6000) : '';
    const topic =
      typeof body.topic === 'string' && ALLOWED_TOPICS.has(body.topic)
        ? (body.topic as 'cosmos' | 'evolution' | 'morality' | 'miracles' | 'other')
        : 'cosmos';
    const topicLabel =
      typeof body.topicLabel === 'string' ? body.topicLabel.trim().slice(0, 60) : '';
    const rawScenes = Array.isArray(body.scenes) ? body.scenes.slice(0, 4) : [];
    type SafeSceneItem = {
      role: 'hook' | 'side_a' | 'side_b' | 'ending';
      startSec: number;
      endSec: number;
      label: string;
      caption: string;
      visualPrompt: string;
    };
    const safeScenes: SafeSceneItem[] = rawScenes
      .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s: Record<string, unknown>): SafeSceneItem => ({
        role:
          s.role === 'hook' || s.role === 'side_a' || s.role === 'side_b' || s.role === 'ending'
            ? s.role
            : 'hook',
        startSec: Number.isFinite(Number(s.startSec)) ? Number(s.startSec) : 0,
        endSec: Number.isFinite(Number(s.endSec)) ? Number(s.endSec) : 4,
        label: typeof s.label === 'string' ? s.label.trim().slice(0, 24) : 'HOOK',
        caption: typeof s.caption === 'string' ? s.caption.trim().slice(0, 300) : '',
        visualPrompt:
          typeof s.visualPrompt === 'string' ? s.visualPrompt.trim().slice(0, 160) : '',
      }));

    if (!transcript && safeScenes.length === 0) {
      res.status(400).json({ error: 'Provide a source transcript or storyboard scenes first.' });
      return;
    }

    const fallback = buildOfflineVisualBackgroundPlan({
      transcript,
      topicId: topic,
      topicLabel,
      scenes: safeScenes,
    });

    const ai = getGeminiClient();
    if (!ai || isGeminiHeliumCoolingDown()) {
      res.json(fallback);
      return;
    }

    const systemInstruction = `You are a broadcast motion-graphics art director designing dark, tasteful, high-contrast 9:16 vertical Reel background visuals for respectful debate clips.
Rules:
1. Choose one motif strictly from: ${VISUAL_MOTIF_LIST.join(', ')}.
2. Return 6-digit hex colors (#RRGGBB). Keep bgHex very dark (#050812 to #15100B) so white and yellow captions remain highly readable.
3. Match the colors and mood directly to the source transcript's themes and tone—neutral, calm, and cinematic (no alarming red/black clash unless balanced).
4. Provide exactly 4 sceneBeats corresponding to HOOK, SIDE A, SIDE B, and YOUR VIEW with gentle contrast between side A and side B.
5. Keep speed between 0.5 and 1.4, density between 0.6 and 1.4, and intensity between 0.55 and 1.15.`;

    const prompt = `Topic: ${topicLabel || topic}
Source transcript / debate brief:
${transcript || safeScenes.map((s) => `${s.label}: ${s.caption}`).join('\n')}

Scenes:
${safeScenes.map((s) => `- ${s.label} (${s.startSec}s-${s.endSec}s): ${s.caption}`).join('\n') || 'Standard 4-beat debate structure (HOOK, SIDE A, SIDE B, YOUR VIEW).'}

Design a cohesive 9:16 animated background visual plan JSON.`;

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const interactionPromise = ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: systemInstruction,
        input: prompt,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              mood: { type: 'string' },
              motif: { type: 'string', enum: VISUAL_MOTIF_LIST },
              bgHex: { type: 'string' },
              primaryHex: { type: 'string' },
              secondaryHex: { type: 'string' },
              accentHex: { type: 'string' },
              speed: { type: 'number' },
              density: { type: 'number' },
              sceneBeats: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    label: { type: 'string' },
                    colorHex: { type: 'string' },
                    accentHex: { type: 'string' },
                    intensity: { type: 'number' },
                    motionNote: { type: 'string' },
                  },
                  required: ['label', 'colorHex', 'accentHex', 'intensity', 'motionNote'],
                },
              },
            },
            required: [
              'title',
              'mood',
              'motif',
              'bgHex',
              'primaryHex',
              'secondaryHex',
              'accentHex',
              'speed',
              'density',
              'sceneBeats',
            ],
          },
        },
      });
      interactionPromise.catch((lateErr: unknown) => {
        if (lateErr instanceof Error) markGeminiHeliumCooldown(lateErr.message);
      });
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new Error('504 Visual director request timed out')), 8000);
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.json(fallback);
        return;
      }

      const parsed = JSON.parse(raw);
      const plan = normalizeVisualBackgroundPlan(parsed, fallback, safeScenes);
      res.json(plan);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate background visual plan right now.';
      markGeminiHeliumCooldown(message);
      res.json(fallback);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  });

  app.post('/api/inspect-source-link', async (req, res) => {
    const body = req.body ?? {};
    const urlCheck = validatePublicCampaignUrl(typeof body.url === 'string' ? body.url : '');
    if (!urlCheck.ok || !urlCheck.normalized) {
      res.status(400).json({ error: urlCheck.reason || 'Please enter a valid http:// or https:// link.' });
      return;
    }

    const cleanUrl = urlCheck.normalized;
    const isYouTube = /(?:^|\.)(?:youtube\.com|youtu\.be)$/i.test(new URL(cleanUrl).hostname);
    let ytTitle: string | undefined;
    let ytAuthor: string | undefined;

    if (isYouTube) {
      const controller = new AbortController();
      const ytTimer = setTimeout(() => controller.abort(), 4000);
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`,
          { signal: controller.signal }
        );
        if (oembedRes.ok) {
          const data = (await oembedRes.json()) as { title?: unknown; author_name?: unknown };
          if (typeof data.title === 'string' && data.title.trim()) {
            ytTitle = data.title.trim().slice(0, 140);
          }
          if (typeof data.author_name === 'string' && data.author_name.trim()) {
            ytAuthor = data.author_name.trim().slice(0, 80);
          }
        }
      } catch {
        // Ignore oEmbed failure and fall back to URL / AI parsing
      } finally {
        clearTimeout(ytTimer);
      }
    }

    const pageHtmlPromise = isYouTube ? Promise.resolve(null) : fetchPublicPageHtml(cleanUrl);
    const ytRefs = isYouTube
      ? sanitizeReferenceMaterials([{ url: cleanUrl, kind: 'video', title: ytTitle || 'Source video', source: 'page' }])
      : [];

    const buildFallbackWithRefs = async () => {
      const pageHtml = await pageHtmlPromise;
      const htmlRefs = pageHtml ? extractReferenceMaterialsFromHtml(pageHtml, cleanUrl) : [];
      const referenceMaterials = mergeReferenceMaterials(ytRefs, htmlRefs);
      return buildAutoSourceFromLink(cleanUrl, '', {
        title: ytTitle,
        author: ytAuthor,
        referenceMaterials,
      });
    };

    const ai = getGeminiClient();
    if (!ai || isGeminiHeliumCoolingDown()) {
      res.json(await buildFallbackWithRefs());
      return;
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const interactionPromise = ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `Inspect this video or campaign link and return ONLY JSON:
{
  "title": "short accurate title",
  "license": "short repost permission/license proof or empty string if not explicitly stated",
  "permission": true or false (true ONLY if page explicitly allows clipping/reposting or Creative Commons),
  "rulesSummary": "1 concise sentence summarizing what this link is and whether repost rights were stated",
  "suggestedTopics": [{ "label": "2-4 word topic", "labelAr": "Arabic label", "tag": "#topic_slug" }]
}
If you cannot verify explicit repost permission, set permission to false and license to "".`,
        input: `URL: ${cleanUrl}${ytTitle ? `\nKnown video title: ${ytTitle}` : ''}${ytAuthor ? `\nChannel: ${ytAuthor}` : ''}`,
        tools: [{ type: 'url_context' }],
      });
      interactionPromise.catch((lateErr: unknown) => {
        if (lateErr instanceof Error) markGeminiHeliumCooldown(lateErr.message);
      });
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new Error('504 Source link inspection timed out')), 7000);
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);

      const parsed = extractJsonObject(interaction.output_text?.trim() ?? '');
      if (!parsed) {
        res.json(await buildFallbackWithRefs());
        return;
      }

      const pageHtml = await pageHtmlPromise;
      const htmlRefs = pageHtml ? extractReferenceMaterialsFromHtml(pageHtml, cleanUrl) : [];
      const aiLicense = typeof parsed.license === 'string' ? parsed.license.trim().slice(0, 160) : '';
      const aiPermission = Boolean(parsed.permission) && aiLicense.length > 0;
      const result = buildAutoSourceFromLink(cleanUrl, '', {
        title: (typeof parsed.title === 'string' && parsed.title.trim()) || ytTitle,
        author: ytAuthor,
        license: aiLicense || undefined,
        permission: aiPermission,
        licenseFound: aiPermission,
        rulesSummary:
          typeof parsed.rulesSummary === 'string' && parsed.rulesSummary.trim()
            ? parsed.rulesSummary.trim().slice(0, 260)
            : undefined,
        referenceMaterials: mergeReferenceMaterials(ytRefs, htmlRefs),
      });

      if (Array.isArray(parsed.suggestedTopics) && parsed.suggestedTopics.length > 0) {
        const cleanSuggested = parsed.suggestedTopics
          .filter(
            (t): t is { label: string; labelAr?: string; tag?: string } =>
              Boolean(t && typeof t === 'object' && typeof (t as { label?: unknown }).label === 'string')
          )
          .slice(0, 4)
          .map((t) => ({
            label: t.label.trim().slice(0, 48),
            labelAr: typeof t.labelAr === 'string' ? t.labelAr.trim().slice(0, 48) : undefined,
            tag:
              typeof t.tag === 'string' && t.tag.trim()
                ? t.tag.trim().startsWith('#')
                  ? t.tag.trim()
                  : `#${t.tag.trim()}`
                : undefined,
          }));
        if (cleanSuggested.length > 0) {
          result.campaignRules.suggestedTopics = cleanSuggested;
          result.topicLabel = cleanSuggested[0].label;
          result.topicTag = cleanSuggested[0].tag || result.topicTag;
        }
      }

      res.json(result);
    } catch (err: unknown) {
      if (err instanceof Error) markGeminiHeliumCooldown(err.message);
      res.json(await buildFallbackWithRefs());
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  });

  app.post('/api/find-moments-from-link', async (req, res) => {
    const body = req.body ?? {};
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const topicFocus =
      typeof body.topicFocus === 'string' &&
      (body.topicFocus === 'any' || ALLOWED_TOPICS.has(body.topicFocus))
        ? (body.topicFocus as 'any' | 'cosmos' | 'evolution' | 'morality' | 'miracles')
        : 'any';
    const language =
      typeof body.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? (body.language as 'en' | 'ar' | 'both')
        : 'both';
    const requestedCount = Number(body.maxMoments);
    const maxMoments = Number.isFinite(requestedCount)
      ? Math.min(5, Math.max(1, Math.round(requestedCount)))
      : 3;

    if (!rawUrl) {
      res.json({
        videoFound: false,
        reason: 'No video link provided.',
        moments: [],
      });
      return;
    }

    const urlCheck = validatePublicCampaignUrl(rawUrl);
    if (!urlCheck.ok || !urlCheck.normalized) {
      res.json({
        videoFound: false,
        reason: urlCheck.reason || 'Invalid or unsupported video link.',
        moments: [],
      });
      return;
    }

    const cleanUrl = urlCheck.normalized;
    if (!isDirectVideoUrl(cleanUrl)) {
      res.json({
        videoFound: false,
        reason: 'No direct video found in the provided link.',
        moments: [],
      });
      return;
    }

    const isYouTube = /(?:^|\.)(?:youtube\.com|youtu\.be)$/i.test(new URL(cleanUrl).hostname);
    let videoTitle: string | undefined;
    let videoAuthor: string | undefined;

    if (isYouTube) {
      const controller = new AbortController();
      const ytTimer = setTimeout(() => controller.abort(), 4000);
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`,
          { signal: controller.signal }
        );
        if (oembedRes.ok) {
          const data = (await oembedRes.json()) as { title?: unknown; author_name?: unknown };
          if (typeof data.title === 'string' && data.title.trim()) {
            videoTitle = data.title.trim().slice(0, 140);
          }
          if (typeof data.author_name === 'string' && data.author_name.trim()) {
            videoAuthor = data.author_name.trim().slice(0, 80);
          }
        }
      } catch {
        // Ignore oEmbed failure and proceed with fallback
      } finally {
        clearTimeout(ytTimer);
      }
    }

    const fallback = buildOfflineVideoMoments({
      url: cleanUrl,
      videoTitle,
      author: videoAuthor,
      topicFocus,
      language,
      maxMoments,
    });

    const ai = getGeminiClient();
    if (!ai || isGeminiHeliumCoolingDown()) {
      res.json({
        ...fallback,
        author: videoAuthor,
        source: 'offline',
      });
      return;
    }

    const langRule =
      language === 'ar'
        ? 'Write hooks and captions in natural Moroccan Darija / clear Arabic.'
        : language === 'en'
          ? 'Write hooks and captions in clear, neutral English.'
          : 'Mix English and Moroccan Darija/Arabic hooks neutrally. End captions with "Do you agree? Comment below".';

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const interactionPromise = ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `Inspect this public debate/podcast video link and return ONLY JSON highlighting up to ${maxMoments} balanced 25-40s Reel moments:
{
  "videoFound": true,
  "videoTitle": "accurate video title",
  "moments": [
    {
      "startSec": 72,
      "endSec": 106,
      "topic": "cosmos|evolution|morality|miracles|other",
      "hook": "question-first neutral hook <= 80 chars",
      "caption": "1-2 neutral sentences ending with Do you agree? Comment below",
      "transcriptSnippet": "short neutral summary of the question and both viewpoints",
      "balanceScore": 8,
      "reason": "why this moment is balanced and engaging"
    }
  ]
}
If no video content exists at this link, return {"videoFound": false, "moments": []}.
Rules: NEVER declare a winner, mock either side, or use clickbait. ${langRule}`,
        input: `Video URL: ${cleanUrl}${videoTitle ? `\nKnown title: ${videoTitle}` : ''}${videoAuthor ? `\nChannel: ${videoAuthor}` : ''}\nTopic focus: ${topicFocus}`,
        tools: [{ type: 'url_context' }],
      });
      interactionPromise.catch((lateErr: unknown) => {
        if (lateErr instanceof Error) markGeminiHeliumCooldown(lateErr.message);
      });
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new Error('504 Video moment lookup timed out')), 8000);
      });
      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const parsed = extractJsonObject(interaction.output_text?.trim() ?? '');
      if (!parsed) {
        res.json({ ...fallback, author: videoAuthor, source: 'offline' });
        return;
      }

      if (parsed.videoFound === false) {
        res.json({
          videoFound: false,
          reason: 'No video found at this link.',
          moments: [],
        });
        return;
      }

      const rawMoments = Array.isArray(parsed.moments) ? parsed.moments : [];
      const moments = rawMoments
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .slice(0, maxMoments)
        .map((m, idx) => {
          const fallbackItem = fallback.moments[idx % Math.max(1, fallback.moments.length)];
          const start = Math.max(0, Math.round(Number(m.startSec) || fallbackItem?.startSec || 60));
          const rawEnd = Math.round(Number(m.endSec) || start + 34);
          const duration = Math.min(45, Math.max(15, rawEnd - start));
          const topicStr = typeof m.topic === 'string' && ALLOWED_TOPICS.has(m.topic) ? m.topic : fallbackItem?.topic ?? 'other';
          return {
            startSec: start,
            endSec: start + duration,
            durationSec: duration,
            topic: topicStr,
            hook:
              typeof m.hook === 'string' && m.hook.trim()
                ? m.hook.trim().slice(0, 80)
                : fallbackItem?.hook ?? 'What is the main question in this exchange?',
            caption:
              typeof m.caption === 'string' && m.caption.trim()
                ? m.caption.trim().slice(0, 320)
                : fallbackItem?.caption ?? 'Two perspectives shared neutrally. Do you agree? Comment below',
            transcriptSnippet:
              typeof m.transcriptSnippet === 'string' && m.transcriptSnippet.trim()
                ? m.transcriptSnippet.trim().slice(0, 420)
                : fallbackItem?.transcriptSnippet ?? '',
            balanceScore: Math.min(10, Math.max(1, Math.round(Number(m.balanceScore) || 8))),
            reason:
              typeof m.reason === 'string' && m.reason.trim()
                ? m.reason.trim().slice(0, 220)
                : 'Highlighted from provided video link.',
          };
        });

      res.json({
        videoFound: true,
        videoTitle:
          typeof parsed.videoTitle === 'string' && parsed.videoTitle.trim()
            ? parsed.videoTitle.trim().slice(0, 140)
            : fallback.videoTitle,
        author: videoAuthor,
        source: 'ai',
        moments: moments.length > 0 ? moments : fallback.moments,
      });
    } catch (err: unknown) {
      if (err instanceof Error) markGeminiHeliumCooldown(err.message);
      res.json({
        ...fallback,
        author: videoAuthor,
        source: 'offline',
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  });

  const renderLegalPage = (title: string, updated: string, sections: Array<{ heading: string; body: string }>) => {
    const bodyHtml = sections
      .map(
        (s) =>
          `<section><h2>${s.heading}</h2><p>${s.body}</p></section>`
      )
      .join('\n');
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title} — ClipToFlow</title>
    <style>
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0d0e10; color: #f4f4f5; line-height: 1.65; }
      main { max-width: 720px; margin: 0 auto; padding: 48px 24px 64px; }
      .brand { display: inline-flex; align-items: center; gap: 10px; color: #e8590c; font-weight: 700; font-size: 14px; text-decoration: none; margin-bottom: 24px; }
      h1 { font-size: 28px; margin: 0 0 6px; letter-spacing: -0.02em; }
      .meta { font-size: 13px; color: #a1a1aa; margin-bottom: 32px; }
      h2 { font-size: 16px; margin: 28px 0 8px; color: #ffffff; }
      p { margin: 0; font-size: 14px; color: #d4d4d8; }
      a { color: #e8590c; }
      footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid #27272a; font-size: 12px; color: #71717a; display: flex; gap: 16px; flex-wrap: wrap; }
    </style>
  </head>
  <body>
    <main>
      <a class="brand" href="/">ClipToFlow</a>
      <h1>${title}</h1>
      <div class="meta">Last updated: ${updated}</div>
      ${bodyHtml}
      <footer>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/">Back to ClipToFlow</a>
      </footer>
    </main>
  </body>
</html>`;
  };

  app.get(['/terms', '/terms/'], (_req, res) => {
    res.type('html').send(
      renderLegalPage('Terms of Service', 'December 24, 2026', [
        {
          heading: '1. Overview',
          body: 'ClipToFlow is a workflow tool for creating respectful, caption-ready short-form vertical clips from permitted podcast, debate, and campaign sources.',
        },
        {
          heading: '2. Permitted Content Only',
          body: 'You are responsible for ensuring you hold explicit permission or a valid license for every source video, audio track, and transcript you import, edit, or publish through ClipToFlow.',
        },
        {
          heading: '3. Third-Party Accounts',
          body: 'When you connect third-party platforms such as TikTok, Instagram, Facebook, or Google, your use of those accounts remains subject to each platform’s own terms and developer policies. You may disconnect your accounts at any time in Settings.',
        },
        {
          heading: '4. Acceptable Use',
          body: 'You agree not to use ClipToFlow to generate harassment, impersonation, spam, deceptive edits, or unauthorized reposts. We reserve the right to update these terms as the product evolves.',
        },
        {
          heading: '5. Contact',
          body: 'Questions about these Terms can be sent to elbyoutydragopress@gmail.com.',
        },
      ])
    );
  });

  app.get(['/privacy', '/privacy/'], (_req, res) => {
    res.type('html').send(
      renderLegalPage('Privacy Policy', 'December 24, 2026', [
        {
          heading: '1. Information We Access',
          body: 'When you sign in or connect a social account (such as TikTok, Instagram, Facebook, or Google), ClipToFlow requests only basic profile and connection information needed to display your connected account and support your workflow (for TikTok Login Kit: user.info.basic).',
        },
        {
          heading: '2. How Tokens and Data Are Stored',
          body: 'OAuth client secrets and access tokens are handled exclusively on the server and are never stored in browser localStorage. Your clips, sources, captions, and workflow preferences are stored locally in your browser unless you explicitly export them.',
        },
        {
          heading: '3. How We Use Information',
          body: 'We use your connected account data strictly to authenticate you inside ClipToFlow and display your linked profile metadata. We do not sell personal data or share it with data brokers.',
        },
        {
          heading: '4. Disconnecting & Deletion',
          body: 'You can sign out and clear connected sessions or quick-setup credentials at any time inside ClipToFlow Settings. You can also revoke ClipToFlow’s access directly inside your TikTok, Meta, or Google account security settings.',
        },
        {
          heading: '5. Contact',
          body: 'For privacy requests or data deletion inquiries, contact elbyoutydragopress@gmail.com.',
        },
      ])
    );
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      plugins: [
        {
          name: 'disable-client-hmr-ws',
          enforce: 'post',
          transform(code, id) {
            if (id.includes('/vite/dist/client/client.mjs')) {
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                'transport.send = async () => {}; transport.invoke = async () => undefined; /* HMR WebSocket disabled in middleware mode */'
              );
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get(/^(?!\/api).*/, (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClipFlow server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
