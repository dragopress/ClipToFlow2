import type { SubmissionStatus } from '../types/clipflow';

export interface WhopBalanceSummary {
  currency: string;
  availableUsd: number;
  pendingUsd: number;
  reserveUsd: number;
  totalTransferredUsd: number;
  totalPaidOutUsd: number;
  source: 'ledger' | 'derived';
  settlementTimeAt?: string;
}

export interface WhopPayoutRecord {
  id: string;
  amountUsd: number;
  feeUsd: number;
  currency: string;
  status: string;
  statusDetail?: string;
  speed?: string;
  payoutMethod?: string;
  estimatedArrival?: string;
  notes?: string;
  metadata: Record<string, string>;
  createdAt?: string;
}

export interface WhopTransferRecord {
  id: string;
  amountUsd: number;
  feeUsd: number;
  currency: string;
  status: string;
  originName?: string;
  originId?: string;
  destinationId?: string;
  failureReason?: string;
  notes?: string;
  metadata: Record<string, string>;
  createdAt?: string;
  succeededAt?: string;
}

export interface WhopClipMatchInput {
  id: string;
  campaignName?: string;
  permalink?: string;
  submissionStatus?: SubmissionStatus;
  payoutAmountUsd?: number;
}

export type WhopMatchMethod = 'metadata_clip_id' | 'permalink' | 'campaign_name';

export interface WhopClipSyncUpdate {
  clipId: string;
  sourceType: 'transfer' | 'payout';
  recordIds: string[];
  matchMethod: WhopMatchMethod;
  submissionStatus: SubmissionStatus;
  payoutAmountUsd: number;
  recordStatus: string;
  currency: string;
}

export interface WhopAccountSummary {
  id?: string;
  name?: string;
  username?: string;
}

export interface WhopSyncResult {
  syncedAt: string;
  sandbox: boolean;
  account: WhopAccountSummary | null;
  balances: WhopBalanceSummary;
  payouts: WhopPayoutRecord[];
  transfers: WhopTransferRecord[];
  clipUpdates: WhopClipSyncUpdate[];
  warnings: string[];
}

export interface WhopWebhookEventSummary {
  id: string;
  eventType: string;
  resourceId?: string;
  status?: string;
  receivedAt: string;
}

export interface WhopStatusResponse {
  configured: boolean;
  sandbox: boolean;
  hasLedgerAccountId: boolean;
  hasWebhookSecret: boolean;
  webhookUrl?: string;
  recentWebhookEventsCount: number;
  lastWebhookAt?: string;
}

const PAID_STATUSES = new Set(['succeeded', 'completed', 'paid', 'settled']);
const PENDING_STATUSES = new Set([
  'in_review',
  'pending',
  'processing',
  'approved',
  'queued',
  'created',
  'initiated',
  'in_transit',
]);
const REJECTED_STATUSES = new Set([
  'failed',
  'canceled',
  'cancelled',
  'rejected',
  'returned',
  'reversed',
]);

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

export function sanitizeWhopMetadata(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 20);
  for (const [key, value] of entries) {
    const cleanKey = key.trim().slice(0, 64);
    if (!cleanKey) continue;
    if (typeof value === 'string') {
      out[cleanKey] = value.trim().slice(0, 240);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out[cleanKey] = String(value);
    }
  }
  return out;
}

export function parseWhopAmount(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? round2(raw) : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[$,\s]/g, '');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? round2(parsed) : null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const rawAmount = obj.amount ?? obj.value ?? obj.net_amount;
    const decimals =
      typeof obj.decimals === 'number' &&
      Number.isFinite(obj.decimals) &&
      obj.decimals >= 0 &&
      obj.decimals <= 8
        ? Math.floor(obj.decimals)
        : 0;
    if (typeof rawAmount === 'number' && Number.isFinite(rawAmount)) {
      if (decimals > 0 && Number.isInteger(rawAmount)) {
        return round2(rawAmount / 10 ** decimals);
      }
      return round2(rawAmount);
    }
    if (typeof rawAmount === 'string') {
      const cleaned = rawAmount.trim().replace(/[$,\s]/g, '');
      if (!cleaned) return null;
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed)) return null;
      if (decimals > 0 && /^-?\d+$/.test(cleaned)) {
        return round2(parsed / 10 ** decimals);
      }
      return round2(parsed);
    }
  }
  return null;
}

export function extractWhopCurrency(raw: unknown, fallback = 'USD'): string {
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim().toUpperCase().slice(0, 8);
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const c = (raw as Record<string, unknown>).currency;
    if (typeof c === 'string' && c.trim()) {
      return c.trim().toUpperCase().slice(0, 8);
    }
  }
  return fallback;
}

export function mapWhopStatusToSubmission(status: string): SubmissionStatus | null {
  const normalized = status.trim().toLowerCase();
  if (PAID_STATUSES.has(normalized)) return 'paid';
  if (PENDING_STATUSES.has(normalized)) return 'approved';
  if (REJECTED_STATUSES.has(normalized)) return 'rejected';
  return null;
}

export function normalizeWhopPayout(raw: unknown): WhopPayoutRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = clampString(obj.id, 120);
  if (!id) return null;

  const amountUsd =
    parseWhopAmount(obj.net_amount) ??
    parseWhopAmount(obj.amount) ??
    0;
  const feeUsd = parseWhopAmount(obj.fee_amount) ?? parseWhopAmount(obj.fee) ?? 0;
  const currency = extractWhopCurrency(
    obj.currency ?? obj.net_amount ?? obj.amount,
    'USD'
  );
  const status = (clampString(obj.status, 40) ?? 'unknown').toLowerCase();

  return {
    id,
    amountUsd: Math.max(0, amountUsd),
    feeUsd: Math.max(0, feeUsd),
    currency,
    status,
    statusDetail: clampString(obj.status_detail, 200),
    speed: clampString(obj.speed, 40),
    payoutMethod: clampString(
      typeof obj.payout_method === 'string'
        ? obj.payout_method
        : (obj.payout_method as Record<string, unknown> | undefined)?.type,
      60
    ),
    estimatedArrival: clampString(obj.estimated_arrival, 64),
    notes: clampString(obj.notes, 300),
    metadata: sanitizeWhopMetadata(obj.metadata),
    createdAt: clampString(obj.created_at, 64),
  };
}

export function normalizeWhopTransfer(raw: unknown): WhopTransferRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = clampString(obj.id, 120);
  if (!id) return null;

  const amountUsd = parseWhopAmount(obj.amount) ?? 0;
  const feeUsd = parseWhopAmount(obj.fee) ?? 0;
  const currency = extractWhopCurrency(obj.amount ?? obj.currency, 'USD');
  const status = (clampString(obj.status, 40) ?? 'unknown').toLowerCase();

  const origin =
    obj.origin && typeof obj.origin === 'object' && !Array.isArray(obj.origin)
      ? (obj.origin as Record<string, unknown>)
      : null;
  const destination =
    obj.destination &&
    typeof obj.destination === 'object' &&
    !Array.isArray(obj.destination)
      ? (obj.destination as Record<string, unknown>)
      : null;

  return {
    id,
    amountUsd: Math.max(0, amountUsd),
    feeUsd: Math.max(0, feeUsd),
    currency,
    status,
    originName: origin ? clampString(origin.name, 120) : undefined,
    originId: origin ? clampString(origin.id, 120) : undefined,
    destinationId: destination ? clampString(destination.id, 120) : undefined,
    failureReason: clampString(obj.failure_reason ?? obj.failure_code, 200),
    notes: clampString(obj.notes, 300),
    metadata: sanitizeWhopMetadata(obj.metadata),
    createdAt: clampString(obj.created_at, 64),
    succeededAt: clampString(obj.succeeded_at, 64),
  };
}

export function normalizeWhopLedgerBalances(raw: unknown): WhopBalanceSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const balances = Array.isArray(obj.balances) ? obj.balances : [];
  if (balances.length === 0) return null;

  const usdEntry =
    balances.find(
      (b) =>
        b &&
        typeof b === 'object' &&
        String((b as Record<string, unknown>).currency ?? '').toUpperCase() === 'USD'
    ) ?? balances[0];

  if (!usdEntry || typeof usdEntry !== 'object') return null;
  const entry = usdEntry as Record<string, unknown>;

  return {
    currency: extractWhopCurrency(entry.currency, 'USD'),
    availableUsd: Math.max(0, parseWhopAmount(entry.balance) ?? 0),
    pendingUsd: Math.max(0, parseWhopAmount(entry.pending_balance) ?? 0),
    reserveUsd: Math.max(0, parseWhopAmount(entry.reserve_balance) ?? 0),
    totalTransferredUsd: 0,
    totalPaidOutUsd: 0,
    source: 'ledger',
    settlementTimeAt: clampString(obj.settlement_time_at, 64),
  };
}

export function summarizeDerivedBalances(
  transfers: WhopTransferRecord[],
  payouts: WhopPayoutRecord[]
): WhopBalanceSummary {
  let totalTransferredUsd = 0;
  let pendingTransfersUsd = 0;
  let totalPaidOutUsd = 0;
  let pendingPayoutsUsd = 0;

  for (const t of transfers) {
    if (t.currency !== 'USD') continue;
    const mapped = mapWhopStatusToSubmission(t.status);
    if (mapped === 'paid') totalTransferredUsd += t.amountUsd;
    else if (mapped === 'approved') pendingTransfersUsd += t.amountUsd;
  }

  for (const p of payouts) {
    if (p.currency !== 'USD') continue;
    const mapped = mapWhopStatusToSubmission(p.status);
    if (mapped === 'paid') totalPaidOutUsd += p.amountUsd;
    else if (mapped === 'approved') pendingPayoutsUsd += p.amountUsd;
  }

  const roundedTransferred = round2(totalTransferredUsd);
  const roundedPaidOut = round2(totalPaidOutUsd);
  const availableUsd = Math.max(0, round2(roundedTransferred - roundedPaidOut));
  const pendingUsd = round2(pendingTransfersUsd + pendingPayoutsUsd);

  return {
    currency: 'USD',
    availableUsd,
    pendingUsd,
    reserveUsd: 0,
    totalTransferredUsd: roundedTransferred,
    totalPaidOutUsd: roundedPaidOut,
    source: 'derived',
  };
}

export function normalizePermalinkForMatch(url: string | undefined): string {
  if (!url) return '';
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('?')[0]
    .split('#')[0]
    .replace(/\/+$/, '');
}

function normalizeText(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function statusRank(status: SubmissionStatus): number {
  if (status === 'paid') return 3;
  if (status === 'approved') return 2;
  if (status === 'rejected') return 1;
  return 0;
}

interface CandidateMatch {
  clipId: string;
  matchMethod: WhopMatchMethod;
  submissionStatus: SubmissionStatus;
  amountUsd: number;
  currency: string;
  recordId: string;
  recordStatus: string;
}

function findMatchingClip(
  clips: WhopClipMatchInput[],
  metadata: Record<string, string>,
  notes?: string,
  originName?: string
): { clip: WhopClipMatchInput; method: WhopMatchMethod } | null {
  const metaClipId =
    metadata.clipId || metadata.clip_id || metadata.clipflow_id || '';
  if (metaClipId) {
    const exact = clips.find((c) => c.id === metaClipId);
    if (exact) return { clip: exact, method: 'metadata_clip_id' };
  }

  const haystackRaw = [
    notes ?? '',
    originName ?? '',
    ...Object.values(metadata),
  ]
    .join(' ')
    .toLowerCase();
  const normalizedHaystack = haystackRaw.replace(/https?:\/\/(www\.)?/g, '');

  for (const clip of clips) {
    const normPermalink = normalizePermalinkForMatch(clip.permalink);
    if (normPermalink.length >= 12 && normalizedHaystack.includes(normPermalink)) {
      return { clip, method: 'permalink' };
    }
  }

  const campaignHaystack = normalizeText(
    [
      notes ?? '',
      originName ?? '',
      metadata.campaign ?? '',
      metadata.campaignName ?? '',
      metadata.campaign_name ?? '',
    ].join(' ')
  );

  if (campaignHaystack) {
    let bestClip: WhopClipMatchInput | null = null;
    let bestLen = 0;
    for (const clip of clips) {
      const name = normalizeText(clip.campaignName);
      if (name.length >= 4 && campaignHaystack.includes(name) && name.length > bestLen) {
        bestClip = clip;
        bestLen = name.length;
      }
    }
    if (bestClip) return { clip: bestClip, method: 'campaign_name' };
  }

  return null;
}

function aggregateMatchesByClip(
  matches: CandidateMatch[],
  sourceType: 'transfer' | 'payout'
): Map<string, WhopClipSyncUpdate> {
  const grouped = new Map<string, WhopClipSyncUpdate>();
  for (const match of matches) {
    const existing = grouped.get(match.clipId);
    if (!existing) {
      grouped.set(match.clipId, {
        clipId: match.clipId,
        sourceType,
        recordIds: [match.recordId],
        matchMethod: match.matchMethod,
        submissionStatus: match.submissionStatus,
        payoutAmountUsd: match.submissionStatus === 'rejected' ? 0 : round2(match.amountUsd),
        recordStatus: match.recordStatus,
        currency: match.currency,
      });
      continue;
    }

    existing.recordIds.push(match.recordId);
    if (match.matchMethod === 'metadata_clip_id') {
      existing.matchMethod = 'metadata_clip_id';
    } else if (
      match.matchMethod === 'permalink' &&
      existing.matchMethod === 'campaign_name'
    ) {
      existing.matchMethod = 'permalink';
    }

    if (statusRank(match.submissionStatus) > statusRank(existing.submissionStatus)) {
      existing.submissionStatus = match.submissionStatus;
      existing.recordStatus = match.recordStatus;
      existing.payoutAmountUsd =
        match.submissionStatus === 'rejected' ? 0 : round2(match.amountUsd);
    } else if (
      match.submissionStatus === existing.submissionStatus &&
      match.submissionStatus !== 'rejected'
    ) {
      existing.payoutAmountUsd = round2(existing.payoutAmountUsd + match.amountUsd);
    }
  }
  return grouped;
}

export function reconcileWhopClips(
  clips: WhopClipMatchInput[],
  transfers: WhopTransferRecord[],
  payouts: WhopPayoutRecord[]
): WhopClipSyncUpdate[] {
  if (clips.length === 0) return [];

  const transferMatches: CandidateMatch[] = [];
  for (const t of transfers) {
    const mapped = mapWhopStatusToSubmission(t.status);
    if (!mapped) continue;
    const hit = findMatchingClip(clips, t.metadata, t.notes, t.originName);
    if (!hit) continue;
    transferMatches.push({
      clipId: hit.clip.id,
      matchMethod: hit.method,
      submissionStatus: mapped,
      amountUsd: t.amountUsd,
      currency: t.currency,
      recordId: t.id,
      recordStatus: t.status,
    });
  }

  const payoutMatches: CandidateMatch[] = [];
  for (const p of payouts) {
    const mapped = mapWhopStatusToSubmission(p.status);
    if (!mapped) continue;
    const hit = findMatchingClip(clips, p.metadata, p.notes);
    if (!hit) continue;
    payoutMatches.push({
      clipId: hit.clip.id,
      matchMethod: hit.method,
      submissionStatus: mapped,
      amountUsd: p.amountUsd,
      currency: p.currency,
      recordId: p.id,
      recordStatus: p.status,
    });
  }

  const byClip = aggregateMatchesByClip(transferMatches, 'transfer');
  const payoutByClip = aggregateMatchesByClip(payoutMatches, 'payout');

  // Prefer transfers when both match the same clip to avoid double-counting.
  for (const [clipId, update] of payoutByClip.entries()) {
    if (!byClip.has(clipId)) {
      byClip.set(clipId, update);
    }
  }

  return Array.from(byClip.values());
}

export function sanitizeClipMatchInputs(raw: unknown): WhopClipMatchInput[] {
  if (!Array.isArray(raw)) return [];
  const out: WhopClipMatchInput[] = [];
  for (const item of raw.slice(0, 200)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = clampString(obj.id, 120);
    if (!id) continue;
    const subStatus = clampString(obj.submissionStatus, 32);
    const validSub: SubmissionStatus | undefined =
      subStatus === 'not_submitted' ||
      subStatus === 'submitted' ||
      subStatus === 'approved' ||
      subStatus === 'paid' ||
      subStatus === 'rejected'
        ? subStatus
        : undefined;
    out.push({
      id,
      campaignName: clampString(obj.campaignName, 160),
      permalink: clampString(obj.permalink, 400),
      submissionStatus: validSub,
      payoutAmountUsd:
        typeof obj.payoutAmountUsd === 'number' &&
        Number.isFinite(obj.payoutAmountUsd) &&
        obj.payoutAmountUsd >= 0
          ? round2(obj.payoutAmountUsd)
          : undefined,
    });
  }
  return out;
}

export function isWhopWebhookTimestampFresh(
  rawTimestamp: string | undefined,
  nowMs = Date.now(),
  maxSkewSec = 300
): boolean {
  if (!rawTimestamp || !rawTimestamp.trim()) return false;
  const trimmed = rawTimestamp.trim();
  if (!/^\d{9,13}$/.test(trimmed)) return false;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return false;
  const tsMs = trimmed.length >= 13 ? parsed : parsed * 1000;
  return Math.abs(nowMs - tsMs) <= maxSkewSec * 1000;
}
