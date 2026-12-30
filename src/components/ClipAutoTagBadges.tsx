import { AlertTriangle, CheckCircle2, ShieldAlert, Tag, Tv } from 'lucide-react';
import type { ClipAutoTagResult } from '../types/clipflow';
import { COMPLIANCE_BADGE_META, PLATFORM_CATEGORY_LABELS } from '../utils/autoTagHelpers';

interface ClipAutoTagBadgesProps {
  autoTags: ClipAutoTagResult;
  isAr?: boolean;
  compact?: boolean;
}

export function ClipAutoTagBadges({
  autoTags,
  isAr = false,
  compact = false,
}: ClipAutoTagBadgesProps) {
  const hasAny =
    autoTags.campaignTags.length > 0 ||
    autoTags.platformCategories.length > 0 ||
    autoTags.complianceBadges.length > 0;
  if (!hasAny) return null;

  const badgeToneClass = (tone: 'emerald' | 'amber' | 'red') =>
    tone === 'emerald'
      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300'
      : tone === 'red'
        ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 text-red-800 dark:text-red-300'
        : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300';

  const BadgeIcon = (tone: 'emerald' | 'amber' | 'red') =>
    tone === 'emerald' ? CheckCircle2 : tone === 'red' ? ShieldAlert : AlertTriangle;

  const shownBadges = compact ? autoTags.complianceBadges.slice(0, 2) : autoTags.complianceBadges;
  const shownPlatforms = compact
    ? autoTags.platformCategories.slice(0, 2)
    : autoTags.platformCategories;
  const shownTags = compact ? autoTags.campaignTags.slice(0, 4) : autoTags.campaignTags;

  return (
    <div
      className={
        compact
          ? 'flex flex-wrap items-center gap-1 pt-0.5'
          : 'rounded-lg border border-neutral-200 dark:border-neutral-700/80 bg-white/80 dark:bg-[#14161A] px-3 py-2 space-y-1.5 text-xs'
      }
    >
      {!compact && autoTags.summary && (
        <div className="text-[11px] text-neutral-600 dark:text-neutral-300 leading-snug">
          {autoTags.summary}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        {shownBadges.map((badge) => {
          const Icon = BadgeIcon(badge.tone);
          const meta = COMPLIANCE_BADGE_META[badge.id];
          const label = isAr && meta ? meta.ar : badge.label || meta?.en || badge.id;
          return (
            <span
              key={badge.id}
              title={badge.reason}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeToneClass(badge.tone)}`}
            >
              <Icon className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </span>
          );
        })}

        {shownPlatforms.map((cat) => {
          const label = PLATFORM_CATEGORY_LABELS[cat.platform];
          const platformText = isAr ? label.ar : label.en;
          return (
            <span
              key={`${cat.platform}-${cat.category}`}
              title={`${platformText}: ${cat.category} (${cat.fitScore}% fit)`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-sky-200 dark:border-sky-900/60 bg-sky-50 dark:bg-sky-950/35 text-sky-800 dark:text-sky-300 text-[10px] font-medium"
            >
              <Tv className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              <span>{platformText}</span>
              <span className="opacity-80">· {cat.category}</span>
              {!compact && (
                <span dir="ltr" className="font-mono opacity-80">
                  {cat.fitScore}%
                </span>
              )}
            </span>
          );
        })}

        {shownTags.map((tag) => (
          <span
            key={tag}
            dir="ltr"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800/80 text-neutral-700 dark:text-neutral-300 text-[10px] font-mono"
          >
            <Tag className="w-2.5 h-2.5 opacity-60 shrink-0" aria-hidden="true" />
            <span>{tag}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
