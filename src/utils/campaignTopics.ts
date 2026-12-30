import { DEFAULT_CTA, TOPIC_META } from '../data/defaults';
import type {
  CampaignInspection,
  CampaignReferenceMaterial,
  CampaignRuleCheck,
  CustomTopic,
  PlannedTopicItem,
  SourceItem,
  TopicId,
} from '../types/clipflow';
import {
  extractReferenceMaterialsFromText,
  mergeReferenceMaterials,
} from './referenceMaterials';

const GENERIC_HASHTAGS = new Set([
  'fyp',
  'foryou',
  'foryoupage',
  'viral',
  'reels',
  'reel',
  'instagram',
  'shorts',
  'tiktok',
  'explore',
  'trending',
  'ad',
  'sponsored',
  'clip',
  'clips',
  'clipping',
  'podcast',
  'podcasts',
  'debate',
  'debates',
  'contentrewards',
  'whop',
  'video',
  'videos',
  'respectfuldialogue',
  'perspective',
  'question',
]);

const BUILT_IN_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'about',
  'into',
  'over',
  'your',
  'that',
  'this',
  'what',
  'when',
  'how',
  'why',
  'episode',
  'ep',
  'part',
  'season',
  'series',
  'official',
  'campaign',
  'rewards',
  'content',
  'repost',
  'permitted',
  'clip',
  'clips',
  'clipping',
  'podcast',
  'roundtable',
  'show',
  'live',
  'rules',
  'whop',
  'usd',
  'cpm',
  'min',
  'minute',
  'minutes',
  'submit',
  'must',
  'include',
  'only',
  'vertical',
  'required',
  'follow',
  'link',
  'post',
  'reels',
  'reel',
  'instagram',
  'youtube',
  'tiktok',
  'imported',
  'offline',
  'license',
  'proof',
  'unverified',
  'review',
  'debate',
]);

const SHORT_SIGNAL_WORDS = new Set([
  'ai',
  'ml',
  'vr',
  'ar',
  'ev',
  'ux',
  'ui',
  'fx',
  'pr',
  'hr',
  'it',
  'uk',
  'us',
  'eu',
]);

const BUILT_IN_KEYS = new Set<string>(Object.keys(TOPIC_META));

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function slugifyTopicId(raw: string): string {
  const ascii = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/^topic_/, '')
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return ascii || 'campaign_topic';
}

function humanizeToken(raw: string): string {
  const cleaned = raw
    .replace(/^#/, '')
    .replace(/^topic_/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  // Title-case Latin tokens while preserving Arabic text as-is
  if (/^[\x00-\x7F]+$/.test(cleaned)) {
    return cleaned
      .split(' ')
      .filter(Boolean)
      .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join(' ');
  }
  return cleaned;
}

function buildTopicTag(labelOrRaw: string): string {
  const slug = slugifyTopicId(labelOrRaw);
  return `#topic_${slug}`;
}

export function normalizeCustomTopic(
  raw: { label: string; labelAr?: string; tag?: string },
  meta?: { sourceId?: string; campaignName?: string; requiredHashtags?: string[] }
): CustomTopic | null {
  const cleanLabel = raw.label.replace(/\s+/g, ' ').trim().slice(0, 48);
  if (!cleanLabel || cleanLabel.length < 3) return null;
  const slug = slugifyTopicId(raw.tag || cleanLabel);
  if (!slug || slug.length < 2) return null;
  const tag = raw.tag?.trim().startsWith('#')
    ? raw.tag.trim().toLowerCase().replace(/[^a-z0-9_\u0600-\u06FF#]/g, '')
    : buildTopicTag(slug);

  return {
    id: `ct_${slug}`,
    label: cleanLabel,
    labelAr: raw.labelAr?.trim().slice(0, 48) || cleanLabel,
    tag: tag || `#topic_${slug}`,
    sourceId: meta?.sourceId,
    campaignName: meta?.campaignName,
    requiredHashtags: meta?.requiredHashtags,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Safely returns display metadata for a built-in TopicId or a dynamic campaign topic.
 */
export function getTopicDisplayMeta(
  topicId: TopicId,
  customTopics: CustomTopic[] = [],
  overrideLabel?: string | null,
  overrideTag?: string | null
): { label: string; labelAr: string; tag: string } {
  if (overrideLabel?.trim()) {
    return {
      label: overrideLabel.trim(),
      labelAr: overrideLabel.trim(),
      tag: overrideTag?.trim() || buildTopicTag(overrideLabel),
    };
  }
  const foundCustom = customTopics.find((t) => t.id === topicId || t.tag === overrideTag);
  if (foundCustom) {
    return { label: foundCustom.label, labelAr: foundCustom.labelAr, tag: foundCustom.tag };
  }
  const builtIn = TOPIC_META[topicId in TOPIC_META ? topicId : 'other'];
  return builtIn;
}

/**
 * Automatically derives 1–4 fresh, campaign-specific topics from any imported
 * campaign or manually added source (AI suggestedTopics -> requiredHashtags -> title -> rulesSummary).
 * Deduplicates against built-in themes and already-saved campaignTopics.
 */
export function deriveCampaignTopicsFromSource(
  source: SourceItem,
  existingTopics: CustomTopic[] = []
): CustomTopic[] {
  const existingIds = new Set(existingTopics.map((t) => t.id.toLowerCase()));
  const existingTags = new Set(existingTopics.map((t) => t.tag.toLowerCase()));
  const existingLabels = new Set(existingTopics.map((t) => t.label.toLowerCase()));
  const builtInTags = new Set(Object.values(TOPIC_META).map((m) => m.tag.toLowerCase()));

  const candidates: CustomTopic[] = [];
  const meta = {
    sourceId: source.id,
    campaignName: source.campaignRules?.title || source.title,
    requiredHashtags: source.campaignRules?.requiredHashtags ?? [],
  };

  const tryAdd = (raw: { label: string; labelAr?: string; tag?: string }) => {
    if (candidates.length >= 4) return;
    const normalized = normalizeCustomTopic(raw, meta);
    if (!normalized) return;
    const plainSlug = slugifyTopicId(normalized.label);
    if (BUILT_IN_KEYS.has(plainSlug)) return;
    if (builtInTags.has(normalized.tag.toLowerCase())) return;
    if (
      existingIds.has(normalized.id.toLowerCase()) ||
      existingTags.has(normalized.tag.toLowerCase()) ||
      existingLabels.has(normalized.label.toLowerCase())
    ) {
      return;
    }
    if (candidates.some((c) => c.id === normalized.id || c.tag === normalized.tag)) return;
    candidates.push(normalized);
  };

  // 1. AI-extracted suggestedTopics (highest quality)
  const suggested = source.campaignRules?.suggestedTopics ?? [];
  for (const s of suggested) {
    if (typeof s?.label === 'string') {
      tryAdd({ label: s.label, labelAr: s.labelAr, tag: s.tag });
    }
  }

  // 2. Meaningful required hashtags from the campaign rules
  const hashtags = source.campaignRules?.requiredHashtags ?? [];
  for (const tag of hashtags) {
    const bare = tag.replace(/^#/, '').toLowerCase();
    if (!bare || GENERIC_HASHTAGS.has(bare) || bare.startsWith('topic_')) continue;
    const label = humanizeToken(tag);
    if (label.length >= 3) {
      tryAdd({ label, labelAr: label, tag: buildTopicTag(label) });
    }
  }

  // 3. Clean topic angle derived from campaign title segments (split on —, -, |, :)
  const titleParts = source.title
    .split(/[—–\-|:•]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of titleParts) {
    const words = part
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => {
        const lower = w.toLowerCase();
        return (w.length >= 3 || SHORT_SIGNAL_WORDS.has(lower)) && !BUILT_IN_STOP_WORDS.has(lower);
      });
    if (words.length >= 1 && words.length <= 4) {
      const phrase = humanizeToken(words.slice(0, 3).join(' '));
      tryAdd({ label: phrase, labelAr: phrase, tag: buildTopicTag(phrase) });
    }
  }

  // 4. Fallback: extract meaningful phrase from rulesSummary if still empty
  if (candidates.length === 0 && source.campaignRules?.rulesSummary) {
    const words = source.campaignRules.rulesSummary
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !BUILT_IN_STOP_WORDS.has(w.toLowerCase()));
    if (words.length >= 2) {
      const phrase = humanizeToken(words.slice(0, 2).join(' '));
      tryAdd({ label: phrase, labelAr: phrase, tag: buildTopicTag(phrase) });
    }
  }

  return candidates;
}

/**
 * Merges incoming campaign topics without duplicates.
 */
export function mergeCampaignTopics(
  existing: CustomTopic[],
  incoming: CustomTopic[]
): { nextTopics: CustomTopic[]; addedTopics: CustomTopic[] } {
  const seenIds = new Set(existing.map((t) => t.id.toLowerCase()));
  const seenTags = new Set(existing.map((t) => t.tag.toLowerCase()));
  const added: CustomTopic[] = [];

  for (const item of incoming) {
    const idKey = item.id.toLowerCase();
    const tagKey = item.tag.toLowerCase();
    if (seenIds.has(idKey) || seenTags.has(tagKey)) continue;
    seenIds.add(idKey);
    seenTags.add(tagKey);
    added.push(item);
  }

  return {
    nextTopics: added.length > 0 ? [...added, ...existing].slice(0, 40) : existing,
    addedTopics: added,
  };
}

/**
 * Generates fresh, strictly neutral, question-first weekly Reel topic ideas
 * grounded directly in the selected campaign's title, rules, required hashtags,
 * and auto-added topics (works 100% offline when Gemini quota hits 429).
 */
export function buildOfflineCampaignTopicIdeas(params: {
  source: SourceItem;
  campaignTopics: CustomTopic[];
  count: number;
  language: 'en' | 'ar' | 'both';
  publishTimes: string[];
}): PlannedTopicItem[] {
  const { source, campaignTopics, count, language, publishTimes } = params;
  const safeCount = Math.min(14, Math.max(1, Math.round(count || 5)));
  const slots = publishTimes.length > 0 ? publishTimes : ['12:00', '18:00', '21:00'];

  const derivedForSource = deriveCampaignTopicsFromSource(source, []);
  const linked = campaignTopics.filter(
    (t) => t.sourceId === source.id || t.campaignName === (source.campaignRules?.title || source.title)
  );
  const topicPool = linked.length > 0 ? linked : derivedForSource;
  const primaryTitle = source.campaignRules?.title || source.title;
  const requiredTags = (source.campaignRules?.requiredHashtags ?? []).slice(0, 3);

  const enTemplates = [
    (lbl: string) => `What is the biggest question around ${lbl}?`,
    (lbl: string) => `How do experts see ${lbl} differently today?`,
    (lbl: string) => `Is ${lbl} changing faster than people expect?`,
    (lbl: string) => `Where do two sides disagree most on ${lbl}?`,
    (lbl: string) => `Should everyone rethink how we approach ${lbl}?`,
    (lbl: string) => `What matters most when discussing ${lbl}?`,
    (lbl: string) => `Can both views on ${lbl} be true at once?`,
  ];

  const arTemplates = [
    (lbl: string) => `شنو هو أكبر سؤال حول ${lbl}؟`,
    (lbl: string) => `كيفاش كيشوفو الخبراء موضوع ${lbl}؟`,
    (lbl: string) => `واش ${lbl} كيتبدل أسرع من المتوقع؟`,
    (lbl: string) => `فين كيختلفو الآراء فموضوع ${lbl}؟`,
    (lbl: string) => `واش خاصنا نعاودو التفكير فـ ${lbl}؟`,
  ];

  return Array.from({ length: safeCount }, (_, idx) => {
    const topicObj =
      topicPool[idx % Math.max(1, topicPool.length)] ??
      normalizeCustomTopic({ label: primaryTitle.slice(0, 28) })!;
    const useAr = language === 'ar' || (language === 'both' && idx % 3 === 2);
    const shortLabel = topicObj.label.slice(0, 30);
    const rawHook = useAr
      ? arTemplates[idx % arTemplates.length](topicObj.labelAr.slice(0, 30))
      : enTemplates[idx % enTemplates.length](shortLabel);
    const hook = rawHook.slice(0, 80);

    const captionBase = useAr
      ? `وجهتي نظر مختلفتين حول ${topicObj.labelAr}. ${DEFAULT_CTA}`
      : `Two balanced perspectives on ${topicObj.label}. ${DEFAULT_CTA}`;
    const tags = Array.from(
      new Set([topicObj.tag, ...requiredTags, '#debate'])
    ).slice(0, 6);
    const caption =
      requiredTags.length > 0 && !requiredTags.every((t) => captionBase.includes(t))
        ? `${captionBase} ${requiredTags.join(' ')}`
        : captionBase;

    return {
      id: `camp-topic-${Date.now()}-${idx}`,
      dayLabel: WEEK_DAYS[idx % WEEK_DAYS.length],
      scheduleSlot: slots[idx % slots.length],
      topic: 'cosmos',
      topicLabel: topicObj.label,
      topicTag: topicObj.tag,
      campaignName: primaryTitle,
      campaignSourceId: source.id,
      angle: `${primaryTitle} — ${topicObj.label}`.slice(0, 100),
      hook,
      caption: caption.slice(0, 320),
      sideA: useAr
        ? `الرأي الأول كيركز على الجانب العملي والأدلة فـ ${topicObj.labelAr}.`
        : `One perspective highlights practical evidence and outcomes around ${topicObj.label}.`,
      sideB: useAr
        ? `الرأي الثاني كيشدد على القيم والتجربة الإنسانية فـ ${topicObj.labelAr}.`
        : `Another view emphasizes long-term tradeoffs and values around ${topicObj.label}.`,
      hashtags: tags,
    };
  });
}

function deriveTitleFromCampaignUrlOrRules(url: string, rulesText: string): string {
  const lines = rulesText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const titleLine = lines.find((l) => /^(?:campaign|title|show|podcast)\s*[:\-–]/i.test(l));
  if (titleLine) {
    const cleaned = titleLine.replace(/^(?:campaign|title|show|podcast)\s*[:\-–]\s*/i, '').trim();
    if (cleaned.length >= 3) return cleaned.slice(0, 72);
  }
  if (lines[0] && lines[0].length >= 4 && lines[0].length <= 64 && !/^\$|https?:/i.test(lines[0])) {
    return lines[0].replace(/^#+\s*/, '').trim();
  }

  try {
    const parsed = new URL(url);
    const segments = parsed.pathname
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && !/^(campaigns|campaign|c|v|watch|episodes?|p|en|ar)$/i.test(s));
    if (segments.length > 0) {
      const candidate = segments[segments.length - 1];
      const humanized = humanizeToken(decodeURIComponent(candidate).replace(/\.[a-z0-9]{2,4}$/i, ''));
      if (humanized.length >= 3) return humanized.slice(0, 72);
    }

    const queryTitle =
      parsed.searchParams.get('title') ||
      parsed.searchParams.get('slug') ||
      parsed.searchParams.get('v') ||
      parsed.searchParams.get('id');
    if (queryTitle) {
      const cleanParam = decodeURIComponent(queryTitle).trim();
      const looksReadableSlug = /[-_\s]/.test(cleanParam) && /[a-z\u0600-\u06FF]{3,}/i.test(cleanParam);
      if (looksReadableSlug) {
        const humanized = humanizeToken(cleanParam);
        if (humanized.length >= 3) return humanized.slice(0, 72);
      }
      if (/youtube\.com|youtu\.be/i.test(parsed.hostname)) {
        return `YouTube Video (${cleanParam.slice(0, 14)})`;
      }
    }

    const hostFallback = humanizeToken(
      parsed.hostname.replace(/^www\./, '').replace(/\.[a-z0-9]{2,4}$/i, '')
    );
    if (hostFallback.length >= 3) return hostFallback.slice(0, 72);
  } catch {
    // ignore malformed URL
  }
  return 'Campaign source';
}

/**
 * Offline deterministic parser for Content Rewards / Whop / podcast campaign links
 * and pasted rules. Used automatically when /api/inspect-campaign hits quota (429/503)
 * or is temporarily unavailable so users still get CPM, window, hashtags, conservative
 * permission status, and auto-added campaign topics.
 */
export function buildOfflineCampaignInspection(
  url: string,
  rulesText = ''
): CampaignInspection {
  const cleanUrl = url.trim();
  const cleanRules = rulesText.trim();
  const lower = cleanRules.toLowerCase();

  const title = deriveTitleFromCampaignUrlOrRules(cleanUrl, cleanRules);

  // Extract payout CPM
  let cpmUsd: number | undefined;
  const cpmMatch =
    cleanRules.match(/\$\s*(\d+(?:\.\d{1,2})?)\s*(?:\/\s*1k|cpm|per\s*1k|per\s*thousand)/i) ??
    cleanRules.match(/\bcpm\s*[:=\-–]?\s*\$?\s*(\d+(?:\.\d{1,2})?)/i);
  if (cpmMatch) {
    const val = Number(cpmMatch[1]);
    if (Number.isFinite(val) && val > 0 && val < 500) cpmUsd = val;
  }

  // Extract submission window in minutes
  let submissionWindowMin: number | undefined;
  const windowMatch =
    cleanRules.match(/(?:submit|post|upload)[^.\n]{0,30}?(\d{1,3})\s*(?:-?\s*)?(?:min|mins|minute|minutes|m)\b/i) ??
    cleanRules.match(/within\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i) ??
    cleanRules.match(/(\d{1,3})\s*-\s*min(?:ute)?\s+(?:submission|window|rule)/i);
  if (windowMatch) {
    const val = Number(windowMatch[1]);
    if (Number.isFinite(val) && val > 0 && val <= 1440) submissionWindowMin = val;
  }

  // Extract hashtags
  const rawTags = cleanRules.match(/#[a-z0-9_\u0600-\u06FF]{2,}/gi) ?? [];
  const requiredHashtags: string[] = [];
  const seenTag = new Set<string>();
  for (const t of rawTags) {
    const key = t.toLowerCase();
    if (!seenTag.has(key)) {
      seenTag.add(key);
      requiredHashtags.push(t);
    }
    if (requiredHashtags.length >= 8) break;
  }

  // Extract banned / avoid rules
  const bannedContentRules = cleanRules
    .split(/\r?\n|[.;]/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length >= 6 &&
        s.length <= 110 &&
        /(?:^|\b)(?:no\s+|do\s+not|don't|banned|avoid|prohibited|forbidden|ممنوع)/i.test(s)
    )
    .slice(0, 5);

  // Conservative permission detection
  const hasExplicitDenial =
    /(?:no\s+repost|do\s+not\s+repost|not\s+permitted|all\s+rights\s+reserved|unauthorized|copyright\s+strike|ممنوع\s+إعادة\s+النشر)/i.test(
      cleanRules
    );
  const hasExplicitPermission =
    /(?:repost(?:ing|s)?\s+(?:is\s+)?(?:permitted|allowed|ok)|clip(?:ping|s)?\s+(?:is\s+)?(?:permitted|allowed|welcome)|permission\s+(?:granted|verified|included)|creative\s+commons|cc[\s-]?by|authorized\s+clippers|مسموح\s+بإعادة\s+النشر)/i.test(
      cleanRules
    ) || Boolean(cpmUsd && /content\s*rewards|whop/i.test(cleanUrl + ' ' + cleanRules));

  const permission = Boolean(cleanRules.length >= 12 && hasExplicitPermission && !hasExplicitDenial);
  const urlAccessible = cleanRules.length >= 25;

  const isContentRewards = /contentrewards|whop/i.test(cleanUrl);
  const license = hasExplicitDenial
    ? 'BLOCKED — Reposting disallowed in pasted rules'
    : permission
      ? isContentRewards
        ? 'Content Rewards — Repost permitted (offline parse)'
        : 'Permitted campaign — Repost allowed (offline parse)'
      : 'Verify license & repost permission before use';

  const checkedAt = new Date().toISOString();
  const checks: CampaignRuleCheck[] = [
    {
      label: 'Repost permission',
      status: hasExplicitDenial ? 'fail' : permission ? 'pass' : 'warn',
      detail: hasExplicitDenial
        ? 'Pasted rules restrict reposting. Keep blocked.'
        : permission
          ? 'Found explicit reposting/clipping permission language.'
          : 'No clear repost permission found yet — paste full rules or verify manually.',
    },
    {
      label: 'Payout & window',
      status: cpmUsd || submissionWindowMin ? 'pass' : 'warn',
      detail:
        cpmUsd || submissionWindowMin
          ? [
              cpmUsd ? `$${cpmUsd.toFixed(2)} CPM` : null,
              submissionWindowMin ? `submit within ${submissionWindowMin}m` : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : 'No CPM or submission window detected in pasted text.',
    },
    {
      label: 'Required hashtags',
      status: requiredHashtags.length > 0 ? 'pass' : 'warn',
      detail:
        requiredHashtags.length > 0
          ? requiredHashtags.join(' ')
          : 'No #hashtags detected in pasted rules.',
    },
    {
      label: 'Offline mode',
      status: 'warn',
      detail: lower.length > 0
        ? 'Parsed locally while AI quota is unavailable. Review fields before saving.'
        : 'AI quota unavailable and no rules text pasted — extracted title & topics from URL.',
    },
  ];

  const rulesSummary =
    cleanRules.length > 0
      ? cleanRules.replace(/\s+/g, ' ').slice(0, 220)
      : 'Imported offline from URL. Paste campaign rules text to verify CPM, hashtags, and repost permission.';

  const previewSource: SourceItem = {
    id: 'offline-preview',
    title,
    url: cleanUrl,
    license,
    permission,
    status: permission ? 'new' : 'review',
    createdAt: checkedAt,
    campaignRules: {
      title,
      url: cleanUrl,
      license,
      permission,
      cpmUsd,
      submissionWindowMin,
      requiredHashtags,
      bannedContentRules,
      rulesSummary,
      urlAccessible,
      checkedAt,
      checks,
    },
  };
  const suggestedTopics = deriveCampaignTopicsFromSource(previewSource, []).map((t) => ({
    label: t.label,
    labelAr: t.labelAr,
    tag: t.tag,
  }));

  const referenceMaterials = extractReferenceMaterialsFromText(cleanRules, cleanUrl);
  if (referenceMaterials.length > 0) {
    const docs = referenceMaterials.filter((r) => r.kind === 'doc').length;
    const videos = referenceMaterials.filter((r) => r.kind === 'video').length;
    const images = referenceMaterials.filter((r) => r.kind === 'image').length;
    const summaryParts = [
      docs > 0 ? `${docs} doc${docs === 1 ? '' : 's'}` : null,
      videos > 0 ? `${videos} video${videos === 1 ? '' : 's'}` : null,
      images > 0 ? `${images} image${images === 1 ? '' : 's'}` : null,
    ].filter(Boolean);
    checks.push({
      label: 'Reference materials',
      status: 'pass',
      detail: `Found ${summaryParts.join(', ')} in pasted rules.`,
    });
  }

  return {
    title,
    url: cleanUrl,
    license,
    permission,
    cpmUsd,
    submissionWindowMin,
    requiredHashtags,
    bannedContentRules,
    rulesSummary,
    urlAccessible,
    checkedAt,
    checks,
    suggestedTopics,
    ...(referenceMaterials.length > 0 ? { referenceMaterials } : {}),
  };
}

export interface AutoSourceLinkResult {
  kind: 'video' | 'campaign';
  title: string;
  url: string;
  license: string;
  licenseFound: boolean;
  permission: boolean;
  status: 'new' | 'review';
  topicLabel: string;
  topicTag: string;
  rulesSummary: string;
  campaignRules: CampaignInspection;
}

/**
 * Classifies a pasted URL as either a video or campaign, auto-derives title,
 * topic, status, and conservatively checks for repost license/permission proof.
 */
export function buildAutoSourceFromLink(
  url: string,
  rulesText = '',
  overrides?: {
    title?: string;
    author?: string;
    license?: string;
    permission?: boolean;
    licenseFound?: boolean;
    rulesSummary?: string;
    referenceMaterials?: CampaignReferenceMaterial[];
  }
): AutoSourceLinkResult {
  const cleanUrl = url.trim();
  const isVideo =
    /(?:youtube\.com|youtu\.be|vimeo\.com|spotify\.com\/episode|podcasts\.apple\.com|tiktok\.com|instagram\.com\/(?:reel|p))/i.test(
      cleanUrl
    );
  const kind: 'video' | 'campaign' = isVideo ? 'video' : 'campaign';

  const baseInspection = buildOfflineCampaignInspection(cleanUrl, rulesText);
  const cleanTitle = overrides?.title?.trim() || baseInspection.title;
  const urlIndicatesCC = /(?:creativecommons\.org|\bcc[\s_-]?by\b|creative[\s_-]?commons)/i.test(
    `${cleanUrl} ${cleanTitle} ${rulesText}`
  );
  const urlIndicatesPermittedCampaign =
    baseInspection.permission || Boolean(overrides?.permission && overrides?.license?.trim());

  const licenseFound =
    typeof overrides?.licenseFound === 'boolean'
      ? overrides.licenseFound
      : urlIndicatesCC || urlIndicatesPermittedCampaign;

  const permission =
    typeof overrides?.permission === 'boolean'
      ? overrides.permission && licenseFound
      : licenseFound;

  const license = overrides?.license?.trim()
    ? overrides.license.trim()
    : permission
      ? urlIndicatesCC
        ? 'Creative Commons (CC-BY) — Repost permitted'
        : baseInspection.license
      : '';

  const status: 'new' | 'review' = permission ? 'new' : 'review';
  const rulesSummary =
    overrides?.rulesSummary?.trim() ||
    (isVideo
      ? overrides?.author
        ? `Video from ${overrides.author}.${licenseFound ? ' Repost permission detected.' : ' License proof not found — provide proof or skip.'}`
        : `Video link imported.${licenseFound ? ' Repost permission detected.' : ' License proof not found — provide proof or skip.'}`
      : baseInspection.rulesSummary);

  const enrichedPreview: SourceItem = {
    id: 'auto-link-preview',
    title: cleanTitle,
    url: cleanUrl,
    license: license || 'License proof not found',
    permission,
    status,
    createdAt: baseInspection.checkedAt,
    campaignRules: {
      ...baseInspection,
      title: cleanTitle,
      license: license || 'License proof not found',
      permission,
      rulesSummary: rulesText.trim() ? rulesSummary : '',
      suggestedTopics: undefined,
    },
  };

  const derivedTopics = deriveCampaignTopicsFromSource(enrichedPreview, []);
  const primaryTopic = derivedTopics[0] ?? {
    label: cleanTitle.slice(0, 28) || 'General Debate',
    labelAr: cleanTitle.slice(0, 28) || 'نقاش عام',
    tag: '#topic_debate',
  };

  const referenceMaterials = mergeReferenceMaterials(
    baseInspection.referenceMaterials,
    overrides?.referenceMaterials
  );

  const campaignRules: CampaignInspection = {
    ...baseInspection,
    title: cleanTitle,
    url: cleanUrl,
    license: license || 'License proof not found',
    permission,
    rulesSummary,
    ...(referenceMaterials.length > 0 ? { referenceMaterials } : {}),
    suggestedTopics:
      derivedTopics.length > 0
        ? derivedTopics.slice(0, 4).map((t) => ({
            label: t.label,
            labelAr: t.labelAr,
            tag: t.tag,
          }))
        : [
            {
              label: primaryTopic.label,
              labelAr: primaryTopic.labelAr,
              tag: primaryTopic.tag,
            },
          ],
  };

  return {
    kind,
    title: cleanTitle,
    url: cleanUrl,
    license,
    licenseFound,
    permission,
    status,
    topicLabel: primaryTopic.label,
    topicTag: primaryTopic.tag,
    rulesSummary,
    campaignRules,
  };
}


