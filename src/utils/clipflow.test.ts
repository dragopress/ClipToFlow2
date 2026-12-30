import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyNeutralReplacements,
  buildCampaignVideoBrief,
  checkDuplicateHook,
  checkNeutrality,
  chunkCaptions,
  computeAutoLayoutNodes,
  computePayoutSummary,
  computeWinningTopic,
  containsBannedTerm,
  estimateClipPayoutUsd,
  exportN8nWorkflow,
  exportWindmillFlow,
  generateAss,
  generateMakeClipJobJson,
  generateSrt,
  getSubmissionCountdown,
  migrateNodesWithTopicFinder,
  migratePipelineNodes,
  pickNextPermittedSource,
  validateHook,
} from './clipflow';
import {
  formatTranscriptForAi,
  getTranscriptDurationSec,
  parseTranscript,
} from './transcript';
import {
  evaluateClipAgainstCampaignRules,
  validatePublicCampaignUrl,
} from './campaign';
import {
  buildReferenceDownloadUrl,
  buildReferenceProxyUrl,
  classifyReferenceMaterialUrl,
  extractReferenceMaterialsFromHtml,
  extractReferenceMaterialsFromText,
  isDirectRenderableImageUrl,
  isDirectRenderableVideoUrl,
  isDownloadableReferenceUrl,
  isSourceFootageRequired,
  mergeReferenceMaterials,
  partitionReferenceMaterials,
  resolveDirectDownloadUrl,
  resolveEffectiveReferenceKind,
  sanitizeDownloadFilename,
  sanitizeReferenceMaterials,
} from './referenceMaterials';
import {
  buildDefaultScriptFromClip,
  computeWaveformPeaks,
  inferVideoFileExtension,
  pickSceneMediaIndex,
  resolveVideoExportDimensions,
  shouldUseStoryboardScenes,
} from './videoRenderer';
import { buildMediaFirstSlideshowDeck } from './slideshow';
import {
  buildAutoBriefForTopic,
  draftOfflineHooks,
  findOfflineMoments,
  generateOfflineContentPack,
  generateOfflineReelScript,
  isQuotaOrUnavailableError,
  planOfflineTopics,
} from './offlineFallback';
import {
  applyBoundariesToScenes,
  detectSceneBoundariesFromPeaks,
  pickBestStyleForTopic,
} from './audioSynth';
import {
  buildClipFromPlannedTopic,
  buildScriptFromPlannedTopic,
  buildWeeklyAutoQueue,
  buildWeeklySlots,
  computeTopicDistribution,
  computeWinningTopicForWindow,
} from './topicAutomation';
import {
  sanitizeFirestoreId,
  stripUndefinedDeep,
  toFirestoreClip,
  toFirestoreSettings,
  toFirestoreSource,
} from './firestoreSync';
import {
  buildScriptFromContentPack,
  buildSrtFromEpisodeTranscript,
  normalizeContentPackScenes,
  normalizeContentPackTopic,
} from './contentPack';
import {
  buildClipFromCampaignSource,
  buildClipFromPipelineRun,
  buildPostPackFiles,
  pickNextOpenSlot,
  sanitizeSlug,
} from './postPack';
import {
  cosineSimilarity,
  DOC_MIME_MAP,
  formatDecisionVerdict,
  rankCandidatesByEmbedding,
  sanitizeCitationUrl,
  stripDataUrlPrefix,
  validateDocUpload,
  validateMediaQueryFile,
} from './aiHelpers';
import {
  buildAutoSourceFromLink,
  buildOfflineCampaignInspection,
  buildOfflineCampaignTopicIdeas,
  deriveCampaignTopicsFromSource,
  getTopicDisplayMeta,
  mergeCampaignTopics,
  slugifyTopicId,
} from './campaignTopics';
import {
  buildOfflineVisualBackgroundPlan,
  normalizeVisualBackgroundPlan,
  sanitizeHex,
} from './visualBgGenerator';
import { buildOfflineVideoMoments, extractVideoLabelFromUrl, isDirectVideoUrl } from './videoLinks';
import {
  classifySourceCategory,
  findBestSourceForTheme,
  getLinkedCampaignTopicsForSource,
  resolveSourceWorkflowAction,
  resolveTopicFocusForSource,
  resolveWeeklyThemeFromSource,
  sortSourcesByCategory,
} from './sourceCategories';
import {
  buildAndroidPackageCommands,
  isAndroidUserAgent,
  isIOSUserAgent,
  parseLaunchAction,
} from './pwa';
import {
  computeAndroidWorkflowProgress,
  createDefaultAndroidWorkflow,
  generateAndroidBuildGuideMarkdown,
  generateAssetLinksJson,
  generateGitHubAndroidWorkflowYaml,
  generateTwaManifest,
  isValidAndroidPackageId,
  isValidSha256Fingerprint,
  validateAndroidConfig,
} from './androidWorkflow';
import {
  buildOfflineSlideshowDeck,
  buildSourceCaptionExcerpt,
  getSlideshowTotalDurationSec,
  normalizeSlideshowDeck,
  reorderSlides,
  summarizeSourceSubject,
} from './slideshow';
import {
  AI_PLATFORMS,
  buildAiWorkspacePrompt,
  buildFastLinkHref,
  buildMcpConfigSnippet,
  buildQuickSharePayload,
  normalizeSafeExternalUrl,
  QUICK_SHARE_PLATFORMS,
  SOCIAL_PLATFORMS,
} from './fastLinks';
import {
  clearRuntimeProviderCredentials,
  consumeOAuthState,
  createOAuthState,
  generatePkcePair,
  getConnectedAccounts,
  getProviderConfigStatus,
  maskOAuthClientId,
  OAUTH_PROVIDERS,
  parseCookieHeader,
  removeProviderFromSession,
  renderOAuthCallbackHtml,
  resolveProviderCredentials,
  sanitizeOAuthCredential,
  saveProviderSession,
  selectInstagramPageInSession,
  setRuntimeProviderCredentials,
} from '../../server/oauthHelpers';
import {
  createDefaultNodes,
  DEFAULT_BANNED_WORDS,
  DEFAULT_CLIPS,
  DEFAULT_SETTINGS,
  DEFAULT_SOURCES,
} from '../data/defaults';

test('neutrality check passes clean Arabic and English debate hooks', () => {
  const en = checkNeutrality(
    'Can science explain where the universe came from?',
    'Two perspectives on the origin of the cosmos. Do you agree? Comment below',
    DEFAULT_BANNED_WORDS
  );
  assert.equal(en.ok, true);
  assert.deepEqual(en.matchedWords, []);

  const ar = checkNeutrality(
    'واش العلم قدر يفسر منين جا الكون؟',
    'سؤال جوهري ووجهتي نظر مختلفتين.',
    DEFAULT_BANNED_WORDS
  );
  assert.equal(ar.ok, true);
});

test('neutrality check blocks banned words and honors custom replacements', () => {
  const resEn = checkNeutrality('He DESTROYED the argument!', 'Neutral caption', DEFAULT_BANNED_WORDS);
  assert.equal(resEn.ok, false);
  assert.equal(resEn.logMessage, 'Blocked, provocative words: destroyed');

  const customMap = { ...DEFAULT_SETTINGS.neutralReplacements, سحقو: 'رد بحجة هادئة' };
  const resAr = checkNeutrality('شاهد كيف سحقو في النقاش!', 'تحشم بزاف', DEFAULT_BANNED_WORDS, customMap);
  assert.equal(resAr.ok, false);
  assert.equal(
    applyNeutralReplacements('شاهد كيف سحقو في النقاش!', resAr.matches),
    'شاهد كيف رد بحجة هادئة في النقاش!'
  );
});

test('boundary matching avoids false positives inside unrelated words', () => {
  assert.equal(containsBannedTerm('A renowned scientist answered calmly.', 'owned'), false);
  assert.equal(containsBannedTerm('That idea is familiar to historians.', 'liar'), false);
  assert.equal(containsBannedTerm('He owned the debate stage.', 'owned'), true);
  assert.equal(containsBannedTerm('الكهرباء والفيزياء', 'هرب'), false);
  assert.equal(containsBannedTerm('واش تهرب؟', 'تهرب'), true);
  assert.equal(containsBannedTerm('مسح به الأرض في البودكاست', 'مسح به الأرض'), true);
});

test('validateHook checks max 80 chars, question framing, and neutrality', () => {
  const good = validateHook('Can science explain where the universe came from?', DEFAULT_BANNED_WORDS);
  assert.equal(good.valid, true);

  const tooLong = validateHook('Why '.padEnd(85, 'a') + '?', DEFAULT_BANNED_WORDS);
  assert.equal(tooLong.lengthOk, false);
  assert.equal(tooLong.valid, false);

  const noQuestion = validateHook('Science explains the cosmos.', DEFAULT_BANNED_WORDS);
  assert.equal(noQuestion.startsWithQuestion, false);
  assert.equal(noQuestion.valid, false);

  const toxic = validateHook('Why did he lose like an idiot?', DEFAULT_BANNED_WORDS);
  assert.equal(toxic.neutralityOk, false);
  assert.equal(toxic.valid, false);
});

test('chunkCaptions groups text into 3 words per line', () => {
  const lines = chunkCaptions('Can science explain where the universe came from', 3);
  assert.deepEqual(lines, [
    ['Can', 'science', 'explain'],
    ['where', 'the', 'universe'],
    ['came', 'from'],
  ]);
});

test('pickNextPermittedSource strictly skips permission==false and used sources', () => {
  const picked = pickNextPermittedSource(DEFAULT_SOURCES);
  assert.equal(picked?.id, 'ep001');

  const onlyBlocked = [
    { ...DEFAULT_SOURCES[2], status: 'new' as const, permission: false },
    { ...DEFAULT_SOURCES[1], status: 'used' as const, permission: true },
  ];
  assert.equal(pickNextPermittedSource(onlyBlocked), null);
});

test('computeWinningTopic ranks topics by comments and ignores rejected clips', () => {
  const winner = computeWinningTopic(DEFAULT_CLIPS);
  assert.equal(winner.theme, 'cosmos');
  assert.equal(winner.comments, 212);
  assert.equal(winner.totals.morality, 67);
  assert.equal(winner.totals.evolution, 49);
  assert.equal(winner.totals.miracles, 38);

  const withRejected = [
    ...DEFAULT_CLIPS,
    {
      ...DEFAULT_CLIPS[0],
      id: 'rej-99',
      topic: 'miracles' as const,
      comments: 999,
      status: 'rejected' as const,
    },
  ];
  assert.equal(computeWinningTopic(withRejected).theme, 'cosmos');
});

test('generateSrt, generateAss, and generateMakeClipJobJson emit valid outputs', () => {
  const srt = generateSrt('One two three four five six', 10, 3);
  assert.ok(srt.includes('00:00:00,000 --> 00:00:05,000'));
  assert.ok(srt.includes('One two three'));
  assert.ok(srt.includes('four five six'));

  const ass = generateAss('Can science explain?', 'One two three', 12, 3);
  assert.ok(ass.includes('PlayResX: 1080'));
  assert.ok(ass.includes('PlayResY: 1920'));
  assert.ok(ass.includes('{\\c&H0015CCFA&}One{\\c&H00FFFFFF&}'));
  assert.ok(ass.includes('Hook'));

  const job = generateMakeClipJobJson({
    id: 'ep 001!',
    startSec: 842,
    endSec: 876,
    hook: 'Can science explain?',
    topic: 'cosmos',
    caption: 'Neutral caption',
    scheduleSlot: '12:00',
  });
  assert.equal(job.id, 'ep001');
  assert.equal(job.duration, 34);
  assert.equal(job.resolution, '1080x1920');
});

test('exportN8nWorkflow and exportWindmillFlow match all 18 visual pipeline nodes including new gates', () => {
  const nodes = createDefaultNodes();
  assert.equal(nodes.length, 18);
  assert.equal(nodes.find((n) => n.order === 4)?.kind, 'topic_finder');
  assert.equal(nodes.find((n) => n.order === 7)?.kind, 'duplicate_check');
  assert.equal(nodes.find((n) => n.order === 11)?.kind, 'campaign_check');
  assert.equal(nodes.find((n) => n.order === 12)?.kind, 'approval_gate');
  assert.equal(nodes.find((n) => n.order === 14)?.kind, 'cross_publish');
  assert.equal(nodes.find((n) => n.order === 15)?.kind, 'submission_tracker');
  assert.equal(nodes.find((n) => n.order === 18)?.kind, 'error_handler');

  const n8n = exportN8nWorkflow(nodes, DEFAULT_SETTINGS);
  assert.equal(n8n.nodes.length, 18);
  assert.equal(Object.keys(n8n.connections).length, 17);
  assert.ok(n8n.nodes.some((n) => n.name === '4. Auto topic finder' && n.type === 'n8n-nodes-base.code'));
  assert.ok(n8n.nodes.some((n) => n.name === '12. Human approval gate' && n.type === 'n8n-nodes-base.wait'));
  assert.ok(n8n.nodes.some((n) => n.name === '14. TikTok & YouTube Shorts' && n.type === 'n8n-nodes-base.httpRequest'));
  assert.equal(n8n.settings.errorFallbackToReview, true);

  const publishExport = n8n.nodes.find((n) => n.id === 'node-9') as { retryOnFail?: boolean };
  assert.equal(publishExport.retryOnFail, true);

  const wm = exportWindmillFlow(nodes, DEFAULT_SETTINGS);
  assert.equal(wm.path, 'f/clipflow/produce');
  assert.equal(wm.value.concurrent_limit, 1);
  assert.equal(wm.value.modules.length, 18);
  assert.ok(wm.value.modules.some((m) => m.summary === '4. Auto topic finder'));
  const approvalMod = wm.value.modules.find((m) => m.id === 'node_approval_gate') as { suspend?: { required_events: number } };
  assert.equal(approvalMod.suspend?.required_events, 1);
});

test('parseTranscript handles SRT, WebVTT, timestamped TXT, and plain text fallback', () => {
  const srt = `1
00:14:02,000 --> 00:14:15,500
<i>Can science</i> explain where the universe came from?

2
00:14:16,000 --> 00:14:36,000
Physics tracks expansion from the first moment.`;
  const srtSegs = parseTranscript(srt);
  assert.equal(srtSegs.length, 2);
  assert.equal(srtSegs[0].startSec, 842);
  assert.equal(srtSegs[0].endSec, 856);
  assert.equal(srtSegs[0].text, 'Can science explain where the universe came from?');
  assert.equal(getTranscriptDurationSec(srtSegs), 876);

  const vtt = `WEBVTT

00:01.000 --> 00:12.000 align:start
Does morality require an objective source?

00:12.500 --> 00:28.000
Both speakers share their frameworks.`;
  const vttSegs = parseTranscript(vtt);
  assert.equal(vttSegs.length, 2);
  assert.equal(vttSegs[0].startSec, 1);
  assert.equal(vttSegs[1].endSec, 28);

  const tsTxt = `[14:02] First question about fine tuning.
[14:18] Reply explaining cosmic constants.`;
  const tsSegs = parseTranscript(tsTxt);
  assert.equal(tsSegs.length, 2);
  assert.equal(tsSegs[0].startSec, 842);
  assert.equal(tsSegs[0].endSec, 858);

  const plain = parseTranscript('One two three four five six seven eight nine ten eleven twelve');
  assert.equal(plain.length, 1);
  assert.equal(plain[0].startSec, 0);
  assert.ok(plain[0].endSec >= 3);

  const formatted = formatTranscriptForAi(srtSegs, 1000);
  assert.ok(formatted.includes('[14:02-14:16]'));
  const capped = formatTranscriptForAi(srtSegs, 30);
  assert.ok(capped.length <= 30);
});

test('campaign payout, 30-min countdown, and payout summary calculate accurately', () => {
  assert.equal(estimateClipPayoutUsd(4210, 1.5), 6.32);
  assert.equal(estimateClipPayoutUsd(1000, 0), 0);
  assert.equal(estimateClipPayoutUsd(1000, undefined), 0);

  const now = Date.parse('2026-12-21T12:00:00Z');
  const active = getSubmissionCountdown('2026-12-21T12:14:05Z', now);
  assert.equal(active.active, true);
  assert.equal(active.expired, false);
  assert.equal(active.label, '14:05');

  const expired = getSubmissionCountdown('2026-12-21T11:59:50Z', now);
  assert.equal(expired.active, true);
  assert.equal(expired.expired, true);
  assert.equal(expired.label, '00:00');

  const summary = computePayoutSummary(DEFAULT_CLIPS);
  assert.ok(summary.paidUsd >= 6.32);
  assert.ok(summary.submittedCount >= 2);
});

test('computeAutoLayoutNodes produces non-overlapping serpentine coordinates', () => {
  const nodes = createDefaultNodes();
  const arranged = computeAutoLayoutNodes(nodes, 4);
  assert.equal(arranged.length, nodes.length);

  const seen = new Set<string>();
  for (const n of arranged) {
    const key = `${n.x},${n.y}`;
    assert.equal(seen.has(key), false, `Duplicate position detected at ${key}`);
    seen.add(key);
  }

  // Row 1 goes left->right, Row 2 reverses right->left (serpentine)
  const byOrder = [...arranged].sort((a, b) => a.order - b.order);
  assert.ok(byOrder[0].x < byOrder[3].x);
  assert.equal(byOrder[0].y, byOrder[3].y);
  assert.equal(byOrder[4].x, byOrder[3].x);
  assert.ok(byOrder[4].x > byOrder[7].x);
  assert.ok(byOrder[4].y > byOrder[3].y);
});

test('validatePublicCampaignUrl blocks internal/unsafe URLs and allows public campaign links', () => {
  assert.equal(validatePublicCampaignUrl('https://contentrewards.com/campaigns/debate-1').ok, true);
  assert.equal(validatePublicCampaignUrl('http://localhost:3000/secret').ok, false);
  assert.equal(validatePublicCampaignUrl('http://127.0.0.1/admin').ok, false);
  assert.equal(validatePublicCampaignUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validatePublicCampaignUrl('http://192.168.1.10/router').ok, false);
  assert.equal(validatePublicCampaignUrl('http://10.0.0.5/internal').ok, false);
  assert.equal(validatePublicCampaignUrl('http://172.16.0.1/internal').ok, false);
  assert.equal(validatePublicCampaignUrl('javascript:alert(1)').ok, false);
  assert.equal(validatePublicCampaignUrl('https://user:pass@example.com/campaign').ok, false);
});

test('evaluateClipAgainstCampaignRules checks permission, neutrality, hashtags, and duration', () => {
  const rules = {
    title: 'Debate Clips S1',
    url: 'https://contentrewards.com/campaigns/debate-1',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    cpmUsd: 1.5,
    submissionWindowMin: 30,
    requiredHashtags: ['#DebateClips', '#topic_cosmos'],
    bannedContentRules: ['No mocking speakers'],
    rulesSummary: 'Post 9:16 clips with captions and submit within 30 minutes.',
    urlAccessible: true,
    checkedAt: '2026-12-21T12:00:00Z',
    checks: [],
  };

  const passChecks = evaluateClipAgainstCampaignRules(
    {
      hook: 'Can science explain where the universe came from?',
      caption: 'Two clear views. #DebateClips #topic_cosmos',
      durationSec: 32,
    },
    rules,
    DEFAULT_BANNED_WORDS
  );
  assert.equal(passChecks.find((c) => c.label === 'Repost permission')?.status, 'pass');
  assert.equal(passChecks.find((c) => c.label === 'Neutrality guardrail')?.status, 'pass');
  assert.equal(passChecks.find((c) => c.label === 'Required hashtags')?.status, 'pass');
  assert.equal(passChecks.find((c) => c.label === 'Reel duration')?.status, 'pass');

  const failChecks = evaluateClipAgainstCampaignRules(
    {
      hook: 'He DESTROYED the argument!',
      caption: 'Watch this clip',
      durationSec: 60,
    },
    { ...rules, permission: false },
    DEFAULT_BANNED_WORDS
  );
  assert.equal(failChecks.find((c) => c.label === 'Repost permission')?.status, 'fail');
  assert.equal(failChecks.find((c) => c.label === 'Neutrality guardrail')?.status, 'fail');
  assert.equal(failChecks.find((c) => c.label === 'Required hashtags')?.status, 'warn');
  assert.equal(failChecks.find((c) => c.label === 'Reel duration')?.status, 'warn');
});

test('buildDefaultScriptFromClip creates 4 contiguous storyboard scenes matching duration', () => {
  const script = buildDefaultScriptFromClip({
    hook: 'Can science explain where the universe came from?',
    transcript: 'Physics tracks expansion from the first moment while philosophy asks why laws exist.',
    durationSec: 20,
    topic: 'cosmos',
  });
  assert.equal(script.scenes.length, 4);
  assert.equal(script.scenes[0].startSec, 0);
  assert.equal(script.scenes[3].endSec, 20);
  assert.equal(script.scenes[0].endSec, script.scenes[1].startSec);
  assert.equal(script.scenes[1].endSec, script.scenes[2].startSec);
  assert.equal(script.scenes[2].endSec, script.scenes[3].startSec);
});

test('topic automation ranks by window with fallback and distributes double-down/balanced slots', () => {
  const recentNow = Date.parse('2026-12-21T12:00:00Z');
  const win3d = computeWinningTopicForWindow(DEFAULT_CLIPS, 3, recentNow);
  assert.equal(win3d.theme, 'cosmos');
  assert.equal(win3d.usedWindowFallback, false);

  const farFuture = Date.parse('2027-06-01T12:00:00Z');
  const fallback = computeWinningTopicForWindow(DEFAULT_CLIPS, 3, farFuture);
  assert.equal(fallback.theme, 'cosmos');
  assert.equal(fallback.usedWindowFallback, true);

  const dd = computeTopicDistribution('morality', 7, 'double_down');
  assert.equal(dd.length, 7);
  assert.ok(dd.filter((t) => t === 'morality').length >= 4);
  assert.ok(dd.some((t) => t !== 'morality'));

  const bal = computeTopicDistribution('cosmos', 4, 'balanced');
  assert.deepEqual(new Set(bal), new Set(['cosmos', 'morality', 'evolution', 'miracles']));

  const slots = buildWeeklySlots(5, ['12:00', '18:00', '21:00']);
  assert.equal(slots.length, 5);
  assert.equal(slots[0].dayLabel, 'Mon');
  assert.equal(slots[0].scheduleSlot, '12:00');
  assert.equal(slots[3].scheduleSlot, '12:00');
});

test('planned topics convert cleanly into Review clips and 4-scene Video Studio scripts', () => {
  const item = {
    id: 'tp-1',
    dayLabel: 'Mon',
    scheduleSlot: '18:00',
    topic: 'morality' as const,
    angle: 'Shared ethics across cultures',
    hook: 'Is morality objective or shaped by society?',
    caption: 'Two calm views on ethics. Do you agree? Comment below',
    sideA: 'Some argue moral duties exist independently of culture.',
    sideB: 'Others view ethics as evolving with human communities.',
    hashtags: ['#ethics', '#debate'],
  };

  const clip = buildClipFromPlannedTopic(item, DEFAULT_SOURCES[0]);
  assert.equal(clip.status, 'review');
  assert.equal(clip.scheduleSlot, '18:00');
  assert.equal(clip.topic, 'morality');
  assert.ok(clip.hashtags.includes('#topic_morality'));

  const script = buildScriptFromPlannedTopic(item, 16);
  assert.equal(script.scenes.length, 4);
  assert.equal(script.scenes[0].caption, item.hook);
  assert.equal(script.scenes[1].caption, item.sideA);
  assert.equal(script.scenes[2].caption, item.sideB);
  assert.equal(script.scenes[3].endSec, 16);
});

test('normalizeContentPackScenes and buildScriptFromContentPack produce 4 contiguous scenes', () => {
  assert.equal(normalizeContentPackTopic('morality'), 'morality');
  assert.equal(normalizeContentPackTopic('invalid', 'cosmos'), 'cosmos');

  const scenes = normalizeContentPackScenes(
    [
      { role: 'hook', label: 'HOOK', caption: 'Does fine-tuning imply design?' },
      { role: 'side_a', label: 'SIDE A', caption: 'Constants appear balanced for life.' },
    ],
    34,
    'Does fine-tuning imply design?',
    'Two perspectives respectfully summarized.'
  );
  assert.equal(scenes.length, 4);
  assert.equal(scenes[0].startSec, 0);
  assert.equal(scenes[0].endSec, scenes[1].startSec);
  assert.equal(scenes[1].endSec, scenes[2].startSec);
  assert.equal(scenes[2].endSec, scenes[3].startSec);
  assert.equal(scenes[3].endSec, 34);
  assert.ok(scenes[3].caption.length > 0);

  const script = buildScriptFromContentPack(
    {
      topic: 'cosmos',
      hooks: ['Does fine-tuning imply design?'],
      storyboardScenes: scenes,
      neutralityNote: 'Both views framed neutrally.',
    },
    20
  );
  assert.equal(script.style, 'cosmos');
  assert.equal(script.scenes.length, 4);
  assert.equal(script.scenes[3].endSec, 20);
});

test('buildSrtFromEpisodeTranscript preserves timestamps and falls back cleanly', () => {
  const timed = `[00:00] Speaker A: Can physics explain the first moment?\n[00:12] Speaker B: Philosophy asks why laws exist.`;
  const srtTimed = buildSrtFromEpisodeTranscript(timed, 30);
  assert.ok(srtTimed.includes('00:00:00,000 --> 00:00:12,000'));
  assert.ok(srtTimed.includes('Speaker A: Can physics explain the first moment?'));
  assert.ok(srtTimed.includes('00:00:12,000 -->'));

  const plain = 'One two three four five six';
  const srtPlain = buildSrtFromEpisodeTranscript(plain, 10);
  assert.ok(srtPlain.includes('One two three'));
  assert.ok(srtPlain.includes('four five six'));
  assert.equal(buildSrtFromEpisodeTranscript('   ', 10), '');
});

test('computeWaveformPeaks downsamples and normalizes audio samples safely', () => {
  const emptyPeaks = computeWaveformPeaks([], 24);
  assert.equal(emptyPeaks.length, 24);
  assert.ok(emptyPeaks.every((p) => p >= 0.08 && p <= 1));

  const samples = new Float32Array([0, 0, 0.2, -0.2, 0.8, -0.8, 0.4, -0.4]);
  const peaks = computeWaveformPeaks(samples, 8);
  assert.equal(peaks.length, 8);
  assert.equal(Math.max(...peaks), 1);
  assert.ok(peaks.every((p) => p >= 0.08 && p <= 1));
  assert.ok(peaks[4] > peaks[2]);
});

test('isQuotaOrUnavailableError detects 429, 503, and quota messages only', () => {
  assert.equal(isQuotaOrUnavailableError(429, 'Too many requests'), true);
  assert.equal(isQuotaOrUnavailableError(503, 'Unavailable'), true);
  assert.equal(isQuotaOrUnavailableError(500, 'RESOURCE_EXHAUSTED quota exceeded'), true);
  assert.equal(isQuotaOrUnavailableError(500, 'Gemini API key is not configured'), true);
  assert.equal(isQuotaOrUnavailableError(400, 'Invalid request body'), false);
  assert.equal(isQuotaOrUnavailableError(404, 'Not found'), false);
});

test('offlineFallback generators produce neutral AR/EN hooks, packs, moments, scripts, and topic plans', () => {
  const hooksEn = draftOfflineHooks({
    transcript: 'Physics explores cosmic origins.',
    topic: 'cosmos',
    language: 'en',
  });
  assert.equal(hooksEn.hooks.length, 3);
  assert.ok(hooksEn.neutralityNote.toLowerCase().includes('locally'));
  for (const h of hooksEn.hooks) {
    assert.ok(h.length <= 80);
    assert.equal(checkNeutrality(h, hooksEn.caption, DEFAULT_BANNED_WORDS).ok, true);
  }

  const hooksAr = draftOfflineHooks({
    transcript: 'الأخلاق والعدل فالمجتمع',
    topic: 'morality',
    language: 'ar',
  });
  assert.equal(hooksAr.hooks.length, 3);
  for (const h of hooksAr.hooks) {
    assert.equal(checkNeutrality(h, hooksAr.caption, DEFAULT_BANNED_WORDS).ok, true);
  }

  const pack = generateOfflineContentPack({
    topicFocus: 'any',
    brief: 'Debate on evolution and biology',
    durationSec: 34,
    language: 'both',
    mode: 'episode',
  });
  assert.equal(pack.topic, 'evolution');
  assert.equal(pack.storyboardScenes.length, 4);
  assert.equal(pack.storyboardScenes[3].endSec, 34);
  assert.ok((pack.episodeTranscript ?? '').includes('[00:00]'));
  assert.ok(checkNeutrality(pack.hooks[0], pack.instagramCaption, DEFAULT_BANNED_WORDS).ok);

  const moments = findOfflineMoments({
    rawTranscript: `[00:00] Universe origins debate.\n[00:18] Fine-tuning laws of physics.\n[00:45] Morality and objective ethics.\n[01:12] Shared human rules.`,
    topicFocus: 'any',
    language: 'en',
    maxMoments: 2,
  });
  assert.equal(moments.length, 2);
  assert.ok(moments[0].durationSec >= 25 && moments[0].durationSec <= 40);
  assert.ok(moments[0].reason.toLowerCase().includes('offline'));

  const script = generateOfflineReelScript({
    prompt: 'Miracles and scientific evidence',
    topic: 'miracles',
    durationSec: 18,
    language: 'ar',
    style: 'soundwave',
  });
  assert.equal(script.style, 'soundwave');
  assert.equal(script.scenes.length, 4);
  assert.equal(script.scenes[3].endSec, 18);
  assert.ok((script.neutralityNote ?? '').toLowerCase().includes('offline'));

  const plan = planOfflineTopics({
    winningTheme: 'cosmos',
    mode: 'double_down',
    count: 5,
    language: 'both',
    publishTimes: ['12:00', '18:00', '21:00'],
  });
  assert.equal(plan.length, 5);
  assert.equal(plan[0].scheduleSlot, '12:00');
  for (const item of plan) {
    assert.equal(checkNeutrality(item.hook, item.caption, DEFAULT_BANNED_WORDS).ok, true);
  }
});

test('audioSynth detects waveform energy valleys and snaps 4 storyboard scenes contiguously', () => {
  assert.equal(pickBestStyleForTopic('cosmos'), 'cosmos');
  assert.equal(pickBestStyleForTopic('morality'), 'debate_split');
  assert.equal(pickBestStyleForTopic('evolution'), 'soundwave');

  // Create 56-bar waveform with clear quiet dips around indices 10 (~18%), 28 (~50%), and 48 (~86%)
  const peaks = Array.from({ length: 56 }, (_, i) => {
    if (i === 10 || i === 28 || i === 48) return 0.08;
    return 0.78;
  });
  const bounds = detectSceneBoundariesFromPeaks(peaks, 20);
  assert.ok(bounds.hookEnd > 2 && bounds.hookEnd < 5);
  assert.ok(bounds.split > bounds.hookEnd + 2 && bounds.split < bounds.endStart - 2);
  assert.ok(bounds.endStart > 14 && bounds.endStart < 19);
  assert.equal(bounds.durationSec, 20);

  const base = buildDefaultScriptFromClip({
    hook: 'Can science explain where the universe came from?',
    transcript: 'Physics tracks expansion while philosophy asks why laws exist.',
    durationSec: 20,
    topic: 'cosmos',
  });
  const synced = applyBoundariesToScenes(base.scenes, bounds);
  assert.equal(synced.length, 4);
  assert.equal(synced[0].startSec, 0);
  assert.equal(synced[0].endSec, synced[1].startSec);
  assert.equal(synced[1].endSec, synced[2].startSec);
  assert.equal(synced[2].endSec, synced[3].startSec);
  assert.equal(synced[3].endSec, 20);
});

test('buildAutoBriefForTopic generates neutral AR and EN briefs grounded in topic and source', () => {
  const enBrief = buildAutoBriefForTopic('morality', 'Debate ep. 2', 'en');
  assert.ok(enBrief.includes('Debate ep. 2'));
  assert.equal(checkNeutrality(enBrief, '', DEFAULT_BANNED_WORDS).ok, true);

  const arBrief = buildAutoBriefForTopic('cosmos', 'الحلقة 1', 'ar');
  assert.ok(arBrief.includes('الحلقة 1'));
  assert.equal(checkNeutrality(arBrief, '', DEFAULT_BANNED_WORDS).ok, true);
});

test('buildPostPackFiles emits all 5 ready-to-post assets and sanitizes slugs', () => {
  assert.equal(sanitizeSlug('EP 001 / Cosmos!'), 'ep-001-cosmos');
  assert.equal(sanitizeSlug('!!!'), 'clip');

  const files = buildPostPackFiles(DEFAULT_CLIPS[0]);
  const names = files.map((f) => f.filename);
  assert.deepEqual(names, [
    'captions.srt',
    'captions.ass',
    'caption.txt',
    'job.json',
    'posting-checklist.txt',
  ]);

  const captionTxt = files.find((f) => f.filename === 'caption.txt')?.content ?? '';
  assert.ok(captionTxt.includes(DEFAULT_CLIPS[0].sourceTitle));
  assert.ok(captionTxt.includes(DEFAULT_CLIPS[0].scheduleSlot));

  const assTxt = files.find((f) => f.filename === 'captions.ass')?.content ?? '';
  assert.ok(assTxt.includes('PlayResX: 1080'));

  const jobParsed = JSON.parse(files.find((f) => f.filename === 'job.json')?.content ?? '{}');
  assert.equal(jobParsed.resolution, '1080x1920');

  const checklist = files.find((f) => f.filename === 'posting-checklist.txt')?.content ?? '';
  assert.ok(checklist.includes(DEFAULT_CLIPS[0].hook));
  assert.ok(checklist.includes('captions.srt'));
});

test('pickNextOpenSlot selects least-used slot and buildClipFromPipelineRun produces a real Review clip', () => {
  const crowded = [
    { ...DEFAULT_CLIPS[0], id: 'a', status: 'scheduled' as const, scheduleSlot: '12:00' },
    { ...DEFAULT_CLIPS[0], id: 'b', status: 'review' as const, scheduleSlot: '12:00' },
    { ...DEFAULT_CLIPS[0], id: 'c', status: 'scheduled' as const, scheduleSlot: '18:00' },
  ];
  assert.equal(pickNextOpenSlot(['12:00', '18:00', '21:00'], crowded), '21:00');

  const created = buildClipFromPipelineRun({
    source: DEFAULT_SOURCES[0],
    settings: DEFAULT_SETTINGS,
    winningTheme: 'cosmos',
    hook: 'Can science explain where the universe came from?',
    caption: 'Two respectful views on cosmology. Do you agree? Comment below',
    existingClips: crowded,
  });

  assert.equal(created.status, 'review');
  assert.equal(created.sourceId, DEFAULT_SOURCES[0].id);
  assert.equal(created.sourceTitle, DEFAULT_SOURCES[0].title);
  assert.equal(created.scheduleSlot, '21:00');
  assert.equal(created.topic, 'cosmos');
  assert.equal(created.durationSec, 34);
  assert.equal(created.storyboardScenes?.length, 4);
  assert.ok((created.episodeTranscript ?? '').length > 0);
  assert.ok(created.hashtags.includes('#topic_cosmos'));
  assert.equal(checkNeutrality(created.hook, created.caption, DEFAULT_BANNED_WORDS).ok, true);
});

test('campaignTopics derives, merges, and looks up dynamic campaign topics without duplicates', () => {
  assert.equal(slugifyTopicId('#Future Of AI!'), 'future_of_ai');

  const campaignSource = {
    id: 'cr-ai-99',
    title: 'AI Safety Podcast — Future of Work',
    url: 'https://contentrewards.com/campaigns/ai-safety',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-22T09:00:00Z',
    campaignRules: {
      title: 'AI Safety Podcast Campaign',
      url: 'https://contentrewards.com/campaigns/ai-safety',
      license: 'Content Rewards — Repost permitted',
      permission: true,
      cpmUsd: 2.0,
      submissionWindowMin: 30,
      requiredHashtags: ['#AISafety', '#FutureOfWork', '#reels'],
      bannedContentRules: ['No hype claims'],
      rulesSummary: 'Share balanced clips covering AI alignment and workplace automation.',
      urlAccessible: true,
      checkedAt: '2026-12-22T09:00:00Z',
      checks: [],
      suggestedTopics: [
        { label: 'AI Alignment', labelAr: 'مواءمة الذكاء الاصطناعي', tag: '#topic_ai_alignment' },
      ],
    },
  };

  const derived = deriveCampaignTopicsFromSource(campaignSource, []);
  assert.ok(derived.length >= 2);
  assert.ok(derived.some((t) => t.tag === '#topic_ai_alignment'));
  assert.ok(derived.some((t) => t.tag === '#topic_ai_safety'));
  assert.ok(derived.every((t) => !t.tag.includes('reels')));

  const mergedFirst = mergeCampaignTopics([], derived);
  assert.equal(mergedFirst.addedTopics.length, derived.length);
  const mergedSecond = mergeCampaignTopics(mergedFirst.nextTopics, derived);
  assert.equal(mergedSecond.addedTopics.length, 0);

  const meta = getTopicDisplayMeta('other', mergedFirst.nextTopics, 'AI Alignment', '#topic_ai_alignment');
  assert.equal(meta.label, 'AI Alignment');
  assert.equal(meta.tag, '#topic_ai_alignment');

  const ideas = buildOfflineCampaignTopicIdeas({
    source: campaignSource,
    campaignTopics: mergedFirst.nextTopics,
    count: 4,
    language: 'both',
    publishTimes: ['12:00', '18:00', '21:00'],
  });
  assert.equal(ideas.length, 4);
  for (const idea of ideas) {
    assert.ok(idea.hook.length <= 80);
    assert.ok(idea.topicTag?.startsWith('#topic_'));
    assert.equal(idea.campaignName, 'AI Safety Podcast Campaign');
    assert.ok(idea.hashtags.includes('#AISafety'));
    assert.equal(checkNeutrality(idea.hook, idea.caption, DEFAULT_BANNED_WORDS).ok, true);
  }
});

test('buildOfflineCampaignInspection extracts CPM, window, hashtags, topics, and checks permission conservatively', () => {
  const permitted = buildOfflineCampaignInspection(
    'https://contentrewards.com/campaigns/ai-safety-podcast',
    'Campaign: AI Safety Podcast\nReposting is permitted for all vertical Reels. Payout $2.50 CPM. Submit within 30 minutes.\nRequired tags: #AISafety #FutureOfWork #reels\nNo mocking speakers or clickbait titles.'
  );
  assert.equal(permitted.title, 'AI Safety Podcast');
  assert.equal(permitted.permission, true);
  assert.equal(permitted.cpmUsd, 2.5);
  assert.equal(permitted.submissionWindowMin, 30);
  assert.equal(permitted.urlAccessible, true);
  assert.ok(permitted.requiredHashtags.includes('#AISafety'));
  assert.ok(permitted.requiredHashtags.includes('#FutureOfWork'));
  assert.ok(permitted.bannedContentRules.some((r) => /no mocking/i.test(r)));
  assert.ok((permitted.suggestedTopics?.length ?? 0) >= 1);
  assert.ok(permitted.suggestedTopics?.some((t) => t.tag === '#topic_ai_safety'));

  const denied = buildOfflineCampaignInspection(
    'https://example.com/shows/private-debate',
    'All rights reserved. Do not repost clips without written approval. No exceptions.'
  );
  assert.equal(denied.permission, false);
  assert.equal(denied.checks.find((c) => c.label === 'Repost permission')?.status, 'fail');

  const urlOnly = buildOfflineCampaignInspection(
    'https://contentrewards.com/campaigns/climate-energy-roundtable',
    ''
  );
  assert.equal(urlOnly.permission, false);
  assert.equal(urlOnly.urlAccessible, false);
  assert.ok(urlOnly.title.toLowerCase().includes('climate'));
  assert.ok((urlOnly.suggestedTopics?.length ?? 0) >= 1);
});

test('visualBgGenerator produces transcript-driven 9:16 background plans and safely normalizes AI payloads', () => {
  assert.equal(sanitizeHex('#e8590c', '#000000'), '#E8590C');
  assert.equal(sanitizeHex('invalid', '#123456'), '#123456');

  const aiPlan = buildOfflineVisualBackgroundPlan({
    transcript: 'How will AI safety algorithms and digital automation affect the future of work?',
    topicId: 'other',
    topicLabel: 'AI Safety',
  });
  assert.equal(aiPlan.motif, 'kinetic_grid');
  assert.equal(aiPlan.source, 'offline');
  assert.equal(aiPlan.sceneBeats.length, 4);

  const climatePlan = buildOfflineVisualBackgroundPlan({
    transcript: 'Can renewable energy slow climate change across the planet and oceans?',
    topicId: 'other',
    topicLabel: 'Climate Energy',
  });
  assert.equal(climatePlan.motif, 'aurora_columns');
  assert.equal(climatePlan.sceneBeats.length, 4);

  const ethicsPlan = buildOfflineVisualBackgroundPlan({
    transcript: 'Are universal human rights and morality shaped by society or objective law?',
    topicId: 'morality',
  });
  assert.equal(ethicsPlan.motif, 'golden_particles');

  const normalized = normalizeVisualBackgroundPlan(
    {
      title: 'Neon Horizon',
      mood: 'Balanced sci-fi',
      motif: 'not_a_real_motif',
      bgHex: 'bad',
      primaryHex: '#38bdf8',
      speed: 9.9,
      density: 0.1,
      sceneBeats: [{ label: 'OPEN', colorHex: '#38bdf8', accentHex: '#facc15', intensity: 5, motionNote: 'Zoom in' }],
    },
    aiPlan
  );
  assert.equal(normalized.source, 'ai');
  assert.equal(normalized.motif, aiPlan.motif);
  assert.equal(normalized.bgHex, aiPlan.bgHex);
  assert.equal(normalized.primaryHex, '#38BDF8');
  assert.equal(normalized.speed, 1.8);
  assert.equal(normalized.density, 0.4);
  assert.equal(normalized.sceneBeats.length, 4);
  assert.equal(normalized.sceneBeats[0].intensity, 1.25);
});

test('migrateNodesWithTopicFinder upgrades legacy 11-node pipelines idempotently and buildCampaignVideoBrief formats campaign briefs', () => {
  const excludedKinds = new Set([
    'topic_finder',
    'duplicate_check',
    'campaign_check',
    'approval_gate',
    'cross_publish',
    'submission_tracker',
    'error_handler',
  ]);
  const legacy11 = createDefaultNodes()
    .filter((n) => !excludedKinds.has(n.kind))
    .map((n, idx) => ({ ...n, order: idx + 1 }));
  assert.equal(legacy11.length, 11);

  const migrated = migrateNodesWithTopicFinder(legacy11);
  assert.equal(migrated.length, 12);
  assert.equal(migrated.find((n) => n.kind === 'topic_finder')?.order, 4);

  const twice = migrateNodesWithTopicFinder(migrated);
  assert.equal(twice.length, 12);

  const brief = buildCampaignVideoBrief({
    id: 'cr-1',
    title: 'AI Safety Debate S1',
    url: 'https://example.com/campaign',
    license: 'Content Rewards permitted',
    permission: true,
    status: 'new',
    createdAt: '2026-12-22T00:00:00Z',
    campaignRules: {
      title: 'AI Safety Debate S1',
      url: 'https://example.com/campaign',
      license: 'Content Rewards permitted',
      permission: true,
      requiredHashtags: ['#aisafety', '#debate'],
      bannedContentRules: [],
      rulesSummary: 'Compare alignment risks and open-source innovation fairly.',
      urlAccessible: true,
      checkedAt: '2026-12-22T00:00:00Z',
      checks: [],
    },
  });
  assert.ok(brief.includes('AI Safety Debate S1'));
  assert.ok(brief.includes('alignment risks'));
  assert.ok(brief.includes('#aisafety'));

  const arabicBrief = buildCampaignVideoBrief(
    {
      id: 's-2',
      title: 'حوار العلم والأخلاق',
      url: 'https://example.com/ep',
      license: 'Permitted',
      permission: true,
      status: 'new',
      createdAt: '2026-12-22T00:00:00Z',
    },
    true
  );
  assert.ok(arabicBrief.includes('حوار العلم والأخلاق'));
});

test('buildAutoSourceFromLink classifies videos/campaigns and detects license proof conservatively', () => {
  const unverifiedVideo = buildAutoSourceFromLink('https://www.youtube.com/watch?v=abc123', '', {
    title: 'Quantum Cosmology Debate',
    author: 'Science Roundtable',
  });
  assert.equal(unverifiedVideo.kind, 'video');
  assert.equal(unverifiedVideo.title, 'Quantum Cosmology Debate');
  assert.equal(unverifiedVideo.licenseFound, false);
  assert.equal(unverifiedVideo.permission, false);
  assert.equal(unverifiedVideo.status, 'review');
  assert.ok(unverifiedVideo.topicTag.startsWith('#topic_'));

  const ccCampaign = buildAutoSourceFromLink(
    'https://creativecommons.org/podcast/ethics-cc-by-episode'
  );
  assert.equal(ccCampaign.kind, 'campaign');
  assert.equal(ccCampaign.licenseFound, true);
  assert.equal(ccCampaign.permission, true);
  assert.equal(ccCampaign.status, 'new');
  assert.ok(ccCampaign.license.includes('CC-BY'));

  const permittedRules = buildAutoSourceFromLink(
    'https://contentrewards.com/campaigns/ai-policy-2026',
    'Campaign: AI Policy 2026\nReposting permitted. $2.00 CPM. #aipolicy'
  );
  assert.equal(permittedRules.licenseFound, true);
  assert.equal(permittedRules.permission, true);
  assert.equal(permittedRules.status, 'new');
  assert.equal(permittedRules.title, 'AI Policy 2026');

  const offlineYouTube = buildAutoSourceFromLink(
    'https://www.youtube.com/watch?v=debate-free-will-2026'
  );
  assert.equal(offlineYouTube.kind, 'video');
  assert.equal(offlineYouTube.title, 'Debate Free Will 2026');
  assert.equal(offlineYouTube.licenseFound, false);
  assert.equal(offlineYouTube.permission, false);
  assert.equal(offlineYouTube.status, 'review');
  assert.ok(!offlineYouTube.topicTag.includes('imported_offline'));
  assert.ok(offlineYouTube.topicTag.includes('free_will'));
});

test('videoLinks detects direct video URLs and generates neutral highlight moments', () => {
  assert.equal(isDirectVideoUrl('https://www.youtube.com/watch?v=debate-ep1-permitted'), true);
  assert.equal(isDirectVideoUrl('https://youtu.be/dQw4w9WgXcQ'), true);
  assert.equal(isDirectVideoUrl('https://www.instagram.com/reel/abc123/'), true);
  assert.equal(isDirectVideoUrl('https://www.tiktok.com/@creator/video/7123456789'), true);
  assert.equal(isDirectVideoUrl('https://www.facebook.com/watch/?v=123456'), true);
  assert.equal(isDirectVideoUrl('https://cdn.example.com/debate.mp4'), true);

  assert.equal(isDirectVideoUrl(''), false);
  assert.equal(isDirectVideoUrl('https://contentrewards.com/campaigns/ai-safety'), false);
  assert.equal(isDirectVideoUrl('javascript:alert(1)'), false);

  assert.equal(
    extractVideoLabelFromUrl('https://www.youtube.com/watch?v=debate-free-will-2026'),
    'Debate Free Will 2026'
  );

  const missing = buildOfflineVideoMoments({
    url: 'https://contentrewards.com/campaigns/no-video-here',
    topicFocus: 'cosmos',
    language: 'en',
    maxMoments: 3,
  });
  assert.equal(missing.videoFound, false);
  assert.equal(missing.moments.length, 0);

  const found = buildOfflineVideoMoments({
    url: 'https://www.youtube.com/watch?v=debate-free-will-2026',
    topicFocus: 'morality',
    language: 'both',
    maxMoments: 3,
  });
  assert.equal(found.videoFound, true);
  assert.equal(found.moments.length, 3);
  for (const m of found.moments) {
    assert.ok(m.hook.length <= 80);
    assert.ok(m.durationSec >= 25 && m.durationSec <= 40);
    assert.equal(checkNeutrality(m.hook, m.caption, DEFAULT_BANNED_WORDS).ok, true);
  }
});

test('fastLinks supports social handles, AI workspace prompts, safe URLs, and redacted MCP JSON', () => {
  assert.deepEqual(
    SOCIAL_PLATFORMS.map((p) => p.id),
    ['facebook', 'instagram', 'tiktok', 'youtube']
  );
  assert.deepEqual(
    AI_PLATFORMS.map((p) => p.id),
    ['aistudio', 'chatgpt', 'claude', 'manus']
  );

  assert.equal(normalizeSafeExternalUrl('@clipflowma', 'instagram'), 'https://www.instagram.com/clipflowma');
  assert.equal(normalizeSafeExternalUrl('@clipflowma', 'tiktok'), 'https://www.tiktok.com/@clipflowma');
  assert.equal(normalizeSafeExternalUrl('@clipflowma', 'youtube'), 'https://www.youtube.com/@clipflowma');
  assert.equal(normalizeSafeExternalUrl('clipflowpage', 'facebook'), 'https://www.facebook.com/clipflowpage');
  assert.equal(normalizeSafeExternalUrl('javascript:alert(1)', 'instagram'), null);
  assert.equal(
    buildFastLinkHref('', 'https://claude.ai/'),
    'https://claude.ai/'
  );

  const prompt = buildAiWorkspacePrompt({
    platformLabel: 'Claude',
    theme: 'cosmos',
    sourceTitle: 'Debate ep. 1',
    sourceUrl: 'https://www.youtube.com/watch?v=debate-ep1',
    latestHook: 'Can science explain where the universe came from?',
  });
  assert.ok(prompt.includes('Claude'));
  assert.ok(prompt.includes('cosmos'));
  assert.ok(prompt.includes('Strictly neutral'));

  const mcpSnippet = buildMcpConfigSnippet({
    enabled: true,
    serverLabel: 'ClipFlow Local MCP',
    serverUrl: 'https://mcp.example.com/sse',
    authToken: 'super-secret-token-value',
    notes: 'sources.read',
  });
  assert.ok(mcpSnippet.includes('https://mcp.example.com/sse'));
  assert.ok(!mcpSnippet.includes('super-secret-token-value'));
  assert.ok(mcpSnippet.includes('configured-in-clipflow-settings'));
});

test('oauthHelpers enforces single-use browser-bound state, PKCE, cookie parsing, and safe callback HTML', () => {
  const cookies = parseCookieHeader('foo=bar; oauth_state_nonce=abc%3D123; empty=');
  assert.equal(cookies.foo, 'bar');
  assert.equal(cookies.oauth_state_nonce, 'abc=123');

  const pkce = generatePkcePair();
  assert.ok(pkce.codeVerifier.length >= 43);
  assert.ok(pkce.codeChallenge.length >= 43);
  assert.notEqual(pkce.codeVerifier, pkce.codeChallenge);

  const { state, nonce } = createOAuthState('tiktok', pkce.codeVerifier);
  // Wrong nonce must fail AND consume state (single-use)
  assert.equal(consumeOAuthState(state, 'wrong-nonce').ok, false);
  assert.equal(consumeOAuthState(state, nonce).ok, false);

  const second = createOAuthState('instagram');
  const okRes = consumeOAuthState(second.state, second.nonce);
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.provider, 'instagram');
  }
  // Replay must fail
  assert.equal(consumeOAuthState(second.state, second.nonce).ok, false);

  const sid = saveProviderSession(undefined, 'youtube', 'tok_secret_123', {
    provider: 'youtube',
    displayName: 'ClipFlow Channel',
    accountId: 'UC123',
    connectedAt: '2026-12-23T00:00:00Z',
  });
  const connected = getConnectedAccounts(sid);
  assert.equal(connected.youtube?.displayName, 'ClipFlow Channel');
  assert.ok(!JSON.stringify(connected).includes('tok_secret_123'));

  removeProviderFromSession(sid, 'youtube');
  assert.equal(getConnectedAccounts(sid).youtube, undefined);

  const html = renderOAuthCallbackHtml(false, 'facebook', '<script>alert(1)</script>');
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('\\u003cscript>alert(1)\\u003c/script>'));
  assert.ok(html.includes('window.location.origin'));
});

test('oauthHelpers safely manages Settings credentials with masking, validation, and env precedence', () => {
  assert.equal(sanitizeOAuthCredential('  id_123456  '), 'id_123456');
  assert.equal(sanitizeOAuthCredential('bad\nvalue'), null);
  assert.equal(sanitizeOAuthCredential(''), null);
  assert.equal(maskOAuthClientId('1234567890abcd'), '••••abcd');
  assert.equal(maskOAuthClientId('short'), '••••');

  const bad = setRuntimeProviderCredentials('instagram', 'bad\nid', 'secret_val', { persist: false });
  assert.equal(bad.ok, false);

  const prevId = process.env.INSTAGRAM_CLIENT_ID;
  const prevSecret = process.env.INSTAGRAM_CLIENT_SECRET;
  const prevConfigId = process.env.INSTAGRAM_CONFIG_ID;
  delete process.env.INSTAGRAM_CLIENT_ID;
  delete process.env.INSTAGRAM_CLIENT_SECRET;
  delete process.env.INSTAGRAM_CONFIG_ID;

  try {
    const saved = setRuntimeProviderCredentials('instagram', 'ig_app_998877', 'super_secret_xyz', {
      persist: false,
      configId: 'cfg_1234567890',
    });
    assert.equal(saved.ok, true);
    if (saved.ok) {
      assert.equal(saved.hasConfigId, true);
    }
    const status = getProviderConfigStatus('instagram');
    assert.equal(status.configured, true);
    assert.equal(status.source, 'settings');
    assert.equal(status.clientIdHint, '••••8877');
    assert.equal(status.hasConfigId, true);
    assert.equal(status.configIdHint, '••••7890');
    assert.ok(!JSON.stringify(status).includes('super_secret_xyz'));
    assert.ok(!JSON.stringify(status).includes('ig_app_998877'));
    assert.ok(!JSON.stringify(status).includes('cfg_1234567890'));
    assert.ok(status.consoleUrl.startsWith('https://developers.facebook.com/'));

    // Env vars always take precedence over Settings store
    process.env.INSTAGRAM_CLIENT_ID = 'env_client_1111';
    process.env.INSTAGRAM_CLIENT_SECRET = 'env_secret_2222';
    process.env.INSTAGRAM_CONFIG_ID = 'env_cfg_9999';
    const envResolved = resolveProviderCredentials('instagram');
    assert.equal(envResolved?.source, 'env');
    assert.equal(envResolved?.clientId, 'env_client_1111');
    assert.equal(envResolved?.configId, 'env_cfg_9999');

    delete process.env.INSTAGRAM_CLIENT_ID;
    delete process.env.INSTAGRAM_CLIENT_SECRET;
    delete process.env.INSTAGRAM_CONFIG_ID;
    clearRuntimeProviderCredentials('instagram', { persist: false });
    assert.equal(getProviderConfigStatus('instagram').configured, false);
    assert.equal(getProviderConfigStatus('instagram').hasConfigId, false);
  } finally {
    if (prevId === undefined) delete process.env.INSTAGRAM_CLIENT_ID;
    else process.env.INSTAGRAM_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.INSTAGRAM_CLIENT_SECRET;
    else process.env.INSTAGRAM_CLIENT_SECRET = prevSecret;
    if (prevConfigId === undefined) delete process.env.INSTAGRAM_CONFIG_ID;
    else process.env.INSTAGRAM_CONFIG_ID = prevConfigId;
    clearRuntimeProviderCredentials('instagram', { persist: false });
  }
});

test('OAUTH_PROVIDERS.instagram uses Facebook Login for Business IG_API_ONBOARDING and keeps pageTokens server-side', () => {
  const ig = OAUTH_PROVIDERS.instagram;
  assert.equal(ig.authorizeUrl, 'https://www.facebook.com/v27.0/dialog/oauth');
  assert.equal(ig.tokenUrl, 'https://graph.facebook.com/v27.0/oauth/access_token');
  assert.equal(ig.extraAuthParams?.display, 'page');
  assert.deepEqual(JSON.parse(ig.extraAuthParams?.extras || '{}'), {
    setup: { channel: 'IG_API_ONBOARDING' },
  });
  for (const s of [
    'instagram_basic',
    'instagram_content_publish',
    'instagram_manage_comments',
    'instagram_manage_insights',
    'pages_show_list',
    'pages_read_engagement',
  ]) {
    assert.ok(ig.scope.includes(s), `Missing scope: ${s}`);
  }

  const sid = saveProviderSession(
    undefined,
    'instagram',
    'user_tok_secret',
    {
      provider: 'instagram',
      displayName: '@first_ig',
      accountId: 'ig_1',
      pageId: 'page_1',
      pageName: 'First Page',
      instagramBusinessAccountId: 'ig_1',
      pages: [
        { pageId: 'page_1', pageName: 'First Page', instagramBusinessAccountId: 'ig_1', instagramUsername: 'first_ig' },
        { pageId: 'page_2', pageName: 'Second Page', instagramBusinessAccountId: 'ig_2', instagramUsername: 'second_ig' },
      ],
      connectedAt: '2026-12-23T00:00:00Z',
    },
    { page_1: 'page_secret_1', page_2: 'page_secret_2' }
  );

  const switched = selectInstagramPageInSession(sid, 'page_2');
  assert.equal(switched?.displayName, '@second_ig');
  assert.equal(switched?.instagramBusinessAccountId, 'ig_2');
  assert.equal(switched?.pageId, 'page_2');

  const safeInfo = getConnectedAccounts(sid).instagram;
  assert.equal(safeInfo?.displayName, '@second_ig');
  const serialized = JSON.stringify(safeInfo);
  assert.ok(!serialized.includes('user_tok_secret'));
  assert.ok(!serialized.includes('page_secret_1'));
  assert.ok(!serialized.includes('page_secret_2'));
  assert.equal(selectInstagramPageInSession(sid, 'unknown_page'), null);
  removeProviderFromSession(sid, 'instagram');
});

test('OAUTH_PROVIDERS.tiktok uses Login Kit for Web client_key without base64url PKCE', () => {
  const tt = OAUTH_PROVIDERS.tiktok;
  assert.equal(tt.authorizeUrl, 'https://www.tiktok.com/v2/auth/authorize/');
  assert.equal(tt.tokenUrl, 'https://open.tiktokapis.com/v2/oauth/token/');
  assert.equal(tt.clientIdParam, 'client_key');
  assert.equal(tt.scope, 'user.info.basic');
  assert.equal(Boolean(tt.usePkce), false);
});

test('sourceCategories auto-classifies debates vs campaigns, routes actions, and sorts correctly', () => {
  const ep001 = DEFAULT_SOURCES.find((s) => s.id === 'ep001')!;
  const ep002 = DEFAULT_SOURCES.find((s) => s.id === 'ep002')!;
  assert.ok(ep001 && ep002);

  // Debates with YouTube videos stay classified as 'debate' even with Content Rewards license text
  assert.equal(classifySourceCategory(ep001), 'debate');
  assert.equal(classifySourceCategory(ep002), 'debate');
  const ep001Action = resolveSourceWorkflowAction(ep001, 0);
  assert.equal(ep001Action.category, 'debate');
  assert.equal(ep001Action.hasVideo, true);
  assert.equal(ep001Action.recommendedAction, 'find_moments');

  // Campaign without direct video or clips routes to AI video generation
  const campaignNoVideo = {
    id: 'cr-101',
    title: 'AI Safety Rewards',
    url: 'https://contentrewards.com/campaigns/ai-safety',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-23T10:00:00Z',
  };
  assert.equal(classifySourceCategory(campaignNoVideo), 'campaign');
  const campGen = resolveSourceWorkflowAction(campaignNoVideo, 0);
  assert.equal(campGen.hasVideo, false);
  assert.equal(campGen.hasReferenceMedia, false);
  assert.equal(campGen.recommendedAction, 'generate_video');

  // Campaign with fetched reference images/videos flags hasReferenceMedia so UI builds from media instead of AI
  const campaignWithRefMedia = {
    ...campaignNoVideo,
    id: 'cr-101-media',
    campaignRules: {
      title: 'AI Safety Rewards',
      url: 'https://contentrewards.com/campaigns/ai-safety',
      license: 'Content Rewards — Repost permitted',
      permission: true,
      requiredHashtags: [],
      bannedContentRules: [],
      rulesSummary: 'Use official campaign photos.',
      urlAccessible: true,
      checkedAt: '2026-12-23T10:00:00Z',
      checks: [],
      referenceMaterials: [
        { url: 'https://cdn.example.com/keynote.jpg', kind: 'image' as const, title: 'Keynote Photo' },
      ],
    },
  };
  const campMediaAction = resolveSourceWorkflowAction(campaignWithRefMedia, 0);
  assert.equal(campMediaAction.hasReferenceMedia, true);
  assert.equal(campMediaAction.recommendedAction, 'generate_video');
  assert.ok(/media instead of AI/i.test(campMediaAction.reason));

  // Campaign with direct video URL or linked clips routes to find_moments
  const campaignWithVideo = {
    ...campaignNoVideo,
    id: 'cr-102',
    url: 'https://www.youtube.com/watch?v=campaign-clip-source',
    createdAt: '2026-12-23T11:00:00Z',
    category: 'campaign' as const,
  };
  assert.equal(classifySourceCategory(campaignWithVideo), 'campaign');
  assert.equal(resolveSourceWorkflowAction(campaignWithVideo, 0).recommendedAction, 'find_moments');
  assert.equal(resolveSourceWorkflowAction(campaignNoVideo, 2).recommendedAction, 'find_moments');

  // Explicit category override is always honored
  assert.equal(classifySourceCategory({ ...ep001, category: 'campaign' }), 'campaign');
  assert.equal(classifySourceCategory({ ...campaignNoVideo, category: 'debate' }), 'debate');

  // Sorting: Debates (permitted -> video first) before Campaigns (permitted -> missing video first)
  const debateNoVideo = {
    id: 'deb-no-vid',
    title: 'Debate ep. 9 — Notes Only',
    url: 'https://example.com/notes/ep9',
    license: 'Permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-24T00:00:00Z',
  };
  const debateBlocked = {
    id: 'deb-blocked',
    title: 'Debate ep. 10 — Blocked',
    url: 'https://www.youtube.com/watch?v=blocked-ep10',
    license: 'All rights reserved',
    permission: false,
    status: 'new' as const,
    createdAt: '2026-12-24T01:00:00Z',
  };
  const campaignBlocked = {
    ...campaignNoVideo,
    id: 'cr-blocked',
    permission: false,
    createdAt: '2026-12-24T02:00:00Z',
  };

  const sorted = sortSourcesByCategory(
    [campaignBlocked, campaignWithVideo, debateBlocked, debateNoVideo, campaignNoVideo, ep001],
    new Map()
  );
  assert.deepEqual(
    sorted.map((s) => s.id),
    ['ep001', 'deb-no-vid', 'deb-blocked', 'cr-101', 'cr-102', 'cr-blocked']
  );
});

test('resolveTopicFocusForSource links Topic Focus to its Debate theme or Campaign custom topic', () => {
  const ep001 = DEFAULT_SOURCES.find((s) => s.id === 'ep001')!;
  const ep002 = DEFAULT_SOURCES.find((s) => s.id === 'ep002')!;

  const cosmosFocus = resolveTopicFocusForSource(ep001, [], 'morality');
  assert.equal(cosmosFocus.category, 'debate');
  assert.equal(cosmosFocus.choice, 'cosmos');
  assert.equal(cosmosFocus.coreTopic, 'cosmos');
  assert.equal(cosmosFocus.isAutoLinked, true);
  assert.equal(cosmosFocus.matchType, 'debate_theme');

  const moralityFocus = resolveTopicFocusForSource(ep002, [], 'cosmos');
  assert.equal(moralityFocus.category, 'debate');
  assert.equal(moralityFocus.choice, 'morality');
  assert.equal(moralityFocus.coreTopic, 'morality');
  assert.equal(moralityFocus.isAutoLinked, true);

  const campaign = {
    id: 'cr-ai-safety',
    title: 'AI Safety Rewards',
    url: 'https://contentrewards.com/campaigns/ai-safety',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-23T10:00:00Z',
    campaignRules: {
      title: 'AI Safety Rewards',
      url: 'https://contentrewards.com/campaigns/ai-safety',
      license: 'Content Rewards — Repost permitted',
      permission: true,
      requiredHashtags: ['#AISafety'],
      bannedContentRules: [],
      rulesSummary: 'Balanced clips on AI alignment.',
      urlAccessible: true,
      checkedAt: '2026-12-23T10:00:00Z',
      checks: [],
      suggestedTopics: [{ label: 'AI Alignment', tag: '#topic_ai_alignment' }],
    },
  };
  const savedTopics = [
    {
      id: 'ct_ai_alignment',
      label: 'AI Alignment',
      labelAr: 'مواءمة الذكاء الاصطناعي',
      tag: '#topic_ai_alignment',
      sourceId: 'cr-ai-safety',
      campaignName: 'AI Safety Rewards',
      createdAt: '2026-12-23T10:01:00Z',
    },
    {
      id: 'ct_unrelated',
      label: 'Sports Tech',
      labelAr: 'تقنية الرياضة',
      tag: '#topic_sports_tech',
      sourceId: 'cr-other',
      campaignName: 'Other Campaign',
      createdAt: '2026-12-23T10:02:00Z',
    },
  ];

  const linkedList = getLinkedCampaignTopicsForSource(campaign, savedTopics);
  assert.deepEqual(linkedList.map((t) => t.id), ['ct_ai_alignment']);

  const campFocus = resolveTopicFocusForSource(campaign, savedTopics, 'cosmos');
  assert.equal(campFocus.category, 'campaign');
  assert.equal(campFocus.choice, 'custom:ct_ai_alignment');
  assert.equal(campFocus.themePreference, 'any');
  assert.equal(campFocus.customTopic?.id, 'ct_ai_alignment');
  assert.equal(campFocus.isAutoLinked, true);
  assert.equal(campFocus.matchType, 'campaign_topic');

  // Matches by campaignName even if sourceId differs
  const campFocusByName = resolveTopicFocusForSource(
    { ...campaign, id: 'cr-renamed' },
    savedTopics,
    'cosmos'
  );
  assert.equal(campFocusByName.choice, 'custom:ct_ai_alignment');
  assert.equal(campFocusByName.isAutoLinked, true);

  // Neutral source with no matching topic falls back cleanly without claiming auto-link
  const genericSource = {
    id: 'src-generic',
    title: 'Weekly Roundup',
    url: 'https://example.com/roundup',
    license: 'Permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-24T00:00:00Z',
  };
  const fallback = resolveTopicFocusForSource(genericSource, savedTopics, 'evolution');
  assert.equal(fallback.choice, 'evolution');
  assert.equal(fallback.isAutoLinked, false);
  assert.equal(fallback.matchType, 'fallback');
});

test('slideshow engine summarizes debates/campaigns and builds neutral, normalized 9:16 decks', () => {
  const ep001 = DEFAULT_SOURCES.find((s) => s.id === 'ep001')!;
  const debateSummary = summarizeSourceSubject(ep001, [], 'en', 'any');
  assert.equal(debateSummary.category, 'debate');
  assert.equal(debateSummary.confidence, 'high');
  assert.equal(debateSummary.linkedTopicTag, '#topic_cosmos');
  assert.ok(debateSummary.summary.toLowerCase().includes('universe'));
  assert.ok(debateSummary.keyPoints.length >= 2);
  assert.ok(debateSummary.coreQuestion.endsWith('?'));

  const campaign = {
    id: 'cr-climate',
    title: 'Clean Energy Rewards',
    url: 'https://contentrewards.com/campaigns/clean-energy',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-24T00:00:00Z',
    campaignRules: {
      title: 'Clean Energy Rewards',
      url: 'https://contentrewards.com/campaigns/clean-energy',
      license: 'Content Rewards — Repost permitted',
      permission: true,
      cpmUsd: 2.25,
      submissionWindowMin: 30,
      requiredHashtags: ['#CleanEnergy', '#Solar'],
      bannedContentRules: ['No mocking speakers'],
      rulesSummary: 'Highlight balanced perspectives on grid storage, solar adoption, and energy costs.',
      urlAccessible: true,
      checkedAt: '2026-12-24T00:00:00Z',
      checks: [],
    },
  };
  const campSummary = summarizeSourceSubject(campaign, [], 'en', 'any');
  assert.equal(campSummary.category, 'campaign');
  assert.equal(campSummary.confidence, 'high');
  assert.ok(campSummary.summary.includes('grid storage'));
  assert.ok(campSummary.requiredHashtags.includes('#CleanEnergy'));
  assert.ok(campSummary.keyPoints.some((p) => p.includes('$2.25')));

  const deck = buildOfflineSlideshowDeck({
    source: campaign,
    language: 'en',
    slideCount: 6,
    themeId: 'cobalt',
  });
  assert.equal(deck.slides.length, 6);
  assert.equal(deck.themeId, 'cobalt');
  assert.equal(deck.source, 'offline');
  assert.equal(deck.slides[0].role, 'hook');
  assert.equal(deck.slides[deck.slides.length - 1].role, 'cta');
  assert.ok(getSlideshowTotalDurationSec(deck.slides) >= 18);

  const deckAr = buildOfflineSlideshowDeck({
    source: ep001,
    language: 'ar',
    slideCount: 5,
    themeId: 'warm_sand',
  });
  assert.equal(deckAr.slides.length, 5);
  assert.ok(/[\u0600-\u06FF]/.test(deckAr.slides[0].headline));

  const reordered = reorderSlides(deck.slides, 0, 2);
  assert.equal(reordered[2].id, deck.slides[0].id);

  // Normalization rejects invalid roles/durations safely and falls back cleanly on malformed input
  const fallbackSame = normalizeSlideshowDeck({ slides: [] }, deck);
  assert.equal(fallbackSame.source, 'offline');

  const normalized = normalizeSlideshowDeck(
    {
      title: 'Solar Debate Carousel',
      subjectSummary: 'Explores solar costs and grid reliability fairly.',
      themeId: 'invalid_theme',
      hashtags: ['Solar', '#Grid'],
      slides: [
        { role: 'hook', badge: 'HOOK', headline: 'Can solar power run the grid?', body: 'Two views.', durationSec: 20 },
        { role: 'side_a', badge: 'A', headline: 'Falling costs', body: 'Panels and batteries dropped sharply.', durationSec: 0.5 },
        { role: 'bad_role', badge: 'B', headline: 'Storage limits', body: 'Peak evenings still need backup.', durationSec: 4 },
        { role: 'cta', badge: 'END', headline: 'What do you think?', body: 'Comment respectfully.', durationSec: 3 },
      ],
    },
    deck
  );
  assert.equal(normalized.source, 'ai');
  assert.equal(normalized.themeId, 'cobalt');
  assert.equal(normalized.slides.length, 4);
  assert.equal(normalized.slides[0].durationSec, 8);
  assert.equal(normalized.slides[1].durationSec, 2);
  assert.equal(normalized.slides[2].role, 'about');
  assert.ok(normalized.hashtags.includes('#Solar'));
});

test('weekly theme and caption transcript excerpt auto-link to matching debate or campaign', () => {
  const ep001 = DEFAULT_SOURCES.find((s) => s.id === 'ep001')!;
  const ep002 = DEFAULT_SOURCES.find((s) => s.id === 'ep002')!;

  const matchedCosmos = findBestSourceForTheme(DEFAULT_SOURCES, 'cosmos', []);
  assert.equal(matchedCosmos?.id, 'ep001');

  const matchedMorality = findBestSourceForTheme(DEFAULT_SOURCES, 'morality', []);
  assert.equal(matchedMorality?.id, 'ep002');

  const matchedAny = findBestSourceForTheme(DEFAULT_SOURCES, 'any', []);
  assert.equal(matchedAny?.id, 'ep001');
  assert.equal(findBestSourceForTheme([], 'cosmos', []), null);

  const debateThemeLink = resolveWeeklyThemeFromSource(ep001, [], 'morality');
  assert.equal(debateThemeLink.theme, 'cosmos');
  assert.equal(debateThemeLink.sourceId, 'ep001');
  assert.equal(debateThemeLink.category, 'debate');
  assert.equal(debateThemeLink.customTopic, null);

  const campaign = {
    id: 'cr-solar',
    title: 'Solar Grid Rewards',
    url: 'https://contentrewards.com/campaigns/solar-grid',
    license: 'Content Rewards — Repost permitted',
    permission: true,
    status: 'new' as const,
    createdAt: '2026-12-24T00:00:00Z',
    campaignRules: {
      title: 'Solar Grid Rewards',
      url: 'https://contentrewards.com/campaigns/solar-grid',
      license: 'Content Rewards — Repost permitted',
      permission: true,
      rulesSummary: 'Compare utility solar adoption costs with long-term battery grid resilience.',
      requiredHashtags: ['#SolarGrid'],
      bannedContentRules: [],
      urlAccessible: true,
      checkedAt: '2026-12-24T00:00:00Z',
      checks: [],
    },
  };
  const campaignTopics = [
    {
      id: 'ct_solar_grid',
      label: 'Solar Grid',
      labelAr: 'شبكة الطاقة الشمسية',
      tag: '#topic_solar_grid',
      sourceId: 'cr-solar',
      campaignName: 'Solar Grid Rewards',
      createdAt: '2026-12-24T00:00:00Z',
    },
  ];
  const campThemeLink = resolveWeeklyThemeFromSource(campaign, campaignTopics, 'cosmos');
  assert.equal(campThemeLink.theme, 'cosmos');
  assert.equal(campThemeLink.sourceId, 'cr-solar');
  assert.equal(campThemeLink.category, 'campaign');
  assert.equal(campThemeLink.customTopic?.id, 'ct_solar_grid');

  const nullThemeLink = resolveWeeklyThemeFromSource(null, [], 'evolution');
  assert.equal(nullThemeLink.theme, 'evolution');
  assert.equal(nullThemeLink.sourceId, null);
  assert.equal(nullThemeLink.customTopic, null);

  const excerptEn = buildSourceCaptionExcerpt(ep001, [], 'en', 'cosmos');
  assert.ok(excerptEn.length > 20);
  assert.ok(excerptEn.includes('?'));
  assert.ok(chunkCaptions(excerptEn, 3).length >= 3);

  const excerptAr = buildSourceCaptionExcerpt(ep001, [], 'ar', 'cosmos');
  assert.ok(/[\u0600-\u06FF]/.test(excerptAr));
  assert.ok(chunkCaptions(excerptAr, 3).length >= 3);

  const campExcerpt = buildSourceCaptionExcerpt(campaign, campaignTopics, 'en', 'cosmos');
  assert.ok(campExcerpt.toLowerCase().includes('solar'));
  assert.ok(chunkCaptions(campExcerpt, 3).length >= 3);
});

test('Android PWA helpers parse launcher shortcuts, detect platforms, and build packaging commands', () => {
  assert.deepEqual(parseLaunchAction('?action=new-clip'), {
    screen: null,
    openNewClip: true,
  });
  assert.deepEqual(parseLaunchAction('?screen=sources'), {
    screen: 'sources',
    openNewClip: false,
  });
  assert.deepEqual(parseLaunchAction('?screen=invalid&action=other'), {
    screen: null,
    openNewClip: false,
  });

  assert.equal(isAndroidUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0'), true);
  assert.equal(isAndroidUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X)'), false);
  assert.equal(isIOSUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), true);
  assert.equal(isIOSUserAgent('Mozilla/5.0 (Linux; Android 14)'), false);

  const guide = buildAndroidPackageCommands('https://ais-pre-example.run.app/settings?x=1');
  assert.equal(guide.origin, 'https://ais-pre-example.run.app');
  assert.equal(guide.manifestUrl, 'https://ais-pre-example.run.app/manifest.webmanifest');
  assert.ok(guide.bubblewrapInitCmd.includes(guide.manifestUrl));
  assert.ok(guide.pwaBuilderUrl.includes(encodeURIComponent(guide.origin)));

  const unsafeGuide = buildAndroidPackageCommands('javascript:alert(1)');
  assert.equal(unsafeGuide.origin, 'https://your-app-domain.com');
});

test('androidWorkflow validates package ID/SHA-256, tracks progress, and emits valid TWA/CI files', () => {
  const validSha = Array.from({ length: 32 }, () => 'AA').join(':');
  assert.equal(isValidAndroidPackageId('com.cliptoflow.app'), true);
  assert.equal(isValidAndroidPackageId('Bad.ID'), false);
  assert.equal(isValidAndroidPackageId('singleword'), false);
  assert.equal(isValidSha256Fingerprint(validSha), true);
  assert.equal(isValidSha256Fingerprint('AA:BB'), false);

  const cfg = createDefaultAndroidWorkflow('https://ais-pre-example.run.app');
  const initialValidation = validateAndroidConfig(cfg);
  assert.equal(initialValidation.valid, true);
  assert.ok(initialValidation.warnings.length >= 1);

  const initialProgress = computeAndroidWorkflowProgress(cfg);
  assert.equal(initialProgress.totalCount, 6);
  assert.equal(initialProgress.steps.find((s) => s.id === 'vision')?.status, 'done');
  assert.equal(initialProgress.steps.find((s) => s.id === 'signing')?.status, 'pending');

  const invalidCfg = { ...cfg, packageId: 'INVALID', shortName: 'ThisNameIsWayTooLong' };
  const badValidation = validateAndroidConfig(invalidCfg);
  assert.equal(badValidation.valid, false);
  assert.ok(badValidation.errors.length >= 2);

  const signedCfg = { ...cfg, sha256Fingerprint: validSha };
  const twa = generateTwaManifest(signedCfg) as {
    packageId: string;
    host: string;
    fingerprints: Array<{ value: string }>;
    shortcuts: unknown[];
  };
  assert.equal(twa.packageId, 'com.cliptoflow.app');
  assert.equal(twa.host, 'ais-pre-example.run.app');
  assert.equal(twa.fingerprints[0].value, validSha);
  assert.equal(twa.shortcuts.length, 4);

  const links = generateAssetLinksJson(signedCfg) as Array<{
    target: { package_name: string; sha256_cert_fingerprints: string[] };
  }>;
  assert.equal(links[0].target.package_name, 'com.cliptoflow.app');
  assert.equal(links[0].target.sha256_cert_fingerprints[0], validSha);

  const placeholderLinks = generateAssetLinksJson(cfg) as Array<{
    target: { sha256_cert_fingerprints: string[] };
  }>;
  assert.equal(placeholderLinks[0].target.sha256_cert_fingerprints[0], '<YOUR_SHA256_FINGERPRINT>');

  const yaml = generateGitHubAndroidWorkflowYaml(signedCfg);
  assert.ok(yaml.includes('bubblewrap'));
  assert.ok(yaml.includes('ANDROID_KEYSTORE_BASE64'));

  const guideEn = generateAndroidBuildGuideMarkdown(signedCfg, false);
  const guideAr = generateAndroidBuildGuideMarkdown(signedCfg, true);
  assert.ok(guideEn.includes('PWABuilder'));
  assert.ok(/[\u0600-\u06FF]/.test(guideAr));
});

test('buildWeeklyAutoQueue creates 5 balanced neutral Review clips mixing Debates and Campaigns across languages', () => {
  const bilingualBatch = buildWeeklyAutoQueue({
    sources: DEFAULT_SOURCES,
    winningTheme: 'cosmos',
    publishTimes: ['12:00', '18:00', '21:00'],
    uiLanguage: 'bilingual',
    count: 5,
    mode: 'double_down',
    existingClips: DEFAULT_CLIPS,
  });
  assert.equal(bilingualBatch.length, 5);
  for (const clip of bilingualBatch) {
    assert.equal(clip.status, 'review');
    assert.ok(clip.hook.length <= 80);
    assert.ok(clip.transcriptSnippet.length > 0);
    assert.equal(checkNeutrality(clip.hook, clip.caption, DEFAULT_BANNED_WORDS).ok, true);
  }
  const hasArabic = bilingualBatch.some((c) => /[\u0600-\u06FF]/.test(c.hook));
  const hasEnglish = bilingualBatch.some((c) => /[a-zA-Z]{3,}/.test(c.hook));
  assert.equal(hasArabic, true);
  assert.equal(hasEnglish, true);

  const arBatch = buildWeeklyAutoQueue({
    sources: DEFAULT_SOURCES,
    winningTheme: 'morality',
    publishTimes: ['18:00'],
    uiLanguage: 'ar',
    count: 4,
    mode: 'balanced',
  });
  assert.equal(arBatch.length, 4);
  assert.ok(arBatch.every((c) => /[\u0600-\u06FF]/.test(c.hook)));
});

test('firestoreSync helpers sanitize IDs, strip undefined fields, clamp bounds, and omit secret keys', () => {
  assert.equal(sanitizeFirestoreId('clip/01 bad id!'), 'clip_01_bad_id_');
  assert.ok(sanitizeFirestoreId('').startsWith('item_'));

  const settingsPayload = toFirestoreSettings(
    'user_123',
    {
      ...DEFAULT_SETTINGS,
      topicWindowDays: 999,
      apiKeys: {
        anthropicKey: 'secret-anthropic',
        openaiKey: 'secret-openai',
        instagramToken: 'secret-ig',
        facebookToken: '',
        tiktokToken: '',
        youtubeApiKey: '',
      },
      mcp: { enabled: true, serverLabel: 'MCP', serverUrl: 'https://mcp.local', authToken: 'tok', notes: '' },
    },
    'Today, 12:00'
  );
  assert.equal(settingsPayload.ownerId, 'user_123');
  assert.equal(settingsPayload.topicWindowDays, 30);
  assert.equal('apiKeys' in settingsPayload, false);
  assert.equal('mcp' in settingsPayload, false);
  assert.equal('socialLinks' in settingsPayload, false);
  assert.equal('aiLinks' in settingsPayload, false);

  const clipPayload = toFirestoreClip('user_123', {
    ...DEFAULT_CLIPS[0],
    id: 'bad/id with spaces',
    views: -50,
    durationSec: 9999,
    permalink: undefined,
  });
  assert.equal(clipPayload.id, 'bad_id_with_spaces');
  assert.equal(clipPayload.views, 0);
  assert.equal(clipPayload.durationSec, 3600);
  assert.equal('permalink' in clipPayload, false);

  const sourcePayload = toFirestoreSource('user_123', {
    id: 'cr-696777',
    title: 'Campaign Test',
    url: 'https://contentrewards.com/campaigns/test',
    license: 'Permitted',
    permission: true,
    status: 'new',
    category: 'campaign',
    createdAt: '2026-12-27T07:50:00Z',
    campaignRules: {
      title: 'Campaign Test',
      url: 'https://contentrewards.com/campaigns/test',
      license: 'Permitted',
      permission: true,
      cpmUsd: undefined,
      submissionWindowMin: undefined,
      requiredHashtags: ['#test'],
      bannedContentRules: [],
      rulesSummary: 'Summary',
      urlAccessible: true,
      checkedAt: '2026-12-27T07:50:00Z',
      checks: [{ label: 'Repost', status: 'pass', detail: 'OK' }],
      suggestedTopics: [{ label: 'Topic A', labelAr: undefined, tag: '#topic_a' }],
      referenceMaterials: [{ url: 'https://example.com/brief.pdf', kind: 'doc', title: 'Brief', source: undefined }],
    },
  });
  const rules = sourcePayload.campaignRules as Record<string, unknown>;
  assert.equal('submissionWindowMin' in rules, false);
  assert.equal('cpmUsd' in rules, false);
  const topics = rules.suggestedTopics as Array<Record<string, unknown>>;
  assert.equal('labelAr' in topics[0], false);
  const refs = rules.referenceMaterials as Array<Record<string, unknown>>;
  assert.equal('source' in refs[0], false);
  assert.deepEqual(stripUndefinedDeep({ a: 1, b: undefined, c: [1, undefined, { d: undefined, e: 'ok' }] }), {
    a: 1,
    c: [1, { e: 'ok' }],
  });
});

test('buildQuickSharePayload formats safe URLs and platform-ready captions for TikTok, Instagram, and YouTube', () => {
  assert.deepEqual(
    QUICK_SHARE_PLATFORMS.map((p) => p.id),
    ['tiktok', 'instagram', 'youtube']
  );

  const sample = {
    hook: 'Can science explain where the universe came from?',
    caption: 'Two respectful views in 34 seconds. Do you agree?',
    hashtags: ['#topic_cosmos', 'debate'],
    permalink: 'https://www.instagram.com/reel/abc123/',
  };

  const tt = buildQuickSharePayload(sample, 'tiktok');
  assert.equal(tt.url, 'https://www.tiktok.com/tiktokstudio/upload');
  assert.ok(tt.copyText.includes('#topic_cosmos #debate'));
  assert.ok(!tt.copyText.includes('#Shorts'));
  assert.ok(tt.shareText.includes('https://www.instagram.com/reel/abc123/'));

  const ig = buildQuickSharePayload(sample, 'instagram', '@clipflowma');
  assert.equal(ig.url, 'https://www.instagram.com/clipflowma');

  const unsafeIg = buildQuickSharePayload(sample, 'instagram', 'javascript:alert(1)');
  assert.equal(unsafeIg.url, 'https://www.instagram.com/');

  const yt = buildQuickSharePayload(sample, 'youtube');
  assert.equal(yt.url, 'https://studio.youtube.com/');
  assert.ok(yt.copyText.includes('#Shorts'));
});

test('checkDuplicateHook catches exact/similar hooks, allows unique hooks, and respects ignoreRejected', () => {
  const exact = checkDuplicateHook('Can science explain where the universe came from?', DEFAULT_CLIPS, 0.8, true);
  assert.equal(exact.isDuplicate, true);
  assert.equal(exact.similarity, 1);
  assert.equal(exact.matchedClipId, 'clip-001');

  const near = checkDuplicateHook('Can science explain where the universe came from today?', DEFAULT_CLIPS, 0.8, true);
  assert.equal(near.isDuplicate, true);
  assert.ok(near.similarity >= 0.8);

  const unique = checkDuplicateHook('How do different societies teach critical thinking in schools?', DEFAULT_CLIPS, 0.8, true);
  assert.equal(unique.isDuplicate, false);
  assert.ok(unique.similarity < 0.8);

  const rejectedClips = [
    { ...DEFAULT_CLIPS[0], id: 'rej-1', status: 'rejected' as const, hook: 'Why do humans debate free will?' },
  ];
  assert.equal(checkDuplicateHook('Why do humans debate free will?', rejectedClips, 0.8, true).isDuplicate, false);
  assert.equal(checkDuplicateHook('Why do humans debate free will?', rejectedClips, 0.8, false).isDuplicate, true);
});

test('migratePipelineNodes upgrades legacy 11/12-node arrays to 18 nodes idempotently and preserves custom config', () => {
  const excludedKinds = new Set([
    'topic_finder',
    'duplicate_check',
    'campaign_check',
    'approval_gate',
    'cross_publish',
    'submission_tracker',
    'error_handler',
  ]);
  const legacy11 = createDefaultNodes()
    .filter((n) => !excludedKinds.has(n.kind))
    .map((n, idx) =>
      n.kind === 'hook'
        ? { ...n, order: idx + 1, config: { ...n.config, sample_hook: 'Custom preserved hook?' } }
        : { ...n, order: idx + 1 }
    );
  assert.equal(legacy11.length, 11);

  const upgraded = migratePipelineNodes(legacy11);
  assert.equal(upgraded.length, 18);
  assert.equal(upgraded.find((n) => n.kind === 'hook')?.config.sample_hook, 'Custom preserved hook?');
  assert.equal(upgraded.find((n) => n.kind === 'topic_finder')?.order, 4);
  assert.equal(upgraded.find((n) => n.kind === 'duplicate_check')?.order, 7);
  assert.equal(upgraded.find((n) => n.kind === 'campaign_check')?.order, 11);
  assert.equal(upgraded.find((n) => n.kind === 'approval_gate')?.order, 12);
  assert.equal(upgraded.find((n) => n.kind === 'cross_publish')?.order, 14);
  assert.equal(upgraded.find((n) => n.kind === 'submission_tracker')?.order, 15);
  assert.equal(upgraded.find((n) => n.kind === 'error_handler')?.order, 18);

  const secondPass = migratePipelineNodes(upgraded);
  assert.equal(secondPass.length, 18);
});

test('referenceMaterials extracts, classifies, filters unsafe URLs, and merges docs, videos, and images', () => {
  assert.equal(classifyReferenceMaterialUrl('https://docs.google.com/document/d/abc123/edit'), 'doc');
  assert.equal(classifyReferenceMaterialUrl('https://example.com/assets/brand-kit.pdf'), 'doc');
  assert.equal(classifyReferenceMaterialUrl('https://drive.google.com/drive/folders/raw123', 'Raw video clips'), 'video');
  assert.equal(classifyReferenceMaterialUrl('https://www.youtube.com/watch?v=xyz123'), 'video');
  assert.equal(classifyReferenceMaterialUrl('https://cdn.example.com/logo.png'), 'image');
  assert.equal(classifyReferenceMaterialUrl('javascript:alert(1)'), null);
  assert.equal(classifyReferenceMaterialUrl('http://127.0.0.1/secret.pdf'), null);
  assert.equal(classifyReferenceMaterialUrl('https://example.com/login'), null);

  const html = `
    <html>
      <head>
        <meta property="og:image" content="https://cdn.example.com/campaign-cover.jpg" />
        <meta property="og:video" content="/videos/intro.mp4" />
      </head>
      <body>
        <a href="https://docs.google.com/document/d/brief123/edit"><b>Campaign Brief Doc</b></a>
        <a href="https://www.youtube.com/watch?v=footage999">Source Podcast Episode</a>
        <a href="https://example.com/login">Sign in</a>
        <a href="javascript:alert(1)">Bad link</a>
        <img src="https://cdn.example.com/brand-logo.png" alt="Brand Logo Pack" width="400" height="400" />
        <img src="https://cdn.example.com/favicon-16x16.png" alt="icon" width="16" height="16" />
        <img src="data:image/png;base64,AAAA" alt="inline" />
      </body>
    </html>
  `;
  const fromHtml = extractReferenceMaterialsFromHtml(html, 'https://contentrewards.com/campaigns/debate-s2');
  assert.ok(fromHtml.some((r) => r.kind === 'doc' && r.title === 'Campaign Brief Doc'));
  assert.ok(fromHtml.some((r) => r.kind === 'video' && r.url === 'https://contentrewards.com/videos/intro.mp4'));
  assert.ok(fromHtml.some((r) => r.kind === 'video' && r.url.includes('youtube.com/watch?v=footage999')));
  assert.ok(fromHtml.some((r) => r.kind === 'image' && r.title === 'Brand Logo Pack'));
  assert.ok(fromHtml.every((r) => !r.url.includes('login') && !r.url.includes('favicon') && !r.url.startsWith('data:')));

  const rulesText = `
    Campaign: Creator Debate S2
    Reposting permitted. $2.00 CPM. Submit within 30 minutes.
    Brand Guidelines: https://notion.so/creator/Brand-Guidelines-123
    Raw Footage: https://drive.google.com/drive/folders/footage123,
    Overlay PNG: https://cdn.example.com/overlay.png)
  `;
  const fromText = extractReferenceMaterialsFromText(rulesText, 'https://contentrewards.com/campaigns/debate-s2');
  assert.equal(fromText.filter((r) => r.kind === 'doc').length, 1);
  assert.equal(fromText.filter((r) => r.kind === 'video').length, 1);
  assert.equal(fromText.filter((r) => r.kind === 'image').length, 1);
  assert.ok(fromText.find((r) => r.kind === 'image')?.url.endsWith('/overlay.png'));

  const merged = mergeReferenceMaterials(
    [{ url: 'https://docs.google.com/document/d/brief123/edit', kind: 'doc', title: 'docs.google.com (Document)' }],
    fromHtml
  );
  const matchingDocs = merged.filter((r) => r.url.includes('brief123'));
  assert.equal(matchingDocs.length, 1);
  assert.equal(matchingDocs[0].title, 'Campaign Brief Doc');

  const safeOnly = sanitizeReferenceMaterials([
    { url: 'http://169.254.169.254/latest/meta-data/', kind: 'doc', title: 'Metadata' },
    { url: 'https://example.com/guide.pdf', kind: 'doc', title: 'Guide PDF' },
  ]);
  assert.equal(safeOnly.length, 1);
  assert.equal(safeOnly[0].title, 'Guide PDF');

  const offline = buildOfflineCampaignInspection('https://contentrewards.com/campaigns/debate-s2', rulesText);
  assert.equal(offline.referenceMaterials?.length, 3);
  assert.ok(offline.checks.some((c) => c.label === 'Reference materials' && c.status === 'pass'));
});

test('referenceMaterials media helpers filter unsafe/SVG assets, partition direct media, and enrich campaign briefs', () => {
  assert.equal(isDirectRenderableImageUrl('https://cdn.example.com/cover.jpg'), true);
  assert.equal(isDirectRenderableImageUrl('https://cdn.example.com/overlay.webp?w=1080'), true);
  assert.equal(isDirectRenderableImageUrl('https://cdn.example.com/logo.svg'), false);
  assert.equal(isDirectRenderableImageUrl('javascript:alert(1)'), false);
  assert.equal(isDirectRenderableImageUrl('http://127.0.0.1/internal.png'), false);

  assert.equal(isDirectRenderableVideoUrl('https://cdn.example.com/raw-clip.mp4'), true);
  assert.equal(isDirectRenderableVideoUrl('https://cdn.example.com/broll.webm?v=2'), true);
  assert.equal(isDirectRenderableVideoUrl('https://www.youtube.com/watch?v=abc123'), false);
  assert.equal(isDirectRenderableVideoUrl('http://169.254.169.254/clip.mp4'), false);

  const partitioned = partitionReferenceMaterials([
    { url: 'https://docs.google.com/document/d/abc/edit', kind: 'doc', title: 'Brand Guidelines' },
    { url: 'https://cdn.example.com/broll.mp4', kind: 'video', title: 'Raw B-roll' },
    { url: 'https://www.youtube.com/watch?v=xyz', kind: 'video', title: 'Podcast Episode' },
    { url: 'https://cdn.example.com/cover.png', kind: 'image', title: 'Cover Art' },
    { url: 'https://cdn.example.com/vector.svg', kind: 'image', title: 'SVG Logo' },
    { url: 'http://127.0.0.1/secret.png', kind: 'image', title: 'Blocked Local' },
  ]);
  assert.equal(partitioned.docs.length, 1);
  assert.equal(partitioned.videos.length, 2);
  assert.equal(partitioned.directVideos.length, 1);
  assert.equal(partitioned.directVideos[0].title, 'Raw B-roll');
  assert.equal(partitioned.images.length, 2);
  assert.equal(partitioned.directImages.length, 1);
  assert.equal(partitioned.directImages[0].title, 'Cover Art');

  const proxyUrl = buildReferenceProxyUrl('https://cdn.example.com/cover.png?a=1&b=2');
  assert.equal(
    proxyUrl,
    '/api/proxy-reference-media?url=https%3A%2F%2Fcdn.example.com%2Fcover.png%3Fa%3D1%26b%3D2'
  );

  const brief = buildCampaignVideoBrief({
    id: 'cr-ref-1',
    title: 'Creator Debate S2',
    url: 'https://contentrewards.com/campaigns/debate-s2',
    license: 'Permitted',
    permission: true,
    status: 'new',
    createdAt: '2026-12-22T00:00:00Z',
    campaignRules: {
      title: 'Creator Debate S2',
      url: 'https://contentrewards.com/campaigns/debate-s2',
      license: 'Permitted',
      permission: true,
      requiredHashtags: ['#DebateS2'],
      bannedContentRules: [],
      rulesSummary: 'Focus on respectful dialogue.',
      urlAccessible: true,
      checkedAt: '2026-12-22T00:00:00Z',
      checks: [],
      referenceMaterials: [
        { url: 'https://docs.google.com/document/d/abc/edit', kind: 'doc', title: 'Brand Guidelines' },
        { url: 'https://cdn.example.com/cover.png', kind: 'image', title: 'Cover Art' },
      ],
    },
  });
  assert.ok(brief.includes('Refs: Brand Guidelines, Cover Art'));
});

test('referenceMaterials detects required source footage, resolves Drive/Dropbox downloads, and sanitizes filenames', () => {
  assert.equal(isSourceFootageRequired('Source footage required', 'https://cdn.example.com/clip.mp4'), true);
  assert.equal(isSourceFootageRequired('Raw Footage Pack', 'https://drive.google.com/drive/folders/abc123'), true);
  assert.equal(isSourceFootageRequired('لقطات خام مطلوبة', 'https://cdn.example.com/raw.mp4'), true);
  assert.equal(isSourceFootageRequired('Brand Logo PNG', 'https://cdn.example.com/logo.png'), false);

  assert.equal(
    resolveDirectDownloadUrl('https://cdn.example.com/source-clip.mp4'),
    'https://cdn.example.com/source-clip.mp4'
  );
  assert.equal(
    resolveDirectDownloadUrl('https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRs/view?usp=sharing'),
    'https://drive.google.com/uc?export=download&id=1aBcDeFgHiJkLmNoPqRs'
  );
  assert.equal(
    resolveDirectDownloadUrl('https://drive.google.com/drive/folders/1aBcDeFgHiJkLmNoPqRs'),
    null
  );
  assert.equal(
    resolveDirectDownloadUrl('https://www.dropbox.com/s/xyz123/raw-footage.mp4?dl=0'),
    'https://www.dropbox.com/s/xyz123/raw-footage.mp4?dl=1'
  );
  assert.equal(
    resolveDirectDownloadUrl('https://www.dropbox.com/scl/fi/abc123/clip?rlkey=xyz&raw=1'),
    'https://www.dropbox.com/scl/fi/abc123/clip?rlkey=xyz&dl=1'
  );
  assert.equal(
    resolveDirectDownloadUrl('https://dl.dropboxusercontent.com/scl/fi/abc123/clip?rlkey=xyz'),
    'https://dl.dropboxusercontent.com/scl/fi/abc123/clip?rlkey=xyz'
  );
  assert.equal(
    sanitizeDownloadFilename('Dropbox Video', 'video/x-m4v', 'https://www.dropbox.com/scl/fi/abc123/clip'),
    'Dropbox-Video.mp4'
  );
  assert.equal(resolveDirectDownloadUrl('https://www.youtube.com/watch?v=abc123'), null);
  assert.equal(resolveDirectDownloadUrl('http://127.0.0.1/clip.mp4'), null);
  assert.equal(resolveDirectDownloadUrl('https://cdn.example.com/vector.svg'), null);

  assert.equal(isDownloadableReferenceUrl('https://cdn.example.com/kit.zip'), true);
  assert.equal(isDownloadableReferenceUrl('https://cdn.example.com/brief.pdf'), true);
  assert.equal(isDownloadableReferenceUrl('https://www.youtube.com/watch?v=abc123'), false);

  assert.equal(
    sanitizeDownloadFilename('../../evil"name\r\nclip', 'video/mp4', 'https://cdn.example.com/a.mp4'),
    'evil-name-clip.mp4'
  );
  assert.equal(
    sanitizeDownloadFilename('Raw Footage', 'application/octet-stream', 'https://cdn.example.com/source.webm'),
    'Raw-Footage.webm'
  );

  const dlUrl = buildReferenceDownloadUrl('https://cdn.example.com/raw.mp4', 'Source Footage');
  assert.ok(dlUrl.startsWith('/api/download-reference-media?'));
  assert.ok(dlUrl.includes('url=https%3A%2F%2Fcdn.example.com%2Fraw.mp4'));
  assert.ok(dlUrl.includes('title=Source+Footage'));

  const fromText = extractReferenceMaterialsFromText(
    'Source footage required: https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRs/view\nBrand Logo: https://cdn.example.com/logo.png'
  );
  const footageItem = fromText.find((r) => r.url.includes('1aBcDeFgHiJkLmNoPqRs'));
  assert.equal(footageItem?.isSourceFootage, true);

  const fromHtml = extractReferenceMaterialsFromHtml(
    '<div>Source footage required: <a href="https://cdn.example.com/podcast-raw.mp4">Download MP4</a></div>',
    'https://contentrewards.com/campaigns/debate'
  );
  assert.equal(fromHtml[0]?.isSourceFootage, true);

  const merged = mergeReferenceMaterials(
    [{ url: 'https://cdn.example.com/podcast-raw.mp4', kind: 'video', title: 'Podcast Video' }],
    fromHtml
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].isSourceFootage, true);

  const partitioned = partitionReferenceMaterials(fromText);
  assert.equal(partitioned.requiredFootage.length, 1);
  assert.equal(partitioned.downloadable.length, 2);

  // Multi-line pasted rules: Dropbox link below a "Source footage:" heading must be detected as a video
  const multiLineText = `Source footage required:\nhttps://www.dropbox.com/scl/fi/abc123def/rawclip?rlkey=xyz&dl=0`;
  const multiLineRefs = extractReferenceMaterialsFromText(multiLineText);
  assert.equal(multiLineRefs.length, 1);
  assert.equal(multiLineRefs[0].kind, 'video');
  assert.equal(multiLineRefs[0].isSourceFootage, true);

  // HTML nearby context + embedded JSON Dropbox link
  const htmlWithDropboxJson = `<p>Raw footage:</p><a href="https://www.dropbox.com/scl/fi/link123/clip?rlkey=k1">Download</a><script>{"videoUrl":"https:\\/\\/dl.dropboxusercontent.com\\/scl\\/fi\\/vid999\\/reel?rlkey=k2"}</script>`;
  const htmlDropboxRefs = extractReferenceMaterialsFromHtml(htmlWithDropboxJson, 'https://contentrewards.com/campaigns/demo');
  assert.ok(htmlDropboxRefs.some((r) => r.url.includes('link123') && r.kind === 'video'));
  assert.ok(htmlDropboxRefs.some((r) => r.url.includes('dropboxusercontent.com') && r.kind === 'video'));

  // Merging doc + video entries for the same URL upgrades kind to video
  const upgraded = mergeReferenceMaterials(
    [{ url: 'https://www.dropbox.com/scl/fi/same123/clip?rlkey=z', kind: 'doc', title: 'dropbox.com (Document)' }],
    [{ url: 'https://www.dropbox.com/scl/fi/same123/clip?rlkey=z', kind: 'video', title: 'Campaign Video' }]
  );
  assert.equal(upgraded.length, 1);
  assert.equal(upgraded[0].kind, 'video');
  assert.equal(upgraded[0].title, 'Campaign Video');

  // Legacy saved Dropbox item with kind='doc' and video title still resolves & partitions as a direct video
  const legacyDropbox = {
    url: 'https://www.dropbox.com/scl/fi/legacy1/raw?rlkey=abc',
    kind: 'doc' as const,
    title: 'dropbox.com (Video)',
  };
  assert.equal(resolveEffectiveReferenceKind(legacyDropbox), 'video');
  const legacyPartition = partitionReferenceMaterials([legacyDropbox]);
  assert.equal(legacyPartition.videos.length, 1);
  assert.equal(legacyPartition.directVideos.length, 1);
});

test('pickSceneMediaIndex cycles scene media cleanly and handles empty count', () => {
  assert.equal(pickSceneMediaIndex(0, 0), -1);
  assert.equal(pickSceneMediaIndex(2, -3), -1);
  assert.equal(pickSceneMediaIndex(0, 3), 0);
  assert.equal(pickSceneMediaIndex(1, 3), 1);
  assert.equal(pickSceneMediaIndex(2, 3), 2);
  assert.equal(pickSceneMediaIndex(3, 3), 0);
  assert.equal(pickSceneMediaIndex(4, 2), 0);
  assert.equal(pickSceneMediaIndex(5, 2), 1);
  assert.equal(pickSceneMediaIndex(-1, 3), 0);
});

test('buildMediaFirstSlideshowDeck builds slides directly from campaign photos and videos without AI', () => {
  const sampleSource = {
    id: 'camp-media-1',
    title: 'Creator Science Series',
    url: 'https://contentrewards.com/campaigns/science',
    license: 'Permitted',
    category: 'campaign' as const,
  };

  const photoDeck = buildMediaFirstSlideshowDeck({
    source: sampleSource,
    language: 'en',
    slideCount: 5,
    images: [
      { url: 'https://cdn.example.com/photo-1.jpg', title: 'Studio Shot' },
      { url: 'https://cdn.example.com/photo-2.png', title: 'Host Reaction' },
    ],
  });

  assert.equal(photoDeck.source, 'media');
  assert.equal(photoDeck.slides.length, 5);
  assert.equal(photoDeck.slides[0].imageUrl, 'https://cdn.example.com/photo-1.jpg');
  assert.equal(photoDeck.slides[1].imageUrl, 'https://cdn.example.com/photo-2.png');
  assert.equal(photoDeck.slides[2].imageUrl, 'https://cdn.example.com/photo-1.jpg');
  assert.equal(photoDeck.slides[0].footerNote, 'Campaign photo: Studio Shot');
  assert.equal(photoDeck.slides[1].footerNote, 'Campaign photo: Host Reaction');

  const videoOnlyDeck = buildMediaFirstSlideshowDeck({
    source: sampleSource,
    language: 'ar',
    slideCount: 4,
    images: [],
    videos: [{ url: 'https://cdn.example.com/raw.mp4', title: 'مقطع خام' }],
  });

  assert.equal(videoOnlyDeck.source, 'media');
  assert.equal(videoOnlyDeck.slides[0].imageUrl, undefined);
  assert.equal(videoOnlyDeck.slides[0].footerNote, 'فيديو المصدر: مقطع خام');

  const noMediaDeck = buildMediaFirstSlideshowDeck({
    source: sampleSource,
    language: 'en',
    slideCount: 4,
    images: [],
    videos: [],
  });
  assert.equal(noMediaDeck.source, 'offline');
});

test('shouldUseStoryboardScenes skips storyboard scenes when video already has audio', () => {
  assert.equal(
    shouldUseStoryboardScenes({ bgMediaKind: 'video', videoHasAudio: true }),
    false
  );
  assert.equal(
    shouldUseStoryboardScenes({
      bgMediaKind: 'video',
      videoHasAudio: true,
      forceStoryboardOverride: true,
    }),
    true
  );
  assert.equal(
    shouldUseStoryboardScenes({ bgMediaKind: 'video', videoHasAudio: false }),
    true
  );
  assert.equal(
    shouldUseStoryboardScenes({ bgMediaKind: 'image', videoHasAudio: true }),
    true
  );
  assert.equal(
    shouldUseStoryboardScenes({ bgMediaKind: null, videoHasAudio: false }),
    true
  );
});

test('resolveVideoExportDimensions preserves original aspect ratio with even encoder dimensions', () => {
  assert.deepEqual(
    resolveVideoExportDimensions({
      mode: 'original',
      quality: '720p',
      sourceWidth: 1920,
      sourceHeight: 1080,
    }),
    { width: 1280, height: 720 }
  );
  assert.deepEqual(
    resolveVideoExportDimensions({
      mode: 'original',
      quality: '1080p',
      sourceWidth: 1080,
      sourceHeight: 1350,
    }),
    { width: 1080, height: 1350 }
  );
  assert.deepEqual(
    resolveVideoExportDimensions({
      mode: 'original',
      quality: '720p',
      sourceWidth: 853,
      sourceHeight: 481,
    }),
    { width: 854, height: 482 }
  );
  assert.deepEqual(
    resolveVideoExportDimensions({
      mode: 'vertical_9_16',
      quality: '1080p',
      sourceWidth: 1920,
      sourceHeight: 1080,
    }),
    { width: 1080, height: 1920 }
  );
  assert.deepEqual(
    resolveVideoExportDimensions({
      mode: 'original',
      quality: '720p',
    }),
    { width: 720, height: 1280 }
  );
});

test('inferVideoFileExtension preserves original container extensions', () => {
  assert.equal(inferVideoFileExtension('video/mp4'), '.mp4');
  assert.equal(inferVideoFileExtension('video/quicktime'), '.mov');
  assert.equal(inferVideoFileExtension('video/x-m4v'), '.m4v');
  assert.equal(inferVideoFileExtension('video/webm;codecs=vp9'), '.webm');
  assert.equal(inferVideoFileExtension('clip.MOV'), '.mov');
  assert.equal(inferVideoFileExtension('raw.mkv'), '.mkv');
  assert.equal(inferVideoFileExtension(''), '.webm');
});

test('cosineSimilarity and rankCandidatesByEmbedding score and sort accurately', () => {
  assert.equal(Math.round(cosineSimilarity([1, 0], [1, 0]) * 1000), 1000);
  assert.equal(Math.round(cosineSimilarity([1, 0], [0, 1]) * 1000), 0);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 2], [1]), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 2]), 0);

  const ranked = rankCandidatesByEmbedding(
    [1, 0.2, 0],
    [
      { id: 'far', embedding: [0, 0, 1] },
      { id: 'best', embedding: [1, 0.2, 0] },
      { id: 'mid', embedding: [0.5, 0.5, 0] },
    ],
    2
  );
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].id, 'best');
  assert.equal(ranked[0].percent, 100);
  assert.equal(ranked[1].id, 'mid');
});

test('validateDocUpload enforces supported Office/PDF types and size limit', () => {
  const pdf = validateDocUpload('brief.pdf', '', 2048);
  assert.equal(pdf.ok, true);
  assert.equal(pdf.mimeType, DOC_MIME_MAP['.pdf']);

  const docx = validateDocUpload('rules.DOCX', '', 4096);
  assert.equal(docx.ok, true);
  assert.equal(docx.mimeType, DOC_MIME_MAP['.docx']);

  const xlsx = validateDocUpload('payouts.xlsx', '', 4096);
  assert.equal(xlsx.ok, true);
  assert.equal(xlsx.mimeType, DOC_MIME_MAP['.xlsx']);

  const pptx = validateDocUpload('deck.pptx', '', 4096);
  assert.equal(pptx.ok, true);
  assert.equal(pptx.mimeType, DOC_MIME_MAP['.pptx']);

  assert.equal(validateDocUpload('notes.txt', 'text/plain', 100).ok, false);
  assert.equal(validateDocUpload('huge.pdf', 'application/pdf', 20 * 1024 * 1024).ok, false);
  assert.equal(validateDocUpload('empty.pdf', 'application/pdf', 0).ok, false);
});

test('validateMediaQueryFile, sanitizeCitationUrl, and stripDataUrlPrefix work safely', () => {
  assert.equal(validateMediaQueryFile('thumb.jpg', 'image/jpg', 1024).mimeType, 'image/jpeg');
  assert.equal(validateMediaQueryFile('sample.mp3', 'audio/mp3', 2048).modality, 'audio');
  assert.equal(validateMediaQueryFile('script.exe', 'application/octet-stream', 512).ok, false);

  assert.equal(sanitizeCitationUrl('https://example.com/news'), 'https://example.com/news');
  assert.equal(sanitizeCitationUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeCitationUrl('data:text/html,hi'), null);

  assert.equal(stripDataUrlPrefix('data:application/pdf;base64,JVBERi0='), 'JVBERi0=');
  assert.equal(stripDataUrlPrefix('JVBERi0='), 'JVBERi0=');
});

test('formatDecisionVerdict computes calibrated badges and tones', () => {
  const strong = formatDecisionVerdict({
    repost_permitted: { type: 'noul', noul: 0.94, confidence: 0.94 },
    recommended_workflow: { type: 'choice', choice: 'use_source_footage', confidence: 0.88 },
    hook_strength: { type: 'score', score: 3.4, confidence: 0.82 },
    neutrality_risk: { type: 'score', score: 0.4, confidence: 0.9 },
  });
  assert.equal(strong.tone, 'emerald');
  assert.equal(strong.summaryBadge, 'Strong');
  assert.equal(strong.workflowLabel, 'Use source footage');

  const flagged = formatDecisionVerdict({
    repost_permitted: { type: 'noul', noul: 0.15, confidence: 0.85 },
    neutrality_risk: { type: 'score', score: 3.1, confidence: 0.8 },
  });
  assert.equal(flagged.tone, 'red');
  assert.equal(flagged.summaryBadge, 'Flagged');
});

test('buildClipFromCampaignSource creates a Review clip with campaign rules, hashtags, linked topic, and open slot', () => {
  const existing = [
    {
      id: 'existing-1',
      sourceId: 's0',
      sourceTitle: 'Existing',
      topic: 'cosmos' as const,
      timeRange: '00:00-00:30',
      startSec: 0,
      endSec: 30,
      durationSec: 30,
      hook: 'Existing hook?',
      caption: 'Existing caption',
      transcriptSnippet: 'Snippet',
      scheduleSlot: '12:00',
      status: 'review' as const,
      views: 0,
      comments: 0,
      likes: 0,
      hashtags: [],
      createdAt: '2026-12-20T00:00:00Z',
    },
  ];

  const source = {
    id: 'cr-901',
    title: 'Whop Creator Challenge — Launch Week',
    url: 'https://whop.com/discover/creator-challenge',
    license: 'Official campaign repost permitted',
    permission: true,
    status: 'new' as const,
    category: 'campaign' as const,
    createdAt: '2026-12-28T00:00:00Z',
    campaignRules: {
      title: 'Creator Launch Campaign',
      url: 'https://whop.com/discover/creator-challenge',
      platform: 'Whop',
      permission: true,
      license: 'Official campaign repost permitted',
      cpmUsd: 2.5,
      requiredHashtags: ['#whoppartner', '#launchweek'],
      bannedContentRules: ['No mocking'],
      rulesSummary: 'Highlight the key launch moment cleanly.',
      urlAccessible: true,
      checkedAt: '2026-12-28T00:00:00Z',
      checks: [],
    },
  };

  const clip = buildClipFromCampaignSource({
    source,
    publishTimes: ['12:00', '18:00', '21:00'],
    existingClips: existing,
    uiLanguage: 'en',
    campaignTopics: [
      {
        id: 'ct-1',
        sourceId: 'cr-901',
        campaignName: 'Creator Launch Campaign',
        label: 'Creator Launch',
        labelAr: 'إطلاق الصناع',
        tag: '#creatorlaunch',
        createdAt: '2026-12-28T00:00:00Z',
      },
    ],
  });

  assert.equal(clip.sourceId, 'cr-901');
  assert.equal(clip.status, 'review');
  assert.equal(clip.topic, 'other');
  assert.equal(clip.hook, 'Whop Creator Challenge — Launch Week');
  assert.equal(clip.caption, 'Highlight the key launch moment cleanly.');
  assert.equal(clip.campaignName, 'Creator Launch Campaign');
  assert.equal(clip.cpmUsd, 2.5);
  assert.equal(clip.scheduleSlot, '18:00');
  assert.equal(clip.customTopicId, 'ct-1');
  assert.equal(clip.customTopicLabel, 'Creator Launch');
  assert.equal(clip.customTopicTag, '#creatorlaunch');
  assert.ok(clip.hashtags.includes('#whoppartner'));
  assert.ok(clip.hashtags.includes('#launchweek'));
  assert.ok(clip.hashtags.includes('#creatorlaunch'));
  assert.equal(clip.startSec, 0);
  assert.equal(clip.endSec, 30);
  assert.equal(clip.durationSec, 30);
});





