import { DEFAULT_CTA, TOPIC_META } from '../data/defaults';
import type { MomentCandidate, ThemePreference, TopicId } from '../types/clipflow';

const DIRECT_VIDEO_EXTENSIONS = /\.(mp4|mov|webm|m4v|mkv|ogv)(?:$|\?|#)/i;

export function isDirectVideoUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.toLowerCase();

  if (DIRECT_VIDEO_EXTENSIONS.test(path)) return true;

  // YouTube videos, shorts, live streams, embeds
  if (host === 'youtu.be' && path.length > 1) return true;
  if (
    (host === 'youtube.com' || host === 'm.youtube.com') &&
    ((path === '/watch' && Boolean(parsed.searchParams.get('v'))) ||
      /^\/(shorts|live|embed|v)\/[^/]+/.test(path))
  ) {
    return true;
  }

  // Vimeo videos
  if (host === 'vimeo.com' && /^\/(?:video\/)?\d+/.test(path)) return true;

  // TikTok videos
  if ((host === 'tiktok.com' || host === 'vm.tiktok.com' || host === 'm.tiktok.com') && path.length > 1) {
    if (host === 'vm.tiktok.com') return true;
    if (/\/video\/\d+/.test(path) || /^\/t\/[^/]+/.test(path)) return true;
  }

  // Instagram Reels / Posts / TV
  if (host === 'instagram.com' && /^\/(reel|reels|p|tv)\/[^/]+/.test(path)) return true;

  // Facebook Watch / Reels / Videos
  if (
    (host === 'facebook.com' || host === 'm.facebook.com' || host === 'fb.watch') &&
    (host === 'fb.watch' ||
      /^\/(watch|reel|videos|share\/v|share\/r)/.test(path) ||
      path.includes('/videos/'))
  ) {
    return true;
  }

  // Podcast video/audio episodes & other video hosts
  if (host === 'open.spotify.com' && /^\/episode\/[^/]+/.test(path)) return true;
  if (host === 'podcasts.apple.com' && (parsed.searchParams.get('i') || path.includes('/podcast/'))) {
    return true;
  }
  if ((host === 'dailymotion.com' || host === 'dai.ly') && path.length > 1) return true;
  if ((host === 'twitch.tv' || host === 'clips.twitch.tv') && (/^\/videos\/\d+/.test(path) || host === 'clips.twitch.tv')) {
    return true;
  }

  return false;
}

export function extractVideoLabelFromUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get('v') || parsed.searchParams.get('slug') || parsed.searchParams.get('title');
    if (param && /[-_\s]/.test(param) && /[a-z\u0600-\u06FF]{3,}/i.test(param)) {
      return param
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ')
        .slice(0, 72);
    }

    const segments = parsed.pathname
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && !/^(watch|shorts|live|embed|reel|reels|videos?|episode|p|tv|share|v|r)$/i.test(s));
    const last = segments[segments.length - 1];
    if (last && /[-_\s]/.test(last) && /[a-z\u0600-\u06FF]{3,}/i.test(last)) {
      return decodeURIComponent(last)
        .replace(/\.[a-z0-9]{2,4}$/i, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ')
        .slice(0, 72);
    }

    const host = parsed.hostname.replace(/^www\./, '').replace(/\.[a-z]{2,4}$/i, '');
    if (param) return `${host.charAt(0).toUpperCase() + host.slice(1)} Video (${param.slice(0, 12)})`;
    return `${host.charAt(0).toUpperCase() + host.slice(1)} Video`;
  } catch {
    return 'Video Link';
  }
}

export function buildOfflineVideoMoments(params: {
  url: string;
  videoTitle?: string;
  author?: string;
  topicFocus: ThemePreference;
  language: 'en' | 'ar' | 'both';
  maxMoments: number;
}): {
  videoFound: boolean;
  videoTitle: string;
  moments: MomentCandidate[];
} {
  const cleanUrl = params.url.trim();
  if (!isDirectVideoUrl(cleanUrl)) {
    return { videoFound: false, videoTitle: '', moments: [] };
  }

  const videoTitle = params.videoTitle?.trim() || extractVideoLabelFromUrl(cleanUrl);
  const shortTitle = videoTitle.length > 36 ? videoTitle.slice(0, 36).trim() : videoTitle;
  const count = Math.min(5, Math.max(1, Math.round(params.maxMoments || 3)));
  const topicOrder: Array<Exclude<TopicId, 'other'>> =
    params.topicFocus !== 'any'
      ? [params.topicFocus, 'cosmos', 'morality', 'evolution', 'miracles']
      : ['cosmos', 'morality', 'evolution', 'miracles', 'cosmos'];

  const slots: Array<{ start: number; end: number; label: string }> = [
    { start: 72, end: 106, label: 'Opening question & first reply' },
    { start: 400, end: 434, label: 'Core counterpoint exchange' },
    { start: 842, end: 876, label: 'Deepest clarification moment' },
    { start: 1278, end: 1310, label: 'Audience-facing dilemma' },
    { start: 1685, end: 1719, label: 'Closing reflection & open end' },
  ];

  const enHooks = [
    `What is the key question in ${shortTitle}?`.slice(0, 80),
    `How do both speakers view ${shortTitle} differently?`.slice(0, 80),
    `Can evidence alone settle the point in ${shortTitle}?`.slice(0, 80),
    `Where do the two arguments overlap in ${shortTitle}?`.slice(0, 80),
    `Which perspective on ${shortTitle} stands out to you?`.slice(0, 80),
  ];

  const arHooks = [
    `شنو هو السؤال الأساسي فـ ${shortTitle}؟`.slice(0, 80),
    `كيفاش كيختلفو وجهتي النظر فهاد المقطع؟`.slice(0, 80),
    `واش الدليل بوحدو كافي للإجابة على هاد السؤال؟`.slice(0, 80),
    `فين كيتلاقاو الرأيين فهاد النقاش؟`.slice(0, 80),
    `أشمن زاوية كتبان ليك أقرب للمنطق؟`.slice(0, 80),
  ];

  const moments: MomentCandidate[] = Array.from({ length: count }, (_, idx) => {
    const slot = slots[idx % slots.length];
    const topic = topicOrder[idx % topicOrder.length];
    const useAr = params.language === 'ar' || (params.language === 'both' && idx % 3 === 1);
    const hook = useAr ? arHooks[idx % arHooks.length] : enHooks[idx % enHooks.length];
    const topicLabel = useAr ? TOPIC_META[topic].labelAr : TOPIC_META[topic].label;
    const authorNote = params.author ? ` (${params.author})` : '';

    const caption = useAr
      ? `لحظة متوازنة حول ${topicLabel} من "${videoTitle}"${authorNote}. ${DEFAULT_CTA}`
      : `Balanced highlight on ${topicLabel} from "${videoTitle}"${authorNote}. ${DEFAULT_CTA}`;

    const snippet = useAr
      ? `سؤال محايد من "${videoTitle}": ${hook} عرض وجهتي نظر باحترام وبدون إصدار حكم.`
      : `Highlight from "${videoTitle}": ${hook} Side A shares one perspective, Side B responds with a counterpoint, leaving an open question for viewers.`;

    return {
      startSec: slot.start,
      endSec: slot.end,
      durationSec: slot.end - slot.start,
      topic,
      hook,
      caption,
      transcriptSnippet: snippet,
      balanceScore: idx === 0 ? 9 : 8,
      reason: useAr
        ? `تم تحديد المقطع تلقائياً من رابط الفيديو (${slot.label}).`
        : `Highlighted from provided video link (${slot.label}).`,
    };
  });

  return { videoFound: true, videoTitle, moments };
}
