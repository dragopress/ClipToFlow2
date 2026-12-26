import type {
  ContentPack,
  ReelScene,
  ReelVideoScript,
  ReelVisualStyle,
  TopicId,
} from '../types/clipflow';
import { generateSrt } from './clipflow';
import { parseTranscript } from './transcript';

const VALID_ROLES = ['hook', 'side_a', 'side_b', 'ending'] as const;
const VALID_TOPICS = new Set<TopicId>(['cosmos', 'evolution', 'morality', 'miracles', 'other']);

const DEFAULT_ROLE_LABELS: Record<ReelScene['role'], string> = {
  hook: 'HOOK',
  side_a: 'SIDE A',
  side_b: 'SIDE B',
  ending: 'YOUR VIEW',
};

const TOPIC_STYLE_MAP: Record<TopicId, { style: ReelVisualStyle; bgHex: string }> = {
  cosmos: { style: 'cosmos', bgHex: '#0B1020' },
  evolution: { style: 'soundwave', bgHex: '#0D1715' },
  morality: { style: 'debate_split', bgHex: '#15121B' },
  miracles: { style: 'cosmos', bgHex: '#131022' },
  other: { style: 'minimal', bgHex: '#0F1115' },
};

export function normalizeContentPackTopic(raw: unknown, fallback: TopicId = 'cosmos'): TopicId {
  if (typeof raw === 'string' && VALID_TOPICS.has(raw as TopicId)) {
    return raw as TopicId;
  }
  return fallback;
}

/**
 * Produces 4 contiguous, non-overlapping storyboard scenes spanning 0..durationSec.
 */
export function normalizeContentPackScenes(
  rawScenes: unknown,
  durationSec: number,
  fallbackHook = '',
  fallbackCaption = ''
): ReelScene[] {
  const safeDur = Math.min(45, Math.max(12, Math.round(Number(durationSec) || 34)));
  const hookDur = Number(Math.min(3.5, Math.max(2, safeDur * 0.12)).toFixed(1));
  const endingDur = Number(Math.min(4, Math.max(2.5, safeDur * 0.14)).toFixed(1));
  const bodyDur = (safeDur - hookDur - endingDur) / 2;

  const windows: Array<[number, number]> = [
    [0, hookDur],
    [hookDur, Number((hookDur + bodyDur).toFixed(1))],
    [Number((hookDur + bodyDur).toFixed(1)), Number((safeDur - endingDur).toFixed(1))],
    [Number((safeDur - endingDur).toFixed(1)), safeDur],
  ];

  const list = Array.isArray(rawScenes)
    ? rawScenes.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [];

  return VALID_ROLES.map((defaultRole, idx) => {
    const src = list[idx];
    const [startSec, endSec] = windows[idx];
    const roleRaw = src?.role;
    const role: ReelScene['role'] =
      roleRaw === 'hook' || roleRaw === 'side_a' || roleRaw === 'side_b' || roleRaw === 'ending'
        ? roleRaw
        : defaultRole;

    const label =
      typeof src?.label === 'string' && src.label.trim()
        ? src.label.trim().slice(0, 32)
        : DEFAULT_ROLE_LABELS[role];

    const fallbackText =
      role === 'hook'
        ? fallbackHook.trim()
        : role === 'ending'
          ? 'What do you think? Share your view respectfully below.'
          : fallbackCaption.trim();

    const caption =
      typeof src?.caption === 'string' && src.caption.trim()
        ? src.caption.trim().slice(0, 260)
        : fallbackText.slice(0, 260);

    const visualPrompt =
      typeof src?.visualPrompt === 'string' && src.visualPrompt.trim()
        ? src.visualPrompt.trim().slice(0, 200)
        : role === 'hook'
          ? 'Bold question card on clean dark background with subtle accent pulse'
          : role === 'side_a'
            ? 'Calm visual framing highlighting the first perspective neutrally'
            : role === 'side_b'
              ? 'Balanced visual framing highlighting the second perspective neutrally'
              : 'Open-ended prompt inviting respectful comments';

    return {
      role,
      startSec,
      endSec,
      label,
      caption,
      visualPrompt,
    };
  });
}

/**
 * Converts a ContentPack (or its storyboard scenes) directly into a renderable Video Studio script.
 */
export function buildScriptFromContentPack(
  pack: Pick<ContentPack, 'topic' | 'hooks' | 'storyboardScenes' | 'neutralityNote'> & {
    title?: string;
    selectedHook?: string;
  },
  durationSec: number,
  preferredStyle?: ReelVisualStyle
): ReelVideoScript {
  const safeDur = Math.min(45, Math.max(12, Math.round(Number(durationSec) || 20)));
  const hookText = (pack.selectedHook || pack.hooks[0] || 'What do both perspectives say?').trim();
  const themeStyle = TOPIC_STYLE_MAP[pack.topic] ?? TOPIC_STYLE_MAP.cosmos;
  const scenes = normalizeContentPackScenes(pack.storyboardScenes, safeDur, hookText);

  return {
    title: pack.title?.trim() || `${pack.topic.charAt(0).toUpperCase() + pack.topic.slice(1)} debate Reel`,
    hook: hookText.slice(0, 90),
    durationSec: safeDur,
    style: preferredStyle ?? themeStyle.style,
    accentHex: '#E8590C',
    bgHex: themeStyle.bgHex,
    scenes,
    neutralityNote: pack.neutralityNote || 'Both perspectives framed neutrally with open ending.',
  };
}

function toSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const rem = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Exports an episode transcript as an SRT subtitle file, preserving cue timestamps
 * when present or generating evenly paced 3-word captions otherwise.
 */
export function buildSrtFromEpisodeTranscript(
  episodeTranscript: string,
  fallbackDurationSec: number
): string {
  const clean = episodeTranscript.trim();
  if (!clean) return '';

  const hasTimestamps = clean.includes('-->') || /^\s*\[?\d{1,2}:\d{2}/m.test(clean);
  if (!hasTimestamps) {
    return generateSrt(clean, fallbackDurationSec, 3);
  }

  const segments = parseTranscript(clean);
  if (segments.length === 0) {
    return generateSrt(clean, fallbackDurationSec, 3);
  }

  return segments
    .map((seg, i) => {
      const start = toSrtTimestamp(seg.startSec);
      const end = toSrtTimestamp(Math.max(seg.startSec + 1, seg.endSec));
      return `${i + 1}\n${start} --> ${end}\n${seg.text}`;
    })
    .join('\n\n');
}
