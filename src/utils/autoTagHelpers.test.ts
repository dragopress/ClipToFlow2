import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeAutoTagsIntoHashtags,
  normalizeCampaignTag,
  sanitizeAutoTagResponse,
  validateAutoTagInput,
} from './autoTagHelpers';

test('normalizeCampaignTag strips punctuation and ensures # prefix', () => {
  assert.equal(normalizeCampaignTag(' AI Ethics! '), '#AIEthics');
  assert.equal(normalizeCampaignTag('##tech_news'), '#tech_news');
  assert.equal(normalizeCampaignTag('نقاش علمي'), '#نقاشعلمي');
  assert.equal(normalizeCampaignTag('#'), null);
  assert.equal(normalizeCampaignTag('a'), null);
});

test('validateAutoTagInput rejects empty payloads and clamps valid fields', () => {
  assert.equal(validateAutoTagInput({}).ok, false);
  const valid = validateAutoTagInput({
    transcript: 'Today we compare renewable energy and nuclear power objectively.',
    requiredHashtags: ['EnergyDebate', '#Science!'],
    bannedWords: ['stupid', ''],
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.requiredHashtags, ['#EnergyDebate', '#Science']);
  assert.deepEqual(valid.bannedWords, ['stupid']);
});

test('sanitizeAutoTagResponse filters allowlists, dedupes, clamps scores, and maps tones authoritatively', () => {
  const res = sanitizeAutoTagResponse(
    {
      campaignTags: ['#energy', 'ENERGY', 'Clean Tech', '!!!'],
      platformCategories: [
        { platform: 'tiktok', category: 'Education', fitScore: 140 },
        { platform: 'youtube_shorts', category: 'Science & Tech', fitScore: 91.4 },
        { platform: 'myspace' as string, category: 'Invalid', fitScore: 99 },
        { platform: 'tiktok', category: 'Duplicate', fitScore: 50 },
      ],
      complianceBadges: [
        { id: 'brand_safe', tone: 'red', reason: 'No profanity or unsafe claims.' },
        { id: 'needs_review', reason: 'Verify sponsor claim.' },
        { id: 'made_up_badge', reason: 'Should be dropped.' },
      ],
      summary: 'Balanced science debate suitable for short-form educational feeds.',
    },
    { requiredHashtags: ['#SponsorTag'], model: 'gemini-helium', analyzedAt: '2026-12-30T12:00:00Z' }
  );

  assert.deepEqual(res.campaignTags, ['#SponsorTag', '#energy', '#CleanTech']);
  assert.equal(res.platformCategories.length, 2);
  assert.equal(res.platformCategories[0].platform, 'tiktok');
  assert.equal(res.platformCategories[0].fitScore, 100);
  assert.equal(res.platformCategories[1].platform, 'youtube_shorts');
  assert.equal(res.platformCategories[1].fitScore, 91);

  assert.equal(res.complianceBadges.length, 2);
  assert.equal(res.complianceBadges[0].id, 'brand_safe');
  assert.equal(res.complianceBadges[0].tone, 'emerald');
  assert.equal(res.complianceBadges[1].id, 'needs_review');
  assert.equal(res.complianceBadges[1].tone, 'red');
  assert.equal(res.analyzedAt, '2026-12-30T12:00:00Z');
});

test('mergeAutoTagsIntoHashtags preserves existing tags without case-insensitive duplicates', () => {
  const merged = mergeAutoTagsIntoHashtags(
    ['#Debate', '#Science'],
    ['#debate', '#Physics', '#CleanEnergy'],
    4
  );
  assert.deepEqual(merged, ['#Debate', '#Science', '#Physics', '#CleanEnergy']);
});
