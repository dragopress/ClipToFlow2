import { TOPIC_META } from '../data/defaults';
import type { CustomTopic, SourceItem, ThemePreference, TopicId } from '../types/clipflow';
import { detectCoreTopicFromText } from './offlineFallback';
import { partitionReferenceMaterials } from './referenceMaterials';
import { isDirectVideoUrl } from './videoLinks';

export type SourceCategory = 'debate' | 'campaign';

export interface SourceWorkflowDecision {
  category: SourceCategory;
  hasVideo: boolean;
  hasDirectVideoUrl: boolean;
  hasReferenceMedia: boolean;
  recommendedAction: 'find_moments' | 'generate_video';
  reason: string;
  reasonAr: string;
}

const CAMPAIGN_URL_PATTERN =
  /(contentrewards|whop\.com|\/campaigns?\/|clipping\.io|pay-?per-?view|bounty|affiliate|rewards\.)/i;
const CAMPAIGN_TEXT_PATTERN =
  /\b(campaign|bounty|cpm|pay\s*per\s*view|content\s*rewards|whop)\b|حملة|مكافأة/i;
const DEBATE_TEXT_PATTERN =
  /\b(debate|podcast|episode|ep\.?\s*\d*|roundtable|interview|discussion|panel|talk)\b|نقاش|حوار|بودكاست|حلقة|مناظرة/i;

export function classifySourceCategory(
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'>
): SourceCategory {
  if (source.category === 'debate' || source.category === 'campaign') {
    return source.category;
  }

  const id = (source.id ?? '').toLowerCase();
  const url = (source.url ?? '').trim();
  const title = (source.title ?? '').trim();
  const directVideo = isDirectVideoUrl(url);

  // Explicit campaign URLs or campaign-prefixed IDs are campaigns even if they reference video rules.
  if (CAMPAIGN_URL_PATTERN.test(url) || id.startsWith('cr') || id.startsWith('campaign')) {
    return 'campaign';
  }

  // Debate/podcast episodes with direct video URLs classify as debates even when licensed via a rewards program.
  if (directVideo || id.startsWith('ep') || DEBATE_TEXT_PATTERN.test(title)) {
    if (CAMPAIGN_TEXT_PATTERN.test(title) && !directVideo) {
      return 'campaign';
    }
    return 'debate';
  }

  // Non-video entries carrying campaign metadata (CPM, submission window, hashtags) are campaigns.
  if (
    CAMPAIGN_TEXT_PATTERN.test(title) ||
    CAMPAIGN_TEXT_PATTERN.test(source.license ?? '') ||
    Boolean(source.campaignRules?.cpmUsd) ||
    Boolean(source.campaignRules?.submissionWindowMin) ||
    Boolean(source.campaignRules && !directVideo)
  ) {
    return 'campaign';
  }

  return 'debate';
}

export function resolveSourceWorkflowAction(
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'>,
  linkedClipCount = 0
): SourceWorkflowDecision {
  const category = classifySourceCategory(source);
  const hasDirectVideo = isDirectVideoUrl(source.url ?? '');
  const hasVideo = hasDirectVideo || linkedClipCount > 0;
  const refParts = partitionReferenceMaterials(source.campaignRules?.referenceMaterials);
  const hasReferenceMedia = refParts.directVideos.length > 0 || refParts.directImages.length > 0;

  if (category === 'campaign' && !hasVideo) {
    if (hasReferenceMedia) {
      return {
        category,
        hasVideo: false,
        hasDirectVideoUrl: false,
        hasReferenceMedia: true,
        recommendedAction: 'generate_video',
        reason: 'Campaign has fetched videos/photos — build video or slideshow from media instead of AI.',
        reasonAr: 'تتوفر فيديوهات أو صور للحملة — ابنِ الفيديو أو السلايدشو منها بدلاً من AI.',
      };
    }
    return {
      category,
      hasVideo: false,
      hasDirectVideoUrl: false,
      hasReferenceMedia: false,
      recommendedAction: 'generate_video',
      reason: 'Campaign without video — generate a 9:16 video with AI.',
      reasonAr: 'حملة بدون فيديو — ولّد فيديو 9:16 بالذكاء الاصطناعي.',
    };
  }

  if (category === 'debate' && hasVideo) {
    return {
      category,
      hasVideo: true,
      hasDirectVideoUrl: hasDirectVideo,
      hasReferenceMedia,
      recommendedAction: 'find_moments',
      reason: 'Debate with video — use available video to find moments.',
      reasonAr: 'نقاش مع فيديو متاح — استخرج أفضل اللحظات منه.',
    };
  }

  if (category === 'campaign' && hasVideo) {
    return {
      category,
      hasVideo: true,
      hasDirectVideoUrl: hasDirectVideo,
      hasReferenceMedia,
      recommendedAction: 'find_moments',
      reason: 'Campaign with video — find moments from available video.',
      reasonAr: 'حملة مع فيديو متاح — استخرج أفضل اللحظات منه.',
    };
  }

  return {
    category,
    hasVideo: false,
    hasDirectVideoUrl: false,
    hasReferenceMedia,
    recommendedAction: 'find_moments',
    reason: hasReferenceMedia
      ? 'Debate has fetched media — open Video/Slideshow studio to build from media instead of AI.'
      : 'Debate — add a video link or transcript to find moments (or generate with AI).',
    reasonAr: hasReferenceMedia
      ? 'تتوفر وسائط لهذا النقاش — ابنِ الفيديو أو السلايدشو منها بدلاً من AI.'
      : 'نقاش — أضف رابط فيديو أو نصاً لاستخراج اللحظات (أو ولّد فيديو AI).',
  };
}

export function sortSourcesByCategory(
  sources: SourceItem[],
  clipCountBySource: Map<string, number> = new Map()
): SourceItem[] {
  return [...sources].sort((a, b) => {
    const da = resolveSourceWorkflowAction(a, clipCountBySource.get(a.id) ?? 0);
    const db = resolveSourceWorkflowAction(b, clipCountBySource.get(b.id) ?? 0);

    // 1. Debates first, Campaigns second
    if (da.category !== db.category) {
      return da.category === 'debate' ? -1 : 1;
    }

    // 2. Permitted before blocked
    if (a.permission !== b.permission) {
      return a.permission ? -1 : 1;
    }

    // 3. Inside Debates: video available first; inside Campaigns: missing video prioritized for generation
    if (da.hasVideo !== db.hasVideo) {
      return da.category === 'debate' ? (da.hasVideo ? -1 : 1) : da.hasVideo ? 1 : -1;
    }

    // 4. Newest first
    return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
  });
}

export interface LinkedTopicFocus {
  category: SourceCategory;
  /** Value suitable for Topic Focus <select> controls (core topic id, 'any', or 'custom:<id>') */
  choice: string;
  /** ThemePreference suitable for AI API payloads ('any' when backed by a custom topic) */
  themePreference: ThemePreference;
  /** Core built-in fallback topic for visual motifs / scoring */
  coreTopic: Exclude<TopicId, 'other'>;
  /** Matching saved CustomTopic linked to this source, if any */
  customTopic: CustomTopic | null;
  linkedLabel: string;
  linkedLabelAr: string;
  linkedTag: string;
  matchType: 'campaign_topic' | 'debate_theme' | 'fallback';
  isAutoLinked: boolean;
}

export function getLinkedCampaignTopicsForSource(
  source: Pick<SourceItem, 'id' | 'title' | 'campaignRules'> | null | undefined,
  campaignTopics: CustomTopic[] = []
): CustomTopic[] {
  if (!source || campaignTopics.length === 0) return [];
  const sourceTitleLower = (source.title ?? '').trim().toLowerCase();
  const campaignTitleLower = (source.campaignRules?.title ?? '').trim().toLowerCase();
  const suggestedTags = new Set(
    (source.campaignRules?.suggestedTopics ?? [])
      .map((s) => (s.tag ?? '').trim().toLowerCase())
      .filter(Boolean)
  );
  const suggestedLabels = new Set(
    (source.campaignRules?.suggestedTopics ?? [])
      .map((s) => (s.label ?? '').trim().toLowerCase())
      .filter(Boolean)
  );

  return campaignTopics.filter((ct) => {
    if (ct.sourceId && ct.sourceId === source.id) return true;
    const ctCampaign = (ct.campaignName ?? '').trim().toLowerCase();
    if (ctCampaign && (ctCampaign === sourceTitleLower || (campaignTitleLower && ctCampaign === campaignTitleLower))) {
      return true;
    }
    if (suggestedTags.has((ct.tag ?? '').trim().toLowerCase())) return true;
    if (suggestedLabels.has((ct.label ?? '').trim().toLowerCase())) return true;
    return false;
  });
}

export function resolveTopicFocusForSource(
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'> | null | undefined,
  campaignTopics: CustomTopic[] = [],
  fallbackTheme: ThemePreference = 'any'
): LinkedTopicFocus {
  const safeFallbackCore: Exclude<TopicId, 'other'> =
    fallbackTheme !== 'any' ? fallbackTheme : 'cosmos';

  if (!source) {
    const meta = TOPIC_META[safeFallbackCore];
    return {
      category: 'debate',
      choice: fallbackTheme,
      themePreference: fallbackTheme,
      coreTopic: safeFallbackCore,
      customTopic: null,
      linkedLabel: fallbackTheme === 'any' ? 'Any topic' : meta.label,
      linkedLabelAr: fallbackTheme === 'any' ? 'أي موضوع' : meta.labelAr,
      linkedTag: fallbackTheme === 'any' ? '' : meta.tag,
      matchType: 'fallback',
      isAutoLinked: false,
    };
  }

  const category = classifySourceCategory(source);
  const textSeed = [
    source.title,
    source.campaignRules?.title,
    source.campaignRules?.rulesSummary,
    ...(source.campaignRules?.requiredHashtags ?? []),
  ]
    .filter(Boolean)
    .join(' ');
  const detectedCore = detectCoreTopicFromText(textSeed);
  const linkedCustomTopics = getLinkedCampaignTopicsForSource(source, campaignTopics);
  const primaryCustom =
    linkedCustomTopics.find((ct) => ct.sourceId === source.id) ??
    linkedCustomTopics[0] ??
    null;

  // 1. Saved campaign/source custom topic takes precedence when explicitly linked to this source
  if (primaryCustom) {
    return {
      category,
      choice: `custom:${primaryCustom.id}`,
      themePreference: 'any',
      coreTopic: detectedCore ?? safeFallbackCore,
      customTopic: primaryCustom,
      linkedLabel: primaryCustom.label,
      linkedLabelAr: primaryCustom.labelAr || primaryCustom.label,
      linkedTag: primaryCustom.tag,
      matchType: 'campaign_topic',
      isAutoLinked: true,
    };
  }

  // 2. Debate or campaign matching a core built-in theme (cosmos, evolution, morality, miracles)
  if (detectedCore) {
    const meta = TOPIC_META[detectedCore];
    return {
      category,
      choice: detectedCore,
      themePreference: detectedCore,
      coreTopic: detectedCore,
      customTopic: null,
      linkedLabel: meta.label,
      linkedLabelAr: meta.labelAr,
      linkedTag: meta.tag,
      matchType: 'debate_theme',
      isAutoLinked: true,
    };
  }

  // 3. Fallback when no source-specific topic exists yet
  const meta = TOPIC_META[safeFallbackCore];
  return {
    category,
    choice: fallbackTheme,
    themePreference: fallbackTheme,
    coreTopic: safeFallbackCore,
    customTopic: null,
    linkedLabel: fallbackTheme === 'any' ? 'Any topic' : meta.label,
    linkedLabelAr: fallbackTheme === 'any' ? 'أي موضوع' : meta.labelAr,
    linkedTag: fallbackTheme === 'any' ? '' : meta.tag,
    matchType: 'fallback',
    isAutoLinked: false,
  };
}

export interface WeeklyThemeLinkResult {
  sourceId: string | null;
  category: SourceCategory;
  theme: ThemePreference;
  coreTopic: Exclude<TopicId, 'other'>;
  customTopic: CustomTopic | null;
  label: string;
  labelAr: string;
  tag: string;
}

export function resolveWeeklyThemeFromSource(
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'> | null | undefined,
  campaignTopics: CustomTopic[] = [],
  fallbackWinnerTheme: ThemePreference = 'cosmos'
): WeeklyThemeLinkResult {
  const safeCore: Exclude<TopicId, 'other'> =
    fallbackWinnerTheme !== 'any' ? fallbackWinnerTheme : 'cosmos';

  if (!source) {
    const meta = TOPIC_META[safeCore];
    return {
      sourceId: null,
      category: 'debate',
      theme: fallbackWinnerTheme,
      coreTopic: safeCore,
      customTopic: null,
      label: meta.label,
      labelAr: meta.labelAr,
      tag: meta.tag,
    };
  }

  const linked = resolveTopicFocusForSource(source, campaignTopics, fallbackWinnerTheme);
  return {
    sourceId: source.id,
    category: linked.category,
    theme: linked.customTopic ? linked.coreTopic : linked.themePreference,
    coreTopic: linked.coreTopic,
    customTopic: linked.customTopic,
    label: linked.linkedLabel,
    labelAr: linked.linkedLabelAr,
    tag: linked.linkedTag,
  };
}

export function findBestSourceForTheme(
  sources: SourceItem[],
  theme: ThemePreference,
  campaignTopics: CustomTopic[] = []
): SourceItem | null {
  const permitted = sources.filter((s) => s.permission);
  if (permitted.length === 0) return null;
  if (theme === 'any') return sortSourcesByCategory(permitted)[0] ?? null;

  const exactMatch = permitted.find((s) => {
    const linked = resolveTopicFocusForSource(s, campaignTopics, 'any');
    return linked.coreTopic === theme && linked.isAutoLinked;
  });
  return exactMatch ?? sortSourcesByCategory(permitted)[0] ?? null;
}


