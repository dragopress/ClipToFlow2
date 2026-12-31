import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveCrEarningsFromSubmissions,
  extractCampaignIdFromUrl,
  isValidPublicSubmissionUrl,
  mapCrStatusToSubmission,
  normalizeCrEarnings,
  normalizeCrSubmission,
  pickMcpToolName,
  reconcileCrSubmissionsWithClips,
} from './rewardsHelpers.ts';

test('extractCampaignIdFromUrl parses cmp_ IDs, campaign paths, and raw IDs', () => {
  assert.equal(
    extractCampaignIdFromUrl('https://contentrewards.com/campaigns/cmp_abc123XYZ'),
    'cmp_abc123XYZ'
  );
  assert.equal(
    extractCampaignIdFromUrl('https://whop.com/campaign/summer-launch-2026'),
    'summer-launch-2026'
  );
  assert.equal(extractCampaignIdFromUrl('cmp_999aaa'), 'cmp_999aaa');
  assert.equal(extractCampaignIdFromUrl(''), null);
});

test('isValidPublicSubmissionUrl rejects non-http and localhost URLs', () => {
  assert.equal(isValidPublicSubmissionUrl('https://www.instagram.com/reel/ABC123/'), true);
  assert.equal(isValidPublicSubmissionUrl('javascript:alert(1)'), false);
  assert.equal(isValidPublicSubmissionUrl('http://localhost:3000/test'), false);
  assert.equal(isValidPublicSubmissionUrl('http://127.0.0.1/reel'), false);
});

test('normalizeCrSubmission handles cents, nested payout objects, and status mapping', () => {
  const s1 = normalizeCrSubmission({
    id: 'sub_1',
    campaign_id: 'cmp_1',
    campaign_name: 'Philosophy Clips',
    post_url: 'https://instagram.com/reel/AAA/',
    status: 'under_review',
    earnings_cents: 1250,
    view_count: 8400,
  });
  assert.ok(s1);
  assert.equal(s1.earningsUsd, 12.5);
  assert.equal(s1.views, 8400);
  assert.equal(mapCrStatusToSubmission(s1.status), 'submitted');

  const s2 = normalizeCrSubmission({
    id: 'sub_2',
    status: 'paid',
    payout: { value: 4500 },
  });
  assert.ok(s2);
  assert.equal(s2.earningsUsd, 45);
  assert.equal(mapCrStatusToSubmission(s2.status), 'paid');
  assert.equal(normalizeCrSubmission({ status: 'paid' }), null);
});

test('normalizeCrEarnings and deriveCrEarningsFromSubmissions calculate totals cleanly', () => {
  const normalized = normalizeCrEarnings(
    { total_earned_cents: 9000, pending_cents: 2500, paid_out_cents: 6500, currency: 'usd' },
    4
  );
  assert.ok(normalized);
  assert.equal(normalized.totalEarnedUsd, 90);
  assert.equal(normalized.pendingUsd, 25);
  assert.equal(normalized.paidOutUsd, 65);
  assert.equal(normalized.submissionsCount, 4);

  const derived = deriveCrEarningsFromSubmissions([
    { id: 's1', status: 'paid', earningsUsd: 30.25 },
    { id: 's2', status: 'approved', earningsUsd: 15.75 },
    { id: 's3', status: 'rejected', earningsUsd: 99 },
  ]);
  assert.equal(derived.paidOutUsd, 30.25);
  assert.equal(derived.pendingUsd, 15.75);
  assert.equal(derived.totalEarnedUsd, 46);
});

test('reconcileCrSubmissionsWithClips matches by permalink first and keeps highest status', () => {
  const clips = [
    {
      id: 'c1',
      campaignName: 'Alpha Camp',
      permalink: 'https://www.instagram.com/reel/REEL123/?utm_source=ig',
    },
    {
      id: 'c2',
      campaignName: 'Beta Launch',
      permalink: 'https://www.instagram.com/reel/OTHER999/',
    },
  ];
  const updates = reconcileCrSubmissionsWithClips(clips, [
    {
      id: 'sub_old',
      campaignName: 'Alpha Camp',
      url: 'https://instagram.com/reel/REEL123',
      status: 'submitted',
      earningsUsd: 0,
    },
    {
      id: 'sub_paid',
      campaignName: 'Alpha Camp',
      url: 'https://instagram.com/reel/REEL123',
      status: 'paid',
      earningsUsd: 24.5,
    },
    {
      id: 'sub_beta',
      campaignName: 'Beta Launch',
      status: 'approved',
      earningsUsd: 10,
    },
  ]);

  assert.equal(updates.length, 2);
  const c1 = updates.find((u) => u.clipId === 'c1');
  assert.ok(c1);
  assert.equal(c1.matchMethod, 'permalink');
  assert.equal(c1.submissionStatus, 'paid');
  assert.equal(c1.payoutAmountUsd, 24.5);

  const c2 = updates.find((u) => u.clipId === 'c2');
  assert.ok(c2);
  assert.equal(c2.matchMethod, 'campaign_name');
  assert.equal(c2.submissionStatus, 'approved');
});

test('pickMcpToolName selects exact preferred match or regex fallback', () => {
  const tools = ['list_my_campaigns', 'get_me', 'list_my_submissions', 'get_creator_earnings'];
  assert.equal(
    pickMcpToolName(tools, ['list_my_submissions', 'list_submissions'], /submission/i),
    'list_my_submissions'
  );
  assert.equal(
    pickMcpToolName(tools, ['get_earnings'], /earning/i),
    'get_creator_earnings'
  );
  assert.equal(
    pickMcpToolName(tools, ['create_submission'], /^(submit|create).*submission/i),
    null
  );
});
