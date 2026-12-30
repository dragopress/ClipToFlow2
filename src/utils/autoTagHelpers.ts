import type {
  ClipAutoTagResult,
  ClipComplianceBadge,
  ClipPlatformCategoryTag,
  ComplianceBadgeId,
  PlatformCategory,
} from '../types/clipflow';

export const ALLOWED_PLATFORM_CATEGORIES = new Set<PlatformCategory>([
  'youtube_shorts',
  'instagram_reels',
  'tiktok',
  'linkedin',
  'x_video',
]);

export const PLATFORM_CATEGORY_LABELS: Record<PlatformCategory, { en: string; ar: string }> = {
  youtube_shorts: { en: 'YT Shorts', ar: 'يوتيوب شورتس' },
  instagram_reels: { en: 'IG Reels', ar: 'ريلز' },
  tiktok: { en: 'TikTok', ar: 'تيك توك' },
  linkedin: { en: 'LinkedIn', ar: 'لينكدإن' },
  x_video: { en: 'X Video', ar: 'فيديو X' },
};

export const COMPLIANCE_BADGE_META: Record<
  ComplianceBadgeId,
  { en: string; ar: string; tone: 'emerald' | 'amber' | 'red' }
> = {
  brand_safe: { en: 'Brand Safe', ar: 'آمن للعلامة', tone: 'emerald' },
  neutral_balanced: { en: 'Neutral & Balanced', ar: 'محايد ومتوازن', tone: 'emerald' },
  age_appropriate: { en: 'All Ages', ar: 'مناسب للجميع', tone: 'emerald' },
  disclosure_required: { en: 'Disclosure Req.', ar: 'يتطلب إفصاحاً', tone: 'amber' },
  copyright_check: { en: 'Copyright Check', ar: 'تحقق حقوق', tone: 'amber' },
  sensitive_topic: { en: 'Sensitive Topic', ar: 'موضوع حساس', tone: 'amber' },
  needs_review: { en: 'Needs Review', ar: 'يحتاج مراجعة', tone: 'red' },
};

export const MAX_AUTO_TAG_TRANSCRIPT_CHARS = 16_000;

export function normalizeCampaignTag(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .slice(0, 40);
  if (cleaned.length < 2) return null;
  return `#${cleaned}`;
}

export function validateAutoTagInput(raw: {
  transcript?: unknown;
  hook?: unknown;
  caption?: unknown;
  campaignName?: unknown;
  rulesSummary?: unknown;
  requiredHashtags?: unknown;
  bannedWords?: unknown;
}): {
  ok: boolean;
  error?: string;
  transcript: string;
  hook: string;
  caption: string;
  campaignName: string;
  rulesSummary: string;
  requiredHashtags: string[];
  bannedWords: string[];
} {
  const transcript = String(raw.transcript ?? '').trim().slice(0, MAX_AUTO_TAG_TRANSCRIPT_CHARS);
  const hook = String(raw.hook ?? '').trim().slice(0, 300);
  const caption = String(raw.caption ?? '').trim().slice(0, 2000);
  const campaignName = String(raw.campaignName ?? '').trim().slice(0, 200);
  const rulesSummary = String(raw.rulesSummary ?? '').trim().slice(0, 2000);

  const requiredHashtags = Array.isArray(raw.requiredHashtags)
    ? raw.requiredHashtags
        .map((t) => normalizeCampaignTag(String(t ?? '')))
        .filter((t): t is string => Boolean(t))
        .slice(0, 12)
    : [];

  const bannedWords = Array.isArray(raw.bannedWords)
    ? raw.bannedWords
        .map((w) => String(w ?? '').trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 30)
    : [];

  if (transcript.length < 8 && hook.length < 4 && caption.length < 8) {
    return {
      ok: false,
      error: 'Provide a transcript, hook, or caption to run LLM auto-tagging.',
      transcript,
      hook,
      caption,
      campaignName,
      rulesSummary,
      requiredHashtags,
      bannedWords,
    };
  }

  return {
    ok: true,
    transcript,
    hook,
    caption,
    campaignName,
    rulesSummary,
    requiredHashtags,
    bannedWords,
  };
}

/**
 * Strictly sanitizes and normalizes raw LLM JSON into a safe ClipAutoTagResult.
 */
export function sanitizeAutoTagResponse(
  raw: Record<string, unknown> | null | undefined,
  opts: {
    requiredHashtags?: string[];
    model?: string;
    analyzedAt?: string;
  } = {}
): ClipAutoTagResult {
  const src = raw && typeof raw === 'object' ? raw : {};

  // 1. Campaign tags (preserve required campaign hashtags first, dedupe case-insensitively)
  const tagMap = new Map<string, string>();
  for (const reqTag of opts.requiredHashtags ?? []) {
    const normalized = normalizeCampaignTag(reqTag);
    if (normalized) tagMap.set(normalized.toLowerCase(), normalized);
  }
  const rawTags = Array.isArray(src.campaignTags) ? src.campaignTags : [];
  for (const candidate of rawTags) {
    const normalized = normalizeCampaignTag(String(candidate ?? ''));
    if (normalized && !tagMap.has(normalized.toLowerCase())) {
      tagMap.set(normalized.toLowerCase(), normalized);
    }
    if (tagMap.size >= 8) break;
  }
  const campaignTags = Array.from(tagMap.values()).slice(0, 8);

  // 2. Target platform categories (allowlisted platforms only, clamped 0..100 fit score)
  const seenPlatforms = new Set<PlatformCategory>();
  const platformCategories: ClipPlatformCategoryTag[] = [];
  const rawPlatforms = Array.isArray(src.platformCategories) ? src.platformCategories : [];
  for (const entry of rawPlatforms) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { platform?: unknown; category?: unknown; fitScore?: unknown };
    const platform = String(item.platform ?? '').trim().toLowerCase() as PlatformCategory;
    if (!ALLOWED_PLATFORM_CATEGORIES.has(platform) || seenPlatforms.has(platform)) continue;
    const category = String(item.category ?? '').trim().slice(0, 48);
    if (!category) continue;
    const rawScore = Number(item.fitScore ?? 75);
    const fitScore = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(100, Math.round(rawScore)))
      : 75;
    seenPlatforms.add(platform);
    platformCategories.push({ platform, category, fitScore });
    if (platformCategories.length >= 5) break;
  }
  platformCategories.sort((a, b) => b.fitScore - a.fitScore);

  // 3. Compliance badges (allowlisted IDs only, authoritative tone mapping)
  const seenBadges = new Set<ComplianceBadgeId>();
  const complianceBadges: ClipComplianceBadge[] = [];
  const rawBadges = Array.isArray(src.complianceBadges) ? src.complianceBadges : [];
  for (const entry of rawBadges) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { id?: unknown; reason?: unknown };
    const id = String(item.id ?? '').trim().toLowerCase() as ComplianceBadgeId;
    const meta = COMPLIANCE_BADGE_META[id];
    if (!meta || seenBadges.has(id)) continue;
    const reason = String(item.reason ?? '').trim().slice(0, 180) || meta.en;
    seenBadges.add(id);
    complianceBadges.push({
      id,
      label: meta.en,
      tone: meta.tone,
      reason,
    });
    if (complianceBadges.length >= 6) break;
  }

  const summary = String(src.summary ?? '').trim().slice(0, 260);
  return {
    campaignTags,
    platformCategories,
    complianceBadges,
    summary,
    analyzedAt: opts.analyzedAt ?? new Date().toISOString(),
    model: opts.model ?? 'gemini-helium',
  };
}

/**
 * Merges auto-generated campaign tags into a clip's existing hashtags without duplicates.
 */
export function mergeAutoTagsIntoHashtags(
  existing: string[],
  suggested: string[],
  maxTotal = 12
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...existing, ...suggested]) {
    const normalized = normalizeCampaignTag(raw);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
    if (out.length >= maxTotal) break;
  }
  return out;
}
