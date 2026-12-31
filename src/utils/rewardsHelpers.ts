import type { SubmissionStatus } from '../types/clipflow';
import {
  normalizePermalinkForMatch,
  parseWhopAmount,
  type WhopClipMatchInput,
} from './whopHelpers';

export interface CrSubmissionRecord {
  id: string;
  campaignId?: string;
  campaignName?: string;
  url?: string;
  platform?: string;
  status: string;
  earningsUsd: number;
  views?: number;
  createdAt?: string;
  feedback?: string;
}

export interface CrEarningsSummary {
  totalEarnedUsd: number;
  pendingUsd: number;
  paidOutUsd: number;
  availableUsd: number;
  currency: string;
  submissionsCount: number;
}

export interface CrClipSyncUpdate {
  clipId: string;
  submissionId: string;
  campaignId?: string;
  submissionStatus: SubmissionStatus;
  payoutAmountUsd: number;
  matchMethod: 'permalink' | 'campaign_id' | 'campaign_name';
}

export interface CrSyncResult {
  syncedAt: string;
  signedIn: boolean;
  submissions: CrSubmissionRecord[];
  earnings: CrEarningsSummary | null;
  clipUpdates: CrClipSyncUpdate[];
  warnings: string[];
}

export interface CrStatusResponse {
  signedIn: boolean;
  me: {
    id?: string;
    name?: string;
    username?: string;
    email?: string;
  } | null;
  clientId: string | null;
  scopes: string | null;
}

function clampString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function extractCampaignIdFromUrl(input: string | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const m1 = trimmed.match(/cmp_[A-Za-z0-9]+/);
  if (m1) return m1[0];
  const m2 = trimmed.match(/campaigns?\/([A-Za-z0-9_-]{4,80})/i);
  if (m2) return m2[1];
  if (/^[A-Za-z0-9_-]{6,80}$/.test(trimmed)) return trimmed;
  return null;
}

export function mapCrStatusToSubmission(status: string): SubmissionStatus | null {
  const s = status.trim().toLowerCase();
  if (s === 'paid' || s === 'settled' || s === 'completed') return 'paid';
  if (s === 'approved' || s === 'accepted' || s === 'verified' || s === 'live') {
    return 'approved';
  }
  if (
    s === 'submitted' ||
    s === 'pending' ||
    s === 'in_review' ||
    s === 'under_review' ||
    s === 'reviewing'
  ) {
    return 'submitted';
  }
  if (s === 'rejected' || s === 'denied' || s === 'declined' || s === 'flagged') {
    return 'rejected';
  }
  return null;
}

export function isValidPublicSubmissionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function normalizeCrSubmission(raw: unknown): CrSubmissionRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = clampString(obj.id ?? obj.submission_id, 120);
  if (!id) return null;

  // Content Rewards reports integer cents in `*_cents` or `{ value: cents }` (matching rate.value / 100)
  let resolvedEarnings = 0;
  if (typeof obj.earnings_cents === 'number' && Number.isFinite(obj.earnings_cents)) {
    resolvedEarnings = Math.max(0, round2(obj.earnings_cents / 100));
  } else if (
    obj.payout &&
    typeof obj.payout === 'object' &&
    !Array.isArray(obj.payout) &&
    typeof (obj.payout as Record<string, unknown>).value === 'number' &&
    Number.isFinite((obj.payout as Record<string, unknown>).value)
  ) {
    resolvedEarnings = Math.max(
      0,
      round2(((obj.payout as Record<string, unknown>).value as number) / 100)
    );
  } else {
    resolvedEarnings = Math.max(
      0,
      parseWhopAmount(
        obj.earnings ??
          obj.payout ??
          obj.payout_amount ??
          obj.reward ??
          obj.amount ??
          0
      ) ?? 0
    );
  }

  const campaignObj =
    obj.campaign && typeof obj.campaign === 'object' && !Array.isArray(obj.campaign)
      ? (obj.campaign as Record<string, unknown>)
      : null;

  const viewsRaw = Number(obj.views ?? obj.view_count);
  const views = Number.isFinite(viewsRaw) && viewsRaw >= 0 ? Math.floor(viewsRaw) : undefined;

  return {
    id,
    campaignId: clampString(obj.campaign_id ?? obj.campaignId ?? campaignObj?.id, 120),
    campaignName: clampString(obj.campaign_name ?? obj.campaignName ?? campaignObj?.name, 160),
    url: clampString(obj.url ?? obj.post_url ?? obj.video_url ?? obj.permalink, 400),
    platform: clampString(obj.platform, 40),
    status: (clampString(obj.status, 40) ?? 'submitted').toLowerCase(),
    earningsUsd: resolvedEarnings,
    views,
    createdAt: clampString(obj.created_at ?? obj.submitted_at, 64),
    feedback: clampString(obj.feedback ?? obj.rejection_reason ?? obj.reason, 240),
  };
}

export function normalizeCrEarnings(
  raw: unknown,
  submissionsCount = 0
): CrEarningsSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const readAmount = (key: string, centsKey?: string): number => {
    const val = parseWhopAmount(obj[key]);
    if (val !== null) return Math.max(0, val);
    if (centsKey && typeof obj[centsKey] === 'number' && Number.isFinite(obj[centsKey])) {
      return Math.max(0, round2((obj[centsKey] as number) / 100));
    }
    return 0;
  };

  return {
    totalEarnedUsd: readAmount('total_earned', 'total_earned_cents') || readAmount('total', 'total_cents'),
    pendingUsd: readAmount('pending', 'pending_cents') || readAmount('pending_earnings', 'pending_earnings_cents'),
    paidOutUsd: readAmount('paid_out', 'paid_out_cents') || readAmount('paid', 'paid_cents'),
    availableUsd: readAmount('available', 'available_cents') || readAmount('balance', 'balance_cents'),
    currency: (clampString(obj.currency, 8) ?? 'USD').toUpperCase(),
    submissionsCount,
  };
}

export function deriveCrEarningsFromSubmissions(
  submissions: CrSubmissionRecord[]
): CrEarningsSummary {
  let totalEarnedUsd = 0;
  let pendingUsd = 0;
  let paidOutUsd = 0;
  for (const s of submissions) {
    const mapped = mapCrStatusToSubmission(s.status);
    if (mapped === 'paid') {
      paidOutUsd += s.earningsUsd;
      totalEarnedUsd += s.earningsUsd;
    } else if (mapped === 'approved' || mapped === 'submitted') {
      pendingUsd += s.earningsUsd;
      totalEarnedUsd += s.earningsUsd;
    }
  }
  return {
    totalEarnedUsd: round2(totalEarnedUsd),
    pendingUsd: round2(pendingUsd),
    paidOutUsd: round2(paidOutUsd),
    availableUsd: 0,
    currency: 'USD',
    submissionsCount: submissions.length,
  };
}

function statusPriority(status: SubmissionStatus): number {
  if (status === 'paid') return 4;
  if (status === 'approved') return 3;
  if (status === 'submitted') return 2;
  if (status === 'rejected') return 1;
  return 0;
}

export function reconcileCrSubmissionsWithClips(
  clips: WhopClipMatchInput[],
  submissions: CrSubmissionRecord[]
): CrClipSyncUpdate[] {
  if (clips.length === 0 || submissions.length === 0) return [];

  const updates = new Map<string, CrClipSyncUpdate>();

  for (const sub of submissions) {
    const mapped = mapCrStatusToSubmission(sub.status);
    if (!mapped) continue;

    const subPermalink = normalizePermalinkForMatch(sub.url);
    const subCampName = (sub.campaignName ?? '').trim().toLowerCase();

    let hitClip: WhopClipMatchInput | null = null;
    let matchMethod: CrClipSyncUpdate['matchMethod'] = 'permalink';

    if (subPermalink.length >= 12) {
      const byUrl = clips.find(
        (c) => normalizePermalinkForMatch(c.permalink) === subPermalink
      );
      if (byUrl) {
        hitClip = byUrl;
        matchMethod = 'permalink';
      }
    }

    if (!hitClip && subCampName.length >= 4) {
      const byName = clips.find((c) => {
        const name = (c.campaignName ?? '').trim().toLowerCase();
        return name.length >= 4 && (name === subCampName || subCampName.includes(name) || name.includes(subCampName));
      });
      if (byName) {
        hitClip = byName;
        matchMethod = 'campaign_name';
      }
    }

    if (!hitClip) continue;

    const existing = updates.get(hitClip.id);
    if (
      !existing ||
      statusPriority(mapped) > statusPriority(existing.submissionStatus) ||
      (statusPriority(mapped) === statusPriority(existing.submissionStatus) &&
        sub.earningsUsd > existing.payoutAmountUsd)
    ) {
      updates.set(hitClip.id, {
        clipId: hitClip.id,
        submissionId: sub.id,
        campaignId: sub.campaignId,
        submissionStatus: mapped,
        payoutAmountUsd: round2(sub.earningsUsd),
        matchMethod,
      });
    }
  }

  return Array.from(updates.values());
}

export function pickMcpToolName(
  availableTools: string[],
  preferred: string[],
  pattern: RegExp
): string | null {
  const lowerMap = new Map(availableTools.map((t) => [t.toLowerCase(), t]));
  for (const name of preferred) {
    const exact = lowerMap.get(name.toLowerCase());
    if (exact) return exact;
  }
  return availableTools.find((t) => pattern.test(t)) ?? null;
}
