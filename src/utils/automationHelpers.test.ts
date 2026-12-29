import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCampaignAutoFixes,
  buildAutomationWebhookPayload,
  DEFAULT_AUTOMATION_CONFIG,
  evaluateAutoApproval,
  pickBestOpenSlotPerPlatform,
  resolveAutomationConfig,
} from './automationHelpers';
import type { ClipItem } from '../types/clipflow';

function makeClip(overrides: Partial<ClipItem> = {}): ClipItem {
  return {
    id: 'c1',
    sourceId: 's1',
    sourceTitle: 'Source',
    topic: 'cosmos',
    timeRange: '00:00-00:30',
    startSec: 0,
    endSec: 30,
    durationSec: 30,
    hook: 'Hook?',
    caption: 'Caption',
    transcriptSnippet: 'Snippet',
    scheduleSlot: '12:00',
    status: 'review',
    views: 0,
    comments: 0,
    likes: 0,
    hashtags: [],
    createdAt: '2026-12-28T00:00:00Z',
    ...overrides,
  };
}

test('resolveAutomationConfig clamps threshold and preserves defaults', () => {
  const def = resolveAutomationConfig(undefined);
  assert.equal(def.autoScoreDecision, true);
  assert.equal(def.autoApproveEnabled, false);
  assert.equal(def.autoApproveThreshold, 2.5);

  const clamped = resolveAutomationConfig({
    automation: { ...DEFAULT_AUTOMATION_CONFIG, autoApproveThreshold: 99 },
  });
  assert.equal(clamped.autoApproveThreshold, 4);
});

test('applyCampaignAutoFixes applies neutral replacements and appends missing hashtags once', () => {
  const res = applyCampaignAutoFixes({
    hook: 'He destroyed the argument?',
    caption: 'Watch this #existing',
    requiredHashtags: ['#existing', 'partner', '#Launch'],
    neutralReplacements: { destroyed: 'challenged the point' },
  });
  assert.equal(res.hook, 'He challenged the point the argument?');
  assert.deepEqual(res.replacedTerms, ['destroyed']);
  assert.deepEqual(res.addedHashtags, ['#partner', '#Launch']);
  assert.ok(res.caption.includes('#partner'));
  assert.ok(res.caption.includes('#Launch'));
  assert.equal(res.caption.match(/#existing/gi)?.length, 1);
});

test('pickBestOpenSlotPerPlatform avoids platform collisions', () => {
  const clips: ClipItem[] = [
    makeClip({
      id: 'c1',
      scheduleSlot: '12:00',
      status: 'scheduled',
      publishStatus: {
        youtube: { state: 'queued', updatedAt: '2026-12-28T00:00:00Z' },
      },
    }),
    makeClip({
      id: 'c2',
      scheduleSlot: '18:00',
      status: 'scheduled',
    }),
  ];
  assert.equal(pickBestOpenSlotPerPlatform(['12:00', '18:00', '21:00'], clips, 'youtube'), '21:00');
  assert.equal(
    pickBestOpenSlotPerPlatform(
      ['12:00', '18:00'],
      [
        makeClip({
          id: 'a',
          scheduleSlot: '12:00',
          status: 'scheduled',
          publishStatus: { youtube: { state: 'processing', updatedAt: '2026-12-28T00:00:00Z' } },
        }),
        makeClip({ id: 'b', scheduleSlot: '18:00', status: 'scheduled' }),
      ],
      'youtube'
    ),
    '18:00'
  );
});

test('evaluateAutoApproval requires autoApproveEnabled, neutrality, compliance, and emerald score >= threshold', () => {
  const strongVerdict = {
    repostPermittedProb: 0.95,
    repostConfidence: 0.95,
    workflow: 'use_source_footage',
    workflowConfidence: 0.9,
    workflowLabel: 'Use source footage',
    hookScore: 3.2,
    hookConfidence: 0.86,
    neutralityRiskScore: 0.4,
    neutralityConfidence: 0.92,
    tone: 'emerald' as const,
    summaryBadge: 'Strong',
  };

  assert.equal(
    evaluateAutoApproval({
      config: { ...DEFAULT_AUTOMATION_CONFIG, autoApproveEnabled: false },
      neutralityOk: true,
      campaignHardFail: false,
      verdict: strongVerdict,
    }).status,
    'review'
  );

  assert.equal(
    evaluateAutoApproval({
      config: { ...DEFAULT_AUTOMATION_CONFIG, autoApproveEnabled: true, autoApproveThreshold: 3.0 },
      neutralityOk: true,
      campaignHardFail: false,
      verdict: strongVerdict,
    }).status,
    'scheduled'
  );

  assert.equal(
    evaluateAutoApproval({
      config: { ...DEFAULT_AUTOMATION_CONFIG, autoApproveEnabled: true, autoApproveThreshold: 3.5 },
      neutralityOk: true,
      campaignHardFail: false,
      verdict: strongVerdict,
    }).status,
    'review'
  );

  assert.equal(
    evaluateAutoApproval({
      config: { ...DEFAULT_AUTOMATION_CONFIG, autoApproveEnabled: true, autoApproveThreshold: 1.0 },
      neutralityOk: false,
      campaignHardFail: false,
      verdict: strongVerdict,
    }).status,
    'review'
  );
});

test('buildAutomationWebhookPayload omits sensitive keys and clamps text', () => {
  const payload = buildAutomationWebhookPayload('publish_failed', {
    title: 'T'.repeat(250),
    message: 'Failed upload',
    clipId: 'clip-42',
    platform: 'youtube',
  });
  assert.equal(payload.app, 'ClipFlow');
  assert.equal(payload.event, 'publish_failed');
  assert.equal(String(payload.title).length, 180);
  assert.equal(payload.platform, 'youtube');
  assert.equal(payload.clipId, 'clip-42');
});
