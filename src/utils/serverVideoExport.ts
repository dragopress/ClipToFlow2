import type { ReelScene } from '../types/clipflow';
import type { CaptionStyleConfig } from './videoEditor';

export interface ComposeClipInput {
  durationSec: number;
  hasAudio: boolean;
}

export interface ComposeClipSlice {
  clipIndex: number;
  trimStartSec: number;
  trimDurationSec: number;
  hasAudio: boolean;
}

/**
 * Pure helper that maps a global [trimStartSec, trimEndSec] window onto the exact
 * per-clip [trimStartSec, trimDurationSec] slices for server-side ffmpeg concatenation.
 */
export function buildComposeClipPlan(
  clips: ComposeClipInput[],
  trimStartSec: number,
  trimEndSec?: number
): ComposeClipSlice[] {
  if (clips.length === 0) return [];
  const totalDur = clips.reduce(
    (sum, c) => sum + (Number.isFinite(c.durationSec) && c.durationSec > 0.1 ? c.durationSec : 0),
    0
  );
  if (totalDur <= 0.1) return [];

  const start = Math.max(0, Math.min(totalDur - 0.1, Number.isFinite(trimStartSec) ? trimStartSec : 0));
  const rawEnd =
    trimEndSec !== undefined && Number.isFinite(trimEndSec) && trimEndSec > start
      ? Math.min(totalDur, trimEndSec)
      : totalDur;
  const end = Math.max(start + 0.1, rawEnd);

  const slices: ComposeClipSlice[] = [];
  let cursor = 0;
  for (let i = 0; i < clips.length; i += 1) {
    const clipDur = Number.isFinite(clips[i].durationSec) && clips[i].durationSec > 0.1 ? clips[i].durationSec : 0;
    if (clipDur <= 0) continue;
    const segStart = cursor;
    const segEnd = cursor + clipDur;
    cursor = segEnd;

    const overlapStart = Math.max(start, segStart);
    const overlapEnd = Math.min(end, segEnd);
    if (overlapEnd - overlapStart >= 0.08) {
      slices.push({
        clipIndex: i,
        trimStartSec: Math.round((overlapStart - segStart) * 1000) / 1000,
        trimDurationSec: Math.round((overlapEnd - overlapStart) * 1000) / 1000,
        hasAudio: Boolean(clips[i].hasAudio),
      });
    }
  }
  return slices;
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function hexToAssBgr(hex: string | undefined, fallbackBgr: string): string {
  const clean = (hex ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallbackBgr;
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

function escapeAssText(text: string): string {
  return text
    .replaceAll('\\', ' ')
    .replaceAll('{', '(')
    .replaceAll('}', ')')
    .replace(/\r?\n/g, '\\N')
    .trim();
}

/**
 * Generates an ASS subtitle file for libass burning inside ffmpeg when storyboard captions
 * are enabled. Uses Noto Kufi Arabic when Arabic text is detected and Liberation Sans otherwise.
 */
export function buildAssSubtitles(params: {
  scenes: ReelScene[];
  width: number;
  height: number;
  captionStyle?: CaptionStyleConfig;
  hook?: string;
}): string {
  const w = Math.max(2, Math.round(params.width));
  const h = Math.max(2, Math.round(params.height));
  const style = params.captionStyle;
  const allText = `${params.hook ?? ''} ${params.scenes.map((s) => s.caption).join(' ')}`;
  const hasArabic = /[\u0600-\u06FF]/.test(allText);
  const fontName = hasArabic ? 'Noto Kufi Arabic' : 'Liberation Sans';
  const sizeScale = style?.size === 'sm' ? 0.85 : style?.size === 'lg' ? 1.18 : 1;
  const fontSize = Math.max(18, Math.round((w / 720) * 44 * sizeScale));
  const highlightBgr = hexToAssBgr(style?.highlightColor, '&H0015CCFA');
  const align = style?.position === 'top' ? 8 : style?.position === 'center' ? 5 : 2;
  const marginV =
    style?.position === 'top'
      ? Math.round(h * 0.14)
      : style?.position === 'center'
        ? Math.round(h * 0.05)
        : Math.round(h * 0.16);
  const marginLR = Math.round(w * 0.08);
  const backColor = style?.preset === 'boxed_minimal' ? '&H660A0C10' : '&H880C0E12';
  const borderStyle = style?.preset === 'karaoke_pop' ? 1 : 3;

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Main,${fontName},${fontSize},${style?.showActiveWordHighlight ? highlightBgr : '&H00FFFFFF'},&H00FFFFFF,&H00000000,${backColor},-1,0,0,0,100,100,0,0,${borderStyle},${borderStyle === 3 ? 10 : 3},0,${align},${marginLR},${marginLR},${marginV},1`,
    `Style: Hook,${fontName},${Math.max(16, Math.round(fontSize * 0.72))},&H00171311,&H00171311,&H00FFFFFF,&H05FFFFFF,-1,0,0,0,100,100,0,0,3,14,0,8,${marginLR},${marginLR},${Math.round(h * 0.12)},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const cleanHook = escapeAssText(params.hook ?? '');
  if (cleanHook) {
    lines.push(`Dialogue: 1,0:00:00.00,0:00:02.60,Hook,,0,0,0,,${cleanHook}`);
  }

  for (const scene of params.scenes) {
    const text = escapeAssText(scene.caption);
    if (!text) continue;
    const start = Math.max(0, scene.startSec);
    const end = Math.max(start + 0.2, scene.endSec);
    const words = text.split(/\s+/).filter(Boolean);
    if (style?.showActiveWordHighlight && words.length > 1) {
      const totalCs = Math.max(20, Math.round((end - start) * 100));
      const perWordCs = Math.max(8, Math.floor(totalCs / words.length));
      const karaoke = words.map((word) => `{\\k${perWordCs}}${word}`).join(' ');
      lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Main,,0,0,0,,${karaoke}`);
    } else {
      lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Main,,0,0,0,,${text}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Draws a crisp transparent PNG overlay (CLIPFLOW brand mark, topic tag, subtle vignette,
 * and optional dim tint) once on an offscreen canvas for zero-overhead compositing in ffmpeg.
 */
export async function renderBrandOverlayPng(params: {
  width: number;
  height: number;
  topicTag: string;
  backgroundDim: number;
  skipStoryboardScenes: boolean;
}): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const w = Math.max(2, Math.round(params.width));
  const h = Math.max(2, Math.round(params.height));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);

  const clampedDim = Math.min(0.85, Math.max(0, params.backgroundDim));
  if (clampedDim > 0) {
    ctx.fillStyle = `rgba(6, 8, 12, ${clampedDim})`;
    ctx.fillRect(0, 0, w, h);
  }

  const vignette = ctx.createLinearGradient(0, 0, 0, h);
  vignette.addColorStop(0, params.skipStoryboardScenes ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.42)');
  vignette.addColorStop(0.22, 'rgba(0,0,0,0)');
  vignette.addColorStop(0.65, params.skipStoryboardScenes ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,0.12)');
  vignette.addColorStop(1, params.skipStoryboardScenes ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.72)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  const padX = w * 0.085;
  const fontScale = w / 720;
  const barY = h * 0.045;

  ctx.save();
  if ('direction' in ctx) ctx.direction = 'ltr';
  ctx.font = `700 ${Math.round(22 * fontScale)}px Inter, system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText('CLIPFLOW', padX, barY + 26 * fontScale);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#FACC15';
  ctx.fillText(params.topicTag, w - padX, barY + 26 * fontScale);
  ctx.restore();

  return await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
