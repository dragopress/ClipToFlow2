import type {
  ClipItem,
  PublishPlatform,
  ReelScene,
  SourceItem,
} from '../types/clipflow';
import { checkNeutrality, getSubmissionCountdown } from './clipflow';
import { evaluateClipAgainstCampaignRules } from './campaign';

export const MAX_TRANSCRIBE_AUDIO_BYTES = 12 * 1024 * 1024;

export const ALLOWED_TRANSCRIBE_AUDIO_MIMES = new Set<string>([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
]);

const EXT_TO_AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

export function resolveTranscribeAudioMimeType(filename: string, rawMime = ''): string | null {
  const cleanMime = rawMime.trim().toLowerCase().split(';')[0] ?? '';
  if (cleanMime === 'audio/wave' || cleanMime === 'audio/x-wav') return 'audio/wav';
  if (cleanMime === 'audio/x-m4a' || cleanMime === 'audio/m4a') return 'audio/mp4';
  if (cleanMime === 'audio/mpeg') return 'audio/mp3';
  if (cleanMime && ALLOWED_TRANSCRIBE_AUDIO_MIMES.has(cleanMime)) return cleanMime;

  const lower = filename.trim().toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = lower.slice(dotIdx);
    if (EXT_TO_AUDIO_MIME[ext]) return EXT_TO_AUDIO_MIME[ext];
  }
  return null;
}

export function validateTranscribeAudio(
  filename: string,
  rawMime: string,
  sizeBytes: number
): { ok: boolean; mimeType?: string; error?: string } {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: 'Audio file is empty.' };
  }
  if (sizeBytes > MAX_TRANSCRIBE_AUDIO_BYTES) {
    return { ok: false, error: 'Audio exceeds the 12 MB transcription limit. Trim a shorter segment.' };
  }
  const mimeType = resolveTranscribeAudioMimeType(filename, rawMime);
  if (!mimeType) {
    return {
      ok: false,
      error: 'Unsupported audio format. Use MP3, WAV, M4A, OGG, WebM, AAC, or FLAC.',
    };
  }
  return { ok: true, mimeType };
}

export interface YouTubeShortMetadata {
  title: string;
  description: string;
  tags: string[];
}

/**
 * Formats safe YouTube Shorts metadata (title <= 100 chars, #Shorts ensured,
 * description <= 5000 chars, max 15 tags).
 */
export function buildYouTubeShortMetadata(
  hook: string,
  caption: string,
  hashtags: string[] = []
): YouTubeShortMetadata {
  const cleanHook = hook.replace(/[\r\n]+/g, ' ').trim();
  const rawTitle = cleanHook || caption.split('\n')[0]?.trim() || 'ClipFlow Short';
  const hasShortsTagInTitle = /#shorts\b/i.test(rawTitle);
  const titleBase = hasShortsTagInTitle
    ? rawTitle
    : rawTitle.length <= 92
      ? `${rawTitle} #Shorts`
      : rawTitle.slice(0, 92).trim() + ' #Shorts';
  const title = titleBase.slice(0, 100).trim();

  const normalizedTags = Array.from(
    new Set(
      [
        'Shorts',
        ...hashtags.map((t) => t.replace(/^#+/, '').trim()),
      ].filter((t) => t.length > 0 && t.length <= 40)
    )
  ).slice(0, 15);

  const rawDesc = caption.trim();
  const needsShortsInDesc = !/#shorts\b/i.test(rawDesc);
  const description = (needsShortsInDesc ? `${rawDesc}\n\n#Shorts` : rawDesc)
    .trim()
    .slice(0, 5000);

  return { title, description, tags: normalizedTags };
}

export interface SubmissionChecklistItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

/**
 * Auto-fills a pre-publish campaign submission checklist combining neutrality,
 * duration, caption limits, hashtags, source campaign rules, banned rules,
 * deadline window, and connected account status.
 */
export function buildCampaignSubmissionChecklist(params: {
  clip: ClipItem;
  source?: SourceItem | null;
  captionText: string;
  platform: PublishPlatform;
  hasHttpsUrl: boolean;
  accountReady: boolean;
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
}): SubmissionChecklistItem[] {
  const {
    clip,
    source,
    captionText,
    platform,
    hasHttpsUrl,
    accountReady,
    bannedWords,
    neutralReplacements,
  } = params;

  const items: SubmissionChecklistItem[] = [];
  const rules = source?.campaignRules;
  const neutrality = checkNeutrality(clip.hook, captionText, bannedWords, neutralReplacements);

  if (rules) {
    const evaluated = evaluateClipAgainstCampaignRules(
      { hook: clip.hook, caption: captionText, durationSec: clip.durationSec },
      rules,
      bannedWords,
      neutralReplacements
    );
    evaluated.forEach((ev, idx) => {
      items.push({
        id: `rule-${idx}`,
        label: ev.label,
        status: ev.status,
        detail: ev.detail,
      });
    });

    if (rules.bannedContentRules?.length) {
      items.push({
        id: 'banned-rules',
        label: 'Campaign avoid list',
        status: 'warn',
        detail: rules.bannedContentRules.slice(0, 4).join(' · '),
      });
    }
  } else {
    items.push({
      id: 'neutrality',
      label: 'Neutrality guardrail',
      status: neutrality.ok ? 'pass' : 'fail',
      detail: neutrality.ok
        ? 'No mocking, insults, or clickbait detected.'
        : neutrality.logMessage,
    });
    const maxSec = platform === 'youtube' ? 60 : 90;
    items.push({
      id: 'duration',
      label: platform === 'youtube' ? 'Shorts duration (<=60s)' : 'Vertical duration',
      status: clip.durationSec > 0 && clip.durationSec <= maxSec ? 'pass' : 'warn',
      detail: `${clip.durationSec}s clip duration.`,
    });
    const hasTags = /#\S+/.test(captionText);
    items.push({
      id: 'hashtags',
      label: 'Hashtags included',
      status: hasTags ? 'pass' : 'warn',
      detail: hasTags ? 'Caption contains hashtags.' : 'Add at least 1 relevant hashtag.',
    });
  }

  const limit = platform === 'youtube' ? 5000 : 2200;
  const lenOk = captionText.trim().length > 0 && captionText.length <= limit;
  items.push({
    id: 'caption-length',
    label: 'Caption length',
    status: lenOk ? 'pass' : 'fail',
    detail: `${captionText.length}/${limit} chars.`,
  });

  if (platform === 'youtube' && !/#shorts\b/i.test(`${clip.hook} ${captionText}`)) {
    items.push({
      id: 'yt-shorts-tag',
      label: '#Shorts tag',
      status: 'pass',
      detail: 'Auto-added on upload so YouTube indexes it as a Short.',
    });
  }

  items.push({
    id: 'https-url',
    label: 'Public HTTPS video URL',
    status: hasHttpsUrl ? 'pass' : 'fail',
    detail: hasHttpsUrl
      ? 'Ready to upload to connected platforms.'
      : 'Paste a public https:// MP4/MOV/WebM URL.',
  });

  items.push({
    id: 'account-ready',
    label: 'Connected account',
    status: accountReady ? 'pass' : 'fail',
    detail: accountReady
      ? `${platform} account is connected & ready.`
      : `Connect ${platform} in Settings first.`,
  });

  if (clip.submissionDeadlineAt) {
    items.push({
      id: 'deadline',
      label: 'Submission deadline',
      status:
        clip.submissionStatus === 'submitted' ||
        clip.submissionStatus === 'approved' ||
        clip.submissionStatus === 'paid'
          ? 'pass'
          : 'warn',
      detail: `Due ${new Date(clip.submissionDeadlineAt).toLocaleString()}`,
    });
  }

  return items;
}

export interface DeadlineAlertItem {
  clipId: string;
  hook: string;
  campaignName?: string;
  deadlineAt: string;
  label: string;
  expired: boolean;
  urgent: boolean;
}

/**
 * Returns published campaign clips whose live-link submission deadline is
 * still open, sorted with overdue & most urgent items first.
 */
export function computeDeadlineAlerts(
  clips: ClipItem[],
  nowMs: number = Date.now()
): DeadlineAlertItem[] {
  const alerts: Array<DeadlineAlertItem & { remainingMs: number }> = [];
  for (const clip of clips) {
    if (clip.status !== 'published' || !clip.submissionDeadlineAt) continue;
    if (
      clip.submissionStatus === 'submitted' ||
      clip.submissionStatus === 'approved' ||
      clip.submissionStatus === 'paid'
    ) {
      continue;
    }
    const cd = getSubmissionCountdown(clip.submissionDeadlineAt, nowMs);
    if (!cd.active) continue;
    alerts.push({
      clipId: clip.id,
      hook: clip.hook,
      campaignName: clip.campaignName,
      deadlineAt: clip.submissionDeadlineAt,
      label: cd.label,
      expired: cd.expired,
      urgent: cd.expired || cd.secondsLeft < 600,
      remainingMs: cd.secondsLeft * 1000,
    });
  }
  return alerts
    .sort((a, b) => {
      if (a.expired !== b.expired) return a.expired ? -1 : 1;
      return a.remainingMs - b.remainingMs;
    })
    .map(({ remainingMs: _ignored, ...rest }) => rest);
}

/**
 * Splits a raw Gemini audio transcription across existing ReelScene slots so
 * karaoke captions and scene overlays stay cleanly timed to the clip duration.
 */
export function syncTranscriptToScenes(
  rawTranscript: string,
  scenes: ReelScene[],
  durationSec: number
): { cleanedTranscript: string; updatedScenes: ReelScene[] } {
  const cleanedTranscript = rawTranscript
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleanedTranscript || scenes.length === 0) {
    return { cleanedTranscript, updatedScenes: scenes };
  }

  // Prefer natural sentence boundaries when available; fall back to equal word chunks.
  const sentences = cleanedTranscript
    .split(/(?<=[.!?؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const count = scenes.length;
  const chunks: string[] = Array.from({ length: count }, () => '');

  if (sentences.length >= count) {
    const per = Math.ceil(sentences.length / count);
    for (let i = 0; i < count; i++) {
      chunks[i] = sentences.slice(i * per, (i + 1) * per).join(' ').trim();
    }
  } else {
    const words = cleanedTranscript.split(/\s+/).filter(Boolean);
    const totalWords = words.length;
    const totalDur = Math.max(
      1,
      scenes.reduce((acc, s) => acc + Math.max(0.5, s.endSec - s.startSec), 0) || durationSec
    );
    let cursor = 0;
    for (let i = 0; i < count; i++) {
      const share = Math.max(0.5, scenes[i].endSec - scenes[i].startSec) / totalDur;
      const take =
        i === count - 1
          ? totalWords - cursor
          : Math.max(1, Math.round(totalWords * share));
      chunks[i] = words.slice(cursor, cursor + take).join(' ').trim();
      cursor += take;
    }
  }

  const updatedScenes = scenes.map((scene, idx) => ({
    ...scene,
    caption: chunks[idx] || scene.caption,
  }));

  return { cleanedTranscript, updatedScenes };
}

/**
 * Downsamples and slices a Web Audio AudioBuffer into a compact 16kHz mono WAV
 * Blob suitable for fast Gemini transcription uploads.
 */
export function encodeTrimmedMonoWav16k(
  channelData: Float32Array,
  sampleRate: number,
  startSec: number,
  durationSec: number
): Blob {
  const safeRate = Math.max(8000, sampleRate);
  const startIdx = Math.max(0, Math.min(channelData.length, Math.floor(startSec * safeRate)));
  const endIdx = Math.max(
    startIdx + 1,
    Math.min(channelData.length, Math.floor((startSec + Math.max(1, durationSec)) * safeRate))
  );
  const sliceLen = endIdx - startIdx;
  const targetRate = Math.min(16000, safeRate);
  const ratio = safeRate / targetRate;
  const outLen = Math.max(1, Math.floor(sliceLen / ratio));

  const buf = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buf);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLen * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, Math.round(targetRate), true);
  view.setUint32(28, Math.round(targetRate) * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, outLen * 2, true);

  let offset = 44;
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(sliceLen - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, channelData[startIdx + srcIdx] ?? 0));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}
