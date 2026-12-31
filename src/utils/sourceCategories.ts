import { TOPIC_META } from '../data/defaults';
import type {
  CampaignKind,
  CustomTopic,
  SourceItem,
  ThemePreference,
  TopicId,
} from '../types/clipflow';
import { detectCoreTopicFromText } from './offlineFallback';
import { partitionReferenceMaterials } from './referenceMaterials';
import { isDirectVideoUrl } from './videoLinks';

export type SourceCategory = 'debate' | 'campaign';
export type StudioWorkflow = 'debate' | 'campaign_clipping' | 'campaign_ugc';

export interface SourceWorkflowDecision {
  category: SourceCategory;
  campaignKind?: CampaignKind;
  studioWorkflow: StudioWorkflow;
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
const UGC_CAMPAIGN_PATTERN =
  /\b(ugc|user[- ]generated|record yourself|film yourself|talking head|unboxing|selfie|on[- ]?camera|creator video|original video|product review|face ?cam|pov|testimonial|skit|voiceover review)\b|محتوى أصلي|محتوى المستخدمين|تصوير نفسك|مراجعة منتج|تحدث للكاميرا|أنبوكسينج|شهادة عميل/i;

export function classifySourceCategory(
  source: Pick<
    SourceItem,
    'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category' | 'campaignKind'
  >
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
    source.campaignKind === 'clipping' ||
    source.campaignKind === 'ugc' ||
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

export function classifyCampaignKind(
  source: Pick<
    SourceItem,
    'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category' | 'campaignKind'
  >
): CampaignKind {
  if (source.campaignKind === 'ugc' || source.campaignKind === 'clipping') {
    return source.campaignKind;
  }
  if (
    source.campaignRules?.campaignKind === 'ugc' ||
    source.campaignRules?.campaignKind === 'clipping'
  ) {
    return source.campaignRules.campaignKind;
  }
  const haystack = [
    source.title,
    source.url,
    source.license,
    source.campaignRules?.title,
    source.campaignRules?.rulesSummary,
    ...(source.campaignRules?.checks ?? []).map((c) => `${c.label} ${c.detail}`),
    ...(source.campaignRules?.bannedContentRules ?? []),
  ]
    .filter(Boolean)
    .join(' ');

  if (UGC_CAMPAIGN_PATTERN.test(haystack)) {
    return 'ugc';
  }
  return 'clipping';
}

export function resolveStudioWorkflow(
  source:
    | Pick<
        SourceItem,
        'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category' | 'campaignKind'
      >
    | null
    | undefined,
  overrideCampaignKind?: CampaignKind | null
): StudioWorkflow {
  if (!source) return 'debate';
  const category = classifySourceCategory(source);
  if (category === 'debate') return 'debate';
  const kind = overrideCampaignKind ?? classifyCampaignKind(source);
  return kind === 'ugc' ? 'campaign_ugc' : 'campaign_clipping';
}

export function resolveClipWorkflow(
  clip: {
    sourceId: string;
    sourceTitle?: string;
    campaignName?: string;
    hook?: string;
    caption?: string;
    cpmUsd?: number;
  },
  sources: Array<
    Pick<
      SourceItem,
      'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category' | 'campaignKind'
    >
  > = []
): StudioWorkflow {
  const linked = sources.find((s) => s.id === clip.sourceId);
  if (linked) {
    return resolveStudioWorkflow(linked);
  }
  const srcId = (clip.sourceId ?? '').toLowerCase();
  const hasCampaignSignals =
    Boolean(clip.campaignName?.trim()) ||
    Boolean(clip.cpmUsd) ||
    srcId.startsWith('cr') ||
    srcId.startsWith('campaign');
  if (!hasCampaignSignals) return 'debate';
  const text = `${clip.campaignName ?? ''} ${clip.sourceTitle ?? ''} ${clip.hook ?? ''} ${clip.caption ?? ''}`;
  return UGC_CAMPAIGN_PATTERN.test(text) ? 'campaign_ugc' : 'campaign_clipping';
}

export function findBlockingComplianceBadges<
  T extends { id: string; label: string; tone: 'emerald' | 'amber' | 'red' },
>(badges: T[] | undefined | null): T[] {
  if (!Array.isArray(badges)) return [];
  return badges.filter((b) => b.tone === 'red' || b.id === 'needs_review');
}

export function resolveSourceWorkflowAction(
  source: Pick<
    SourceItem,
    'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category' | 'campaignKind'
  >,
  linkedClipCount = 0
): SourceWorkflowDecision {
  const category = classifySourceCategory(source);
  const campaignKind = category === 'campaign' ? classifyCampaignKind(source) : undefined;
  const studioWorkflow: StudioWorkflow =
    category === 'debate'
      ? 'debate'
      : campaignKind === 'ugc'
        ? 'campaign_ugc'
        : 'campaign_clipping';
  const hasDirectVideo = isDirectVideoUrl(source.url ?? '');
  const hasVideo = hasDirectVideo || linkedClipCount > 0;
  const refParts = partitionReferenceMaterials(source.campaignRules?.referenceMaterials);
  const hasReferenceMedia = refParts.directVideos.length > 0 || refParts.directImages.length > 0;

  if (category === 'campaign' && campaignKind === 'ugc') {
    return {
      category,
      campaignKind: 'ugc',
      studioWorkflow,
      hasVideo,
      hasDirectVideoUrl: hasDirectVideo,
      hasReferenceMedia,
      recommendedAction: hasVideo ? 'find_moments' : 'generate_video',
      reason: hasVideo
        ? 'UGC campaign with uploaded video — trim, caption, and check brief rules.'
        : 'UGC campaign — follow the creative brief & talking points to produce an original creator video.',
      reasonAr: hasVideo
        ? 'حملة UGC مع فيديو مرفوع — قصّر الفيديو وأضف الترجمة وتحقق من قواعد الحملة.'
        : 'حملة UGC — اتبع الملخص الإبداعي ونقاط الحديث لإنتاج فيديو أصلي للمبدع.',
    };
  }

  if (category === 'campaign' && !hasVideo) {
    if (hasReferenceMedia) {
      return {
        category,
        campaignKind: 'clipping',
        studioWorkflow,
        hasVideo: false,
        hasDirectVideoUrl: false,
        hasReferenceMedia: true,
        recommendedAction: 'generate_video',
        reason: 'Clipping campaign has fetched videos/photos — build clip from media instead of AI.',
        reasonAr: 'حملة قصّ تحتوي على وسائط مرجعية — ابنِ المقطع من الوسائط بدلاً من AI.',
      };
    }
    return {
      category,
      campaignKind: 'clipping',
      studioWorkflow,
      hasVideo: false,
      hasDirectVideoUrl: false,
      hasReferenceMedia: false,
      recommendedAction: 'generate_video',
      reason: 'Clipping campaign without video yet — prepare clip brief & required hashtags.',
      reasonAr: 'حملة قصّ بدون فيديو بعد — جهّز ملخص القصّ والهاشتاجات المطلوبة.',
    };
  }

  if (category === 'debate' && hasVideo) {
    return {
      category,
      studioWorkflow: 'debate',
      hasVideo: true,
      hasDirectVideoUrl: hasDirectVideo,
      hasReferenceMedia,
      recommendedAction: 'find_moments',
      reason: 'Debate with video — use available video to find balanced moments.',
      reasonAr: 'نقاش مع فيديو متاح — استخرج أفضل اللحظات المتوازنة منه.',
    };
  }

  if (category === 'campaign' && hasVideo) {
    return {
      category,
      campaignKind: 'clipping',
      studioWorkflow,
      hasVideo: true,
      hasDirectVideoUrl: hasDirectVideo,
      hasReferenceMedia,
      recommendedAction: 'find_moments',
      reason: 'Clipping campaign with video — extract high-retention moments matching campaign rules.',
      reasonAr: 'حملة قصّ مع فيديو متاح — استخرج اللحظات الأكثر تفاعلاً وفق قواعد الحملة.',
    };
  }

  return {
    category,
    studioWorkflow: 'debate',
    hasVideo: false,
    hasDirectVideoUrl: false,
    hasReferenceMedia,
    recommendedAction: 'find_moments',
    reason: hasReferenceMedia
      ? 'Debate has reference media — open Studio to build a 4-scene balanced debate reel.'
      : 'Debate — add a video link or excerpt to draft 4 balanced debate scenes.',
    reasonAr: hasReferenceMedia
      ? 'تتوفر وسائط لهذا النقاش — افتح الاستوديو لبناء 4 مشاهد نقاش متوازنة.'
      : 'نقاش — أضف رابط فيديو أو مقتطفاً لصياغة 4 مشاهد نقاش متوازنة.',
  };
}

export function buildSeparatedWorkflowBrief(params: {
  workflow: StudioWorkflow;
  source?: Pick<
    SourceItem,
    'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category' | 'campaignKind'
  > | null;
  customTopic?: Pick<CustomTopic, 'label' | 'labelAr' | 'tag'> | null;
  language: 'both' | 'en' | 'ar';
  debateFallbackBrief?: string;
}): string {
  const { workflow, source, customTopic, language, debateFallbackBrief } = params;
  const isAr = language === 'ar';
  const title = source?.title?.trim() ?? '';

  if (workflow === 'debate') {
    if (customTopic) {
      return isAr
        ? `نقاش متوازن حول موضوع ${customTopic.labelAr}${title ? ` من "${title}"` : ''}. اعرض وجهة نظر أولى مبنية على الأدلة، ثم وجهة نظر ثانية تناقش الأثر والقيم، واختم بسؤال مفتوح للجمهور.`
        : `Balanced debate segment on ${customTopic.label}${title ? ` from "${title}"` : ''}. Present one evidence-based perspective, followed by a respectful counterpoint on tradeoffs and values, ending with an open question for viewers.`;
    }
    if (debateFallbackBrief?.trim()) {
      return debateFallbackBrief.trim();
    }
    return isAr
      ? `مقتطف نقاش متوازن${title ? ` من "${title}"` : ''}. اعرض السؤال الرئيسي، ثم وجهتي نظر باحترام وهدوء، واختم بسؤال مفتوح للجمهور.`
      : `Balanced debate excerpt${title ? ` from "${title}"` : ''}. Present the core question, share two respectful perspectives clearly, and end with an open question for viewers.`;
  }

  const rules = source?.campaignRules;
  const summary = rules?.rulesSummary?.trim() ?? '';
  const hasRealSummary = summary.length > 0 && !/^imported offline from url/i.test(summary);
  const hashtags = (rules?.requiredHashtags ?? []).filter(Boolean).slice(0, 5);
  const banned = (rules?.bannedContentRules ?? []).filter(Boolean).slice(0, 3);
  const refTitles = (rules?.referenceMaterials ?? [])
    .slice(0, 3)
    .map((r) => r.title.trim())
    .filter(Boolean);
  const topicLabel = customTopic ? (isAr ? customTopic.labelAr : customTopic.label) : '';

  if (workflow === 'campaign_ugc') {
    const parts: string[] = [];
    if (isAr) {
      parts.push(`ملخص إبداعي لحملة UGC${title ? `: "${title}"` : ''}`);
      if (topicLabel) parts.push(`الزاوية/الموضوع: ${topicLabel}`);
      if (hasRealSummary) parts.push(summary.slice(0, 260));
      parts.push('الهيكل المقترح: خطّاف مباشر للكاميرا (أول 3 ثوانٍ) ← تجربة أو رأي شخصي واضح ← دعوة بسيطة للتفاعل.');
      if (hashtags.length > 0) parts.push(`الهاشتاجات المطلوبة: ${hashtags.join(' ')}`);
      if (banned.length > 0) parts.push(`تجنّب: ${banned.join(' | ')}`);
    } else {
      parts.push(`UGC creative brief${title ? `: "${title}"` : ''}`);
      if (topicLabel) parts.push(`Angle / Topic: ${topicLabel}`);
      if (hasRealSummary) parts.push(summary.slice(0, 260));
      parts.push('Structure: Direct-to-camera hook (first 3s) -> personal insight or product walkthrough -> clear call to action.');
      if (hashtags.length > 0) parts.push(`Required hashtags: ${hashtags.join(' ')}`);
      if (banned.length > 0) parts.push(`Avoid: ${banned.join(' | ')}`);
    }
    return parts.join('\n');
  }

  // workflow === 'campaign_clipping'
  const parts: string[] = [];
  if (isAr) {
    parts.push(`ملخص حملة قصّ (Clipping)${title ? `: "${title}"` : ''}`);
    if (topicLabel) parts.push(`تركيز المقطع: ${topicLabel}`);
    if (hasRealSummary) parts.push(summary.slice(0, 260));
    if (rules?.cpmUsd) parts.push(`العائد: $${rules.cpmUsd.toFixed(2)} CPM`);
    if (rules?.submissionWindowMin) parts.push(`مهلة التقديم: ${rules.submissionWindowMin} دقيقة`);
    if (hashtags.length > 0) parts.push(`الهاشتاجات المطلوبة: ${hashtags.join(' ')}`);
    if (banned.length > 0) parts.push(`المحتوى الممنوع: ${banned.join(' | ')}`);
    if (refTitles.length > 0) parts.push(`مواد مرجعية: ${refTitles.join('، ')}`);
  } else {
    parts.push(`Clipping campaign brief${title ? `: "${title}"` : ''}`);
    if (topicLabel) parts.push(`Clip focus: ${topicLabel}`);
    if (hasRealSummary) parts.push(summary.slice(0, 260));
    if (rules?.cpmUsd) parts.push(`Payout: $${rules.cpmUsd.toFixed(2)} CPM`);
    if (rules?.submissionWindowMin) parts.push(`Submit within: ${rules.submissionWindowMin}m`);
    if (hashtags.length > 0) parts.push(`Required hashtags: ${hashtags.join(' ')}`);
    if (banned.length > 0) parts.push(`Do not include: ${banned.join(' | ')}`);
    if (refTitles.length > 0) parts.push(`Reference footage: ${refTitles.join(', ')}`);
  }
  return parts.join('\n');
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


