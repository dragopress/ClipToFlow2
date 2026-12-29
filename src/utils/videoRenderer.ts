import type {
  ReelScene,
  ReelVideoScript,
  TopicId,
  VisualBackgroundPlan,
} from '../types/clipflow';
import { chunkCaptions } from './clipflow';
import {
  type CaptionStyleConfig,
  DEFAULT_CAPTION_STYLE,
  pickBestRecorderFormat,
  resolveCaptionCenterY,
  resolveCaptionFontStack,
  resolveCaptionSizeMultiplier,
} from './videoEditor';
import {
  computeNextFrameDelayMs,
  resolveVideoPlaybackAction,
} from './videoPlaylist';
import { drawProceduralBackgroundFrame } from './visualBgGenerator';

export type CanvasBackgroundMedia = HTMLImageElement | HTMLVideoElement | null;

export interface RenderPlaylistEntry {
  element: HTMLVideoElement;
  startSec: number;
  endSec: number;
  durationSec: number;
  audioBuffer?: AudioBuffer | null;
}

export interface RenderReelOptions {
  width: number;
  height: number;
  fps?: number;
  topicTag: string;
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
  audioBuffer?: AudioBuffer | null;
  audioStartSec?: number;
  audioVolume?: number;
  waveformPeaks?: number[] | null;
  backgroundMedia?: CanvasBackgroundMedia;
  backgroundMediaList?: CanvasBackgroundMedia[];
  videoPlaylist?: RenderPlaylistEntry[];
  backgroundDim?: number;
  backgroundPlan?: VisualBackgroundPlan | null;
  backgroundPlanDim?: number;
  skipStoryboardScenes?: boolean;
  mediaFit?: 'cover' | 'contain';
  captionStyle?: CaptionStyleConfig;
  preferMp4?: boolean;
  trimStartSec?: number;
  trimEndSec?: number;
  onFormatResolved?: (info: {
    mimeType: string;
    extension: '.mp4' | '.webm';
    isMp4: boolean;
  }) => void;
}

export type ExportAspectMode = 'original' | 'vertical_9_16';

/**
 * Computes encoder-safe (even pixel) export dimensions.
 * In 'original' mode with valid source dimensions, preserves the video's exact aspect ratio.
 */
export function resolveVideoExportDimensions(params: {
  mode: ExportAspectMode;
  quality: '720p' | '1080p';
  sourceWidth?: number;
  sourceHeight?: number;
}): { width: number; height: number } {
  const vertical =
    params.quality === '1080p'
      ? { width: 1080, height: 1920 }
      : { width: 720, height: 1280 };
  if (
    params.mode !== 'original' ||
    !params.sourceWidth ||
    !params.sourceHeight ||
    !Number.isFinite(params.sourceWidth) ||
    !Number.isFinite(params.sourceHeight) ||
    params.sourceWidth <= 0 ||
    params.sourceHeight <= 0
  ) {
    return vertical;
  }
  const maxEdge = params.quality === '1080p' ? 1920 : 1280;
  const longest = Math.max(params.sourceWidth, params.sourceHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const toEven = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return {
    width: toEven(params.sourceWidth * scale),
    height: toEven(params.sourceHeight * scale),
  };
}

/**
 * Returns the original file extension for a video MIME type or filename/URL.
 */
export function inferVideoFileExtension(mimeOrName: string | null | undefined): string {
  const raw = (mimeOrName ?? '').toLowerCase().trim();
  if (raw.includes('mp4') || raw.endsWith('.mp4')) return '.mp4';
  if (raw.includes('quicktime') || raw.endsWith('.mov')) return '.mov';
  if (raw.includes('x-m4v') || raw.endsWith('.m4v')) return '.m4v';
  if (raw.includes('matroska') || raw.endsWith('.mkv')) return '.mkv';
  if (raw.includes('msvideo') || raw.endsWith('.avi')) return '.avi';
  if (raw.includes('ogg') || raw.endsWith('.ogv') || raw.endsWith('.ogg')) return '.ogv';
  if (raw.includes('webm') || raw.endsWith('.webm')) return '.webm';
  return '.webm';
}

/**
 * Pure policy helper: skip Storyboard scenes when rendering over a video
 * that already has its own audio track, unless the user explicitly overrides.
 */
export function shouldUseStoryboardScenes(params: {
  bgMediaKind: 'image' | 'video' | null;
  videoHasAudio: boolean;
  forceStoryboardOverride?: boolean;
}): boolean {
  if (params.bgMediaKind === 'video' && params.videoHasAudio && !params.forceStoryboardOverride) {
    return false;
  }
  return true;
}

const MAX_VIDEO_AUDIO_DECODE_BYTES = 60 * 1024 * 1024;
const AUDIO_SIGNAL_THRESHOLD = 0.0001;

function audioBufferHasSignal(buffer: AudioBuffer): boolean {
  if (!buffer || buffer.numberOfChannels <= 0 || buffer.duration <= 0.05) {
    return false;
  }
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    const step = Math.max(1, Math.floor(data.length / 8000));
    for (let i = 0; i < data.length; i += step) {
      if (Math.abs(data[i]) >= AUDIO_SIGNAL_THRESHOLD) {
        return true;
      }
    }
  }
  return false;
}

function detectSyncVideoAudio(video: HTMLVideoElement): boolean {
  const v = video as HTMLVideoElement & {
    mozHasAudio?: boolean;
    webkitAudioDecodedByteCount?: number;
    audioTracks?: { length?: number };
    captureStream?: () => MediaStream;
    mozCaptureStream?: () => MediaStream;
  };
  if (v.mozHasAudio === true) return true;
  if (typeof v.audioTracks?.length === 'number' && v.audioTracks.length > 0) return true;
  if (typeof v.webkitAudioDecodedByteCount === 'number' && v.webkitAudioDecodedByteCount > 0) {
    return true;
  }
  try {
    const stream = v.captureStream?.() ?? v.mozCaptureStream?.();
    if (stream && stream.getAudioTracks().length > 0) {
      return true;
    }
  } catch {
    // ignore cross-origin or browser-specific captureStream errors
  }
  return false;
}

/**
 * Reliably checks whether a loaded background video already contains an audio track.
 * When a Blob/File is available (<= 60 MB), decodes its audio track via Web Audio so the
 * original audio can also be preserved seamlessly during WebM export and waveform display.
 */
export async function probeVideoAudioTrack(
  video: HTMLVideoElement,
  sourceBlob?: Blob | null
): Promise<{ hasAudio: boolean; audioBuffer: AudioBuffer | null }> {
  if (
    sourceBlob &&
    sourceBlob.size > 0 &&
    sourceBlob.size <= MAX_VIDEO_AUDIO_DECODE_BYTES &&
    typeof window !== 'undefined'
  ) {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtxCtor) {
      let ctx: AudioContext | null = null;
      try {
        const arrayBuf = await sourceBlob.arrayBuffer();
        ctx = new AudioCtxCtor();
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        if (audioBufferHasSignal(decoded)) {
          return { hasAudio: true, audioBuffer: decoded };
        }
        return { hasAudio: false, audioBuffer: null };
      } catch {
        // Silent videos or containers Web Audio can't decode directly fall through to sync checks
      } finally {
        ctx?.close().catch(() => {});
      }
    }
  }

  return {
    hasAudio: detectSyncVideoAudio(video),
    audioBuffer: null,
  };
}

/**
 * Picks which real media asset index to show for a given scene index (wraps cleanly).
 */
export function pickSceneMediaIndex(sceneIndex: number, mediaCount: number): number {
  if (mediaCount <= 0) return -1;
  const safeIdx = Math.max(0, Math.floor(sceneIndex));
  return safeIdx % mediaCount;
}

/**
 * Downsamples raw PCM channel samples into normalized 0..1 amplitude bars
 * suitable for synced waveform visualization on the 9:16 canvas.
 */
export function computeWaveformPeaks(
  samples: Float32Array | number[],
  barCount = 72
): number[] {
  const safeCount = Math.max(8, Math.min(256, Math.round(barCount)));
  if (!samples || samples.length === 0) {
    return Array.from({ length: safeCount }, () => 0.15);
  }
  const blockSize = Math.max(1, Math.floor(samples.length / safeCount));
  const raw: number[] = [];
  let maxVal = 0.001;

  for (let i = 0; i < safeCount; i++) {
    const start = i * blockSize;
    const end = Math.min(samples.length, start + blockSize);
    let sumSq = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      const v = samples[j] ?? 0;
      sumSq += v * v;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    raw.push(rms);
    if (rms > maxVal) maxVal = rms;
  }

  return raw.map((v) => Math.max(0.08, Math.min(1, Number((v / maxVal).toFixed(3)))));
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

function isRtlText(text: string): boolean {
  return ARABIC_CHAR_RE.test(text);
}

function findActiveScene(scenes: ReelScene[], timeSec: number): ReelScene {
  for (const scene of scenes) {
    if (timeSec >= scene.startSec && timeSec < scene.endSec) {
      return scene;
    }
  }
  return scenes[scenes.length - 1] ?? {
    role: 'hook',
    startSec: 0,
    endSec: 15,
    label: 'HOOK',
    caption: '',
    visualPrompt: '',
  };
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawBackgroundMotif(
  ctx: CanvasRenderingContext2D,
  script: ReelVideoScript,
  activeScene: ReelScene,
  t: number,
  w: number,
  h: number,
  waveformPeaks?: number[] | null
) {
  const accent = script.accentHex || '#E8590C';
  const baseBg = script.bgHex || '#0B1020';

  if (script.style === 'minimal') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0F1115');
    grad.addColorStop(1, '#1A1E26');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle editorial grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = Math.max(1, w * 0.0015);
    const step = w / 8;
    const drift = (t * 14) % step;
    for (let x = 0; x <= w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = -step + drift; y <= h + step; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    return;
  }

  if (script.style === 'debate_split') {
    const leftGrad = ctx.createLinearGradient(0, 0, w * 0.5, h);
    leftGrad.addColorStop(0, activeScene.role === 'side_a' ? '#2A140A' : '#12151C');
    leftGrad.addColorStop(1, '#090B0F');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, 0, w / 2, h);

    const rightGrad = ctx.createLinearGradient(w * 0.5, 0, w, h);
    rightGrad.addColorStop(0, activeScene.role === 'side_b' ? '#0C2526' : '#12151C');
    rightGrad.addColorStop(1, '#090B0F');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(w / 2, 0, w / 2, h);

    const pulse = 0.55 + 0.35 * Math.sin(t * 2.2);
    ctx.strokeStyle =
      activeScene.role === 'side_b'
        ? `rgba(45, 212, 191, ${pulse})`
        : `rgba(232, 89, 12, ${pulse})`;
    ctx.lineWidth = Math.max(2, w * 0.004);
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.16);
    ctx.lineTo(w / 2, h * 0.84);
    ctx.stroke();
    return;
  }

  if (script.style === 'soundwave') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0D1117');
    grad.addColorStop(0.5, '#131922');
    grad.addColorStop(1, '#090C10');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const barCount = 28;
    const barGap = w * 0.012;
    const totalW = w * 0.78;
    const barW = (totalW - barGap * (barCount - 1)) / barCount;
    const startX = (w - totalW) / 2;
    const midY = h * 0.36;
    const barColor = activeScene.role === 'side_b' ? '#38BDF8' : accent;
    const progress = Math.min(0.999, Math.max(0, t / Math.max(1, script.durationSec)));

    for (let i = 0; i < barCount; i++) {
      const distCenter = 1 - Math.abs(i - (barCount - 1) / 2) / (barCount / 2);
      let amp: number;
      if (waveformPeaks && waveformPeaks.length > 0) {
        const peakIdx = Math.min(
          waveformPeaks.length - 1,
          Math.floor((i / barCount) * waveformPeaks.length)
        );
        const isCurrent = Math.abs(i / barCount - progress) < 0.08;
        const microPulse = isCurrent ? 1.18 : 0.92;
        amp = Math.min(1, Math.max(0.12, waveformPeaks[peakIdx] * microPulse));
      } else {
        amp =
          (0.18 + 0.82 * Math.abs(Math.sin(t * 4.2 + i * 0.45))) *
          (0.35 + 0.65 * distCenter);
      }
      const bh = Math.max(w * 0.012, h * 0.12 * amp);
      const passed = i / barCount <= progress;
      ctx.fillStyle = passed ? (i % 3 === 0 ? '#FACC15' : barColor) : 'rgba(255,255,255,0.28)';
      ctx.globalAlpha = passed ? 0.9 : 0.35 + 0.35 * distCenter;
      drawRoundedRect(ctx, startX + i * (barW + barGap), midY - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    return;
  }

  // Default: cosmos motif
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, baseBg);
  grad.addColorStop(0.55, '#0F172A');
  grad.addColorStop(1, '#060810');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Radial nebula glow
  const glowX = w * (0.5 + 0.12 * Math.sin(t * 0.35));
  const glowY = h * (0.34 + 0.04 * Math.cos(t * 0.25));
  const nebula = ctx.createRadialGradient(glowX, glowY, w * 0.02, glowX, glowY, w * 0.62);
  nebula.addColorStop(0, activeScene.role === 'side_b' ? 'rgba(56,189,248,0.28)' : 'rgba(232,89,12,0.26)');
  nebula.addColorStop(0.55, 'rgba(79,70,229,0.12)');
  nebula.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = nebula;
  ctx.fillRect(0, 0, w, h);

  // Subtle deterministic starfield
  for (let i = 0; i < 64; i++) {
    const sx = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const sy = ((Math.sin(i * 78.233) * 43758.5453) % 1 + 1) % 1;
    const px = sx * w;
    const py = ((sy * h) + t * (4 + (i % 5) * 2)) % h;
    const twinkle = 0.25 + 0.65 * Math.abs(Math.sin(t * 1.4 + i));
    const r = (i % 7 === 0 ? 2.4 : 1.3) * (w / 720);
    ctx.fillStyle = `rgba(255,255,255,${twinkle.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Orbit rings
  ctx.save();
  ctx.translate(w / 2, h * 0.34);
  ctx.rotate(t * 0.14);
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.lineWidth = Math.max(1.5, w * 0.0022);
  ctx.beginPath();
  ctx.ellipse(0, 0, w * 0.34, w * 0.11, 0.28, 0, Math.PI * 2);
  ctx.stroke();

  const orbX = Math.cos(t * 0.8) * w * 0.34;
  const orbY = Math.sin(t * 0.8) * w * 0.11;
  ctx.fillStyle = '#FACC15';
  ctx.beginPath();
  ctx.arc(orbX * Math.cos(0.28) - orbY * Math.sin(0.28), orbX * Math.sin(0.28) + orbY * Math.cos(0.28), w * 0.011, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCoverMedia(
  ctx: CanvasRenderingContext2D,
  media: Exclude<CanvasBackgroundMedia, null>,
  w: number,
  h: number,
  dimRatio = 0.45,
  fit: 'cover' | 'contain' = 'cover'
): boolean {
  const isVideo = typeof HTMLVideoElement !== 'undefined' && media instanceof HTMLVideoElement;
  const srcW = isVideo ? media.videoWidth : (media as HTMLImageElement).naturalWidth;
  const srcH = isVideo ? media.videoHeight : (media as HTMLImageElement).naturalHeight;
  if (!srcW || !srcH) return false;
  if (isVideo && media.readyState < 2) return false;

  if (fit === 'contain') {
    ctx.fillStyle = '#06080C';
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / srcW, h / srcH);
    const dw = srcW * scale;
    const dh = srcH * scale;
    const dx = (w - dw) / 2;
    const dy = (h - dh) / 2;
    ctx.drawImage(media, 0, 0, srcW, srcH, dx, dy, dw, dh);
  } else {
    const targetRatio = w / h;
    const srcRatio = srcW / srcH;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;

    if (srcRatio > targetRatio) {
      sw = srcH * targetRatio;
      sx = (srcW - sw) / 2;
    } else {
      sh = srcW / targetRatio;
      sy = (srcH - sh) / 2;
    }

    ctx.drawImage(media, sx, sy, sw, sh, 0, 0, w, h);
  }

  const clampedDim = Math.min(0.85, Math.max(0, dimRatio));
  if (clampedDim > 0) {
    ctx.fillStyle = `rgba(6, 8, 12, ${clampedDim})`;
    ctx.fillRect(0, 0, w, h);
  }
  return true;
}

/**
 * Draws a single frame of a vertical 9:16 ClipFlow Reel onto a 2D canvas.
 * Shared identically by the live modal preview and the WebM MediaRecorder exporter.
 */
export function drawReelFrame(
  ctx: CanvasRenderingContext2D,
  script: ReelVideoScript,
  timeSec: number,
  w: number,
  h: number,
  topicTag: string,
  waveformPeaks?: number[] | null,
  backgroundMedia?: CanvasBackgroundMedia,
  backgroundDim = 0.45,
  backgroundPlan?: VisualBackgroundPlan | null,
  backgroundPlanDim = 0.25,
  backgroundMediaList?: CanvasBackgroundMedia[],
  skipStoryboardScenes = false,
  mediaFit: 'cover' | 'contain' = 'cover',
  captionStyle: CaptionStyleConfig = DEFAULT_CAPTION_STYLE
) {
  const safeDuration = Math.max(1, script.durationSec);
  const clampedTime = Math.min(safeDuration, Math.max(0, timeSec));
  const sceneIdx = Math.max(
    0,
    script.scenes.findIndex((s) => clampedTime >= s.startSec && clampedTime < s.endSec)
  );
  const activeSceneIdx =
    clampedTime >= (script.scenes[script.scenes.length - 1]?.startSec ?? 0)
      ? Math.max(0, script.scenes.length - 1)
      : sceneIdx;
  const scene = findActiveScene(script.scenes, clampedTime);
  const sceneDur = Math.max(0.5, scene.endSec - scene.startSec);
  const sceneProgress = Math.min(1, Math.max(0, (clampedTime - scene.startSec) / sceneDur));

  const validMediaList = Array.isArray(backgroundMediaList)
    ? backgroundMediaList.filter((m): m is NonNullable<CanvasBackgroundMedia> => Boolean(m))
    : [];
  const chosenMedia =
    validMediaList.length >= 2
      ? validMediaList[pickSceneMediaIndex(activeSceneIdx, validMediaList.length)]
      : backgroundMedia ?? validMediaList[0] ?? null;

  let drewCustomBg = false;
  if (chosenMedia) {
    // Gentle Ken Burns drift on still campaign photos so multi-photo videos feel alive
    const isStillImage =
      typeof HTMLImageElement !== 'undefined' && chosenMedia instanceof HTMLImageElement;
    if (isStillImage && validMediaList.length >= 2) {
      ctx.save();
      const zoom = 1 + 0.06 * sceneProgress;
      ctx.translate(w / 2, h / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-w / 2, -h / 2);
      drewCustomBg = drawCoverMedia(ctx, chosenMedia, w, h, backgroundDim, mediaFit);
      ctx.restore();
    } else {
      drewCustomBg = drawCoverMedia(ctx, chosenMedia, w, h, backgroundDim, mediaFit);
    }

    // Short crossfade from the previous photo at scene boundaries
    if (validMediaList.length >= 2 && activeSceneIdx > 0 && clampedTime - scene.startSec < 0.45) {
      const prevMedia = validMediaList[pickSceneMediaIndex(activeSceneIdx - 1, validMediaList.length)];
      if (prevMedia && prevMedia !== chosenMedia) {
        const prevAlpha = Math.max(0, Math.min(1, 1 - (clampedTime - scene.startSec) / 0.45));
        ctx.save();
        ctx.globalAlpha = prevAlpha;
        drawCoverMedia(ctx, prevMedia, w, h, backgroundDim, mediaFit);
        ctx.restore();
      }
    }
  }

  if (!drewCustomBg) {
    if (backgroundPlan) {
      drawProceduralBackgroundFrame(
        ctx,
        backgroundPlan,
        script.scenes,
        clampedTime,
        w,
        h,
        backgroundPlanDim,
        waveformPeaks
      );
    } else {
      drawBackgroundMotif(ctx, script, scene, clampedTime, w, h, waveformPeaks);
    }
  }

  // Subtle top/bottom vignette for legibility (lighter when showing clean video with original audio)
  const vignette = ctx.createLinearGradient(0, 0, 0, h);
  vignette.addColorStop(0, skipStoryboardScenes ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.42)');
  vignette.addColorStop(0.22, 'rgba(0,0,0,0)');
  vignette.addColorStop(0.65, skipStoryboardScenes ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,0.12)');
  vignette.addColorStop(1, skipStoryboardScenes ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.78)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  const padX = w * 0.085;
  const maxContentW = w - padX * 2;
  const fontScale = w / 720;

  // Top progress bar
  const barY = h * 0.045;
  const barH = Math.max(4, h * 0.0045);
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  drawRoundedRect(ctx, padX, barY, maxContentW, barH, barH / 2);
  ctx.fill();
  ctx.fillStyle = script.accentHex || '#E8590C';
  drawRoundedRect(
    ctx,
    padX,
    barY,
    Math.max(barH, maxContentW * (clampedTime / safeDuration)),
    barH,
    barH / 2
  );
  ctx.fill();

  // Brand + topic tag top row
  ctx.save();
  if ('direction' in ctx) {
    ctx.direction = 'ltr';
  }
  ctx.font = `700 ${Math.round(22 * fontScale)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.fillText('CLIPFLOW', padX, barY + 34 * fontScale);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#FACC15';
  ctx.fillText(topicTag, w - padX, barY + 34 * fontScale);
  ctx.restore();

  // Hook top banner, Scene badge, and Storyboard karaoke captions are skipped
  // when the background video already has its own audio track.
  if (!skipStoryboardScenes) {
    // Hook top banner for first 2.5s (matches ClipFlow Reel spec)
    if (clampedTime <= 2.6 && script.hook.trim()) {
      const fade = clampedTime > 2.1 ? Math.max(0, (2.6 - clampedTime) / 0.5) : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      const hookFontSize = Math.round(32 * fontScale);
      ctx.font = `800 ${hookFontSize}px Inter, system-ui, sans-serif`;
      const hookRtl = isRtlText(script.hook);
      if ('direction' in ctx) {
        ctx.direction = hookRtl ? 'rtl' : 'ltr';
      }
      const hookLines = wrapCanvasText(ctx, script.hook, maxContentW - 44 * fontScale).slice(0, 3);
      const lineH = hookFontSize * 1.28;
      const boxH = hookLines.length * lineH + 34 * fontScale;
      const boxY = h * 0.135;

      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      drawRoundedRect(ctx, padX, boxY, maxContentW, boxH, 20 * fontScale);
      ctx.fill();

      ctx.fillStyle = '#111317';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      hookLines.forEach((line, idx) => {
        ctx.fillText(line, w / 2, boxY + 18 * fontScale + idx * lineH);
      });
      ctx.restore();
    }

    const capStyle = captionStyle ?? DEFAULT_CAPTION_STYLE;
    const capFontStack = resolveCaptionFontStack(capStyle.fontFamily);
    const capSizeMult = resolveCaptionSizeMultiplier(capStyle.size);
    const centerY = resolveCaptionCenterY(capStyle.position, h);
    const wordsPerLine = capStyle.wordsPerLine || 3;
    const highlightHex = capStyle.highlightColor || '#FACC15';
    const isMinimalBox = capStyle.preset === 'boxed_minimal';
    const isKaraokePop = capStyle.preset === 'karaoke_pop';
    const isAccentBar = capStyle.preset === 'accent_bar';

    // Scene badge positioned cleanly away from the caption line
    ctx.save();
    const badgeColor =
      scene.role === 'side_b'
        ? '#0EA5E9'
        : scene.role === 'ending'
          ? '#10B981'
          : script.accentHex || '#E8590C';
    const labelText = scene.label.toUpperCase();
    ctx.font = `800 ${Math.round(20 * fontScale)}px ${capFontStack}`;
    const badgeW = Math.min(maxContentW, ctx.measureText(labelText).width + 44 * fontScale);
    const badgeH = 42 * fontScale;
    const badgeX = (w - badgeW) / 2;
    const badgeY =
      capStyle.position === 'top'
        ? centerY + 64 * fontScale
        : Math.max(h * 0.16, centerY - 102 * fontScale * capSizeMult);
    ctx.fillStyle = badgeColor;
    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 10 * fontScale);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, w / 2, badgeY + badgeH / 2 + 1 * fontScale);
    ctx.restore();

    // Styled bilingual word-by-word highlighted captions (zero shadowBlur for fast rendering)
    const captionLines = chunkCaptions(scene.caption, wordsPerLine);
    if (captionLines.length > 0) {
      const words = scene.caption.trim().split(/\s+/).filter(Boolean);
      const activeGlobalWordIdx = Math.min(
        words.length - 1,
        Math.floor(sceneProgress * words.length)
      );
      const activeLineIdx = Math.min(
        captionLines.length - 1,
        Math.floor(activeGlobalWordIdx / wordsPerLine)
      );
      const activeWordInLine = activeGlobalWordIdx % wordsPerLine;
      const lineWords = captionLines[activeLineIdx] ?? [];

      ctx.save();
      const baseFontPx = (isMinimalBox ? 36 : isKaraokePop ? 54 : 46) * capSizeMult * fontScale;
      const capWeight = isMinimalBox ? 700 : 900;
      const buildFont = (px: number) => `${capWeight} ${Math.round(px)}px ${capFontStack}`;
      ctx.font = buildFont(baseFontPx);
      const rtl = isRtlText(scene.caption);
      if ('direction' in ctx) {
        ctx.direction = rtl ? 'rtl' : 'ltr';
      }
      ctx.textBaseline = 'middle';

      const spaceW = ctx.measureText(' ').width * 1.18;
      const rawWidths = lineWords.map((word) => ctx.measureText(word).width);
      const totalLineW =
        rawWidths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, lineWords.length - 1);

      const scaleDown =
        totalLineW > maxContentW - 44 * fontScale
          ? (maxContentW - 44 * fontScale) / totalLineW
          : 1;
      const finalFontPx = baseFontPx * scaleDown;
      ctx.font = buildFont(finalFontPx);

      const scaledWidths = lineWords.map((word) => ctx.measureText(word).width);
      const scaledSpace = ctx.measureText(' ').width * 1.18;
      const scaledTotal =
        scaledWidths.reduce((a, b) => a + b, 0) +
        scaledSpace * Math.max(0, lineWords.length - 1);

      const pillPadX = (isMinimalBox ? 22 : 26) * fontScale;
      const pillH = Math.max(54 * fontScale, finalFontPx * 1.72);
      const bgW = Math.min(maxContentW, scaledTotal + pillPadX * 2);

      if (isMinimalBox) {
        ctx.fillStyle = 'rgba(10,12,16,0.82)';
        drawRoundedRect(ctx, (w - bgW) / 2, centerY - pillH / 2, bgW, pillH, 10 * fontScale);
        ctx.fill();
      } else if (isAccentBar) {
        ctx.fillStyle = 'rgba(0,0,0,0.52)';
        drawRoundedRect(ctx, (w - bgW) / 2, centerY - pillH / 2, bgW, pillH, 14 * fontScale);
        ctx.fill();
        ctx.fillStyle = highlightHex;
        const barW = Math.max(5, 7 * fontScale);
        const bx = rtl ? (w + bgW) / 2 - barW : (w - bgW) / 2;
        drawRoundedRect(ctx, bx, centerY - pillH / 2, barW, pillH, 4 * fontScale);
        ctx.fill();
      } else if (isKaraokePop) {
        ctx.fillStyle = 'rgba(0,0,0,0.44)';
        drawRoundedRect(ctx, (w - bgW) / 2, centerY - pillH / 2, bgW, pillH, 18 * fontScale);
        ctx.fill();
      } else {
        // bilingual_clean: crisp frosted dark pill
        ctx.fillStyle = 'rgba(12,14,18,0.68)';
        drawRoundedRect(ctx, (w - bgW) / 2, centerY - pillH / 2, bgW, pillH, 16 * fontScale);
        ctx.fill();
      }

      ctx.textAlign = 'left';
      let cursorX = rtl ? (w + scaledTotal) / 2 : (w - scaledTotal) / 2;

      lineWords.forEach((word, i) => {
        const ww = scaledWidths[i];
        const isActive = capStyle.showActiveWordHighlight && i === activeWordInLine;
        if (rtl) {
          cursorX -= ww;
        }

        if (isActive && isKaraokePop) {
          // Bold active word pill without slow shadowBlur
          const padH = 8 * fontScale;
          ctx.fillStyle = highlightHex;
          drawRoundedRect(
            ctx,
            cursorX - padH,
            centerY - finalFontPx * 0.64,
            ww + padH * 2,
            finalFontPx * 1.28,
            10 * fontScale
          );
          ctx.fill();
          ctx.fillStyle = '#0D0E10';
          ctx.fillText(word, cursorX, centerY);
        } else {
          if (isActive && isAccentBar) {
            ctx.fillStyle = highlightHex;
            drawRoundedRect(
              ctx,
              cursorX,
              centerY + finalFontPx * 0.54,
              ww,
              Math.max(3, 5 * fontScale),
              3 * fontScale
            );
            ctx.fill();
          }
          ctx.fillStyle = isActive ? highlightHex : '#FFFFFF';
          ctx.fillText(word, cursorX, centerY);
        }

        if (rtl) {
          cursorX -= scaledSpace;
        } else {
          cursorX += ww + scaledSpace;
        }
      });
      ctx.restore();
    }
  }

  // Compact synced waveform strip whenever real podcast audio is loaded on non-soundwave styles
  if (waveformPeaks && waveformPeaks.length > 0 && script.style !== 'soundwave') {
    const stripBars = Math.min(44, waveformPeaks.length);
    const stripW = maxContentW * 0.78;
    const stripGap = Math.max(2, w * 0.006);
    const stripBarW = (stripW - stripGap * (stripBars - 1)) / stripBars;
    const stripX = (w - stripW) / 2;
    const stripY = h * 0.805;
    const stripMaxH = h * 0.048;
    const playRatio = Math.min(0.999, Math.max(0, clampedTime / safeDuration));

    ctx.save();
    for (let i = 0; i < stripBars; i++) {
      const pIdx = Math.min(
        waveformPeaks.length - 1,
        Math.floor((i / stripBars) * waveformPeaks.length)
      );
      const bh = Math.max(4 * fontScale, waveformPeaks[pIdx] * stripMaxH);
      const passed = i / stripBars <= playRatio;
      ctx.fillStyle = passed ? '#FACC15' : 'rgba(255,255,255,0.34)';
      drawRoundedRect(
        ctx,
        stripX + i * (stripBarW + stripGap),
        stripY - bh / 2,
        stripBarW,
        bh,
        stripBarW / 2
      );
      ctx.fill();
    }
    ctx.restore();
  }

  // Bottom respectful footer prompt
  ctx.save();
  if ('direction' in ctx) {
    ctx.direction = 'ltr';
  }
  ctx.font = `600 ${Math.round(22 * fontScale)}px Inter, system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    skipStoryboardScenes
      ? `${Math.floor(clampedTime)}s / ${Math.round(safeDuration)}s`
      : `${Math.floor(clampedTime)}s / ${Math.round(safeDuration)}s · Do you agree?`,
    w / 2,
    h * 0.9
  );
  ctx.restore();
}

export function buildDefaultScriptFromClip(params: {
  hook: string;
  transcript: string;
  durationSec: number;
  topic: TopicId;
  style?: ReelVideoScript['style'];
}): ReelVideoScript {
  const safeDur = Math.min(45, Math.max(12, Math.round(params.durationSec || 20)));
  const cleanHook = params.hook.trim() || 'Can science explain where the universe came from?';
  const words = params.transcript.trim().split(/\s+/).filter(Boolean);
  const mid = Math.max(1, Math.floor(words.length / 2));
  const sideA = words.slice(0, mid).join(' ') || 'One perspective focuses on observable evidence and physical laws.';
  const sideB = words.slice(mid).join(' ') || 'Another asks deeper philosophical questions about origin and meaning.';

  const hookEnd = Number(Math.min(3, safeDur * 0.16).toFixed(1));
  const endStart = Number((safeDur - Math.min(3.5, safeDur * 0.16)).toFixed(1));
  const split = Number(((hookEnd + endStart) / 2).toFixed(1));

  return {
    title: cleanHook.slice(0, 60),
    hook: cleanHook.slice(0, 80),
    durationSec: safeDur,
    style: params.style ?? (params.topic === 'cosmos' ? 'cosmos' : 'soundwave'),
    accentHex: '#E8590C',
    bgHex: '#0B1020',
    neutralityNote: 'Editable storyboard ready for offline WebM rendering.',
    scenes: [
      {
        role: 'hook',
        startSec: 0,
        endSec: hookEnd,
        label: 'HOOK',
        caption: cleanHook,
        visualPrompt: 'Animated opener with bold question banner.',
      },
      {
        role: 'side_a',
        startSec: hookEnd,
        endSec: split,
        label: 'SIDE A',
        caption: sideA,
        visualPrompt: 'Clean kinetic caption spotlight for perspective A.',
      },
      {
        role: 'side_b',
        startSec: split,
        endSec: endStart,
        label: 'SIDE B',
        caption: sideB,
        visualPrompt: 'Contrast accent spotlight for perspective B.',
      },
      {
        role: 'ending',
        startSec: endStart,
        endSec: safeDur,
        label: 'YOUR VIEW',
        caption: 'Do you agree? Comment below',
        visualPrompt: 'Open-ended prompt with subtle fade out.',
      },
    ],
  };
}

/**
 * Renders a real playable 9:16 WebM video Blob in the browser using Canvas + MediaRecorder.
 */
export async function renderReelToWebm(
  script: ReelVideoScript,
  options: RenderReelOptions
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder WebM video export.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = options.width;
  canvas.height = options.height;
  const ctx =
    canvas.getContext('2d', { alpha: false, desynchronized: true }) ??
    canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context.');
  }

  const fps = options.fps ?? 24;
  const videoStream = canvas.captureStream(fps);
  const combinedStream = new MediaStream(videoStream.getVideoTracks());

  // Mix optional synced podcast audio track (or sequential playlist audio tracks)
  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  const playlistAudioSources: AudioBufferSourceNode[] = [];
  const playlistEntries =
    Array.isArray(options.videoPlaylist) && options.videoPlaylist.length >= 2
      ? options.videoPlaylist
      : null;
  const hasPlaylistAudio = Boolean(
    playlistEntries && playlistEntries.some((entry) => Boolean(entry.audioBuffer))
  );
  const hasAudio = Boolean(options.audioBuffer) || (!options.audioBuffer && hasPlaylistAudio);
  const trimStart = Math.max(0, options.trimStartSec ?? 0);
  const trimEnd =
    options.trimEndSec && options.trimEndSec > trimStart
      ? options.trimEndSec
      : undefined;

  if (options.audioBuffer || hasPlaylistAudio) {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtxCtor) {
      audioCtx = new AudioCtxCtor();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      const dest = audioCtx.createMediaStreamDestination();
      const gainNode = audioCtx.createGain();
      const targetVol = Math.min(1, Math.max(0.05, options.audioVolume ?? 0.9));
      const now = audioCtx.currentTime;
      const playDur = Math.max(0.8, script.durationSec);
      gainNode.gain.setValueAtTime(0.001, now);
      gainNode.gain.linearRampToValueAtTime(targetVol, now + 0.25);
      gainNode.gain.setValueAtTime(targetVol, Math.max(now + 0.3, now + playDur - 0.35));
      gainNode.gain.linearRampToValueAtTime(0.001, now + playDur);
      gainNode.connect(dest);

      if (options.audioBuffer) {
        audioSource = audioCtx.createBufferSource();
        audioSource.buffer = options.audioBuffer;
        audioSource.connect(gainNode);
      } else if (playlistEntries) {
        // Schedule each playlist clip's audio buffer back-to-back inside [trimStart, trimEnd]
        const windowEnd = trimEnd ?? trimStart + playDur;
        for (const entry of playlistEntries) {
          if (!entry.audioBuffer) continue;
          const overlapStart = Math.max(trimStart, entry.startSec);
          const overlapEnd = Math.min(windowEnd, entry.endSec);
          if (overlapEnd <= overlapStart + 0.05) continue;
          const offsetInClip = Math.max(0, overlapStart - entry.startSec);
          const maxClipLen = Math.max(0, entry.audioBuffer.duration - offsetInClip);
          const playLen = Math.min(overlapEnd - overlapStart, maxClipLen);
          if (playLen <= 0.05) continue;
          const srcNode = audioCtx.createBufferSource();
          srcNode.buffer = entry.audioBuffer;
          srcNode.connect(gainNode);
          playlistAudioSources.push(srcNode);
          // Store relative timing on the node map below via parallel array
          (srcNode as AudioBufferSourceNode & { _clipPlan?: [number, number, number] })._clipPlan = [
            Math.max(0, overlapStart - trimStart),
            offsetInClip,
            playLen,
          ];
        }
      }

      dest.stream.getAudioTracks().forEach((tr) => combinedStream.addTrack(tr));
    }
  }

  let hasCapturedFallbackAudio = false;
  let attachedTempContainer: HTMLDivElement | null = null;
  const bgVideo =
    !playlistEntries &&
    typeof HTMLVideoElement !== 'undefined' &&
    options.backgroundMedia instanceof HTMLVideoElement
      ? options.backgroundMedia
      : null;
  const detachTempVideo = () => {
    if (attachedTempContainer) {
      try {
        attachedTempContainer.remove();
      } catch {
        // ignore
      }
      attachedTempContainer = null;
    }
  };
  const seekVideoToTime = async (v: HTMLVideoElement, desiredSec: number) => {
    const target = v.duration > 0.2 ? Math.min(desiredSec, Math.max(0, v.duration - 0.1)) : desiredSec;
    if (Math.abs(v.currentTime - target) <= 0.05) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        v.removeEventListener('seeked', done);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(done, 450);
      v.addEventListener('seeked', done, { once: true });
      try {
        v.currentTime = target;
      } catch {
        done();
      }
    });
  };
  const ensureHiddenHolder = () => {
    if (!attachedTempContainer && typeof document !== 'undefined' && document.body) {
      const holder = document.createElement('div');
      holder.setAttribute('aria-hidden', 'true');
      holder.style.position = 'fixed';
      holder.style.left = '-9999px';
      holder.style.top = '0';
      holder.style.width = '2px';
      holder.style.height = '2px';
      holder.style.opacity = '0.001';
      holder.style.pointerEvents = 'none';
      holder.style.overflow = 'hidden';
      document.body.appendChild(holder);
      attachedTempContainer = holder;
    }
    return attachedTempContainer;
  };
  let activePlaylistIdx = -1;
  const findPlaylistEntryAt = (globalSec: number) => {
    if (!playlistEntries) return null;
    for (let i = 0; i < playlistEntries.length; i += 1) {
      const entry = playlistEntries[i];
      if (globalSec < entry.endSec || i === playlistEntries.length - 1) {
        return { index: i, entry, localSec: Math.max(0, globalSec - entry.startSec) };
      }
    }
    const lastIdx = playlistEntries.length - 1;
    return { index: lastIdx, entry: playlistEntries[lastIdx], localSec: 0 };
  };
  if (playlistEntries) {
    const holder = ensureHiddenHolder();
    for (const entry of playlistEntries) {
      entry.element.muted = true;
      entry.element.loop = false;
      entry.element.playsInline = true;
      if (!entry.element.isConnected && holder) {
        holder.appendChild(entry.element);
      }
    }
    const firstMatch = findPlaylistEntryAt(trimStart);
    if (firstMatch) {
      activePlaylistIdx = firstMatch.index;
      firstMatch.entry.element.preload = 'auto';
      await seekVideoToTime(firstMatch.entry.element, firstMatch.localSec);
      await firstMatch.entry.element.play().catch(() => {});
    }
  }
  if (bgVideo) {
    // Detached <video> elements get frame-throttled by Chromium/Safari during Canvas capture;
    // temporarily host it in an offscreen hidden element so every decoded frame advances smoothly.
    if (!bgVideo.isConnected) {
      const holder = ensureHiddenHolder();
      holder?.appendChild(bgVideo);
    }

    const trimSpan = trimEnd ? Math.max(0.5, trimEnd - trimStart) : script.durationSec;
    bgVideo.loop = !trimEnd || (bgVideo.duration > 0.2 && bgVideo.duration <= trimSpan + 0.05);
    bgVideo.playsInline = true;
    await seekVideoToTime(bgVideo, trimStart);

    const wantsFallbackAudio = !options.audioBuffer && Boolean(options.skipStoryboardScenes);
    if (wantsFallbackAudio) {
      try {
        bgVideo.muted = false;
        await bgVideo.play();
        const captureFn = (
          bgVideo as HTMLVideoElement & {
            captureStream?: () => MediaStream;
            mozCaptureStream?: () => MediaStream;
          }
        ).captureStream ?? (bgVideo as HTMLVideoElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream;
        if (captureFn) {
          const vStream = captureFn.call(bgVideo);
          vStream.getAudioTracks().forEach((tr) => {
            combinedStream.addTrack(tr);
            hasCapturedFallbackAudio = true;
          });
        }
        if (!hasCapturedFallbackAudio) {
          bgVideo.muted = true;
        }
      } catch {
        // Autoplay blocked on unmuted playback: retry muted so frames always advance!
        bgVideo.muted = true;
        await bgVideo.play().catch(() => {});
      }
    } else {
      bgVideo.muted = true;
      await bgVideo.play().catch(() => {});
    }
  }

  const effectiveHasAudio = hasAudio || hasCapturedFallbackAudio;
  const formatChoice = pickBestRecorderFormat({
    hasAudio: effectiveHasAudio,
    preferMp4: options.preferMp4 !== false,
    isTypeSupported: (m) => MediaRecorder.isTypeSupported(m),
  });
  const preferredMime = formatChoice.mimeType;
  options.onFormatResolved?.(formatChoice);

  const recorder = new MediaRecorder(combinedStream, {
    mimeType: preferredMime,
    videoBitsPerSecond: options.width >= 1080 ? 4_200_000 : 2_400_000,
    ...(effectiveHasAudio ? { audioBitsPerSecond: 128_000 } : {}),
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Video recording failed.'));
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: preferredMime }));
    };
  });

  const cleanupAudio = () => {
    try {
      audioSource?.stop();
    } catch {
      // ignore if already stopped
    }
    for (const srcNode of playlistAudioSources) {
      try {
        srcNode.stop();
      } catch {
        // ignore if already stopped
      }
    }
    audioCtx?.close().catch(() => {});
  };

  const pauseAllPlaylistVideos = () => {
    if (!playlistEntries) return;
    for (const entry of playlistEntries) {
      entry.element.pause();
      entry.element.muted = true;
    }
  };

  const fitMode = options.mediaFit ?? 'cover';
  const activeCaptionStyle = options.captionStyle ?? DEFAULT_CAPTION_STYLE;
  const initialPlaylistMedia = playlistEntries
    ? findPlaylistEntryAt(trimStart)?.entry.element ?? options.backgroundMedia
    : options.backgroundMedia;
  drawReelFrame(
    ctx,
    script,
    0,
    options.width,
    options.height,
    options.topicTag,
    options.waveformPeaks,
    initialPlaylistMedia,
    options.backgroundDim,
    options.backgroundPlan,
    options.backgroundPlanDim,
    playlistEntries ? undefined : options.backgroundMediaList,
    Boolean(options.skipStoryboardScenes),
    fitMode,
    activeCaptionStyle
  );
  // Start without a timeslice so MediaRecorder writes a single non-fragmented container
  // with complete duration/index metadata instead of 250ms fMP4/WebM fragments.
  recorder.start();
  if (audioSource && options.audioBuffer) {
    const startOffset = Math.min(
      Math.max(0, (options.audioStartSec ?? 0) + trimStart),
      Math.max(0, options.audioBuffer.duration - 0.5)
    );
    audioSource.start(0, startOffset, script.durationSec);
  } else if (audioCtx && playlistAudioSources.length > 0) {
    const baseTime = audioCtx.currentTime;
    for (const srcNode of playlistAudioSources) {
      const plan = (srcNode as AudioBufferSourceNode & { _clipPlan?: [number, number, number] })._clipPlan;
      if (!plan) continue;
      const [delaySec, offsetInClip, playLen] = plan;
      try {
        srcNode.start(baseTime + delaySec, offsetInClip, playLen);
      } catch {
        // ignore invalid schedule bounds
      }
    }
  }

  const durationMs = Math.max(1000, script.durationSec * 1000);
  const frameIntervalMs = 1000 / Math.max(15, fps);
  const startMs = performance.now();
  let frameIndex = 0;
  let lastVideoTime = bgVideo ? bgVideo.currentTime : 0;
  let lastVideoProgressMs = startMs;
  let lastPlaylistTime = 0;
  let lastPlaylistProgressMs = startMs;
  let prewarmedPlaylistIdx = -1;

  const applyPlaybackAction = (
    videoEl: HTMLVideoElement,
    action: ReturnType<typeof resolveVideoPlaybackAction>
  ) => {
    if (action.type === 'play') {
      videoEl.play().catch(() => {});
    } else if (action.type === 'seek_and_play') {
      try {
        videoEl.currentTime = action.targetSec;
      } catch {
        // ignore seek error
      }
      videoEl.play().catch(() => {});
    }
  };

  await new Promise<void>((resolve, reject) => {
    let timerId = 0;

    const cleanup = () => {
      window.clearTimeout(timerId);
    };

    const tick = () => {
      if (options.signal?.aborted) {
        cleanup();
        cleanupAudio();
        if (bgVideo) {
          bgVideo.pause();
          bgVideo.muted = true;
        }
        pauseAllPlaylistVideos();
        detachTempVideo();
        try {
          recorder.stop();
        } catch {
          // ignore
        }
        combinedStream.getTracks().forEach((tr) => tr.stop());
        reject(new Error('Video render cancelled.'));
        return;
      }

      const nowMs = performance.now();
      const elapsedMs = nowMs - startMs;
      const elapsedSec = Math.min(script.durationSec, elapsedMs / 1000);
      let frameMedia: CanvasBackgroundMedia | undefined = options.backgroundMedia;

      if (playlistEntries) {
        const globalPosSec = trimStart + elapsedSec;
        const match = findPlaylistEntryAt(globalPosSec);
        if (match) {
          const activeEl = match.entry.element;
          frameMedia = activeEl;
          if (match.index !== activePlaylistIdx) {
            if (activePlaylistIdx >= 0 && playlistEntries[activePlaylistIdx]) {
              playlistEntries[activePlaylistIdx].element.pause();
            }
            activePlaylistIdx = match.index;
            if (Math.abs(activeEl.currentTime - match.localSec) > 0.15 && activeEl.duration > 0.2) {
              try {
                activeEl.currentTime = Math.min(match.localSec, Math.max(0, activeEl.duration - 0.08));
              } catch {
                // ignore seek error
              }
            }
            activeEl.play().catch(() => {});
            lastPlaylistTime = activeEl.currentTime;
            lastPlaylistProgressMs = nowMs;
          } else {
            const cur = activeEl.currentTime;
            if (Math.abs(cur - lastPlaylistTime) >= 0.02) {
              lastPlaylistTime = cur;
              lastPlaylistProgressMs = nowMs;
            }
            const action = resolveVideoPlaybackAction({
              currentTimeSec: cur,
              targetTimeSec: match.localSec,
              durationSec: activeEl.duration || match.entry.durationSec,
              paused: activeEl.paused,
              ended: activeEl.ended,
              stalledMs: nowMs - lastPlaylistProgressMs,
            });
            if (action.type !== 'none') {
              applyPlaybackAction(activeEl, action);
              if (action.type === 'seek_and_play') {
                lastPlaylistTime = action.targetSec;
                lastPlaylistProgressMs = nowMs;
              }
            }
          }

          // Pre-warm the next playlist clip ~1.2s before the cut so transitions don't freeze
          const nextIdx = match.index + 1;
          if (
            nextIdx < playlistEntries.length &&
            prewarmedPlaylistIdx !== nextIdx &&
            match.entry.endSec - globalPosSec <= 1.2
          ) {
            prewarmedPlaylistIdx = nextIdx;
            const nextEl = playlistEntries[nextIdx].element;
            nextEl.preload = 'auto';
            if (nextEl.currentTime > 0.15) {
              try {
                nextEl.currentTime = 0;
              } catch {
                // ignore prewarm seek error
              }
            }
          }
        }
      } else if (bgVideo) {
        const effectiveEnd =
          trimEnd && bgVideo.duration > 0.2
            ? Math.min(trimEnd, bgVideo.duration)
            : bgVideo.duration || script.durationSec;
        const span = Math.max(0.5, effectiveEnd - trimStart);
        const cur = bgVideo.currentTime;
        if (Math.abs(cur - lastVideoTime) >= 0.02) {
          lastVideoTime = cur;
          lastVideoProgressMs = nowMs;
        }
        const targetTime = trimStart + (elapsedSec % span);
        const needsWrap = Boolean(trimEnd && bgVideo.duration > 0.2);
        const action = resolveVideoPlaybackAction({
          currentTimeSec: cur,
          targetTimeSec: targetTime,
          durationSec: effectiveEnd,
          paused: bgVideo.paused,
          ended: bgVideo.ended,
          stalledMs: nowMs - lastVideoProgressMs,
          loopToStartSec: needsWrap || bgVideo.ended ? trimStart : undefined,
        });
        if (action.type !== 'none') {
          if (action.type === 'play') bgVideo.muted = true;
          applyPlaybackAction(bgVideo, action);
          if (action.type === 'seek_and_play') {
            lastVideoTime = action.targetSec;
            lastVideoProgressMs = nowMs;
          }
        }
      }

      drawReelFrame(
        ctx,
        script,
        elapsedSec,
        options.width,
        options.height,
        options.topicTag,
        options.waveformPeaks,
        frameMedia,
        options.backgroundDim,
        options.backgroundPlan,
        options.backgroundPlanDim,
        playlistEntries ? undefined : options.backgroundMediaList,
        Boolean(options.skipStoryboardScenes),
        fitMode,
        activeCaptionStyle
      );
      options.onProgress?.(Math.min(1, elapsedMs / durationMs));

      if (elapsedMs >= durationMs) {
        cleanup();
        resolve();
        return;
      }

      frameIndex += 1;
      const delayMs = computeNextFrameDelayMs(frameIndex, frameIntervalMs, performance.now() - startMs);
      if (typeof window.requestAnimationFrame === 'function' && document.visibilityState === 'visible') {
        timerId = window.setTimeout(() => {
          window.requestAnimationFrame(tick);
        }, delayMs);
      } else {
        timerId = window.setTimeout(tick, Math.max(16, delayMs));
      }
    };

    tick();
  });

  recorder.stop();
  cleanupAudio();
  if (bgVideo) {
    bgVideo.pause();
    bgVideo.muted = true;
  }
  pauseAllPlaylistVideos();
  detachTempVideo();
  combinedStream.getTracks().forEach((tr) => tr.stop());
  options.onProgress?.(1);
  return stopPromise;
}
