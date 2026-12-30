import JSZip from 'jszip';
import { TOPIC_META } from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  SourceItem,
  ThemePreference,
  TopicId,
} from '../types/clipflow';
import {
  formatTimeRange,
  generateAss,
  generateMakeClipJobJson,
  generateSrt,
} from './clipflow';
import { buildSrtFromEpisodeTranscript } from './contentPack';
import { detectCoreTopicFromText, generateOfflineContentPack } from './offlineFallback';
import type { CustomTopic } from '../types/clipflow';

export interface PostPackTextEntry {
  filename: string;
  content: string;
}

export function sanitizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
}

/**
 * Pure, unit-testable builder returning all text assets for a ready-to-post
 * Instagram Reel Post Pack.
 */
export function buildPostPackFiles(clip: ClipItem): PostPackTextEntry[] {
  const slug = sanitizeSlug(clip.id);
  const srt = clip.episodeTranscript?.trim()
    ? buildSrtFromEpisodeTranscript(clip.episodeTranscript, clip.durationSec)
    : generateSrt(clip.transcriptSnippet || clip.hook, clip.durationSec, 3);
  const ass = generateAss(clip.hook, clip.transcriptSnippet || clip.hook, clip.durationSec, 3);
  const job = generateMakeClipJobJson({
    id: slug,
    startSec: clip.startSec,
    endSec: clip.endSec,
    hook: clip.hook,
    topic: clip.topic,
    caption: clip.caption,
    scheduleSlot: clip.scheduleSlot,
  });

  const hashtagsLine = clip.hashtags.length > 0 ? clip.hashtags.join(' ') : `#debate ${TOPIC_META[clip.topic].tag}`;
  const captionTxt = [
    clip.caption.trim(),
    '',
    hashtagsLine,
    '',
    `Source: ${clip.sourceTitle} (${clip.timeRange})`,
    `Slot: ${clip.scheduleSlot} Morocco time (GMT+1)`,
  ].join('\n');

  const checklistTxt = [
    `CLIPFLOW POST PACK — ${clip.hook}`,
    `============================================================`,
    `Clip ID:        ${clip.id}`,
    `Source:         ${clip.sourceTitle} (permitted)`,
    `Topic:          ${TOPIC_META[clip.topic].label} (${TOPIC_META[clip.topic].tag})`,
    `Timestamp:      ${clip.timeRange} (${clip.durationSec}s · 1080×1920 · 9:16)`,
    `Schedule Slot:  ${clip.scheduleSlot} Morocco time (GMT+1)`,
    `Status:         ${clip.status}`,
    '',
    `POSTING CHECKLIST:`,
    `[ ] Confirm video audio levels and yellow active-word captions in safe area`,
    `[ ] Paste caption.txt into Instagram Reel description`,
    `[ ] Keep neutral framing — do not mock or declare a debate winner`,
    `[ ] Upload at ${clip.scheduleSlot} Morocco time`,
    `[ ] Save Instagram Reel permalink in ClipFlow Dashboard`,
    clip.campaignName
      ? `[ ] Submit permalink to "${clip.campaignName}" within 30 minutes`
      : `[ ] (Optional) Track Content Rewards campaign link & CPM in Dashboard`,
    '',
    `INCLUDED FILES:`,
    `- captions.srt          (standard subtitle track)`,
    `- captions.ass          (1080×1920 karaoke style white + yellow active word)`,
    `- caption.txt           (Instagram description + hashtags)`,
    `- job.json              (make_clip.sh render manifest)`,
    `- posting-checklist.txt (this file)`,
  ].join('\n');

  return [
    { filename: 'captions.srt', content: srt },
    { filename: 'captions.ass', content: ass },
    { filename: 'caption.txt', content: captionTxt },
    { filename: 'job.json', content: JSON.stringify(job, null, 2) },
    { filename: 'posting-checklist.txt', content: checklistTxt },
  ];
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Downloads a single clip's complete Post Pack as a .zip archive.
 */
export async function exportClipPostPackZip(
  clip: ClipItem,
  videoBlob?: Blob | null
): Promise<string> {
  const zip = new JSZip();
  const slug = sanitizeSlug(clip.id);
  const folder = zip.folder(`clipflow-${slug}`) ?? zip;

  for (const entry of buildPostPackFiles(clip)) {
    folder.file(entry.filename, entry.content);
  }
  if (videoBlob) {
    folder.file(`${slug}-9x16.webm`, videoBlob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const zipName = `clipflow-post-pack-${slug}.zip`;
  triggerBlobDownload(zipBlob, zipName);
  return zipName;
}

/**
 * Bundles multiple queued clips into one downloadable master batch Post Pack .zip.
 */
export async function exportBatchPostPackZip(
  clips: ClipItem[],
  videoBlobsByClipId?: Record<string, Blob>
): Promise<string> {
  const zip = new JSZip();
  const summaryLines: string[] = [
    `CLIPFLOW BATCH POST PACK (${clips.length} Reels)`,
    `Generated: ${new Date().toISOString()}`,
    `============================================================`,
    '',
  ];

  clips.forEach((clip, idx) => {
    const prefix = String(idx + 1).padStart(2, '0');
    const slug = sanitizeSlug(clip.id);
    const folderName = `${prefix}-${slug}`;
    const folder = zip.folder(folderName) ?? zip;

    for (const entry of buildPostPackFiles(clip)) {
      folder.file(entry.filename, entry.content);
    }
    const videoBlob = videoBlobsByClipId?.[clip.id];
    if (videoBlob) {
      folder.file(`${slug}-9x16.webm`, videoBlob);
    }

    summaryLines.push(
      `${prefix}. [${clip.scheduleSlot}] ${clip.topic} · ${clip.durationSec}s · ${clip.status}`,
      `    Hook: ${clip.hook}`,
      `    Source: ${clip.sourceTitle} (${clip.timeRange})`,
      `    Folder: ${folderName}/${videoBlob ? ' (includes .webm video)' : ''}`,
      ''
    );
  });

  zip.file('BATCH_SUMMARY.txt', summaryLines.join('\n'));
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const zipName = `clipflow-batch-pack-${clips.length}-reels.zip`;
  triggerBlobDownload(zipBlob, zipName);
  return zipName;
}

/**
 * Picks the least-used Morocco publish slot among existing queued clips.
 */
export function pickNextOpenSlot(
  publishTimes: string[],
  existingClips: ClipItem[]
): string {
  const slots = publishTimes.length > 0 ? publishTimes : ['12:00', '18:00', '21:00'];
  const counts = new Map<string, number>();
  for (const s of slots) counts.set(s, 0);
  for (const c of existingClips) {
    if (c.status === 'review' || c.status === 'scheduled') {
      counts.set(c.scheduleSlot, (counts.get(c.scheduleSlot) ?? 0) + 1);
    }
  }
  return slots.reduce((best, slot) =>
    (counts.get(slot) ?? 0) < (counts.get(best) ?? 0) ? slot : best
  );
}

/**
 * Pure helper used by PipelineView's "Run Flow" so passing all 11 nodes
 * produces a real, neutrality-checked ClipItem queued for Review from the
 * top permitted source.
 */
export function buildClipFromPipelineRun(params: {
  source: SourceItem;
  settings: ClipFlowSettings;
  winningTheme: ThemePreference;
  hook: string;
  caption: string;
  existingClips: ClipItem[];
}): ClipItem {
  const { source, settings, winningTheme, hook, caption, existingClips } = params;
  const resolvedFocus: ThemePreference =
    settings.theme !== 'any'
      ? settings.theme
      : winningTheme !== 'any'
        ? winningTheme
        : 'cosmos';

  const durationSec = 34;
  const startSec = 120 + (existingClips.length % 5) * 45;
  const endSec = startSec + durationSec;
  const scheduleSlot = pickNextOpenSlot(settings.publishTimes, existingClips);

  const pack = generateOfflineContentPack({
    topicFocus: resolvedFocus,
    brief: `${source.title} — ${hook}`,
    durationSec,
    language: settings.uiLanguage === 'ar' ? 'ar' : settings.uiLanguage === 'en' ? 'en' : 'both',
    mode: 'clip',
  });

  const topic: TopicId = resolvedFocus;
  const finalHook = hook.trim() || pack.hooks[0];
  const finalCaption = caption.trim() || pack.instagramCaption;

  return {
    id: `pipe-${Date.now()}`,
    sourceId: source.id,
    sourceTitle: source.title,
    topic,
    timeRange: formatTimeRange(startSec, endSec),
    startSec,
    endSec,
    durationSec,
    hook: finalHook,
    caption: finalCaption,
    transcriptSnippet: pack.captionTranscript,
    episodeTranscript: pack.episodeTranscript,
    storyboardScenes: pack.storyboardScenes,
    scheduleSlot,
    status: 'review',
    views: 0,
    comments: 0,
    likes: 0,
    hashtags: Array.from(new Set([...pack.hashtags, TOPIC_META[topic].tag])),
    createdAt: new Date().toISOString(),
    campaignName: source.campaignRules?.title,
    cpmUsd: source.campaignRules?.cpmUsd,
  };
}

/**
 * Creates a real, persisted Review ClipItem when saving & building from a
 * campaign source's reference media inside Check Campaign Rules.
 */
export function buildClipFromCampaignSource(params: {
  source: SourceItem;
  publishTimes: string[];
  existingClips: ClipItem[];
  uiLanguage: ClipFlowSettings['uiLanguage'];
  campaignTopics?: CustomTopic[];
}): ClipItem {
  const { source, publishTimes, existingClips, uiLanguage, campaignTopics = [] } = params;
  const rules = source.campaignRules;
  const textHint = [source.title, rules?.rulesSummary ?? '', rules?.license ?? ''].join(' ');
  const coreTopic = detectCoreTopicFromText(textHint);
  const topic: TopicId = coreTopic ?? 'other';
  const topicFocus: ThemePreference = coreTopic ?? 'cosmos';
  const linkedTopic = campaignTopics.find((t) => t.sourceId === source.id);

  const durationSec = 30;
  const startSec = 0;
  const endSec = durationSec;
  const scheduleSlot = pickNextOpenSlot(publishTimes, existingClips);
  const brief = [source.title, rules?.rulesSummary ?? ''].filter(Boolean).join(' — ');

  const pack = generateOfflineContentPack({
    topicFocus,
    brief,
    durationSec,
    language: uiLanguage === 'ar' ? 'ar' : uiLanguage === 'en' ? 'en' : 'both',
    mode: 'clip',
  });

  const requiredTags = rules?.requiredHashtags ?? [];
  const mergedTags = Array.from(
    new Set(
      [
        ...requiredTags,
        ...(coreTopic ? pack.hashtags : []),
        linkedTopic?.tag ?? TOPIC_META[topic].tag,
      ]
        .map((t) => t.trim())
        .filter(Boolean)
    )
  );

  const hook = coreTopic
    ? pack.hooks[0] || source.title.trim()
    : source.title.trim().slice(0, 80) || pack.hooks[0];
  const caption = coreTopic
    ? pack.instagramCaption
    : rules?.rulesSummary?.trim() || source.title.trim();
  const transcriptSnippet = coreTopic
    ? pack.captionTranscript
    : rules?.rulesSummary?.trim() || source.title.trim();

  return {
    id: `camp-${Date.now()}`,
    sourceId: source.id,
    sourceTitle: source.title,
    topic,
    timeRange: formatTimeRange(startSec, endSec),
    startSec,
    endSec,
    durationSec,
    hook,
    caption,
    transcriptSnippet,
    episodeTranscript: coreTopic ? pack.episodeTranscript : transcriptSnippet,
    storyboardScenes: pack.storyboardScenes,
    scheduleSlot,
    status: 'review',
    views: 0,
    comments: 0,
    likes: 0,
    hashtags: mergedTags,
    createdAt: new Date().toISOString(),
    campaignName: rules?.title ?? source.title,
    cpmUsd: rules?.cpmUsd,
    ...(linkedTopic
      ? {
          customTopicId: linkedTopic.id,
          customTopicLabel: linkedTopic.label,
          customTopicTag: linkedTopic.tag,
        }
      : {}),
  };
}

