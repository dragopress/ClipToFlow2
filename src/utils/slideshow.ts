import { DEFAULT_CTA, TOPIC_META } from '../data/defaults';
import type {
  CustomTopic,
  SourceItem,
  ThemePreference,
  TopicId,
} from '../types/clipflow';
import {
  classifySourceCategory,
  getLinkedCampaignTopicsForSource,
  resolveTopicFocusForSource,
  type SourceCategory,
} from './sourceCategories';

export type SlideRole = 'hook' | 'about' | 'side_a' | 'side_b' | 'question' | 'cta';

export type SlideshowThemeId =
  | 'midnight'
  | 'warm_sand'
  | 'editorial_slate'
  | 'cobalt'
  | 'forest';

export interface SlideshowTheme {
  id: SlideshowThemeId;
  label: string;
  labelAr: string;
  bgTop: string;
  bgBottom: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  badgeBg: string;
  badgeText: string;
  border: string;
}

export const SLIDESHOW_THEMES: Record<SlideshowThemeId, SlideshowTheme> = {
  midnight: {
    id: 'midnight',
    label: 'Midnight',
    labelAr: 'منتصف الليل',
    bgTop: '#0F1218',
    bgBottom: '#1B212C',
    surface: 'rgba(255, 255, 255, 0.06)',
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#E8590C',
    badgeBg: 'rgba(232, 89, 12, 0.18)',
    badgeText: '#FDBA74',
    border: 'rgba(255, 255, 255, 0.12)',
  },
  warm_sand: {
    id: 'warm_sand',
    label: 'Warm Sand',
    labelAr: 'رملي دافئ',
    bgTop: '#F8F4EC',
    bgBottom: '#EDE5D5',
    surface: 'rgba(28, 25, 23, 0.05)',
    text: '#1C1917',
    muted: '#57534E',
    accent: '#C2410C',
    badgeBg: 'rgba(194, 65, 12, 0.12)',
    badgeText: '#9A3412',
    border: 'rgba(28, 25, 23, 0.12)',
  },
  editorial_slate: {
    id: 'editorial_slate',
    label: 'Editorial Slate',
    labelAr: 'تحريري داكن',
    bgTop: '#16191D',
    bgBottom: '#232830',
    surface: 'rgba(255, 255, 255, 0.055)',
    text: '#F3F4F6',
    muted: '#A1A1AA',
    accent: '#F59E0B',
    badgeBg: 'rgba(245, 158, 11, 0.16)',
    badgeText: '#FCD34D',
    border: 'rgba(255, 255, 255, 0.11)',
  },
  cobalt: {
    id: 'cobalt',
    label: 'Deep Cobalt',
    labelAr: 'أزرق عميق',
    bgTop: '#0B1730',
    bgBottom: '#132952',
    surface: 'rgba(255, 255, 255, 0.07)',
    text: '#F1F5F9',
    muted: '#93C5FD',
    accent: '#38BDF8',
    badgeBg: 'rgba(56, 189, 248, 0.18)',
    badgeText: '#BAE6FD',
    border: 'rgba(147, 197, 253, 0.2)',
  },
  forest: {
    id: 'forest',
    label: 'Botanical',
    labelAr: 'أخضر هادئ',
    bgTop: '#0E1E19',
    bgBottom: '#17322A',
    surface: 'rgba(255, 255, 255, 0.06)',
    text: '#ECFDF5',
    muted: '#A7F3D0',
    accent: '#34D399',
    badgeBg: 'rgba(52, 211, 153, 0.16)',
    badgeText: '#A7F3D0',
    border: 'rgba(167, 243, 208, 0.18)',
  },
};

export const SLIDESHOW_THEME_LIST: SlideshowTheme[] = Object.values(SLIDESHOW_THEMES);

export interface SlideshowSlide {
  id: string;
  role: SlideRole;
  badge: string;
  headline: string;
  body: string;
  durationSec: number;
  footerNote?: string;
  imageUrl?: string;
}

export interface SlideshowDeck {
  title: string;
  subjectSummary: string;
  themeId: SlideshowThemeId;
  slides: SlideshowSlide[];
  caption: string;
  hashtags: string[];
  source: 'ai' | 'offline' | 'media';
}

export interface SourceSubjectSummary {
  category: SourceCategory;
  headline: string;
  summary: string;
  keyPoints: string[];
  coreQuestion: string;
  requiredHashtags: string[];
  linkedTopicLabel: string;
  linkedTopicTag: string;
  confidence: 'high' | 'medium' | 'basic';
}

const VALID_ROLES = new Set<SlideRole>([
  'hook',
  'about',
  'side_a',
  'side_b',
  'question',
  'cta',
]);

const VALID_THEMES = new Set<SlideshowThemeId>([
  'midnight',
  'warm_sand',
  'editorial_slate',
  'cobalt',
  'forest',
]);

const ROLE_BADGE_LABELS: Record<SlideRole, { en: string; ar: string }> = {
  hook: { en: 'THE QUESTION', ar: 'السؤال الرئيسي' },
  about: { en: 'WHAT IT IS ABOUT', ar: 'عن ماذا يدور؟' },
  side_a: { en: 'PERSPECTIVE A', ar: 'وجهة النظر أ' },
  side_b: { en: 'PERSPECTIVE B', ar: 'وجهة النظر ب' },
  question: { en: 'KEY TAKEAWAY', ar: 'نقطة التأمل' },
  cta: { en: 'JOIN THE DISCUSSION', ar: 'شارك برأيك' },
};

const CORE_SUBJECT_INFO: Record<
  Exclude<TopicId, 'other'>,
  {
    en: { summary: string; points: string[]; sideA: string; sideB: string; question: string };
    ar: { summary: string; points: string[]; sideA: string; sideB: string; question: string };
  }
> = {
  cosmos: {
    en: {
      summary: 'Explores scientific and philosophical views on how the universe began and why physical laws are structured this way.',
      points: [
        'Observable physics and expansion models',
        'Fine-tuning of natural constants',
        'Philosophical questions on ultimate origins',
      ],
      sideA: 'Empirical cosmology traces the universe back to the earliest measurable moments using testable models and observations.',
      sideB: 'Philosophical perspectives ask why physical laws exist at all and whether fine-tuning points beyond chance.',
      question: 'Can science explain where the universe came from?',
    },
    ar: {
      summary: 'يتناول الآراء العلمية والفلسفية حول بداية الكون ولماذا تعمل قوانينه الفيزيائية بهذا الشكل المتوازن.',
      points: [
        'النماذج العلمية لتوسع الكون',
        'توازن الثوابت الفيزيائية الطبيعية',
        'الأسئلة الفلسفية حول أصل الوجود',
      ],
      sideA: 'يركز العلم التجريبي على تتبع تاريخ الكون منذ لحظاته الأولى عبر نماذج وملاحظات قابلة للاختبار.',
      sideB: 'تطرح الفلسفة سؤالاً أعمق حول سبب وجود هذه القوانين أصلاً ودلالة دقتها وتوازنها.',
      question: 'واش العلم قدر يفسر منين جا الكون؟',
    },
  },
  evolution: {
    en: {
      summary: 'Examines biological adaptation, genetics, and broader questions about how complex life emerged.',
      points: [
        'Genetic variation and natural selection',
        'Fossil and molecular evidence',
        'Debates on meaning and origins of life',
      ],
      sideA: 'Biology documents gradual adaptation across generations through genetics, fossils, and observable natural selection.',
      sideB: 'Other thinkers ask how the first living cell, consciousness, and complex purpose initially emerged.',
      question: 'Does biological evolution answer every question about origins?',
    },
    ar: {
      summary: 'يناقش آليات التكيف البيولوجي وعلم الوراثة مع الأسئلة الكبرى حول نشأة الحياة وتعقيدها.',
      points: [
        'التنوع الجيني والانتقاء الطبيعي',
        'الأدلة الحفرية والجزيئية',
        'أسئلة أصل الحياة الأولى والوعي',
      ],
      sideA: 'يتتبع علم الأحياء كيف تتكيف الكائنات عبر الأجيال بالاستناد إلى الجينات والأحافير والملاحظة المباشرة.',
      sideB: 'يطرح آخرون تساؤلات حول كيفية نشوء الخلية الأولى والوعي والغاية من تعقيد الحياة.',
      question: 'واش التطور كيجاوب على كل الأسئلة حول أصل الحياة؟',
    },
  },
  morality: {
    en: {
      summary: 'Compares objective moral frameworks with evolutionary and cultural views on how humans define right and wrong.',
      points: [
        'Universal ethics vs. cultural norms',
        'Role of empathy and cooperation',
        'Foundation of justice and human duties',
      ],
      sideA: 'Some argue core moral duties are objective truths that remain valid regardless of time, culture, or consensus.',
      sideB: 'Others view ethics as evolving through empathy, cooperation, and shared agreements that help societies thrive.',
      question: 'Is morality objective or shaped by human society?',
    },
    ar: {
      summary: 'يقارن بين فكرة الأخلاق الموضوعية الثابتة وبين الرؤية الاجتماعية والثقافية لنشأة القيم.',
      points: [
        'القيم العالمية الثابتة مقابل الأعراف',
        'دور التعاطف والتعاون الإنساني',
        'أساس العدل والواجب الأخلاقي',
      ],
      sideA: 'يرى البعض أن القيم الأخلاقية حقائق ثابتة وموضوعية تتجاوز الزمان والثقافة وتوافق الناس.',
      sideB: 'يرى آخرون أن الأخلاق تتطور عبر التعاطف والتعاون والاتفاقات المشتركة لخدمة المجتمع.',
      question: 'واش الأخلاق ثابتة وموضوعية ولا كتتبدل مع المجتمع؟',
    },
  },
  miracles: {
    en: {
      summary: 'Weighs how empirical science and historical or philosophical inquiry evaluate extraordinary claims.',
      points: [
        'Standards of repeatable scientific proof',
        'Role of historical testimony',
        'Limits of natural-law assumptions',
      ],
      sideA: 'The scientific method focuses on repeatable, observable patterns governed by regular natural laws.',
      sideB: 'Historical and philosophical views ask whether rare, non-repeatable events require different standards of evidence.',
      question: 'Can natural science measure claims outside regular laws?',
    },
    ar: {
      summary: 'يوازن بين منهج العلم التجريبي والدراسات التاريخية والفلسفية في تقييم الوقائع الاستثنائية.',
      points: [
        'معايير الدليل العلمي القابل للتكرار',
        'دور الشهادة التاريخية والمنطق',
        'حدود افتراض انتظام القوانين فقط',
      ],
      sideA: 'يركز المنهج العلمي على الظواهر المتكررة والقابلة للرصد ضمن القوانين الطبيعية المعتادة.',
      sideB: 'تتساءل الرؤية الفلسفية والتاريخية ما إذا كانت الأحداث النادرة تحتاج معايير تقييم مختلفة.',
      question: 'واش العلم التجريبي يقدر يحكم على أمور خارج القوانين المعتادة؟',
    },
  },
};

function cleanSentence(text: string, maxLen = 190): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1).trimEnd()}…`;
}

function stripBoilerplateTitle(title: string): string {
  return title
    .replace(/\b(debate|podcast|roundtable|episode|ep\.?\s*\d+|content rewards|campaign)\b/gi, '')
    .replace(/[—–\-|:•]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Automatically determines what a Debate or Campaign source is about using
 * its title, rules summary, required hashtags, suggested topics, and linked custom topics.
 */
export function summarizeSourceSubject(
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'> | null | undefined,
  campaignTopics: CustomTopic[] = [],
  language: 'en' | 'ar' | 'both' = 'en',
  fallbackTheme: ThemePreference = 'any'
): SourceSubjectSummary {
  const isAr = language === 'ar';

  if (!source) {
    const core: Exclude<TopicId, 'other'> = fallbackTheme !== 'any' ? fallbackTheme : 'cosmos';
    const info = CORE_SUBJECT_INFO[core][isAr ? 'ar' : 'en'];
    return {
      category: 'debate',
      headline: isAr ? TOPIC_META[core].labelAr : TOPIC_META[core].label,
      summary: info.summary,
      keyPoints: info.points,
      coreQuestion: info.question,
      requiredHashtags: [TOPIC_META[core].tag],
      linkedTopicLabel: isAr ? TOPIC_META[core].labelAr : TOPIC_META[core].label,
      linkedTopicTag: TOPIC_META[core].tag,
      confidence: 'basic',
    };
  }

  const category = classifySourceCategory(source);
  const linkedFocus = resolveTopicFocusForSource(source, campaignTopics, fallbackTheme);
  const linkedTopics = getLinkedCampaignTopicsForSource(source, campaignTopics);
  const rulesSummary = (source.campaignRules?.rulesSummary ?? '').trim();
  const requiredHashtags = Array.from(
    new Set(
      (source.campaignRules?.requiredHashtags ?? [])
        .map((t) => t.trim())
        .filter((t) => t.startsWith('#'))
    )
  ).slice(0, 5);
  const bannedRules = (source.campaignRules?.bannedContentRules ?? []).filter(Boolean);
  const suggestedLabels = (source.campaignRules?.suggestedTopics ?? [])
    .map((s) => (isAr ? s.labelAr || s.label : s.label))
    .filter(Boolean);

  const hasRichRules =
    rulesSummary.length >= 24 && !/^imported offline from url/i.test(rulesSummary);
  const subjectCoreName = stripBoilerplateTitle(source.title) || source.title.trim();
  const coreInfo = CORE_SUBJECT_INFO[linkedFocus.coreTopic][isAr ? 'ar' : 'en'];

  let summary: string;
  let confidence: SourceSubjectSummary['confidence'];
  let coreQuestion: string;

  if (hasRichRules) {
    summary = cleanSentence(rulesSummary, 210);
    confidence = 'high';
    const topicLabel = isAr ? linkedFocus.linkedLabelAr : linkedFocus.linkedLabel;
    coreQuestion = isAr
      ? `شنو هو السؤال الأهم حول ${topicLabel}؟`.slice(0, 80)
      : `What matters most in the conversation about ${topicLabel}?`.slice(0, 80);
  } else if (linkedFocus.matchType === 'campaign_topic') {
    const topicLabel = isAr ? linkedFocus.linkedLabelAr : linkedFocus.linkedLabel;
    summary =
      category === 'campaign'
        ? isAr
          ? `حملة محتوى تركز على "${topicLabel}" ضمن "${source.title}". التزم بملخص الحملة والهاشتاجات المطلوبة.`
          : `Content campaign focused on "${topicLabel}" (${source.title}). Follow the campaign rules and required hashtags.`
        : isAr
          ? `موضوع نقاش يركز على "${topicLabel}" ضمن "${source.title}". اعرض الرأيين باحترام وبأسلوب محايد.`
          : `Debate topic focused on "${topicLabel}" (${source.title}). Highlight balanced viewpoints with a neutral, question-first hook.`;
    confidence = 'medium';
    coreQuestion =
      category === 'campaign'
        ? isAr
          ? `ما الزاوية الأبرز لمحتوى "${topicLabel}"؟`.slice(0, 80)
          : `What is the strongest angle for ${topicLabel}?`.slice(0, 80)
        : isAr
          ? `شنو هي أبرز وجهات النظر حول ${topicLabel}؟`.slice(0, 80)
          : `What are the main viewpoints on ${topicLabel}?`.slice(0, 80);
  } else if (linkedFocus.matchType === 'debate_theme' && category === 'debate') {
    summary = coreInfo.summary;
    confidence = 'high';
    coreQuestion = coreInfo.question;
  } else {
    summary =
      category === 'campaign'
        ? isAr
          ? `حملة حول "${subjectCoreName}". أضف تفاصيل القواعد أو الملخص الإبداعي لتحسين الدقة.`
          : `Campaign centered on "${subjectCoreName}". Paste campaign rules to refine payout checks and creative brief.`
        : isAr
          ? `نقاش حول "${subjectCoreName}". ركز على عرض كل وجهة نظر بهدوء ووضوح.`
          : `Debate centered on "${subjectCoreName}". Present each speaker's perspective calmly and neutrally.`;
    confidence = 'basic';
    coreQuestion =
      category === 'campaign'
        ? isAr
          ? `ما الهدف الرئيسي لحملة "${subjectCoreName}"؟`.slice(0, 80)
          : `What is the main goal of ${subjectCoreName}?`.slice(0, 80)
        : isAr
          ? `ما هي الفكرة الأساسية في "${subjectCoreName}"؟`.slice(0, 80)
          : `What is the central question around ${subjectCoreName}?`.slice(0, 80);
  }

  const keyPoints: string[] = [];
  if (linkedTopics.length > 0) {
    for (const ct of linkedTopics.slice(0, 2)) {
      keyPoints.push(isAr ? ct.labelAr || ct.label : ct.label);
    }
  } else if (suggestedLabels.length > 0) {
    keyPoints.push(...suggestedLabels.slice(0, 2));
  }
  if (category === 'campaign' && source.campaignRules?.cpmUsd) {
    keyPoints.push(
      isAr
        ? `مكافأة $${source.campaignRules.cpmUsd.toFixed(2)} لكل ألف مشاهدة`
        : `$${source.campaignRules.cpmUsd.toFixed(2)} CPM payout`
    );
  }
  if (category === 'campaign' && source.campaignRules?.submissionWindowMin) {
    keyPoints.push(
      isAr
        ? `إرسال الرابط خلال ${source.campaignRules.submissionWindowMin} دقيقة`
        : `Submit within ${source.campaignRules.submissionWindowMin} min`
    );
  }
  if (bannedRules.length > 0 && keyPoints.length < 3) {
    keyPoints.push(cleanSentence(bannedRules[0], 64));
  }
  if (keyPoints.length < 2) {
    for (const p of coreInfo.points) {
      if (keyPoints.length >= 3) break;
      if (!keyPoints.includes(p)) keyPoints.push(p);
    }
  }

  return {
    category,
    headline: source.title.trim(),
    summary,
    keyPoints: keyPoints.slice(0, 4),
    coreQuestion,
    requiredHashtags:
      requiredHashtags.length > 0
        ? requiredHashtags
        : linkedFocus.linkedTag
          ? [linkedFocus.linkedTag]
          : category === 'campaign'
            ? []
            : ['#debate'],
    linkedTopicLabel: isAr ? linkedFocus.linkedLabelAr : linkedFocus.linkedLabel,
    linkedTopicTag: linkedFocus.linkedTag || TOPIC_META[linkedFocus.coreTopic].tag,
    confidence,
  };
}

/**
 * Generates a balanced, respectful, question-first 9:16 Slideshow deck locally
 * when Gemini quota is unavailable or before calling the AI endpoint.
 */
export function buildOfflineSlideshowDeck(params: {
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'> | null | undefined;
  campaignTopics?: CustomTopic[];
  topicFocus?: ThemePreference;
  customBrief?: string;
  language?: 'en' | 'ar' | 'both';
  slideCount?: number;
  themeId?: SlideshowThemeId;
}): SlideshowDeck {
  const language = params.language ?? 'en';
  const isAr = language === 'ar';
  const themeId: SlideshowThemeId =
    params.themeId && VALID_THEMES.has(params.themeId) ? params.themeId : 'midnight';
  const targetCount = Math.min(7, Math.max(4, Math.round(params.slideCount ?? 5)));

  const subject = summarizeSourceSubject(
    params.source,
    params.campaignTopics ?? [],
    language,
    params.topicFocus ?? 'any'
  );
  const linkedFocus = resolveTopicFocusForSource(
    params.source,
    params.campaignTopics ?? [],
    params.topicFocus ?? 'any'
  );
  const coreInfo = CORE_SUBJECT_INFO[linkedFocus.coreTopic][isAr ? 'ar' : 'en'];
  const customBriefClean = (params.customBrief ?? '').trim();

  const label = subject.linkedTopicLabel || (isAr ? 'هذا النقاش' : 'this topic');
  const hookHeadline = subject.coreQuestion;
  const aboutBody = customBriefClean
    ? cleanSentence(customBriefClean, 180)
    : cleanSentence(subject.summary, 180);

  const sideABody =
    subject.category === 'campaign' && linkedFocus.matchType === 'campaign_topic'
      ? isAr
        ? `الزاوية الأولى تسلط الضوء على الفرص العملية والنتائج الملموسة المرتبطة بموضوع ${label}.`
        : `One perspective emphasizes practical benefits, measurable outcomes, and momentum around ${label}.`
      : coreInfo.sideA;

  const sideBBody =
    subject.category === 'campaign' && linkedFocus.matchType === 'campaign_topic'
      ? isAr
        ? `الزاوية الثانية تطرح الأسئلة والتحديات طويلة المدى التي تحتاج توازناً حول ${label}.`
        : `Another perspective highlights open questions, tradeoffs, and safeguards to consider for ${label}.`
      : coreInfo.sideB;

  const pool: SlideshowSlide[] = [
    {
      id: 'slide-1',
      role: 'hook',
      badge: ROLE_BADGE_LABELS.hook[isAr ? 'ar' : 'en'],
      headline: hookHeadline,
      body: isAr
        ? `ملخص سريع ومحايد حول: ${subject.headline}`
        : `A neutral breakdown of ${subject.headline}.`,
      durationSec: 3.5,
      footerNote: isAr ? 'اسحب لليسار للمتابعة ←' : 'Swipe to explore →',
    },
    {
      id: 'slide-2',
      role: 'about',
      badge:
        subject.category === 'campaign'
          ? isAr
            ? 'عن الحملة'
            : 'ABOUT THE CAMPAIGN'
          : isAr
            ? 'عن النقاش'
            : 'ABOUT THE DEBATE',
      headline: isAr ? `عن ماذا يدور ${label}؟` : `What ${label} is really about`,
      body: aboutBody,
      durationSec: 4,
      footerNote: subject.keyPoints.slice(0, 2).join(' · '),
    },
    {
      id: 'slide-3',
      role: 'side_a',
      badge: ROLE_BADGE_LABELS.side_a[isAr ? 'ar' : 'en'],
      headline: isAr ? 'المنظور الأول' : 'First viewpoint',
      body: sideABody,
      durationSec: 4.5,
    },
    {
      id: 'slide-4',
      role: 'side_b',
      badge: ROLE_BADGE_LABELS.side_b[isAr ? 'ar' : 'en'],
      headline: isAr ? 'المنظور الثاني' : 'Second viewpoint',
      body: sideBBody,
      durationSec: 4.5,
    },
    {
      id: 'slide-5',
      role: 'cta',
      badge: ROLE_BADGE_LABELS.cta[isAr ? 'ar' : 'en'],
      headline: isAr ? 'شنو رأيك فهاد الموضوع؟' : 'Where do you stand?',
      body: isAr
        ? `عطينا وجهة نظرك باحترام فالتعليقات حول ${label}.`
        : `${DEFAULT_CTA}. Share your reasoning respectfully.`,
      durationSec: 3.5,
      footerNote: subject.requiredHashtags.slice(0, 3).join(' '),
    },
  ];

  // Expand cleanly to 6 or 7 slides if requested
  if (targetCount >= 6) {
    pool.splice(4, 0, {
      id: 'slide-question',
      role: 'question',
      badge: ROLE_BADGE_LABELS.question[isAr ? 'ar' : 'en'],
      headline: isAr ? 'السؤال اللي خاصنا نفكرو فيه' : 'The question left open',
      body: isAr
        ? `إذا جمعنا بين المنظور الأول والثاني حول ${label}، فين كيكون التوازن الحقيقي؟`
        : `If both perspectives on ${label} carry weight, where does the strongest middle ground lie?`,
      durationSec: 4,
    });
  }
  if (targetCount >= 7) {
    pool.splice(2, 0, {
      id: 'slide-points',
      role: 'about',
      badge: isAr ? 'أهم المحاور' : 'KEY POINTS',
      headline: isAr ? 'شنو اللي غادي تعرف فهاد السلايد؟' : 'Key context at a glance',
      body: subject.keyPoints.map((pt, i) => `${i + 1}. ${pt}`).join('\n'),
      durationSec: 4,
    });
  }

  const finalSlides =
    targetCount === 4
      ? [pool[0], pool[2], pool[3], pool[4]]
      : pool.slice(0, targetCount);

  const normalizedSlides = finalSlides.map((s, idx) => ({
    ...s,
    id: `slide-${idx + 1}`,
  }));

  const hashtags = Array.from(
    new Set([
      subject.linkedTopicTag,
      ...subject.requiredHashtags,
      ...(subject.category === 'campaign' ? [] : ['#debate']),
      '#slideshow',
    ].filter(Boolean))
  ).slice(0, 6);

  const caption = isAr
    ? `${hookHeadline} ${subject.summary} ${DEFAULT_CTA} ${hashtags.join(' ')}`.trim()
    : `${hookHeadline} ${subject.summary} ${DEFAULT_CTA} ${hashtags.join(' ')}`.trim();

  return {
    title: subject.headline || `${label} Slideshow`,
    subjectSummary: subject.summary,
    themeId,
    slides: normalizedSlides,
    caption,
    hashtags,
    source: 'offline',
  };
}

export function normalizeSlideshowDeck(
  raw: unknown,
  fallback: SlideshowDeck
): SlideshowDeck {
  if (!raw || typeof raw !== 'object') return fallback;
  const data = raw as Record<string, unknown>;

  const rawSlides = Array.isArray(data.slides) ? data.slides : [];
  const normalizedSlides: SlideshowSlide[] = rawSlides
    .map((item, idx): SlideshowSlide | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const headline = typeof obj.headline === 'string' ? obj.headline.trim().slice(0, 110) : '';
      const body = typeof obj.body === 'string' ? obj.body.trim().slice(0, 260) : '';
      if (!headline && !body) return null;
      const roleRaw = typeof obj.role === 'string' ? obj.role.trim() : 'about';
      const role: SlideRole = VALID_ROLES.has(roleRaw as SlideRole)
        ? (roleRaw as SlideRole)
        : 'about';
      const badge =
        typeof obj.badge === 'string' && obj.badge.trim()
          ? obj.badge.trim().slice(0, 32).toUpperCase()
          : ROLE_BADGE_LABELS[role].en;
      const durationNum = Number(obj.durationSec);
      const durationSec = Number.isFinite(durationNum)
        ? Math.min(8, Math.max(2, Math.round(durationNum * 2) / 2))
        : 4;
      const footerNote =
        typeof obj.footerNote === 'string' && obj.footerNote.trim()
          ? obj.footerNote.trim().slice(0, 80)
          : undefined;

      return {
        id: `slide-${idx + 1}`,
        role,
        badge,
        headline: headline || fallback.slides[idx]?.headline || 'Slide',
        body: body || fallback.slides[idx]?.body || '',
        durationSec,
        footerNote,
      };
    })
    .filter((s): s is SlideshowSlide => s !== null)
    .slice(0, 8);

  if (normalizedSlides.length < 3) return fallback;

  const themeRaw = typeof data.themeId === 'string' ? data.themeId : fallback.themeId;
  const themeId: SlideshowThemeId = VALID_THEMES.has(themeRaw as SlideshowThemeId)
    ? (themeRaw as SlideshowThemeId)
    : fallback.themeId;

  const hashtags = Array.isArray(data.hashtags)
    ? Array.from(
        new Set(
          data.hashtags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => (t.trim().startsWith('#') ? t.trim() : `#${t.trim()}`))
            .filter((t) => t.length > 1)
        )
      ).slice(0, 8)
    : fallback.hashtags;

  return {
    title:
      typeof data.title === 'string' && data.title.trim()
        ? data.title.trim().slice(0, 90)
        : fallback.title,
    subjectSummary:
      typeof data.subjectSummary === 'string' && data.subjectSummary.trim()
        ? data.subjectSummary.trim().slice(0, 260)
        : fallback.subjectSummary,
    themeId,
    slides: normalizedSlides,
    caption:
      typeof data.caption === 'string' && data.caption.trim()
        ? data.caption.trim().slice(0, 420)
        : fallback.caption,
    hashtags: hashtags.length > 0 ? hashtags : fallback.hashtags,
    source: 'ai',
  };
}

export function getSlideshowTotalDurationSec(slides: SlideshowSlide[]): number {
  return Math.round(slides.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0) * 10) / 10;
}

export function reorderSlides(
  slides: SlideshowSlide[],
  fromIdx: number,
  toIdx: number
): SlideshowSlide[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= slides.length ||
    toIdx >= slides.length ||
    fromIdx === toIdx
  ) {
    return slides;
  }
  const next = [...slides];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/**
 * Builds a concise, neutral, question-first Caption Transcript Excerpt grounded
 * directly in the selected Debate or Campaign — ideal for 3-words/line captions
 * and as the AI hook drafting source.
 */
export function buildSourceCaptionExcerpt(
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'> | null | undefined,
  campaignTopics: CustomTopic[] = [],
  language: 'en' | 'ar' | 'both' = 'en',
  fallbackTheme: ThemePreference = 'any'
): string {
  const isAr = language === 'ar';
  const subject = summarizeSourceSubject(source, campaignTopics, language, fallbackTheme);
  const linked = resolveTopicFocusForSource(source, campaignTopics, fallbackTheme);
  const coreInfo = CORE_SUBJECT_INFO[linked.coreTopic][isAr ? 'ar' : 'en'];
  const label = subject.linkedTopicLabel || (isAr ? 'هذا النقاش' : 'this topic');

  if (subject.category === 'campaign' && linked.matchType === 'campaign_topic') {
    const cleanSummary = cleanSentence(subject.summary, 110);
    if (isAr) {
      return `${subject.coreQuestion} ${cleanSummary} رأي يركز على الفرص العملية حول ${label} ورأي آخر يناقش التحديات والتوازن.`.trim();
    }
    return `${subject.coreQuestion} ${cleanSummary} One view highlights practical progress on ${label}, while another weighs open tradeoffs.`.trim();
  }

  if (subject.confidence === 'high' && source?.campaignRules?.rulesSummary && !/^imported offline/i.test(source.campaignRules.rulesSummary)) {
    const cleanSummary = cleanSentence(source.campaignRules.rulesSummary, 140);
    return `${subject.coreQuestion} ${cleanSummary}`.trim();
  }

  if (isAr) {
    return `${subject.coreQuestion} ${coreInfo.sideA} ${coreInfo.sideB}`.trim();
  }
  return `${subject.coreQuestion} ${coreInfo.sideA} ${coreInfo.sideB}`.trim();
}

export interface BuildMediaSlideshowInput {
  source: Pick<SourceItem, 'id' | 'title' | 'url' | 'license' | 'campaignRules' | 'category'> | null | undefined;
  campaignTopics?: CustomTopic[];
  topicFocus?: ThemePreference;
  language?: 'en' | 'ar' | 'both';
  slideCount?: number;
  themeId?: SlideshowThemeId;
  images: Array<{ url: string; title: string }>;
  videos?: Array<{ url: string; title: string }>;
}

/**
 * Builds a complete neutral 9:16 slideshow directly from fetched campaign images/videos
 * and source rules — zero AI API calls required. Each slide receives a distinct campaign image
 * when multiple photos are available.
 */
export function buildMediaFirstSlideshowDeck(input: BuildMediaSlideshowInput): SlideshowDeck {
  const base = buildOfflineSlideshowDeck({
    source: input.source,
    campaignTopics: input.campaignTopics,
    topicFocus: input.topicFocus,
    language: input.language,
    slideCount: input.slideCount,
    themeId: input.themeId,
  });

  const usableImages = (input.images ?? []).filter((img) => Boolean(img?.url));
  const usableVideos = (input.videos ?? []).filter((vid) => Boolean(vid?.url));
  const isAr = input.language === 'ar';

  const slides = base.slides.map((slide, idx) => {
    const img = usableImages.length > 0 ? usableImages[idx % usableImages.length] : undefined;
    const vid =
      !img && usableVideos.length > 0 ? usableVideos[idx % usableVideos.length] : undefined;

    let footerNote = slide.footerNote;
    if (img && img.title && img.title.length <= 46 && !/^https?:\/\//i.test(img.title)) {
      footerNote = isAr ? `صورة الحملة: ${img.title}` : `Campaign photo: ${img.title}`;
    } else if (vid && vid.title && vid.title.length <= 46) {
      footerNote = isAr ? `فيديو المصدر: ${vid.title}` : `Source video: ${vid.title}`;
    }

    return {
      ...slide,
      ...(img ? { imageUrl: img.url } : {}),
      ...(footerNote ? { footerNote } : {}),
    };
  });

  return {
    ...base,
    slides,
    source: usableImages.length > 0 || usableVideos.length > 0 ? 'media' : base.source,
  };
}


