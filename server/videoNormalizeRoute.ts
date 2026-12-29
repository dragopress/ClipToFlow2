import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express, { type Express } from 'express';
import { isAllowedRequestOrigin } from './oauthHelpers.ts';

const execFileAsync = promisify(execFile);

export const MAX_NORMALIZE_VIDEO_BYTES = 45 * 1024 * 1024;
const MAX_COMPOSE_PART_BYTES = 28 * 1024 * 1024;
const MAX_COMPOSE_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_COMPOSE_CLIPS = 6;
const MIN_VIDEO_BYTES = 1024;
const FFMPEG_TIMEOUT_MS = 90_000;
const COMPOSE_TTL_MS = 10 * 60_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ComposeSliceSpec {
  clipIndex: number;
  trimStartSec: number;
  trimDurationSec: number;
}

interface ComposeSession {
  id: string;
  tmpDir: string;
  createdAt: number;
  width: number;
  height: number;
  mediaFit: 'contain' | 'cover';
  totalClips: number;
  slices: ComposeSliceSpec[];
  hasOverlayPng: boolean;
  assSubtitles: string | null;
  clips: Map<number, string>;
  overlayPath: string | null;
  totalBytes: number;
  inFlight: boolean;
}

const composeSessions = new Map<string, ComposeSession>();

function clampEvenDim(raw: unknown, fallback: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 160) return fallback;
  const clamped = Math.min(1920, n);
  return Math.max(160, Math.round(clamped / 2) * 2);
}

async function cleanupComposeSession(jobId: string): Promise<void> {
  const session = composeSessions.get(jobId);
  if (!session) return;
  composeSessions.delete(jobId);
  await fs.rm(session.tmpDir, { recursive: true, force: true }).catch(() => {});
}

function sweepExpiredComposeSessions(): void {
  const now = Date.now();
  for (const [id, session] of composeSessions.entries()) {
    if (!session.inFlight && now - session.createdAt > COMPOSE_TTL_MS) {
      void cleanupComposeSession(id);
    }
  }
}

function inferSafeInputExt(contentTypeHeader: string | undefined): string | null {
  const ct = (contentTypeHeader ?? '').split(';')[0].trim().toLowerCase();
  if (ct === 'video/mp4' || ct === 'video/x-m4v') return '.mp4';
  if (ct === 'video/webm') return '.webm';
  if (ct === 'video/quicktime') return '.mov';
  if (ct === 'video/x-matroska') return '.mkv';
  if (ct === 'application/octet-stream') return '.bin';
  return null;
}

function isPngContentType(contentTypeHeader: string | undefined): boolean {
  return (contentTypeHeader ?? '').split(';')[0].trim().toLowerCase() === 'image/png';
}

async function probeVideoMeta(filePath: string): Promise<{
  durationSec: number | null;
  hasAudio: boolean;
}> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 10_000, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string }>;
    };
    const rawDur = Number(parsed.format?.duration ?? NaN);
    const hasAudio = Array.isArray(parsed.streams)
      ? parsed.streams.some((s) => s.codec_type === 'audio')
      : false;
    return {
      durationSec: Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur * 100) / 100 : null,
      hasAudio,
    };
  } catch {
    return { durationSec: null, hasAudio: false };
  }
}

function isAllowedNormalizeOrigin(req: express.Request): boolean {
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

export function registerVideoNormalizeRoute(app: Express): void {
  const rawVideoParser = express.raw({
    type: (req) => inferSafeInputExt(req.headers['content-type']) !== null,
    limit: `${Math.round(MAX_NORMALIZE_VIDEO_BYTES / (1024 * 1024))}mb`,
  });

  const rawComposePartParser = express.raw({
    type: (req) =>
      inferSafeInputExt(req.headers['content-type']) !== null ||
      isPngContentType(req.headers['content-type']),
    limit: `${Math.round(MAX_COMPOSE_PART_BYTES / (1024 * 1024))}mb`,
  });

  /**
   * Re-encodes/remuxes browser MediaRecorder exports into a non-fragmented, fast-start
   * H.264/AAC CFR MP4 with verified duration metadata for Instagram Reels, TikTok, and Shorts.
   */
  app.post('/api/video/normalize-reels', rawVideoParser, async (req, res) => {
    if (!isAllowedNormalizeOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }

    const body = req.body;
    if (!Buffer.isBuffer(body) || body.byteLength < MIN_VIDEO_BYTES) {
      res.status(400).json({ error: 'Uploaded video payload is empty or invalid.' });
      return;
    }
    if (body.byteLength > MAX_NORMALIZE_VIDEO_BYTES) {
      res.status(413).json({ error: 'Video exceeds the 45 MB Reels optimization limit.' });
      return;
    }

    const ext = inferSafeInputExt(req.headers['content-type']);
    if (!ext) {
      res.status(415).json({ error: 'Unsupported video type for MP4 normalization.' });
      return;
    }

    let tmpDir: string | null = null;
    try {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipflow-reels-'));
      const inputPath = path.join(tmpDir, `input${ext}`);
      const outputPath = path.join(tmpDir, 'output.mp4');
      await fs.writeFile(inputPath, body);

      const inputMeta = await probeVideoMeta(inputPath);
      const ffmpegArgs = [
        '-y',
        '-fflags',
        '+genpts',
        '-i',
        inputPath,
        '-map',
        '0:v:0',
        ...(inputMeta.hasAudio ? ['-map', '0:a:0?'] : []),
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'high',
        '-level',
        '4.1',
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-vsync',
        'cfr',
        '-r',
        '30',
        '-g',
        '60',
        '-keyint_min',
        '30',
        '-sc_threshold',
        '0',
        ...(inputMeta.hasAudio
          ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2']
          : ['-an']),
        '-movflags',
        '+faststart',
        outputPath,
      ];

      await execFileAsync('ffmpeg', ffmpegArgs, {
        timeout: FFMPEG_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
      });

      const outBuf = await fs.readFile(outputPath);
      if (outBuf.byteLength < MIN_VIDEO_BYTES) {
        throw new Error('Normalized MP4 output was empty.');
      }

      const outMeta = await probeVideoMeta(outputPath);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(outBuf.byteLength));
      res.setHeader('Access-Control-Expose-Headers', 'X-Video-Duration-Sec');
      if (outMeta.durationSec !== null) {
        res.setHeader('X-Video-Duration-Sec', String(Math.round(outMeta.durationSec * 10) / 10));
      }
      res.send(outBuf);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'ENOENT') {
        res.status(503).json({ error: 'ffmpeg is not available on the server.' });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not normalize MP4 for Instagram Reels.',
      });
    } finally {
      if (tmpDir) {
        await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  });

  /**
   * Starts a direct server-side ffmpeg composition session for 1..6 original source clips
   * so exports are frame-accurate 30fps CFR H.264/AAC MP4s with zero browser lag/freezes.
   */
  app.post('/api/video/compose-start', express.json({ limit: '100kb' }), async (req, res) => {
    if (!isAllowedNormalizeOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    sweepExpiredComposeSessions();

    const body = (req.body ?? {}) as {
      width?: unknown;
      height?: unknown;
      mediaFit?: unknown;
      totalClips?: unknown;
      slices?: unknown;
      hasOverlayPng?: unknown;
      assSubtitles?: unknown;
    };

    const totalClips = Math.floor(Number(body.totalClips));
    if (!Number.isFinite(totalClips) || totalClips < 1 || totalClips > MAX_COMPOSE_CLIPS) {
      res.status(400).json({ error: `totalClips must be between 1 and ${MAX_COMPOSE_CLIPS}.` });
      return;
    }

    const rawSlices = Array.isArray(body.slices) ? body.slices : [];
    const slices: ComposeSliceSpec[] = [];
    let plannedDur = 0;
    for (const s of rawSlices) {
      const entry = s as { clipIndex?: unknown; trimStartSec?: unknown; trimDurationSec?: unknown };
      const clipIndex = Math.floor(Number(entry.clipIndex));
      const trimStartSec = Number(entry.trimStartSec ?? 0);
      const trimDurationSec = Number(entry.trimDurationSec ?? 0);
      if (
        !Number.isFinite(clipIndex) ||
        clipIndex < 0 ||
        clipIndex >= totalClips ||
        !Number.isFinite(trimStartSec) ||
        trimStartSec < 0 ||
        !Number.isFinite(trimDurationSec) ||
        trimDurationSec < 0.08 ||
        trimDurationSec > 180
      ) {
        res.status(400).json({ error: 'Invalid clip slice specification.' });
        return;
      }
      plannedDur += trimDurationSec;
      slices.push({ clipIndex, trimStartSec, trimDurationSec });
    }
    if (slices.length === 0 || plannedDur > 185) {
      res.status(400).json({ error: 'Total composed duration must be between 0.1s and 180s.' });
      return;
    }

    const width = clampEvenDim(body.width, 720);
    const height = clampEvenDim(body.height, 1280);
    const mediaFit: 'contain' | 'cover' = body.mediaFit === 'cover' ? 'cover' : 'contain';
    const hasOverlayPng = Boolean(body.hasOverlayPng);
    const assSubtitles =
      typeof body.assSubtitles === 'string' && body.assSubtitles.length > 0 && body.assSubtitles.length <= 60_000
        ? body.assSubtitles
        : null;

    try {
      const jobId = crypto.randomUUID();
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipflow-compose-'));
      composeSessions.set(jobId, {
        id: jobId,
        tmpDir,
        createdAt: Date.now(),
        width,
        height,
        mediaFit,
        totalClips,
        slices,
        hasOverlayPng,
        assSubtitles,
        clips: new Map(),
        overlayPath: null,
        totalBytes: 0,
        inFlight: false,
      });
      res.json({ jobId });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not initialize video compose session.',
      });
    }
  });

  /**
   * Uploads one original source video clip (index 0..5) or the optional transparent overlay PNG.
   */
  app.post('/api/video/compose-upload/:jobId/:part', rawComposePartParser, async (req, res) => {
    if (!isAllowedNormalizeOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    const { jobId, part } = req.params;
    if (!UUID_RE.test(jobId)) {
      res.status(400).json({ error: 'Invalid compose job ID.' });
      return;
    }
    const session = composeSessions.get(jobId);
    if (!session || session.inFlight) {
      res.status(404).json({ error: 'Compose session not found or already finishing.' });
      return;
    }
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.byteLength < 100) {
      res.status(400).json({ error: 'Uploaded media part is empty or invalid.' });
      return;
    }
    if (session.totalBytes + body.byteLength > MAX_COMPOSE_TOTAL_BYTES) {
      res.status(413).json({ error: 'Combined source videos exceed the 100 MB export limit.' });
      return;
    }

    try {
      if (part === 'overlay') {
        if (!isPngContentType(req.headers['content-type'])) {
          res.status(415).json({ error: 'Overlay must be image/png.' });
          return;
        }
        const overlayPath = path.join(session.tmpDir, 'overlay.png');
        await fs.writeFile(overlayPath, body);
        session.overlayPath = overlayPath;
        session.totalBytes += body.byteLength;
        res.json({ ok: true });
        return;
      }

      if (!/^[0-5]$/.test(part)) {
        res.status(400).json({ error: 'Invalid clip index.' });
        return;
      }
      const idx = Number(part);
      if (idx >= session.totalClips) {
        res.status(400).json({ error: 'Clip index out of range for session.' });
        return;
      }
      const ext = inferSafeInputExt(req.headers['content-type']);
      if (!ext) {
        res.status(415).json({ error: 'Unsupported source video type.' });
        return;
      }
      if (body.byteLength < MIN_VIDEO_BYTES) {
        res.status(400).json({ error: 'Source video file is too small.' });
        return;
      }
      const clipPath = path.join(session.tmpDir, `clip_${idx}${ext}`);
      await fs.writeFile(clipPath, body);
      session.clips.set(idx, clipPath);
      session.totalBytes += body.byteLength;
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not store uploaded media part.',
      });
    }
  });

  /**
   * Composes all uploaded source clips directly with ffmpeg into a smooth, non-fragmented
   * 30fps CFR H.264/AAC MP4 (+faststart), then removes the temp directory unconditionally.
   */
  app.post('/api/video/compose-finish/:jobId', async (req, res) => {
    if (!isAllowedNormalizeOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    const { jobId } = req.params;
    if (!UUID_RE.test(jobId)) {
      res.status(400).json({ error: 'Invalid compose job ID.' });
      return;
    }
    const session = composeSessions.get(jobId);
    if (!session || session.inFlight) {
      res.status(404).json({ error: 'Compose session not found.' });
      return;
    }
    session.inFlight = true;

    try {
      const neededIndices = Array.from(new Set(session.slices.map((s) => s.clipIndex)));
      for (const idx of neededIndices) {
        if (!session.clips.has(idx)) {
          res.status(400).json({ error: `Missing source video clip #${idx + 1}.` });
          return;
        }
      }

      const clipMetaMap = new Map<number, { durationSec: number | null; hasAudio: boolean }>();
      for (const idx of neededIndices) {
        clipMetaMap.set(idx, await probeVideoMeta(session.clips.get(idx)!));
      }

      const inputArgs: string[] = [];
      const filterParts: string[] = [];
      const concatInputs: string[] = [];
      const { width, height, mediaFit } = session;

      const scaleExpr =
        mediaFit === 'cover'
          ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=30,format=yuv420p`
          : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p`;

      let nextInputIdx = 0;
      for (let sIdx = 0; sIdx < session.slices.length; sIdx += 1) {
        const slice = session.slices[sIdx];
        const filePath = session.clips.get(slice.clipIndex)!;
        const meta = clipMetaMap.get(slice.clipIndex) ?? { durationSec: null, hasAudio: false };
        const safeStart = Math.max(0, slice.trimStartSec);
        const maxAvail =
          meta.durationSec && meta.durationSec > safeStart + 0.08
            ? meta.durationSec - safeStart
            : slice.trimDurationSec;
        const safeDur = Math.max(0.1, Math.min(slice.trimDurationSec, maxAvail));

        const vInIdx = nextInputIdx;
        nextInputIdx += 1;
        inputArgs.push(
          '-fflags',
          '+genpts',
          '-ss',
          safeStart.toFixed(3),
          '-t',
          safeDur.toFixed(3),
          '-i',
          filePath
        );

        filterParts.push(
          `[${vInIdx}:v:0]${scaleExpr},trim=0:${safeDur.toFixed(3)},setpts=PTS-STARTPTS[v${sIdx}]`
        );

        if (meta.hasAudio) {
          filterParts.push(
            `[${vInIdx}:a:0]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:${safeDur.toFixed(3)},asetpts=PTS-STARTPTS[a${sIdx}]`
          );
        } else {
          const silentIdx = nextInputIdx;
          nextInputIdx += 1;
          inputArgs.push(
            '-f',
            'lavfi',
            '-t',
            safeDur.toFixed(3),
            '-i',
            'anullsrc=channel_layout=stereo:sample_rate=44100'
          );
          filterParts.push(`[${silentIdx}:a:0]atrim=0:${safeDur.toFixed(3)},asetpts=PTS-STARTPTS[a${sIdx}]`);
        }

        concatInputs.push(`[v${sIdx}][a${sIdx}]`);
      }

      let videoLabel = 'vout0';
      if (session.slices.length === 1) {
        filterParts.push('[v0]null[vout0]');
        filterParts.push('[a0]anull[aout]');
      } else {
        filterParts.push(`${concatInputs.join('')}concat=n=${session.slices.length}:v=1:a=1[vout0][aout]`);
      }

      if (session.hasOverlayPng && session.overlayPath) {
        const ovIdx = nextInputIdx;
        nextInputIdx += 1;
        inputArgs.push('-i', session.overlayPath);
        filterParts.push(`[${ovIdx}:v:0]scale=${width}:${height},format=rgba[ov]`);
        filterParts.push(`[${videoLabel}][ov]overlay=0:0:format=auto[vov]`);
        videoLabel = 'vov';
      }

      if (session.assSubtitles) {
        const assPath = path.join(session.tmpDir, 'subtitles.ass');
        await fs.writeFile(assPath, session.assSubtitles, 'utf8');
        // Execute ffmpeg with cwd = session.tmpDir so filter filename contains no special chars
        filterParts.push(`[${videoLabel}]ass=subtitles.ass[vsub]`);
        videoLabel = 'vsub';
      }

      const outputPath = path.join(session.tmpDir, 'composed.mp4');
      const ffmpegArgs = [
        '-y',
        ...inputArgs,
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        `[${videoLabel}]`,
        '-map',
        '[aout]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'high',
        '-level',
        '4.1',
        '-vsync',
        'cfr',
        '-r',
        '30',
        '-g',
        '60',
        '-keyint_min',
        '30',
        '-sc_threshold',
        '0',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        outputPath,
      ];

      await execFileAsync('ffmpeg', ffmpegArgs, {
        cwd: session.tmpDir,
        timeout: FFMPEG_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
      });

      const outBuf = await fs.readFile(outputPath);
      if (outBuf.byteLength < MIN_VIDEO_BYTES) {
        throw new Error('Composed MP4 output was empty.');
      }

      const outMeta = await probeVideoMeta(outputPath);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(outBuf.byteLength));
      res.setHeader('Access-Control-Expose-Headers', 'X-Video-Duration-Sec');
      if (outMeta.durationSec !== null) {
        res.setHeader('X-Video-Duration-Sec', String(Math.round(outMeta.durationSec * 10) / 10));
      }
      res.send(outBuf);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'ENOENT') {
        res.status(503).json({ error: 'ffmpeg is not available on the server.' });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not compose MP4 on server.',
      });
    } finally {
      await cleanupComposeSession(jobId);
    }
  });
}
