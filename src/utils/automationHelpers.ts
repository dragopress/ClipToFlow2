import type {
  AutomationConfig,
  ClipFlowSettings,
  ClipItem,
  ClipStatus,
  NeutralityMatch,
  PublishPlatform,
} from '../types/clipflow';
import type { AiDecisionVerdict } from './aiHelpers';
import { applyNeutralReplacements, containsBannedTerm } from './clipflow';

export const DEFAULT_AUTOMATION_CONFIG: AutomationConfig = {
  autoScoreDecision: true,
  autoTranscribeSource: true,
  autoFixNeutralityAndTags: true,
  autoPickBestSlot: true,
  autoApproveEnabled: false,
  autoApproveThreshold: 2.5,
  webhookEnabled: false,
  webhookUrl: '',
  alertOnDeadline: true,
  alertOnPublishFailure: true,
};

export function resolveAutomationConfig(
  settings: Partial<ClipFlowSettings> | undefined
): AutomationConfig {
  const raw = settings?.automation;
  const threshold =
    typeof raw?.autoApproveThreshold === 'number' && Number.isFinite(raw.autoApproveThreshold)
      ? Math.max(1, Math.min(4, raw.autoApproveThreshold))
      : DEFAULT_AUTOMATION_CONFIG.autoApproveThreshold;

  return {
    autoScoreDecision: raw?.autoScoreDecision ?? DEFAULT_AUTOMATION_CONFIG.autoScoreDecision,
    autoTranscribeSource:
      raw?.autoTranscribeSource ?? DEFAULT_AUTOMATION_CONFIG.autoTranscribeSource,
    autoFixNeutralityAndTags:
      raw?.autoFixNeutralityAndTags ?? DEFAULT_AUTOMATION_CONFIG.autoFixNeutralityAndTags,
    autoPickBestSlot: raw?.autoPickBestSlot ?? DEFAULT_AUTOMATION_CONFIG.autoPickBestSlot,
    autoApproveEnabled: raw?.autoApproveEnabled ?? DEFAULT_AUTOMATION_CONFIG.autoApproveEnabled,
    autoApproveThreshold: threshold,
    webhookEnabled: raw?.webhookEnabled ?? DEFAULT_AUTOMATION_CONFIG.webhookEnabled,
    webhookUrl: typeof raw?.webhookUrl === 'string' ? raw.webhookUrl.trim() : '',
    alertOnDeadline: raw?.alertOnDeadline ?? DEFAULT_AUTOMATION_CONFIG.alertOnDeadline,
    alertOnPublishFailure:
      raw?.alertOnPublishFailure ?? DEFAULT_AUTOMATION_CONFIG.alertOnPublishFailure,
  };
}

export interface AutoFixResult {
  hook: string;
  caption: string;
  replacedTerms: string[];
  addedHashtags: string[];
}

/**
 * Automatically replaces flagged terms with neutral equivalents and appends
 * any missing campaign required hashtags without duplicating existing tags.
 */
export function applyCampaignAutoFixes(params: {
  hook: string;
  caption: string;
  requiredHashtags?: string[];
  neutralReplacements: Record<string, string>;
}): AutoFixResult {
  const hookMatches: NeutralityMatch[] = [];
  const captionMatches: NeutralityMatch[] = [];
  for (const [word, suggestion] of Object.entries(params.neutralReplacements)) {
    if (!word.trim() || !suggestion.trim()) continue;
    if (containsBannedTerm(params.hook, word)) {
      hookMatches.push({ word, suggestion, source: 'hook' });
    }
    if (containsBannedTerm(params.caption, word)) {
      captionMatches.push({ word, suggestion, source: 'caption' });
    }
  }

  const fixedHook = applyNeutralReplacements(params.hook, hookMatches);
  const fixedCaption = applyNeutralReplacements(params.caption, captionMatches);

  const replacedTerms = Array.from(
    new Set([...hookMatches, ...captionMatches].map((m) => m.word))
  );

  let nextCaption = fixedCaption.trim();
  const combinedLower = `${fixedHook} ${nextCaption}`.toLowerCase();
  const addedHashtags: string[] = [];

  for (const rawTag of params.requiredHashtags ?? []) {
    const clean = rawTag.trim();
    if (!clean) continue;
    const tag = clean.startsWith('#') ? clean : `#${clean}`;
    if (!combinedLower.includes(tag.toLowerCase())) {
      addedHashtags.push(tag);
    }
  }

  if (addedHashtags.length > 0) {
    nextCaption = nextCaption
      ? `${nextCaption}\n\n${addedHashtags.join(' ')}`
      : addedHashtags.join(' ');
  }

  return {
    hook: fixedHook.trim(),
    caption: nextCaption,
    replacedTerms,
    addedHashtags,
  };
}

/**
 * Picks the least-used open publish slot, giving extra weight to avoiding
 * collisions with clips already queued or published on the target platform.
 */
export function pickBestOpenSlotPerPlatform(
  publishTimes: string[],
  existingClips: ClipItem[],
  platform?: PublishPlatform
): string {
  const slots = publishTimes.length > 0 ? publishTimes : ['12:00', '18:00', '21:00'];
  const scores = new Map<string, number>();
  for (const s of slots) scores.set(s, 0);

  for (const clip of existingClips) {
    if (!scores.has(clip.scheduleSlot)) continue;
    if (clip.status === 'review' || clip.status === 'scheduled') {
      const weight =
        platform && clip.publishStatus?.[platform] ? 2 : 1;
      scores.set(clip.scheduleSlot, (scores.get(clip.scheduleSlot) ?? 0) + weight);
    }
  }

  let best = slots[0];
  let bestScore = scores.get(best) ?? 0;
  for (const slot of slots) {
    const sc = scores.get(slot) ?? 0;
    if (sc < bestScore) {
      best = slot;
      bestScore = sc;
    }
  }
  return best;
}

/**
 * Determines whether a pipeline-created clip pauses in Review or promotes
 * automatically to Scheduled based on neutrality, campaign compliance, and
 * calibrated Decision AI score.
 */
export function evaluateAutoApproval(params: {
  config: AutomationConfig;
  neutralityOk: boolean;
  campaignHardFail: boolean;
  verdict?: AiDecisionVerdict | null;
}): { status: ClipStatus; reason: string } {
  const { config, neutralityOk, campaignHardFail, verdict } = params;
  if (!neutralityOk) {
    return { status: 'review', reason: 'Neutrality check flagged terms — paused in Review.' };
  }
  if (campaignHardFail) {
    return { status: 'review', reason: 'Campaign rule failed — paused in Review.' };
  }
  if (!config.autoApproveEnabled) {
    return { status: 'review', reason: 'Auto-approve is off — paused in Review for human check.' };
  }
  if (!verdict) {
    return { status: 'review', reason: 'No Decision AI score available — paused in Review.' };
  }
  const hookScore = verdict.hookScore;
  const meetsThreshold =
    verdict.tone === 'emerald' &&
    typeof hookScore === 'number' &&
    hookScore >= config.autoApproveThreshold;

  if (meetsThreshold) {
    return {
      status: 'scheduled',
      reason: `Auto-scheduled (Decision AI: ${verdict.summaryBadge}, hook ${hookScore.toFixed(1)} ≥ ${config.autoApproveThreshold.toFixed(1)}).`,
    };
  }
  return {
    status: 'review',
    reason: `Paused in Review (Decision AI: ${verdict.summaryBadge}${typeof hookScore === 'number' ? `, hook ${hookScore.toFixed(1)} < ${config.autoApproveThreshold.toFixed(1)}` : ''}).`,
  };
}

export type AutomationWebhookEvent =
  | 'pipeline_blocked'
  | 'publish_failed'
  | 'deadline_urgent'
  | 'clip_auto_scheduled'
  | 'test_ping';

export function buildAutomationWebhookPayload(
  event: AutomationWebhookEvent,
  details: {
    title: string;
    message: string;
    clipId?: string;
    platform?: PublishPlatform;
    campaignName?: string;
  }
): Record<string, unknown> {
  return {
    app: 'ClipFlow',
    event,
    timestamp: new Date().toISOString(),
    title: details.title.slice(0, 180),
    message: details.message.slice(0, 800),
    ...(details.clipId ? { clipId: details.clipId } : {}),
    ...(details.platform ? { platform: details.platform } : {}),
    ...(details.campaignName ? { campaignName: details.campaignName } : {}),
  };
}
