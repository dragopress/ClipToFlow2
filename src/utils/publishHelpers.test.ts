import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCampaignSubmissionChecklist,
  buildYouTubeShortMetadata,
  computeDeadlineAlerts,
  encodeTrimmedMonoWav16k,
  resolveTranscribeAudioMimeType,
  syncTranscriptToScenes,
  validateTranscribeAudio,
} from './publishHelpers';
import type { ClipItem, ReelScene, SourceItem } from '../types/clipflow';

function makeClip(overrides: Partial<ClipItem> = {}): ClipItem {
  return {
    id: 'clip-1',
    sourceId: 'src-1',
    sourceTitle: 'Debate ep. 1',
    topic: 'cosmos',
    timeRange: '00:00-00:30',
    startSec: 0,
    endSec: 30,
    durationSec: 30,
    hook: 'Can physics explain the origin of time?',
    caption: 'Two calm views on cosmology. #cosmos',
    transcriptSnippet: 'Initial transcript',
    scheduleSlot: '18:00',
    status: 'review',
    views: 0,
    comments: 0,
    likes: 0,
    hashtags: ['#cosmos', '#debate'],
    createdAt: '2026-12-28T00:00:00Z',
    ...overrides,
  };
}

test('buildYouTubeShortMetadata clamps title, appends #Shorts, and deduplicates tags', () => {
  const meta = buildYouTubeShortMetadata(
    'A very engaging debate question about science and faith',
    'Two calm perspectives in 30 seconds.',
    ['#debate', '#cosmos', '#Shorts', '#debate']
  );
  assert.ok(meta.title.includes('#Shorts'));
  assert.ok(meta.title.length <= 100);
  assert.ok(meta.description.includes('#Shorts'));
  assert.equal(meta.tags[0], 'Shorts');
  assert.equal(meta.tags.filter((t) => t.toLowerCase() === 'debate').length, 1);

  const longTitle = buildYouTubeShortMetadata('X'.repeat(140), 'Desc');
  assert.ok(longTitle.title.length <= 100);
  assert.ok(longTitle.title.endsWith('#Shorts'));
});

test('buildCampaignSubmissionChecklist auto-fills campaign rules, hashtags, and readiness', () => {
  const source: SourceItem = {
    id: 'src-1',
    title: 'Launch Campaign',
    url: 'https://whop.com/campaign',
    license: 'Official repost allowed',
    permission: true,
    status: 'new',
    category: 'campaign',
    createdAt: '2026-12-28T00:00:00Z',
    campaignRules: {
      title: 'Launch Campaign',
      url: 'https://whop.com/campaign',
      permission: true,
      license: 'Official repost allowed',
      requiredHashtags: ['#launch', '#partner'],
      bannedContentRules: ['No profanity'],
      rulesSummary: 'Show the demo cleanly.',
      urlAccessible: true,
      checkedAt: '2026-12-28T00:00:00Z',
      checks: [],
    },
  };

  const checklist = buildCampaignSubmissionChecklist({
    clip: makeClip({ submissionDeadlineAt: '2026-12-29T00:00:00Z' }),
    source,
    captionText: 'Check this out #launch',
    platform: 'youtube',
    hasHttpsUrl: true,
    accountReady: true,
    bannedWords: ['destroyed'],
    neutralReplacements: {},
  });

  const hashtagsItem = checklist.find((i) => i.label === 'Required hashtags');
  assert.equal(hashtagsItem?.status, 'warn');
  assert.ok(hashtagsItem?.detail.includes('#partner'));
  assert.ok(checklist.some((i) => i.id === 'banned-rules' && i.detail.includes('No profanity')));
  assert.ok(checklist.some((i) => i.id === 'deadline'));
  assert.ok(checklist.some((i) => i.id === 'yt-shorts-tag'));
});

test('computeDeadlineAlerts returns only unsubmitted published clips sorted by urgency', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const clips: ClipItem[] = [
    makeClip({
      id: 'later',
      status: 'published',
      submissionDeadlineAt: '2026-12-28T12:25:00Z',
      submissionStatus: 'not_submitted',
    }),
    makeClip({
      id: 'overdue',
      status: 'published',
      submissionDeadlineAt: '2026-12-28T11:55:00Z',
      submissionStatus: 'not_submitted',
    }),
    makeClip({
      id: 'done',
      status: 'published',
      submissionDeadlineAt: '2026-12-28T11:50:00Z',
      submissionStatus: 'submitted',
    }),
    makeClip({
      id: 'draft',
      status: 'review',
      submissionDeadlineAt: '2026-12-28T11:40:00Z',
    }),
  ];

  const alerts = computeDeadlineAlerts(clips, now);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].clipId, 'overdue');
  assert.equal(alerts[0].expired, true);
  assert.equal(alerts[1].clipId, 'later');
  assert.equal(alerts[1].expired, false);
});

test('validateTranscribeAudio enforces audio types and 12 MB limit', () => {
  assert.equal(resolveTranscribeAudioMimeType('clip.m4a', 'audio/x-m4a'), 'audio/mp4');
  assert.equal(resolveTranscribeAudioMimeType('voice.MP3', ''), 'audio/mp3');
  assert.equal(validateTranscribeAudio('voice.wav', 'audio/wav', 4096).ok, true);
  assert.equal(validateTranscribeAudio('notes.txt', 'text/plain', 100).ok, false);
  assert.equal(validateTranscribeAudio('big.wav', 'audio/wav', 13 * 1024 * 1024).ok, false);
  assert.equal(validateTranscribeAudio('empty.mp3', 'audio/mp3', 0).ok, false);
});

test('syncTranscriptToScenes distributes spoken sentences and word chunks across scenes', () => {
  const scenes: ReelScene[] = [
    { role: 'hook', startSec: 0, endSec: 5, label: 'Hook', caption: 'old1', visualPrompt: 'p1' },
    { role: 'side_a', startSec: 5, endSec: 15, label: 'Side A', caption: 'old2', visualPrompt: 'p2' },
    { role: 'side_b', startSec: 15, endSec: 25, label: 'Side B', caption: 'old3', visualPrompt: 'p3' },
    { role: 'ending', startSec: 25, endSec: 30, label: 'End', caption: 'old4', visualPrompt: 'p4' },
  ];

  const bySentence = syncTranscriptToScenes(
    'First question? Second point here. Third view explains it. What do you think?',
    scenes,
    30
  );
  assert.equal(bySentence.updatedScenes[0].caption, 'First question?');
  assert.equal(bySentence.updatedScenes[3].caption, 'What do you think?');

  const byWords = syncTranscriptToScenes(
    'one two three four five six seven eight nine ten eleven twelve',
    scenes,
    30
  );
  assert.ok(byWords.updatedScenes.every((s) => s.caption.length > 0 && !s.caption.startsWith('old')));
});

test('encodeTrimmedMonoWav16k produces a valid RIFF WAV blob of expected duration', () => {
  const sampleRate = 48000;
  const pcm = new Float32Array(sampleRate * 4);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.25;
  const blob = encodeTrimmedMonoWav16k(pcm, sampleRate, 1, 2);
  assert.equal(blob.type, 'audio/wav');
  // 2s * 16000 samples/sec * 2 bytes/sample + 44-byte header = 64044 bytes
  assert.equal(blob.size, 44 + 2 * 16000 * 2);
});
