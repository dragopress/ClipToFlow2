import type { ReelScene } from '../types/clipflow';

export type CaptionPresetId =
  | 'bilingual_clean'
  | 'karaoke_pop'
  | 'boxed_minimal'
  | 'accent_bar';

export type CaptionPosition = 'top' | 'center' | 'bottom';
export type CaptionFontId = 'system' | 'cairo' | 'serif' | 'mono';
export type CaptionSizeId = 'sm' | 'md' | 'lg';
export type ExportContainerPreference = 'mp4' | 'webm';

export interface CaptionStyleConfig {
  preset: CaptionPresetId;
  position: CaptionPosition;
  fontFamily: CaptionFontId;
  size: CaptionSizeId;
  highlightColor: string;
  wordsPerLine: 2 | 3 | 5;
  showActiveWordHighlight: boolean;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyleConfig = {
  preset: 'bilingual_clean',
  position: 'bottom',
  fontFamily: 'system',
  size: 'md',
  highlightColor: '#FACC15',
  wordsPerLine: 3,
  showActiveWordHighlight: true,
};

export interface CaptionPresetMeta {
  id: CaptionPresetId;
  labelEn: string;
  labelAr: string;
  defaultWordsPerLine: 2 | 3 | 5;
  defaultPosition: CaptionPosition;
  usesShadowBlur: boolean;
}

export const CAPTION_PRESETS: CaptionPresetMeta[] = [
  {
    id: 'bilingual_clean',
    labelEn: 'Clean Bilingual',
    labelAr: 'ثنائي نظيف',
    defaultWordsPerLine: 3,
    defaultPosition: 'bottom',
    usesShadowBlur: false,
  },
  {
    id: 'karaoke_pop',
    labelEn: 'Karaoke Pop',
    labelAr: 'كاريوكي بارز',
    defaultWordsPerLine: 3,
    defaultPosition: 'center',
    usesShadowBlur: false,
  },
  {
    id: 'boxed_minimal',
    labelEn: 'Broadcast Box',
    labelAr: 'شريط ترجمة',
    defaultWordsPerLine: 5,
    defaultPosition: 'bottom',
    usesShadowBlur: false,
  },
  {
    id: 'accent_bar',
    labelEn: 'Accent Line',
    labelAr: 'خط مميز',
    defaultWordsPerLine: 3,
    defaultPosition: 'center',
    usesShadowBlur: false,
  },
];

export const CAPTION_HIGHLIGHT_SWATCHES = [
  { hex: '#FACC15', label: 'Gold' },
  { hex: '#E8590C', label: 'Orange' },
  { hex: '#38BDF8', label: 'Sky' },
  { hex: '#34D399', label: 'Mint' },
] as const;

export function resolveCaptionFontStack(fontFamily: CaptionFontId): string {
  switch (fontFamily) {
    case 'cairo':
      return 'Cairo, "Noto Sans Arabic", Inter, system-ui, sans-serif';
    case 'serif':
      return 'Georgia, "Times New Roman", "Noto Naskh Arabic", serif';
    case 'mono':
      return '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
    case 'system':
    default:
      return 'Inter, "Noto Sans Arabic", system-ui, -apple-system, sans-serif';
  }
}

export function resolveCaptionSizeMultiplier(size: CaptionSizeId): number {
  switch (size) {
    case 'sm':
      return 0.82;
    case 'lg':
      return 1.2;
    case 'md':
    default:
      return 1;
  }
}

export function resolveCaptionCenterY(position: CaptionPosition, height: number): number {
  switch (position) {
    case 'top':
      return height * 0.25;
    case 'center':
      return height * 0.56;
    case 'bottom':
    default:
      return height * 0.78;
  }
}

export interface RecorderFormatChoice {
  mimeType: string;
  extension: '.mp4' | '.webm';
  isMp4: boolean;
}

/**
 * Picks the fastest hardware-friendly container supported by MediaRecorder.
 * Prefers MP4 (H.264/AAC) when requested and supported; falls back cleanly to WebM.
 */
export function pickBestRecorderFormat(params: {
  hasAudio: boolean;
  preferMp4: boolean;
  isTypeSupported: (mime: string) => boolean;
}): RecorderFormatChoice {
  const mp4Candidates = params.hasAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
      ]
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];

  const webmCandidates = params.hasAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

  const ordered = params.preferMp4
    ? [...mp4Candidates, ...webmCandidates]
    : [...webmCandidates, ...mp4Candidates];

  for (const mime of ordered) {
    try {
      if (params.isTypeSupported(mime)) {
        const isMp4 = mime.startsWith('video/mp4');
        return {
          mimeType: mime,
          extension: isMp4 ? '.mp4' : '.webm',
          isMp4,
        };
      }
    } catch {
      // ignore unsupported probe exceptions
    }
  }

  return {
    mimeType: 'video/webm',
    extension: '.webm',
    isMp4: false,
  };
}

export interface TrimWindow {
  startSec: number;
  endSec: number;
  durationSec: number;
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Clamps a start/end trim range inside [0, maxDurationSec] while guaranteeing a minimum clip length.
 */
export function clampTrimWindow(
  rawStartSec: number,
  rawEndSec: number,
  maxDurationSec: number,
  minClipSec = 1
): TrimWindow {
  const safeMax = Math.max(minClipSec, Number.isFinite(maxDurationSec) ? maxDurationSec : minClipSec);
  const safeMin = Math.min(minClipSec, safeMax);

  let startSec = Number.isFinite(rawStartSec) ? rawStartSec : 0;
  let endSec = Number.isFinite(rawEndSec) ? rawEndSec : safeMax;

  startSec = Math.max(0, Math.min(safeMax - safeMin, startSec));
  endSec = Math.max(startSec + safeMin, Math.min(safeMax, endSec));

  startSec = roundTenth(startSec);
  endSec = roundTenth(endSec);
  if (endSec - startSec < safeMin) {
    endSec = roundTenth(Math.min(safeMax, startSec + safeMin));
  }
  return {
    startSec,
    endSec,
    durationSec: roundTenth(Math.max(safeMin, endSec - startSec)),
  };
}

/**
 * Proportionally rescales storyboard scenes so they span [0, newDurationSec] cleanly without gaps.
 */
export function rescaleScenesToDuration(scenes: ReelScene[], newDurationSec: number): ReelScene[] {
  if (scenes.length === 0) return [];
  const safeTarget = Math.max(1, roundTenth(newDurationSec));
  const oldEnd = Math.max(0.5, scenes[scenes.length - 1]?.endSec ?? safeTarget);
  const scale = safeTarget / oldEnd;

  let cursor = 0;
  return scenes.map((scene, idx) => {
    const isLast = idx === scenes.length - 1;
    const rawSpan = Math.max(0.5, (scene.endSec - scene.startSec) * scale);
    const startSec = roundTenth(cursor);
    const endSec = isLast
      ? safeTarget
      : roundTenth(Math.min(safeTarget - 0.5 * (scenes.length - 1 - idx), startSec + Math.max(0.5, rawSpan)));
    cursor = Math.max(startSec + 0.1, endSec);
    return {
      ...scene,
      startSec,
      endSec: isLast ? safeTarget : Math.max(startSec + 0.1, endSec),
    };
  });
}

/**
 * Moves the split boundary between scenes[boundaryIdx] and scenes[boundaryIdx + 1],
 * preserving minimum scene duration and total clip length.
 */
export function updateSceneBoundary(
  scenes: ReelScene[],
  boundaryIdx: number,
  nextSec: number,
  minSceneSec = 1
): ReelScene[] {
  if (boundaryIdx < 0 || boundaryIdx >= scenes.length - 1) return scenes;
  const left = scenes[boundaryIdx];
  const right = scenes[boundaryIdx + 1];
  const minAllowed = left.startSec + minSceneSec;
  const maxAllowed = right.endSec - minSceneSec;
  if (maxAllowed < minAllowed) return scenes;

  const clamped = roundTenth(Math.max(minAllowed, Math.min(maxAllowed, nextSec)));
  return scenes.map((scene, idx) => {
    if (idx === boundaryIdx) return { ...scene, endSec: clamped };
    if (idx === boundaryIdx + 1) return { ...scene, startSec: clamped };
    return scene;
  });
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${mins}:${String(whole).padStart(2, '0')}.${tenths}`;
}
