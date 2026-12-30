import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isWhopWebhookTimestampFresh,
  mapWhopStatusToSubmission,
  normalizePermalinkForMatch,
  normalizeWhopLedgerBalances,
  normalizeWhopPayout,
  normalizeWhopTransfer,
  parseWhopAmount,
  reconcileWhopClips,
  sanitizeClipMatchInputs,
  summarizeDerivedBalances,
  type WhopPayoutRecord,
  type WhopTransferRecord,
} from './whopHelpers.ts';

test('parseWhopAmount handles numbers, decimal strings, and minor-unit objects', () => {
  assert.equal(parseWhopAmount(42.567), 42.57);
  assert.equal(parseWhopAmount('$1,250.40'), 1250.4);
  assert.equal(parseWhopAmount({ amount: '1250', decimals: 2 }), 12.5);
  assert.equal(parseWhopAmount({ amount: '12.50', decimals: 2 }), 12.5);
  assert.equal(parseWhopAmount({ amount: 3000, decimals: 2 }), 30);
  assert.equal(parseWhopAmount(''), null);
  assert.equal(parseWhopAmount(null), null);
});

test('mapWhopStatusToSubmission maps Whop payout/transfer statuses accurately', () => {
  assert.equal(mapWhopStatusToSubmission('succeeded'), 'paid');
  assert.equal(mapWhopStatusToSubmission('completed'), 'paid');
  assert.equal(mapWhopStatusToSubmission('in_review'), 'approved');
  assert.equal(mapWhopStatusToSubmission('pending'), 'approved');
  assert.equal(mapWhopStatusToSubmission('failed'), 'rejected');
  assert.equal(mapWhopStatusToSubmission('canceled'), 'rejected');
  assert.equal(mapWhopStatusToSubmission('unknown_state'), null);
});

test('normalizeWhopTransfer and normalizeWhopPayout sanitize fields safely', () => {
  const transfer = normalizeWhopTransfer({
    id: 'ctt_abc123',
    amount: { amount: '4550', currency: 'usd', decimals: 2 },
    fee: { amount: '50', currency: 'usd', decimals: 2 },
    status: 'succeeded',
    origin: { id: 'biz_1', name: 'Content Rewards Camp' },
    notes: 'Clip reward payout',
    metadata: { clipId: 'clip_1', count: 2, ignoredObj: { nested: true } },
    created_at: '2026-12-20T10:00:00Z',
  });
  assert.ok(transfer);
  assert.equal(transfer.id, 'ctt_abc123');
  assert.equal(transfer.amountUsd, 45.5);
  assert.equal(transfer.feeUsd, 0.5);
  assert.equal(transfer.currency, 'USD');
  assert.equal(transfer.originName, 'Content Rewards Camp');
  assert.deepEqual(transfer.metadata, { clipId: 'clip_1', count: '2' });

  const payout = normalizeWhopPayout({
    id: 'wdrl_xyz789',
    net_amount: '120.25',
    fee_amount: '2.00',
    currency: 'usd',
    status: 'in_review',
    payout_method: { type: 'bank_transfer' },
  });
  assert.ok(payout);
  assert.equal(payout.amountUsd, 120.25);
  assert.equal(payout.feeUsd, 2);
  assert.equal(payout.payoutMethod, 'bank_transfer');
  assert.equal(normalizeWhopPayout({ status: 'succeeded' }), null);
});

test('normalizeWhopLedgerBalances prefers USD entry and summarizeDerivedBalances computes net totals', () => {
  const ledger = normalizeWhopLedgerBalances({
    settlement_time_at: '2026-12-31T00:00:00Z',
    balances: [
      { currency: 'eur', balance: 10, pending_balance: 0, reserve_balance: 0 },
      { currency: 'usd', balance: 250.5, pending_balance: 40.25, reserve_balance: 15 },
    ],
  });
  assert.ok(ledger);
  assert.equal(ledger.currency, 'USD');
  assert.equal(ledger.availableUsd, 250.5);
  assert.equal(ledger.pendingUsd, 40.25);
  assert.equal(ledger.reserveUsd, 15);
  assert.equal(ledger.source, 'ledger');

  const derived = summarizeDerivedBalances(
    [
      {
        id: 'ctt_1',
        amountUsd: 100,
        feeUsd: 0,
        currency: 'USD',
        status: 'succeeded',
        metadata: {},
      },
      {
        id: 'ctt_2',
        amountUsd: 35,
        feeUsd: 0,
        currency: 'USD',
        status: 'pending',
        metadata: {},
      },
    ],
    [
      {
        id: 'wdrl_1',
        amountUsd: 40,
        feeUsd: 0,
        currency: 'USD',
        status: 'succeeded',
        metadata: {},
      },
    ]
  );
  assert.equal(derived.source, 'derived');
  assert.equal(derived.totalTransferredUsd, 100);
  assert.equal(derived.totalPaidOutUsd, 40);
  assert.equal(derived.availableUsd, 60);
  assert.equal(derived.pendingUsd, 35);
});

test('reconcileWhopClips matches metadata clipId, permalink, and campaign name without double counting', () => {
  const clips = [
    {
      id: 'clip_meta',
      campaignName: 'Alpha Rewards',
      permalink: 'https://www.instagram.com/reel/AAA111/',
      submissionStatus: 'submitted' as const,
    },
    {
      id: 'clip_url',
      campaignName: 'Beta Rewards',
      permalink: 'https://www.instagram.com/reel/BBB222/?utm_source=ig',
      submissionStatus: 'submitted' as const,
    },
    {
      id: 'clip_camp',
      campaignName: 'Modo Rips Theater',
      submissionStatus: 'submitted' as const,
    },
  ];

  const transfers: WhopTransferRecord[] = [
    {
      id: 'ctt_meta_1',
      amountUsd: 25,
      feeUsd: 0,
      currency: 'USD',
      status: 'succeeded',
      metadata: { clipId: 'clip_meta' },
    },
    {
      id: 'ctt_meta_2',
      amountUsd: 15,
      feeUsd: 0,
      currency: 'USD',
      status: 'succeeded',
      metadata: { clip_id: 'clip_meta' },
    },
    {
      id: 'ctt_url_1',
      amountUsd: 60,
      feeUsd: 0,
      currency: 'USD',
      status: 'in_review',
      notes: 'Reward for https://instagram.com/reel/BBB222',
      metadata: {},
    },
  ];

  const payouts: WhopPayoutRecord[] = [
    {
      // Should NOT double count clip_meta because a transfer already matched it
      id: 'wdrl_meta_dup',
      amountUsd: 40,
      feeUsd: 0,
      currency: 'USD',
      status: 'succeeded',
      metadata: { clipId: 'clip_meta' },
    },
    {
      id: 'wdrl_camp',
      amountUsd: 80,
      feeUsd: 0,
      currency: 'USD',
      status: 'succeeded',
      notes: 'Campaign payout: Modo Rips Theater',
      metadata: {},
    },
  ];

  const updates = reconcileWhopClips(clips, transfers, payouts);
  assert.equal(updates.length, 3);

  const meta = updates.find((u) => u.clipId === 'clip_meta');
  assert.ok(meta);
  assert.equal(meta.matchMethod, 'metadata_clip_id');
  assert.equal(meta.sourceType, 'transfer');
  assert.equal(meta.submissionStatus, 'paid');
  assert.equal(meta.payoutAmountUsd, 40);

  const urlHit = updates.find((u) => u.clipId === 'clip_url');
  assert.ok(urlHit);
  assert.equal(urlHit.matchMethod, 'permalink');
  assert.equal(urlHit.submissionStatus, 'approved');
  assert.equal(urlHit.payoutAmountUsd, 60);

  const campHit = updates.find((u) => u.clipId === 'clip_camp');
  assert.ok(campHit);
  assert.equal(campHit.matchMethod, 'campaign_name');
  assert.equal(campHit.sourceType, 'payout');
  assert.equal(campHit.submissionStatus, 'paid');
  assert.equal(campHit.payoutAmountUsd, 80);
});

test('normalizePermalinkForMatch and sanitizeClipMatchInputs enforce strict normalization', () => {
  assert.equal(
    normalizePermalinkForMatch('https://www.instagram.com/reel/XYZ/?igsh=123#top'),
    'instagram.com/reel/xyz'
  );
  const cleaned = sanitizeClipMatchInputs([
    { id: 'c1', campaignName: 'Test', submissionStatus: 'submitted', payoutAmountUsd: 12.345 },
    { id: '', campaignName: 'Invalid' },
    { id: 'c2', submissionStatus: 'bogus_status', payoutAmountUsd: -5 },
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].payoutAmountUsd, 12.35);
  assert.equal(cleaned[1].submissionStatus, undefined);
  assert.equal(cleaned[1].payoutAmountUsd, undefined);
});

test('isWhopWebhookTimestampFresh enforces 5-minute replay window', () => {
  const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
  const nowSec = String(Math.floor(nowMs / 1000));
  const staleSec = String(Math.floor(nowMs / 1000) - 301);
  const futureSec = String(Math.floor(nowMs / 1000) + 301);
  const validMs = String(nowMs - 60_000);

  assert.equal(isWhopWebhookTimestampFresh(nowSec, nowMs), true);
  assert.equal(isWhopWebhookTimestampFresh(validMs, nowMs), true);
  assert.equal(isWhopWebhookTimestampFresh(staleSec, nowMs), false);
  assert.equal(isWhopWebhookTimestampFresh(futureSec, nowMs), false);
  assert.equal(isWhopWebhookTimestampFresh('not-a-timestamp', nowMs), false);
  assert.equal(isWhopWebhookTimestampFresh('', nowMs), false);
});
