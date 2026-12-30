import type { Express } from 'express';
import { validatePublicCampaignUrl } from '../src/utils/campaign.ts';
import { buildYouTubeShortMetadata } from '../src/utils/publishHelpers.ts';
import type { PlatformPublishState, PublishPlatform } from '../src/types/clipflow.ts';
import {
  getProviderSessionRecord,
  isAllowedRequestOrigin,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
} from './oauthHelpers.ts';

const MAX_YOUTUBE_VIDEO_BYTES = 64 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export interface SinglePublishOutcome {
  platform: PublishPlatform;
  ok: boolean;
  state: PlatformPublishState;
  id?: string;
  containerId?: string;
  permalink?: string;
  pending?: boolean;
  message?: string;
  error?: string;
  httpStatus: number;
}

async function fetchValidatedPublicVideo(rawUrl: string): Promise<{
  bytes: Buffer;
  contentType: string;
}> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = validatePublicCampaignUrl(currentUrl);
    if (!check.ok || !check.normalized || !check.normalized.startsWith('https://')) {
      throw new Error('Provide a public https:// MP4, MOV, or WebM video URL.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const res = await fetch(check.normalized, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error('Video host returned an invalid redirect.');
        currentUrl = new URL(loc, check.normalized).toString();
        continue;
      }

      if (!res.ok) {
        throw new Error(`Could not download source video (HTTP ${res.status}).`);
      }

      const contentTypeRaw = (res.headers.get('content-type') || 'video/mp4')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (
        !contentTypeRaw.startsWith('video/') &&
        contentTypeRaw !== 'application/octet-stream'
      ) {
        throw new Error(`URL did not return a video file (got ${contentTypeRaw}).`);
      }

      const lenHeader = Number(res.headers.get('content-length') || 0);
      if (Number.isFinite(lenHeader) && lenHeader > MAX_YOUTUBE_VIDEO_BYTES) {
        throw new Error('Video exceeds the 64 MB direct YouTube upload limit.');
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const arr = Buffer.from(await res.arrayBuffer());
        if (arr.byteLength === 0) throw new Error('Downloaded video file is empty.');
        if (arr.byteLength > MAX_YOUTUBE_VIDEO_BYTES) {
          throw new Error('Video exceeds the 64 MB direct YouTube upload limit.');
        }
        return {
          bytes: arr,
          contentType: contentTypeRaw.startsWith('video/') ? contentTypeRaw : 'video/mp4',
        };
      }

      const chunks: Buffer[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_YOUTUBE_VIDEO_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error('Video exceeds the 64 MB direct YouTube upload limit.');
          }
          chunks.push(Buffer.from(value));
        }
      }
      if (total === 0) throw new Error('Downloaded video file is empty.');
      return {
        bytes: Buffer.concat(chunks),
        contentType: contentTypeRaw.startsWith('video/') ? contentTypeRaw : 'video/mp4',
      };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects while downloading source video.');
}

async function publishToInstagram(
  sessionId: string | undefined,
  params: { mediaUrl: string; mediaType?: 'video' | 'image'; caption: string }
): Promise<SinglePublishOutcome> {
  const igRec = getProviderSessionRecord(sessionId, 'instagram');
  if (!igRec?.accessToken) {
    return {
      platform: 'instagram',
      ok: false,
      state: 'error',
      httpStatus: 401,
      error: 'Instagram is not connected. Open Settings → Account Connections to sign in.',
    };
  }
  const igUserId = igRec.account.instagramBusinessAccountId;
  if (!igUserId) {
    return {
      platform: 'instagram',
      ok: false,
      state: 'error',
      httpStatus: 400,
      error: 'No Instagram Business account is linked to your selected Facebook Page.',
    };
  }
  const urlCheck = validatePublicCampaignUrl(params.mediaUrl);
  if (!urlCheck.ok || !urlCheck.normalized || !urlCheck.normalized.startsWith('https://')) {
    return {
      platform: 'instagram',
      ok: false,
      state: 'error',
      httpStatus: 400,
      error: 'Provide a public https:// media URL (MP4 for Reels or JPG/PNG for posts).',
    };
  }

  const pageToken =
    (igRec.account.pageId && igRec.pageTokens?.[igRec.account.pageId]) || igRec.accessToken;
  const mediaType = params.mediaType === 'image' ? 'image' : 'video';
  const caption = params.caption.trim().slice(0, 2200);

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
      return {
        platform: 'instagram',
        ok: false,
        state: 'error',
        httpStatus: 502,
        error:
          createData.error?.message ||
          'Instagram rejected the media container. Verify the URL is publicly accessible and instagram_content_publish permission is granted.',
      };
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
      return {
        platform: 'instagram',
        ok: true,
        pending: true,
        state: 'processing',
        id: createData.id,
        containerId: createData.id,
        httpStatus: 202,
        message:
          pubData.error?.message ||
          'Instagram is still processing this video container. Check status shortly.',
      };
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

    return {
      platform: 'instagram',
      ok: true,
      state: 'published',
      id: pubData.id,
      containerId: createData.id,
      permalink,
      httpStatus: 200,
      message: 'Published directly to Instagram.',
    };
  } catch (err) {
    return {
      platform: 'instagram',
      ok: false,
      state: 'error',
      httpStatus: 502,
      error: err instanceof Error ? err.message : 'Failed to reach Instagram Graph API.',
    };
  }
}

async function publishToTikTok(
  sessionId: string | undefined,
  params: {
    mediaUrl: string;
    caption: string;
    mode?: 'draft' | 'direct';
    privacyLevel?: string;
  }
): Promise<SinglePublishOutcome> {
  const ttRec = getProviderSessionRecord(sessionId, 'tiktok');
  if (!ttRec?.accessToken) {
    return {
      platform: 'tiktok',
      ok: false,
      state: 'error',
      httpStatus: 401,
      error: 'TikTok is not connected. Open Settings → Account Connections to sign in.',
    };
  }
  const urlCheck = validatePublicCampaignUrl(params.mediaUrl);
  if (!urlCheck.ok || !urlCheck.normalized || !urlCheck.normalized.startsWith('https://')) {
    return {
      platform: 'tiktok',
      ok: false,
      state: 'error',
      httpStatus: 400,
      error: 'Provide a public https:// MP4 video URL from a verified domain.',
    };
  }
  const mode = params.mode === 'direct' ? 'direct' : 'draft';
  const privacyLevel =
    params.privacyLevel === 'PUBLIC_TO_EVERYONE' ||
    params.privacyLevel === 'MUTUAL_FOLLOW_FRIENDS' ||
    params.privacyLevel === 'SELF_ONLY'
      ? params.privacyLevel
      : 'SELF_ONLY';
  const caption = params.caption.trim().slice(0, 2200);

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
      return {
        platform: 'tiktok',
        ok: false,
        state: 'error',
        httpStatus: 502,
        error:
          data.error?.message ||
          'TikTok rejected the publish request. Verify video.publish/video.upload scopes and domain verification.',
      };
    }
    return {
      platform: 'tiktok',
      ok: true,
      id: data.data?.publish_id ?? undefined,
      state: mode === 'draft' ? 'sent_to_inbox' : 'processing',
      pending: true,
      httpStatus: 200,
      message:
        mode === 'draft'
          ? 'Video sent to your TikTok drafts inbox.'
          : 'TikTok direct publish started.',
    };
  } catch (err) {
    return {
      platform: 'tiktok',
      ok: false,
      state: 'error',
      httpStatus: 502,
      error: err instanceof Error ? err.message : 'Failed to reach TikTok Content Posting API.',
    };
  }
}

async function publishToYouTube(
  sessionId: string | undefined,
  params: {
    mediaUrl: string;
    title?: string;
    caption: string;
    hashtags?: string[];
    privacyStatus?: string;
    madeForKids?: boolean;
  }
): Promise<SinglePublishOutcome> {
  const ytRec = getProviderSessionRecord(sessionId, 'youtube');
  if (!ytRec?.accessToken) {
    return {
      platform: 'youtube',
      ok: false,
      state: 'error',
      httpStatus: 401,
      error: 'YouTube is not connected. Open Settings → Account Connections to sign in.',
    };
  }

  const urlCheck = validatePublicCampaignUrl(params.mediaUrl);
  if (!urlCheck.ok || !urlCheck.normalized || !urlCheck.normalized.startsWith('https://')) {
    return {
      platform: 'youtube',
      ok: false,
      state: 'error',
      httpStatus: 400,
      error: 'Provide a public https:// MP4, MOV, or WebM video URL for YouTube Shorts upload.',
    };
  }

  const privacyStatus =
    params.privacyStatus === 'public' ||
    params.privacyStatus === 'unlisted' ||
    params.privacyStatus === 'private'
      ? params.privacyStatus
      : 'private';

  const meta = buildYouTubeShortMetadata(
    params.title ?? '',
    params.caption ?? '',
    Array.isArray(params.hashtags) ? params.hashtags : []
  );

  try {
    const { bytes, contentType } = await fetchValidatedPublicVideo(urlCheck.normalized);

    const initRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ytRec.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(bytes.byteLength),
          'X-Upload-Content-Type': contentType,
        },
        body: JSON.stringify({
          snippet: {
            title: meta.title,
            description: meta.description,
            tags: meta.tags,
            categoryId: '22', // People & Blogs
          },
          status: {
            privacyStatus,
            selfDeclaredMadeForKids: Boolean(params.madeForKids),
          },
        }),
      }
    );

    if (!initRes.ok) {
      const errData = (await initRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const rawMsg = errData.error?.message || `YouTube upload init failed (HTTP ${initRes.status}).`;
      const hint =
        initRes.status === 403 || rawMsg.toLowerCase().includes('insufficient')
          ? ' Reconnect YouTube in Settings to grant upload permission.'
          : '';
      return {
        platform: 'youtube',
        ok: false,
        state: 'error',
        httpStatus: initRes.status === 401 ? 401 : 502,
        error: `${rawMsg}${hint}`,
      };
    }

    const uploadUrl = initRes.headers.get('location');
    let parsedUpload: URL | null = null;
    try {
      parsedUpload = uploadUrl ? new URL(uploadUrl) : null;
    } catch {
      parsedUpload = null;
    }
    if (
      !parsedUpload ||
      parsedUpload.protocol !== 'https:' ||
      !(
        parsedUpload.hostname === 'www.googleapis.com' ||
        parsedUpload.hostname.endsWith('.googleapis.com')
      )
    ) {
      return {
        platform: 'youtube',
        ok: false,
        state: 'error',
        httpStatus: 502,
        error: 'YouTube did not return a valid resumable upload URL.',
      };
    }

    const putRes = await fetch(parsedUpload.toString(), {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
      },
      body: new Uint8Array(bytes),
    });

    const putData = (await putRes.json().catch(() => ({}))) as {
      id?: string;
      status?: { uploadStatus?: string };
      error?: { message?: string };
    };

    if (!putRes.ok || !putData.id) {
      return {
        platform: 'youtube',
        ok: false,
        state: 'error',
        httpStatus: 502,
        error:
          putData.error?.message || `YouTube rejected the video upload (HTTP ${putRes.status}).`,
      };
    }

    const uploadStatus = putData.status?.uploadStatus;
    const permalink = `https://youtube.com/shorts/${encodeURIComponent(putData.id)}`;
    const isProcessing = uploadStatus === 'uploaded' || uploadStatus === 'processing';

    return {
      platform: 'youtube',
      ok: true,
      id: putData.id,
      permalink,
      pending: isProcessing,
      state: isProcessing ? 'processing' : 'published',
      httpStatus: 200,
      message:
        privacyStatus === 'public'
          ? 'Uploaded to YouTube Shorts (processing in Studio).'
          : `Uploaded to YouTube Shorts as ${privacyStatus}.`,
    };
  } catch (err) {
    return {
      platform: 'youtube',
      ok: false,
      state: 'error',
      httpStatus: 502,
      error: err instanceof Error ? err.message : 'Failed to upload to YouTube Shorts.',
    };
  }
}

export function registerPublishRoutes(app: Express): void {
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

  app.post('/api/publish/instagram', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const body = req.body ?? {};
    const outcome = await publishToInstagram(cookies[SESSION_COOKIE_NAME], {
      mediaUrl: typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '',
      mediaType: body.mediaType === 'image' ? 'image' : 'video',
      caption: typeof body.caption === 'string' ? body.caption : '',
    });
    res.status(outcome.httpStatus).json(outcome);
  });

  app.post('/api/publish/tiktok', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const body = req.body ?? {};
    const outcome = await publishToTikTok(cookies[SESSION_COOKIE_NAME], {
      mediaUrl: typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '',
      caption: typeof body.caption === 'string' ? body.caption : '',
      mode: body.mode === 'direct' ? 'direct' : 'draft',
      privacyLevel: typeof body.privacyLevel === 'string' ? body.privacyLevel : undefined,
    });
    res.status(outcome.httpStatus).json(outcome);
  });

  app.post('/api/publish/youtube', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const body = req.body ?? {};
    const outcome = await publishToYouTube(cookies[SESSION_COOKIE_NAME], {
      mediaUrl: typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '',
      title: typeof body.title === 'string' ? body.title : '',
      caption: typeof body.caption === 'string' ? body.caption : '',
      hashtags: Array.isArray(body.hashtags) ? body.hashtags.map(String) : [],
      privacyStatus: typeof body.privacyStatus === 'string' ? body.privacyStatus : 'private',
      madeForKids: Boolean(body.madeForKids),
    });
    res.status(outcome.httpStatus).json(outcome);
  });

  /**
   * One-click fan-out publish across all requested connected platforms.
   */
  app.post('/api/publish/all', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const sessionId = cookies[SESSION_COOKIE_NAME];
    const body = req.body ?? {};
    const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
    const caption = typeof body.caption === 'string' ? body.caption : '';
    const title = typeof body.title === 'string' ? body.title : '';
    const hashtags = Array.isArray(body.hashtags) ? body.hashtags.map(String) : [];

    const requested = Array.isArray(body.platforms)
      ? body.platforms.filter(
          (p: unknown): p is PublishPlatform =>
            p === 'instagram' || p === 'tiktok' || p === 'youtube'
        )
      : (['instagram', 'tiktok', 'youtube'] as PublishPlatform[]);

    const urlCheck = validatePublicCampaignUrl(mediaUrl);
    if (!urlCheck.ok || !urlCheck.normalized || !urlCheck.normalized.startsWith('https://')) {
      res.status(400).json({
        error: 'Provide a public https:// video URL before publishing.',
      });
      return;
    }

    const targets: PublishPlatform[] = [];
    for (const p of requested) {
      const rec = getProviderSessionRecord(sessionId, p);
      if (p === 'instagram' && rec?.accessToken && rec.account.instagramBusinessAccountId) {
        targets.push(p);
      } else if ((p === 'tiktok' || p === 'youtube') && rec?.accessToken) {
        targets.push(p);
      }
    }

    if (targets.length === 0) {
      res.status(401).json({
        error: 'No connected publishing accounts found. Connect Instagram, TikTok, or YouTube in Settings.',
      });
      return;
    }

    const tasks = targets.map((p) => {
      if (p === 'instagram') {
        return publishToInstagram(sessionId, {
          mediaUrl,
          mediaType: body.mediaType === 'image' ? 'image' : 'video',
          caption,
        });
      }
      if (p === 'tiktok') {
        return publishToTikTok(sessionId, {
          mediaUrl,
          caption,
          mode: body.tiktokMode === 'direct' ? 'direct' : 'draft',
          privacyLevel: typeof body.tiktokPrivacy === 'string' ? body.tiktokPrivacy : 'SELF_ONLY',
        });
      }
      return publishToYouTube(sessionId, {
        mediaUrl,
        title,
        caption,
        hashtags,
        privacyStatus:
          typeof body.youtubePrivacy === 'string' ? body.youtubePrivacy : 'private',
        madeForKids: Boolean(body.madeForKids),
      });
    });

    const settled = await Promise.all(tasks);
    const anyOk = settled.some((o) => o.ok);
    res.status(anyOk ? 200 : 502).json({
      ok: anyOk,
      results: settled,
    });
  });

  /**
   * Live post status lookup for Instagram, TikTok, or YouTube.
   */
  app.get('/api/publish/status/:platform/:id', async (req, res) => {
    const platform = req.params.platform as PublishPlatform;
    const remoteId = String(req.params.id ?? '').trim();
    if (!['instagram', 'tiktok', 'youtube'].includes(platform) || !remoteId) {
      res.status(400).json({ error: 'Invalid platform or post ID.' });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const sessionId = cookies[SESSION_COOKIE_NAME];

    try {
      if (platform === 'instagram') {
        const rec = getProviderSessionRecord(sessionId, 'instagram');
        if (!rec?.accessToken) {
          res.status(401).json({ error: 'Instagram is not connected.' });
          return;
        }
        const token =
          (rec.account.pageId && rec.pageTokens?.[rec.account.pageId]) || rec.accessToken;
        const apiRes = await fetch(
          `https://graph.facebook.com/v22.0/${encodeURIComponent(remoteId)}?fields=status_code,permalink&access_token=${encodeURIComponent(token)}`
        );
        const data = (await apiRes.json().catch(() => ({}))) as {
          status_code?: string;
          permalink?: string;
          error?: { message?: string };
        };
        if (!apiRes.ok) {
          res.status(502).json({ error: data.error?.message || 'Status check failed.' });
          return;
        }
        const code = (data.status_code || '').toUpperCase();
        const state: PlatformPublishState =
          code === 'FINISHED' || code === 'PUBLISHED' || data.permalink
            ? 'published'
            : code === 'ERROR' || code === 'EXPIRED'
              ? 'error'
              : 'processing';
        res.json({ ok: true, platform, remoteId, state, permalink: data.permalink, rawStatus: code });
        return;
      }

      if (platform === 'tiktok') {
        const rec = getProviderSessionRecord(sessionId, 'tiktok');
        if (!rec?.accessToken) {
          res.status(401).json({ error: 'TikTok is not connected.' });
          return;
        }
        const apiRes = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rec.accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
          },
          body: JSON.stringify({ publish_id: remoteId }),
        });
        const data = (await apiRes.json().catch(() => ({}))) as {
          data?: { status?: string; fail_reason?: string };
          error?: { message?: string };
        };
        if (!apiRes.ok) {
          res.status(502).json({ error: data.error?.message || 'Status check failed.' });
          return;
        }
        const raw = (data.data?.status || '').toUpperCase();
        const state: PlatformPublishState =
          raw === 'PUBLISH_COMPLETE'
            ? 'published'
            : raw === 'SEND_TO_USER_INBOX'
              ? 'sent_to_inbox'
              : raw === 'FAILED'
                ? 'error'
                : 'processing';
        res.json({
          ok: true,
          platform,
          remoteId,
          state,
          rawStatus: raw,
          message: data.data?.fail_reason || undefined,
        });
        return;
      }

      const ytRec = getProviderSessionRecord(sessionId, 'youtube');
      if (!ytRec?.accessToken) {
        res.status(401).json({ error: 'YouTube is not connected.' });
        return;
      }
      const apiRes = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(remoteId)}`,
        {
          headers: { Authorization: `Bearer ${ytRec.accessToken}` },
        }
      );
      const data = (await apiRes.json().catch(() => ({}))) as {
        items?: Array<{
          status?: { uploadStatus?: string; privacyStatus?: string };
          processingDetails?: { processingStatus?: string };
        }>;
        error?: { message?: string };
      };
      if (!apiRes.ok) {
        res.status(502).json({ error: data.error?.message || 'Status check failed.' });
        return;
      }
      const item = data.items?.[0];
      const up = (item?.status?.uploadStatus || '').toLowerCase();
      const proc = (item?.processingDetails?.processingStatus || '').toLowerCase();
      const state: PlatformPublishState =
        up === 'processed' || proc === 'succeeded'
          ? 'published'
          : up === 'failed' || up === 'rejected' || proc === 'failed'
            ? 'error'
            : 'processing';
      res.json({
        ok: true,
        platform,
        remoteId,
        state,
        permalink: `https://youtube.com/shorts/${encodeURIComponent(remoteId)}`,
        rawStatus: item?.status?.uploadStatus || item?.processingDetails?.processingStatus || 'unknown',
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Status check failed.' });
    }
  });
}
