import type { CampaignInspection, CampaignRuleCheck } from '../types/clipflow';
import { checkNeutrality } from './clipflow';

const PRIVATE_IPV4_PATTERN =
  /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Validates that a user-provided campaign link is a safe, public http(s) URL.
 * Rejects loopback, private, link-local, metadata, and credentialed URLs.
 */
export function validatePublicCampaignUrl(
  raw: string
): { ok: boolean; normalized?: string; reason?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Please enter a campaign URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Enter a valid URL starting with https:// or http://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URLs containing login credentials are not allowed.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    PRIVATE_IPV4_PATTERN.test(host) ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return { ok: false, reason: 'Private, local, and internal network addresses are blocked.' };
  }

  return { ok: true, normalized: parsed.toString() };
}

/**
 * Checks a drafted clip against extracted Content Rewards campaign rules
 * and ClipFlow's Arabic/English neutrality guardrails.
 */
export function evaluateClipAgainstCampaignRules(
  clip: { hook: string; caption: string; durationSec: number },
  rules: CampaignInspection,
  bannedWords: string[],
  neutralReplacements: Record<string, string> = {}
): CampaignRuleCheck[] {
  const results: CampaignRuleCheck[] = [];

  results.push({
    label: 'Repost permission',
    status: rules.permission ? 'pass' : 'fail',
    detail: rules.permission
      ? 'Campaign rules allow reposting/clipping.'
      : 'Permission not verified — source stays blocked until confirmed.',
  });

  const neutrality = checkNeutrality(clip.hook, clip.caption, bannedWords, neutralReplacements);
  results.push({
    label: 'Neutrality guardrail',
    status: neutrality.ok ? 'pass' : 'fail',
    detail: neutrality.ok
      ? 'No mocking, insults, or winner/loser clickbait detected.'
      : neutrality.logMessage,
  });

  const durationOk = clip.durationSec >= 15 && clip.durationSec <= 45;
  results.push({
    label: 'Reel duration',
    status: durationOk ? 'pass' : 'warn',
    detail: durationOk
      ? `${clip.durationSec}s fits the vertical 15–45s target.`
      : `${clip.durationSec}s is outside the typical 15–45s Reels window.`,
  });

  if (rules.requiredHashtags.length > 0) {
    const captionLower = `${clip.hook} ${clip.caption}`.toLowerCase();
    const missing = rules.requiredHashtags.filter(
      (tag) => !captionLower.includes(tag.toLowerCase())
    );
    results.push({
      label: 'Required hashtags',
      status: missing.length === 0 ? 'pass' : 'warn',
      detail:
        missing.length === 0
          ? `All required tags included (${rules.requiredHashtags.join(' ')}).`
          : `Missing tag(s): ${missing.join(' ')}`,
    });
  }

  if (rules.submissionWindowMin && rules.submissionWindowMin > 0) {
    results.push({
      label: 'Live link window',
      status: 'warn',
      detail: `Submit the published Reel link within ${rules.submissionWindowMin} minutes.`,
    });
  }

  return results;
}
