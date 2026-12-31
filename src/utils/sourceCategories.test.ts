import test from 'node:test';
import assert from 'node:assert/strict';
import type { SourceItem } from '../types/clipflow';
import {
  buildSeparatedWorkflowBrief,
  classifyCampaignKind,
  findBlockingComplianceBadges,
  resolveClipWorkflow,
  resolveSourceWorkflowAction,
  resolveStudioWorkflow,
} from './sourceCategories';

const debateSource: SourceItem = {
  id: 'ep-01',
  title: 'Cosmos Debate Ep. 1',
  url: 'https://www.youtube.com/watch?v=abc123',
  license: 'CC-BY 4.0',
  permission: true,
  status: 'new',
  category: 'debate',
  createdAt: '2026-01-01T00:00:00.000Z',
  campaignRules: {
    title: 'Cosmos Debate Ep. 1',
    url: 'https://www.youtube.com/watch?v=abc123',
    license: 'CC-BY 4.0',
    permission: true,
    requiredHashtags: ['#IgnoredForDebate'],
    bannedContentRules: [],
    rulesSummary: 'Some ref summary',
    urlAccessible: true,
    checkedAt: '2026-01-01T00:00:00.000Z',
    checks: [],
    referenceMaterials: [{ url: 'https://example.com/doc.pdf', kind: 'doc', title: 'Secret Campaign Doc' }],
  },
};

const clippingCampaign: SourceItem = {
  id: 'cr-101',
  title: 'Podcast Highlights Clipping',
  url: 'https://whop.com/campaigns/podcast-clipping',
  license: 'Content Rewards — Repost permitted',
  permission: true,
  status: 'new',
  category: 'campaign',
  createdAt: '2026-01-02T00:00:00.000Z',
  campaignRules: {
    title: 'Podcast Highlights Clipping',
    url: 'https://whop.com/campaigns/podcast-clipping',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    cpmUsd: 2.5,
    submissionWindowMin: 30,
    requiredHashtags: ['#PodClips', '#ClipFlow'],
    bannedContentRules: ['No watermark'],
    rulesSummary: 'Cut the sharpest 30s highlights from the official drive folder.',
    urlAccessible: true,
    checkedAt: '2026-01-02T00:00:00.000Z',
    checks: [],
    referenceMaterials: [{ url: 'https://example.com/raw.mp4', kind: 'video', title: 'Episode 14 Raw' }],
  },
};

const ugcCampaign: SourceItem = {
  id: 'cr-202',
  title: 'Brand Launch Creator Campaign',
  url: 'https://whop.com/campaigns/brand-launch',
  license: 'Content Rewards — Original UGC',
  permission: true,
  status: 'new',
  category: 'campaign',
  createdAt: '2026-01-03T00:00:00.000Z',
  campaignRules: {
    title: 'Brand Launch Creator Campaign',
    url: 'https://whop.com/campaigns/brand-launch',
    license: 'Content Rewards — Original UGC',
    permission: true,
    requiredHashtags: ['#BrandLaunch'],
    bannedContentRules: ['No unverified health claims'],
    rulesSummary: 'Record yourself talking head style showing your unboxing reaction.',
    urlAccessible: true,
    checkedAt: '2026-01-03T00:00:00.000Z',
    checks: [],
  },
};

test('classifyCampaignKind detects clipping vs UGC and respects explicit override', () => {
  assert.equal(classifyCampaignKind(clippingCampaign), 'clipping');
  assert.equal(classifyCampaignKind(ugcCampaign), 'ugc');
  assert.equal(classifyCampaignKind({ ...clippingCampaign, campaignKind: 'ugc' }), 'ugc');
  assert.equal(classifyCampaignKind({ ...ugcCampaign, campaignKind: 'clipping' }), 'clipping');
});

test('resolveStudioWorkflow separates debate, clipping campaign, and UGC campaign', () => {
  assert.equal(resolveStudioWorkflow(debateSource), 'debate');
  assert.equal(resolveStudioWorkflow(clippingCampaign), 'campaign_clipping');
  assert.equal(resolveStudioWorkflow(ugcCampaign), 'campaign_ugc');
  assert.equal(resolveStudioWorkflow(clippingCampaign, 'ugc'), 'campaign_ugc');
  assert.equal(resolveStudioWorkflow(debateSource, 'ugc'), 'debate');
});

test('resolveSourceWorkflowAction returns distinct workflow decisions', () => {
  const debateDecision = resolveSourceWorkflowAction(debateSource, 0);
  const clipDecision = resolveSourceWorkflowAction(clippingCampaign, 0);
  const ugcDecision = resolveSourceWorkflowAction(ugcCampaign, 0);

  assert.equal(debateDecision.studioWorkflow, 'debate');
  assert.equal(debateDecision.campaignKind, undefined);
  assert.equal(clipDecision.studioWorkflow, 'campaign_clipping');
  assert.equal(clipDecision.campaignKind, 'clipping');
  assert.equal(ugcDecision.studioWorkflow, 'campaign_ugc');
  assert.equal(ugcDecision.campaignKind, 'ugc');
  assert.match(ugcDecision.reason, /UGC/i);
  assert.match(clipDecision.reason, /Clipping/i);
  assert.match(debateDecision.reason, /Debate/i);
});

test('buildSeparatedWorkflowBrief keeps debate and campaign content strictly separate', () => {
  const debateBrief = buildSeparatedWorkflowBrief({
    workflow: 'debate',
    source: debateSource,
    language: 'en',
    debateFallbackBrief: 'Core question on cosmic origins with two respectful views.',
  });
  assert.equal(debateBrief, 'Core question on cosmic origins with two respectful views.');
  assert.doesNotMatch(debateBrief, /Secret Campaign Doc/);
  assert.doesNotMatch(debateBrief, /#IgnoredForDebate/);

  const clipBrief = buildSeparatedWorkflowBrief({
    workflow: 'campaign_clipping',
    source: clippingCampaign,
    language: 'en',
  });
  assert.match(clipBrief, /Clipping campaign brief/i);
  assert.match(clipBrief, /\$2\.50 CPM/);
  assert.match(clipBrief, /#PodClips/);
  assert.match(clipBrief, /No watermark/);
  assert.match(clipBrief, /Episode 14 Raw/);
  assert.doesNotMatch(clipBrief, /4 balanced scenes/i);
  assert.doesNotMatch(clipBrief, /Debate/i);

  const ugcBrief = buildSeparatedWorkflowBrief({
    workflow: 'campaign_ugc',
    source: ugcCampaign,
    language: 'en',
  });
  assert.match(ugcBrief, /UGC creative brief/i);
  assert.match(ugcBrief, /Direct-to-camera hook/i);
  assert.match(ugcBrief, /#BrandLaunch/);
  assert.match(ugcBrief, /No unverified health claims/);
  assert.doesNotMatch(ugcBrief, /4 balanced scenes/i);
  assert.doesNotMatch(ugcBrief, /Debate/i);
});

test('resolveClipWorkflow uses linked source or falls back to campaign signals', () => {
  const sources = [debateSource, clippingCampaign, ugcCampaign];
  assert.equal(resolveClipWorkflow({ sourceId: 'ep-01' }, sources), 'debate');
  assert.equal(resolveClipWorkflow({ sourceId: 'cr-101' }, sources), 'campaign_clipping');
  assert.equal(resolveClipWorkflow({ sourceId: 'cr-202' }, sources), 'campaign_ugc');
  assert.equal(resolveClipWorkflow({ sourceId: 'missing-1', campaignName: 'My UGC Unboxing' }, sources), 'campaign_ugc');
  assert.equal(resolveClipWorkflow({ sourceId: 'missing-2', campaignName: 'Podcast Payouts', cpmUsd: 2 }, sources), 'campaign_clipping');
  assert.equal(resolveClipWorkflow({ sourceId: 'missing-3', sourceTitle: 'Random Ep' }, sources), 'debate');
});

test('findBlockingComplianceBadges flags red badges and needs_review', () => {
  const issues = findBlockingComplianceBadges([
    { id: 'brand_safe', label: 'Brand Safe', tone: 'emerald' },
    { id: 'disclosure_required', label: 'Disclosure', tone: 'amber' },
    { id: 'needs_review', label: 'Needs Review', tone: 'amber' },
    { id: 'copyright_check', label: 'Copyright Risk', tone: 'red' },
  ]);
  assert.deepEqual(
    issues.map((i) => i.id),
    ['needs_review', 'copyright_check']
  );
  assert.deepEqual(findBlockingComplianceBadges(undefined), []);
});
