import type {
  ContentPack,
  MomentCandidate,
  PlannedTopicItem,
  ReelVideoScript,
  ReelVisualStyle,
  ThemePreference,
  TopicId,
  TopicPlanMode,
} from '../types/clipflow';
import { TOPIC_META } from '../data/defaults';
import { normalizeContentPackScenes } from './contentPack';
import { buildWeeklySlots, computeTopicDistribution } from './topicAutomation';
import { parseTranscript } from './transcript';

const TOPIC_HOOK_BANK: Record<
  Exclude<TopicId, 'other'>,
  { en: string[]; ar: string[]; sideA: string; sideB: string; angle: string }
> = {
  cosmos: {
    en: [
      'Can science explain where the universe came from?',
      'Does cosmic fine-tuning point to design or multiverse?',
    ],
    ar: [
      'واش العلم قدر يفسر منين جا الكون؟',
      'واش توازن قوانين الكون صدفة ولا ليه معنى أعمق؟',
    ],
    sideA: 'Physics models cosmic expansion from the first measurable moment using testable equations.',
    sideB: 'Philosophy asks why those physical laws and initial constants exist at all.',
    angle: 'Physics vs. philosophy on cosmic origins',
  },
  evolution: {
    en: [
      'Does biological evolution answer every question about origins?',
      'How do science and faith view the complexity of life?',
    ],
    ar: [
      'واش نظرية التطور كتجاوب على كل الأسئلة حول أصل الحياة؟',
      'كيفاش كيشوف العلم والإيمان تعقيد الكائنات الحية؟',
    ],
    sideA: 'Biology traces adaptation over generations through genetics, fossils, and natural selection.',
    sideB: 'Others ask how consciousness, purpose, and the origin of the first cell arose.',
    angle: 'Observable adaptation alongside origin questions',
  },
  morality: {
    en: [
      'Is morality objective or shaped by human society?',
      'Where do universal values like fairness truly come from?',
    ],
    ar: [
      'واش الأخلاق ثابتة وموضوعية ولا كتتغير مع المجتمع؟',
      'منين جاو القيم المشتركة بحال العدل والرحمة؟',
    ],
    sideA: 'Some argue moral duties are objective truths that exist beyond culture or opinion.',
    sideB: 'Others view ethics as evolving through empathy, cooperation, and shared human rules.',
    angle: 'Objective moral grounding vs. social evolution',
  },
  miracles: {
    en: [
      'Can natural science measure claims outside regular laws?',
      'How should evidence be weighed in extraordinary claims?',
    ],
    ar: [
      'واش العلم التجريبي يقدر يحكم على أمور خارج القوانين المعتادة؟',
      'كيفاش نوزنو الدليل فالقضايا غير الاعتيادية؟',
    ],
    sideA: 'Scientific method tests repeatable, observable patterns within the natural world.',
    sideB: 'Theology examines historical testimony and whether exceptions require different standards.',
    angle: 'Empirical testing vs. philosophical possibility',
  },
};

const TOPIC_KEYWORDS: Array<{ topic: Exclude<TopicId, 'other'>; words: string[] }> = [
  { topic: 'cosmos', words: ['universe', 'cosmos', 'big bang', 'physics', 'fine-tuning', 'الكون', 'فيزياء', 'النجوم'] },
  { topic: 'evolution', words: ['evolution', 'dna', 'biology', 'species', 'mutation', 'التطور', 'الحياة', 'الأحياء'] },
  { topic: 'morality', words: ['moral', 'ethics', 'justice', 'good', 'evil', 'الأخلاق', 'العدل', 'القيم'] },
  { topic: 'miracles', words: ['miracle', 'supernatural', 'prophecy', 'faith', 'معجزة', 'المعجزات', 'إيمان'] },
];

export function isQuotaOrUnavailableError(status: number, message: string): boolean {
  if (status === 429 || status === 503) return true;
  const lower = message.toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('not configured')
  );
}

export function detectCoreTopicFromText(
  text: string
): Exclude<TopicId, 'other'> | null {
  const lower = text.toLowerCase();
  let best: Exclude<TopicId, 'other'> | null = null;
  let bestHits = 0;
  for (const entry of TOPIC_KEYWORDS) {
    const hits = entry.words.reduce((sum, w) => sum + (lower.includes(w) ? 1 : 0), 0);
    if (hits > bestHits) {
      bestHits = hits;
      best = entry.topic;
    }
  }
  return best;
}

export function inferTopicFromText(
  text: string,
  fallback: Exclude<TopicId, 'other'> = 'cosmos'
): Exclude<TopicId, 'other'> {
  return detectCoreTopicFromText(text) ?? fallback;
}

/**
 * Generates a balanced, respectful debate brief/excerpt grounded in the topic
 * and optional permitted source title for 1-click automation in Video Studio
 * and New Clip Studio.
 */
export function buildAutoBriefForTopic(
  topic: TopicId,
  sourceTitle = '',
  language: 'en' | 'ar' | 'both' = 'both'
): string {
  const resolved: Exclude<TopicId, 'other'> = topic === 'other' ? 'cosmos' : topic;
  const bank = TOPIC_HOOK_BANK[resolved];
  const srcPrefix = sourceTitle.trim() ? `(${sourceTitle.trim()}) ` : '';
  if (language === 'ar') {
    return `${srcPrefix}${bank.ar[0]} قارن بين الرأيين باحترام: ${bank.angle}.`.trim();
  }
  return `${srcPrefix}${bank.en[0]} ${bank.sideA} ${bank.sideB}`.trim();
}

function ensureQuestion(text: string, fallback: string): string {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  const truncated = trimmed.slice(0, 79).trim();
  if (truncated.includes('?') || truncated.includes('؟')) return truncated;
  return `${truncated.slice(0, 78)}?`;
}

function cleanSnippetWords(text: string, maxWords = 44): string {
  const stripped = text
    .replace(/\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*/g, '')
    .replace(/Speaker [AB]\s*:/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words = stripped.split(' ').filter(Boolean);
  return words.slice(0, maxWords).join(' ');
}

export function draftOfflineHooks(params: {
  transcript: string;
  topic: TopicId;
  language: 'en' | 'ar' | 'both';
}): { hooks: string[]; caption: string; neutralityNote: string } {
  const resolved: Exclude<TopicId, 'other'> =
    params.topic === 'other' ? inferTopicFromText(params.transcript) : params.topic;
  const bank = TOPIC_HOOK_BANK[resolved];

  const hooks =
    params.language === 'ar'
      ? [bank.ar[0], bank.ar[1], ensureQuestion('كيفاش نقدروا نفهمو وجهتي النظر بجوج بهدوء؟', bank.ar[0])]
      : params.language === 'en'
        ? [
            bank.en[0],
            bank.en[1],
            ensureQuestion('What do both perspectives actually argue here?', bank.en[0]),
          ]
        : [bank.en[0], bank.en[1], bank.ar[0]];

  const caption =
    params.language === 'ar'
      ? `وجهتي نظر مختلفتين حول موضوع ${TOPIC_META[resolved].labelAr} فـ 34 ثانية بكل احترام. واش متافق؟ خلي رأيك فالتعليقات.`
      : `Two calm perspectives on ${TOPIC_META[resolved].label.toLowerCase()} in 34 seconds. Do you agree? Comment below`;

  return {
    hooks: hooks.map((h) => h.slice(0, 80)),
    caption,
    neutralityNote: 'Generated locally while AI quota is reached — balanced question-first framing.',
  };
}

export function generateOfflineContentPack(params: {
  topicFocus: ThemePreference;
  brief?: string;
  episodeTranscript?: string;
  durationSec: number;
  language: 'en' | 'ar' | 'both';
  mode?: 'clip' | 'episode';
}): ContentPack {
  const safeDur = Math.min(45, Math.max(15, Math.round(params.durationSec || 34)));
  const resolved: Exclude<TopicId, 'other'> =
    params.topicFocus === 'any'
      ? inferTopicFromText(`${params.brief ?? ''} ${params.episodeTranscript ?? ''}`, 'cosmos')
      : params.topicFocus;
  const bank = TOPIC_HOOK_BANK[resolved];
  const briefLine = params.brief?.trim();

  const episodeTranscript = params.episodeTranscript?.trim()
    ? params.episodeTranscript.trim()
    : params.mode === 'episode'
      ? [
          `[00:00] Speaker A: ${bank.en[0]}`,
          `[00:14] Speaker B: ${bank.sideA}`,
          `[00:32] Speaker A: ${bank.sideB}`,
          `[00:50] Speaker B: Notice how each framework starts from a different core question.`,
          `[01:08] Speaker A: ${briefLine || 'If we test every claim fairly, where do the two views overlap?'}`,
          `[01:28] Speaker B: Both sides agree honesty and open inquiry matter more than quick slogans.`,
          `[01:48] Speaker A: Should we keep asking deeper questions even when answers stay uncertain?`,
          `[02:06] Speaker B: Yes, listening closely helps audiences form their own thoughtful conclusion.`,
        ].join('\n')
      : [
          `[00:00] Speaker A: ${bank.en[0]}`,
          `[00:09] Speaker B: ${bank.sideA}`,
          `[00:20] Speaker A: ${bank.sideB}`,
          `[00:30] Speaker B: Which part of that question matters most to you?`,
        ].join('\n');

  const draft = draftOfflineHooks({
    transcript: briefLine || episodeTranscript,
    topic: resolved,
    language: params.language,
  });

  const captionTranscript = params.episodeTranscript?.trim()
    ? cleanSnippetWords(params.episodeTranscript, 42)
    : `${bank.en[0]} ${bank.sideA} ${bank.sideB}`;

  const storyboardScenes = normalizeContentPackScenes(
    [
      {
        role: 'hook',
        label: 'HOOK',
        caption: draft.hooks[0],
        visualPrompt: 'Bold question banner on dark backdrop with accent pulse.',
      },
      {
        role: 'side_a',
        label: 'SIDE A',
        caption: bank.sideA,
        visualPrompt: 'Calm visual framing highlighting the first perspective.',
      },
      {
        role: 'side_b',
        label: 'SIDE B',
        caption: bank.sideB,
        visualPrompt: 'Balanced visual framing highlighting the second perspective.',
      },
      {
        role: 'ending',
        label: 'YOUR VIEW',
        caption:
          params.language === 'ar'
            ? 'واش متافق؟ خلي رأيك فالتعليقات'
            : 'Do you agree? Comment below',
        visualPrompt: 'Open-ended closing prompt inviting respectful discussion.',
      },
    ],
    safeDur,
    draft.hooks[0],
    captionTranscript
  );

  return {
    topic: resolved,
    episodeTranscript,
    captionTranscript,
    hooks: draft.hooks,
    instagramCaption: draft.caption,
    hashtags: [`#topic_${resolved}`, '#debate', '#respectfuldialogue', '#podcastclips'],
    storyboardScenes,
    neutralityNote: draft.neutralityNote,
  };
}

export function findOfflineMoments(params: {
  rawTranscript: string;
  topicFocus: ThemePreference;
  language: 'en' | 'ar' | 'both';
  maxMoments: number;
}): MomentCandidate[] {
  const segments = parseTranscript(params.rawTranscript);
  if (segments.length === 0) return [];

  const targetCount = Math.min(5, Math.max(1, params.maxMoments));
  const candidates: MomentCandidate[] = [];
  const step = Math.max(1, Math.floor(segments.length / targetCount));

  for (let i = 0; i < segments.length && candidates.length < targetCount; i += step) {
    const windowSegs = segments.slice(i, i + Math.max(1, Math.min(4, segments.length - i)));
    const startSec = windowSegs[0].startSec;
    const rawEnd = windowSegs[windowSegs.length - 1].endSec;
    const durationSec = Math.min(40, Math.max(25, rawEnd - startSec));
    const endSec = startSec + durationSec;
    const snippet = cleanSnippetWords(windowSegs.map((s) => s.text).join(' '), 48);
    const topic: Exclude<TopicId, 'other'> =
      params.topicFocus === 'any' ? inferTopicFromText(snippet, 'cosmos') : params.topicFocus;
    const draft = draftOfflineHooks({
      transcript: snippet,
      topic,
      language: params.language,
    });

    candidates.push({
      startSec,
      endSec,
      durationSec,
      topic,
      hook: draft.hooks[candidates.length % draft.hooks.length],
      caption: draft.caption,
      transcriptSnippet: snippet,
      balanceScore: 8,
      reason: 'Selected offline from transcript segment boundaries (AI quota reached).',
    });
  }

  return candidates;
}

export function generateOfflineReelScript(params: {
  prompt: string;
  hook?: string;
  topic: TopicId;
  durationSec: number;
  language: 'en' | 'ar' | 'both';
  style: ReelVisualStyle;
}): ReelVideoScript {
  const safeDur = Math.min(45, Math.max(12, Math.round(params.durationSec || 16)));
  const resolved: Exclude<TopicId, 'other'> =
    params.topic === 'other' ? inferTopicFromText(params.prompt, 'cosmos') : params.topic;
  const pack = generateOfflineContentPack({
    topicFocus: resolved,
    brief: params.prompt,
    durationSec: safeDur,
    language: params.language,
  });
  const hook = (params.hook?.trim() || pack.hooks[0]).slice(0, 80);

  return {
    title: `${TOPIC_META[resolved].label} debate Reel`,
    hook,
    durationSec: safeDur,
    style: params.style,
    accentHex: '#E8590C',
    bgHex: resolved === 'cosmos' ? '#0B1020' : resolved === 'morality' ? '#15121B' : '#0D1715',
    scenes: normalizeContentPackScenes(pack.storyboardScenes, safeDur, hook, pack.captionTranscript),
    neutralityNote: 'Generated offline while AI quota is reached — editable 4-scene storyboard.',
  };
}

export function planOfflineTopics(params: {
  winningTheme: ThemePreference;
  mode: TopicPlanMode;
  count: number;
  language: 'en' | 'ar' | 'both';
  publishTimes: string[];
}): PlannedTopicItem[] {
  const assigned = computeTopicDistribution(params.winningTheme, params.count, params.mode);
  const slots = buildWeeklySlots(params.count, params.publishTimes);

  return assigned.map((topic, idx) => {
    const bank = TOPIC_HOOK_BANK[topic];
    const useAr = params.language === 'ar' || (params.language === 'both' && idx % 3 === 2);
    const hook = useAr
      ? bank.ar[idx % bank.ar.length]
      : bank.en[idx % bank.en.length];
    const caption = useAr
      ? `وجهتي نظر مختلفتين حول ${TOPIC_META[topic].labelAr}. واش متافق؟ خلي رأيك فالتعليقات.`
      : `Two respectful perspectives on ${TOPIC_META[topic].label.toLowerCase()}. Do you agree? Comment below`;

    return {
      id: `offline-topic-${Date.now()}-${idx}`,
      dayLabel: slots[idx].dayLabel,
      scheduleSlot: slots[idx].scheduleSlot,
      topic,
      angle: bank.angle,
      hook: hook.slice(0, 80),
      caption,
      sideA: bank.sideA,
      sideB: bank.sideB,
      hashtags: [`#topic_${topic}`, '#debate', '#respectfuldialogue'],
    };
  });
}
