import { DEFAULT_CTA, TOPIC_META } from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  CustomTopic,
  PlannedTopicItem,
  ReelVideoScript,
  SourceItem,
  ThemePreference,
  TopicId,
  TopicPlanMode,
  UiLanguage,
  WinningTopicResult,
} from '../types/clipflow';
import { computeWinningTopic } from './clipflow';
import { draftOfflineHooks } from './offlineFallback';
import { buildSourceCaptionExcerpt } from './slideshow';
import {
  classifySourceCategory,
  findBestSourceForTheme,
  resolveTopicFocusForSource,
} from './sourceCategories';

export const CORE_TOPICS: Array<Exclude<TopicId, 'other'>> = [
  'cosmos',
  'morality',
  'evolution',
  'miracles',
];

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Ranks #topic_* comments within the configured evaluation window (in days).
 * Transparently falls back to all non-rejected clips if no commented clips fall inside the window.
 */
export function computeWinningTopicForWindow(
  clips: ClipItem[],
  windowDays: number,
  nowMs = Date.now()
): WinningTopicResult {
  const safeDays = Math.min(30, Math.max(1, Math.round(windowDays || 3)));
  const cutoffMs = nowMs - safeDays * 24 * 60 * 60 * 1000;

  const recent = clips.filter((clip) => {
    if (clip.status === 'rejected') return false;
    const rawDate = clip.publishedAt ?? clip.createdAt;
    const ts = Date.parse(rawDate);
    return !Number.isNaN(ts) && ts >= cutoffMs;
  });

  const recentResult = computeWinningTopic(recent);
  if (recentResult.comments > 0) {
    return {
      ...recentResult,
      windowDays: safeDays,
      usedWindowFallback: false,
    };
  }

  const allResult = computeWinningTopic(clips);
  return {
    ...allResult,
    windowDays: safeDays,
    usedWindowFallback: true,
  };
}

/**
 * Assigns weekly day labels and Morocco publish slots to N planned Reels.
 */
export function buildWeeklySlots(
  count: number,
  publishTimes: string[]
): Array<{ dayLabel: string; scheduleSlot: string }> {
  const safeCount = Math.min(14, Math.max(1, Math.round(count || 5)));
  const slots = publishTimes.length > 0 ? publishTimes : ['12:00', '18:00', '21:00'];

  return Array.from({ length: safeCount }, (_, idx) => {
    const dayLabel = WEEK_DAYS[idx % WEEK_DAYS.length];
    const scheduleSlot = slots[idx % slots.length];
    return { dayLabel, scheduleSlot };
  });
}

/**
 * Allocates topics across a weekly plan:
 * - double_down: ~70% on the winning topic + ~30% exploring runner-up themes
 * - balanced: rotates evenly across all 4 core debate themes
 */
export function computeTopicDistribution(
  winnerTheme: ThemePreference,
  count: number,
  mode: TopicPlanMode
): Array<Exclude<TopicId, 'other'>> {
  const safeCount = Math.min(14, Math.max(1, Math.round(count || 5)));
  const lead: Exclude<TopicId, 'other'> =
    winnerTheme === 'any' ? 'cosmos' : winnerTheme;

  if (mode === 'balanced') {
    const rotated = [lead, ...CORE_TOPICS.filter((t) => t !== lead)];
    return Array.from({ length: safeCount }, (_, i) => rotated[i % rotated.length]);
  }

  const others = CORE_TOPICS.filter((t) => t !== lead);
  const explorerCount = safeCount <= 2 ? 0 : Math.max(1, Math.round(safeCount * 0.3));
  const winnerCount = safeCount - explorerCount;
  const result: Array<Exclude<TopicId, 'other'>> = [];

  let wLeft = winnerCount;
  let eIdx = 0;
  for (let i = 0; i < safeCount; i++) {
    // Spread explorer topics cleanly near the end/middle so consecutive days feel fresh
    const placeExplorer =
      eIdx < explorerCount && (wLeft === 0 || (i + 1) % 3 === 0);
    if (placeExplorer) {
      result.push(others[eIdx % others.length]);
      eIdx += 1;
    } else {
      result.push(lead);
      wLeft -= 1;
    }
  }
  return result;
}

/**
 * Converts a planned topic directly into a ClipItem queued for Review.
 */
export function buildClipFromPlannedTopic(
  item: PlannedTopicItem,
  source: SourceItem | null
): ClipItem {
  const tag = item.topicTag?.trim() || TOPIC_META[item.topic].tag;
  const campaignTags = source?.campaignRules?.requiredHashtags ?? [];
  const hashtags = Array.from(
    new Set([
      tag,
      ...campaignTags,
      '#debate',
      ...item.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)),
    ])
  ).slice(0, 6);

  return {
    id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sourceId: source?.id ?? 'planned-topic',
    sourceTitle: source?.title ?? `Topic Plan · ${item.dayLabel}`,
    topic: item.topic,
    timeRange: '00:00-00:32',
    startSec: 0,
    endSec: 32,
    durationSec: 32,
    hook: item.hook.trim().slice(0, 80),
    caption: item.caption.trim() || `${item.angle} ${DEFAULT_CTA}`,
    transcriptSnippet: `${item.hook.trim()} ${item.sideA.trim()} ${item.sideB.trim()}`.trim(),
    scheduleSlot: item.scheduleSlot,
    status: 'review',
    views: 0,
    comments: 0,
    likes: 0,
    hashtags,
    createdAt: new Date().toISOString(),
    campaignName: item.campaignName ?? source?.campaignRules?.title,
    cpmUsd: source?.campaignRules?.cpmUsd,
    customTopicLabel: item.topicLabel,
    customTopicTag: item.topicTag,
  };
}

/**
 * Converts a planned topic directly into a 4-scene vertical Reel script for VideoGeneratorModal.
 */
export function buildScriptFromPlannedTopic(
  item: PlannedTopicItem,
  durationSec = 16
): ReelVideoScript {
  const safeDur = Math.min(45, Math.max(12, Math.round(durationSec || 16)));
  const hookEnd = Number(Math.min(3, safeDur * 0.16).toFixed(1));
  const endStart = Number((safeDur - Math.min(3.5, safeDur * 0.16)).toFixed(1));
  const split = Number(((hookEnd + endStart) / 2).toFixed(1));

  return {
    title: item.angle.slice(0, 60) || item.hook.slice(0, 60),
    hook: item.hook.slice(0, 80),
    durationSec: safeDur,
    style: item.topic === 'cosmos' ? 'cosmos' : 'debate_split',
    accentHex: '#E8590C',
    bgHex: '#0B1020',
    neutralityNote: 'Auto-built from Topic Automation plan. Neutrality checked.',
    scenes: [
      {
        role: 'hook',
        startSec: 0,
        endSec: hookEnd,
        label: 'HOOK',
        caption: item.hook,
        visualPrompt: 'Bold question banner opener.',
      },
      {
        role: 'side_a',
        startSec: hookEnd,
        endSec: split,
        label: 'SIDE A',
        caption: item.sideA,
        visualPrompt: 'First perspective in clear sound-off captions.',
      },
      {
        role: 'side_b',
        startSec: split,
        endSec: endStart,
        label: 'SIDE B',
        caption: item.sideB,
        visualPrompt: 'Second perspective in clear sound-off captions.',
      },
      {
        role: 'ending',
        startSec: endStart,
        endSec: safeDur,
        label: 'YOUR VIEW',
        caption: DEFAULT_CTA,
        visualPrompt: 'Open-ended neutral prompt inviting respectful comments.',
      },
    ],
  };
}

/**
 * Exports a structured topic-plan.json compatible with theme.json, n8n, and Windmill.
 */
export function exportTopicPlanJson(
  items: PlannedTopicItem[],
  winner: WinningTopicResult,
  settings: ClipFlowSettings,
  mode: TopicPlanMode
) {
  return {
    theme: settings.theme,
    winningTopic: winner.theme,
    winningComments: winner.comments,
    windowDays: settings.topicWindowDays,
    autoTopicLock: settings.autoTopicLock,
    mode,
    publishTimes: settings.publishTimes,
    items,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Generates a balanced week of neutral Review clips in one tap,
 * blending the winning topic with permitted Debate and Campaign sources
 * and respecting the user's interface language (EN / Moroccan Darija AR / Bilingual).
 */
export function buildWeeklyAutoQueue(params: {
  sources: SourceItem[];
  campaignTopics?: CustomTopic[];
  winningTheme: ThemePreference;
  publishTimes: string[];
  uiLanguage: UiLanguage;
  count?: number;
  mode?: TopicPlanMode;
  existingClips?: ClipItem[];
}): ClipItem[] {
  const safeCount = Math.min(7, Math.max(3, Math.round(params.count ?? 5)));
  const mode: TopicPlanMode = params.mode ?? 'double_down';
  const campaignTopics = params.campaignTopics ?? [];
  const permittedSources = params.sources.filter((s) => s.permission);
  const debateSources = permittedSources.filter((s) => classifySourceCategory(s) === 'debate');
  const campaignSources = permittedSources.filter((s) => classifySourceCategory(s) === 'campaign');
  const slots = buildWeeklySlots(safeCount, params.publishTimes);
  const distribution = computeTopicDistribution(params.winningTheme, safeCount, mode);
  const nowBase = Date.now();
  const existingHooks = new Set(
    (params.existingClips ?? []).map((c) => c.hook.trim().toLowerCase())
  );

  return distribution.map((coreTopic, idx) => {
    const preferCampaign =
      campaignSources.length > 0 && (debateSources.length === 0 || idx % 2 === 1);
    const pool = preferCampaign ? campaignSources : debateSources;
    const source =
      pool.length > 0
        ? pool[idx % pool.length]
        : findBestSourceForTheme(permittedSources, coreTopic, campaignTopics);

    const slot = slots[idx];
    const langMode: 'en' | 'ar' | 'both' =
      params.uiLanguage === 'ar'
        ? 'ar'
        : params.uiLanguage === 'en'
          ? 'en'
          : idx % 2 === 0
            ? 'en'
            : 'ar';

    const linked = resolveTopicFocusForSource(source, campaignTopics, coreTopic);
    const excerpt = buildSourceCaptionExcerpt(source, campaignTopics, langMode, coreTopic);
    const draft = draftOfflineHooks({
      transcript: excerpt,
      topic: linked.coreTopic,
      language: langMode,
    });

    // Pick first hook not already in existingHooks to keep the weekly queue fresh
    let hook = draft.hooks[idx % draft.hooks.length] ?? draft.hooks[0];
    for (const candidate of draft.hooks) {
      if (!existingHooks.has(candidate.trim().toLowerCase())) {
        hook = candidate;
        break;
      }
    }
    existingHooks.add(hook.trim().toLowerCase());

    const topicTag =
      linked.customTopic?.tag?.trim() ||
      TOPIC_META[linked.coreTopic]?.tag ||
      TOPIC_META[coreTopic].tag;
    const campaignTags = source?.campaignRules?.requiredHashtags ?? [];
    const hashtags = Array.from(
      new Set([topicTag, ...campaignTags, '#debate', '#respectfuldialogue'])
    ).slice(0, 6);

    const captionBase =
      langMode === 'ar'
        ? `${draft.caption} (${slot.dayLabel} ${slot.scheduleSlot})`
        : draft.caption;

    return {
      id: `week-${nowBase}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      sourceId: source?.id ?? `auto-week-${coreTopic}`,
      sourceTitle: source?.title ?? `Auto Queue · ${slot.dayLabel}`,
      topic: linked.customTopic ? 'other' : linked.coreTopic,
      timeRange: '00:00-00:34',
      startSec: 0,
      endSec: 34,
      durationSec: 34,
      hook: hook.trim().slice(0, 80),
      caption: captionBase.trim(),
      transcriptSnippet: excerpt.trim(),
      scheduleSlot: slot.scheduleSlot,
      status: 'review',
      views: 0,
      comments: 0,
      likes: 0,
      hashtags,
      createdAt: new Date(nowBase + idx * 1000).toISOString(),
      campaignName: source?.campaignRules?.title,
      cpmUsd: source?.campaignRules?.cpmUsd,
      customTopicId: linked.customTopic?.id,
      customTopicLabel: linked.customTopic
        ? langMode === 'ar'
          ? linked.customTopic.labelAr || linked.customTopic.label
          : linked.customTopic.label
        : undefined,
      customTopicTag: linked.customTopic?.tag,
    };
  });
}
