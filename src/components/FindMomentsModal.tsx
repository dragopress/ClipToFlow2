import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Film,
  Info,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { TOPIC_META } from '../data/defaults';
import type {
  ClipItem,
  CustomTopic,
  MomentCandidate,
  ReelVideoScript,
  SourceItem,
  ThemePreference,
  TopicId,
  UiLanguage,
} from '../types/clipflow';
import {
  checkNeutrality,
  formatSecondsAsTimestamp,
  formatTimeRange,
} from '../utils/clipflow';
import { buildSrtFromEpisodeTranscript } from '../utils/contentPack';
import { downloadTextFile } from '../utils/storage';
import {
  findOfflineMoments,
  generateOfflineContentPack,
  isQuotaOrUnavailableError,
} from '../utils/offlineFallback';
import {
  formatTranscriptForAi,
  getTranscriptDurationSec,
  parseTranscript,
} from '../utils/transcript';
import { buildDefaultScriptFromClip } from '../utils/videoRenderer';
import { buildOfflineVideoMoments, isDirectVideoUrl } from '../utils/videoLinks';
import { isSafeHttpUrl } from '../utils/clipflow';
import {
  classifySourceCategory,
  getLinkedCampaignTopicsForSource,
  resolveTopicFocusForSource,
  type SourceCategory,
} from '../utils/sourceCategories';
import { summarizeSourceSubject } from '../utils/slideshow';

interface FindMomentsModalProps {
  sources: SourceItem[];
  campaignTopics?: CustomTopic[];
  initialSourceId?: string | null;
  activeTheme: ThemePreference;
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
  publishTimes: string[];
  uiLanguage: UiLanguage;
  onClose: () => void;
  onAddClipsToReview: (clips: ClipItem[]) => void;
  onOpenInVideo?: (clip: ClipItem, script: ReelVideoScript) => void;
  onNotify?: (message: string, level?: 'info' | 'success' | 'error') => void;
}

type DraftLanguage = 'en' | 'ar' | 'both';

export function FindMomentsModal({
  sources,
  campaignTopics = [],
  initialSourceId = null,
  activeTheme,
  bannedWords,
  neutralReplacements,
  publishTimes,
  uiLanguage,
  onClose,
  onAddClipsToReview,
  onOpenInVideo,
  onNotify,
}: FindMomentsModalProps) {
  const isAr = uiLanguage === 'ar';
  const permittedSources = useMemo(() => sources.filter((s) => s.permission), [sources]);

  const resolvedInitialSourceId =
    initialSourceId && permittedSources.some((s) => s.id === initialSourceId)
      ? initialSourceId
      : permittedSources[0]?.id ?? '';
  const initialSourceObj =
    permittedSources.find((s) => s.id === resolvedInitialSourceId) ?? null;
  const initialLinkedTopic = resolveTopicFocusForSource(
    initialSourceObj,
    campaignTopics,
    activeTheme
  );

  const [sourceId, setSourceId] = useState(resolvedInitialSourceId);
  const initialSourceUrl = initialSourceObj?.url ?? '';
  const [videoLink, setVideoLink] = useState(initialSourceUrl);
  const [highlightedVideoMeta, setHighlightedVideoMeta] = useState<{
    title: string;
    url: string;
    author?: string;
    source: 'ai' | 'offline';
  } | null>(null);
  const [rawTranscript, setRawTranscript] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [topicFocusValue, setTopicFocusValue] = useState<string>(initialLinkedTopic.choice);
  const [topicFocusAutoLinked, setTopicFocusAutoLinked] = useState<boolean>(
    initialLinkedTopic.isAutoLinked
  );
  const selectedCustomTopic = useMemo(
    () =>
      topicFocusValue.startsWith('custom:')
        ? campaignTopics.find((t) => `custom:${t.id}` === topicFocusValue) ?? null
        : null,
    [topicFocusValue, campaignTopics]
  );
  const topicFocus: ThemePreference = topicFocusValue.startsWith('custom:')
    ? 'any'
    : (topicFocusValue as ThemePreference);
  const exportSlug = selectedCustomTopic
    ? selectedCustomTopic.id.replace(/^ct_/, '')
    : topicFocus;
  const [language, setLanguage] = useState<DraftLanguage>(
    uiLanguage === 'ar' ? 'ar' : uiLanguage === 'en' ? 'en' : 'both'
  );
  const [maxMoments, setMaxMoments] = useState(3);
  const [loading, setLoading] = useState(false);
  const [generatingTranscript, setGeneratingTranscript] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<MomentCandidate[]>([]);
  const [addedIndexes, setAddedIndexes] = useState<Set<number>>(new Set());

  const fileInputRef = useRef<HTMLInputElement>(null);

  const parsedSegments = useMemo(() => parseTranscript(rawTranscript), [rawTranscript]);
  const estimatedDurationSec = useMemo(
    () => getTranscriptDurationSec(parsedSegments),
    [parsedSegments]
  );
  const selectedSource = useMemo(
    () => permittedSources.find((s) => s.id === sourceId) ?? null,
    [permittedSources, sourceId]
  );
  const selectedSourceCategory: SourceCategory = useMemo(
    () => (selectedSource ? classifySourceCategory(selectedSource) : 'debate'),
    [selectedSource]
  );
  const linkedSourceTopics = useMemo(
    () => getLinkedCampaignTopicsForSource(selectedSource, campaignTopics),
    [selectedSource, campaignTopics]
  );
  const otherCampaignTopics = useMemo(() => {
    const linkedIds = new Set(linkedSourceTopics.map((t) => t.id));
    return campaignTopics.filter((t) => !linkedIds.has(t.id));
  }, [campaignTopics, linkedSourceTopics]);
  const videoLinkTrimmed = videoLink.trim();
  const hasDirectVideoLink = useMemo(
    () => isDirectVideoUrl(videoLinkTrimmed),
    [videoLinkTrimmed]
  );
  const shouldAutoGenerateCampaignVideo =
    parsedSegments.length === 0 && !hasDirectVideoLink && selectedSourceCategory === 'campaign';

  function launchAiVideoFallback(reasonMessage?: string) {
    if (!onOpenInVideo) {
      setError(
        reasonMessage ||
          (isAr
            ? 'لا يوجد فيديو متاح. افتح استوديو الفيديو لتوليد مقطع بالذكاء الاصطناعي.'
            : 'No video found. Open Video Studio to generate a 9:16 video with AI.')
      );
      return;
    }
    const src = permittedSources.find((s) => s.id === sourceId);
    const linkedForSrc = resolveTopicFocusForSource(src, campaignTopics, activeTheme);
    const topic: TopicId = topicFocus === 'any' ? linkedForSrc.coreTopic : topicFocus;
    const topicMeta = TOPIC_META[topic];
    const displayLabel = selectedCustomTopic?.label ?? topicMeta.label;
    const displayTag = selectedCustomTopic?.tag ?? topicMeta.tag;
    const hook =
      language === 'ar'
        ? `شنو هو السؤال الأهم حول ${selectedCustomTopic?.labelAr ?? topicMeta.labelAr}؟`.slice(0, 80)
        : `What is the key question around ${displayLabel}?`.slice(0, 80);
    const snippet =
      rawTranscript.trim() ||
      src?.campaignRules?.rulesSummary ||
      (language === 'ar'
        ? `نقاش متوازن حول ${selectedCustomTopic?.labelAr ?? topicMeta.labelAr}. وجهتي نظر باحترام وبدون إصدار حكم.`
        : `Two balanced perspectives on ${displayLabel}. Side A shares one angle, Side B offers a counterpoint, ending with an open question.`);
    const slot = publishTimes[0] ?? '12:00';
    const generatedClip: ClipItem = {
      id: `clip-ai-${Date.now()}`,
      sourceId: src?.id ?? 'ai-generated',
      sourceTitle: src?.title ?? `AI Video — ${displayLabel}`,
      topic,
      customTopicId: selectedCustomTopic?.id,
      customTopicLabel: selectedCustomTopic?.label,
      customTopicTag: selectedCustomTopic?.tag,
      timeRange: '00:00-00:34',
      startSec: 0,
      endSec: 34,
      durationSec: 34,
      hook,
      caption:
        language === 'ar'
          ? `فيديو مولّد بالذكاء الاصطناعي حول ${selectedCustomTopic?.labelAr ?? topicMeta.labelAr}. Do you agree? Comment below`
          : `AI-generated 9:16 debate visual on ${displayLabel}. Do you agree? Comment below`,
      transcriptSnippet: snippet,
      scheduleSlot: slot,
      status: 'review',
      views: 0,
      comments: 0,
      likes: 0,
      hashtags: Array.from(new Set(['#debate', displayTag])),
      createdAt: new Date().toISOString(),
    };
    const script = buildDefaultScriptFromClip({
      hook: generatedClip.hook,
      transcript: snippet,
      durationSec: 18,
      topic,
    });
    onNotify?.(
      reasonMessage ||
        (isAr
          ? 'لا يوجد فيديو في الرابط — جاري فتح مولّد الفيديو بالذكاء الاصطناعي...'
          : 'No video provided or found — generating 9:16 video with AI.'),
      'info'
    );
    onOpenInVideo(generatedClip, script);
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawTranscript(text);
      setUploadedFileName(file.name);
      setError(null);
      setCandidates([]);
      setAddedIndexes(new Set());
    } catch {
      setError(isAr ? 'تعذر قراءة الملف.' : 'Could not read transcript file.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleAutoGenerateTranscript() {
    setGeneratingTranscript(true);
    setError(null);

    try {
      const selectedSrc = permittedSources.find((s) => s.id === sourceId);
      const response = await fetch('/api/generate-content-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'episode',
          topicFocus,
          sourceTitle: selectedSrc?.title ?? '',
          durationSec: 34,
          language,
          bannedWords,
        }),
      });

      let payload: { episodeTranscript?: string; error?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg = payload.error || `Transcript generation failed (HTTP ${response.status}).`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const fallbackPack = generateOfflineContentPack({
            topicFocus,
            durationSec: 34,
            language,
            mode: 'episode',
          });
          setRawTranscript(fallbackPack.episodeTranscript);
          setUploadedFileName(null);
          setCandidates([]);
          setAddedIndexes(new Set());
          onNotify?.(
            isAr
              ? 'تم بلوغ حد AI — تم توليد نص حلقة محلي.'
              : 'AI quota reached — generated offline episode transcript.',
            'info'
          );
          return;
        }
        throw new Error(errMsg);
      }

      const generated =
        typeof payload.episodeTranscript === 'string' ? payload.episodeTranscript.trim() : '';
      if (!generated) {
        throw new Error(
          isAr ? 'لم يتم توليد نص للحلقة. حاول مرة أخرى.' : 'No episode transcript was returned.'
        );
      }

      setRawTranscript(generated);
      setUploadedFileName(null);
      setCandidates([]);
      setAddedIndexes(new Set());
      onNotify?.(
        isAr
          ? 'تم توليد نص الحلقة بالوقت بنجاح.'
          : 'Generated timestamped episode transcript.',
        'success'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر توليد نص الحلقة الآن.'
            : 'Could not generate episode transcript right now.'
      );
    } finally {
      setGeneratingTranscript(false);
    }
  }

  function handleExportSrt() {
    const content = buildSrtFromEpisodeTranscript(rawTranscript, estimatedDurationSec || 120);
    if (!content) return;
    downloadTextFile(`episode-${exportSlug}.srt`, content, 'application/x-subrip;charset=utf-8');
    onNotify?.(isAr ? 'تم تحميل ملف SRT.' : `Exported episode-${exportSlug}.srt`, 'success');
  }

  function handleExportTxt() {
    if (!rawTranscript.trim()) return;
    downloadTextFile(`episode-${exportSlug}.txt`, rawTranscript.trim(), 'text/plain;charset=utf-8');
    onNotify?.(isAr ? 'تم تحميل ملف TXT.' : `Exported episode-${exportSlug}.txt`, 'success');
  }

  async function handleAnalyze() {
    setError(null);
    setCandidates([]);
    setAddedIndexes(new Set());
    setHighlightedVideoMeta(null);

    // 1. Campaign without direct video/transcript, OR no video link and no transcript -> generate video using AI immediately
    if (shouldAutoGenerateCampaignVideo || (parsedSegments.length === 0 && !videoLinkTrimmed)) {
      launchAiVideoFallback(
        selectedSourceCategory === 'campaign' && !hasDirectVideoLink
          ? isAr
            ? 'حملة بدون فيديو — جاري توليد فيديو 9:16 بالذكاء الاصطناعي.'
            : 'Campaign has no video — generating a 9:16 video with AI.'
          : isAr
            ? 'لم يتم تقديم رابط فيديو — سيتم توليد فيديو بالذكاء الاصطناعي.'
            : 'No video link provided — opening AI Video Generator.'
      );
      return;
    }

    // 2. No transcript, video link provided -> highlight moments directly from video link
    if (parsedSegments.length === 0 && videoLinkTrimmed) {
      setLoading(true);
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 9500);
        let payload: {
          videoFound?: boolean;
          videoTitle?: string;
          author?: string;
          reason?: string;
          source?: 'ai' | 'offline';
          moments?: MomentCandidate[];
        };
        try {
          const response = await fetch('/api/find-moments-from-link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: videoLinkTrimmed,
              topicFocus,
              language,
              maxMoments,
            }),
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          payload = await response.json();
        } catch {
          // Offline / static preview fallback using pure helper
          const local = buildOfflineVideoMoments({
            url: videoLinkTrimmed,
            videoTitle: permittedSources.find((s) => s.id === sourceId && s.url === videoLinkTrimmed)?.title,
            topicFocus,
            language,
            maxMoments,
          });
          payload = {
            ...local,
            source: 'offline',
            reason: local.videoFound ? undefined : 'No direct video found in the provided link.',
          };
        } finally {
          window.clearTimeout(timer);
        }

        if (!payload.videoFound || !Array.isArray(payload.moments) || payload.moments.length === 0) {
          launchAiVideoFallback(
            isAr
              ? 'لم يتم العثور على فيديو في الرابط — جاري التوليد بالذكاء الاصطناعي...'
              : 'No video found in the provided link — generating video with AI.'
          );
          return;
        }

        setCandidates(payload.moments);
        setHighlightedVideoMeta({
          title: payload.videoTitle || 'Linked video',
          url: videoLinkTrimmed,
          author: payload.author,
          source: payload.source === 'ai' ? 'ai' : 'offline',
        });
        onNotify?.(
          isAr
            ? `تم تحديد ${payload.moments.length} لحظات من رابط الفيديو.`
            : `Highlighted ${payload.moments.length} best moments from video link.`,
          'success'
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    // 3. Transcript provided -> run standard transcript moment finder
    if (!sourceId && permittedSources.length > 0) {
      setError(isAr ? 'اختر مصدراً مرخصاً أولاً.' : 'Select a permitted source first.');
      return;
    }

    const formatted = formatTranscriptForAi(parsedSegments, 42000);
    setLoading(true);

    try {
      const response = await fetch('/api/find-moments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: formatted,
          topicFocus,
          language,
          maxMoments,
          bannedWords,
        }),
      });

      let payload: { error?: string; moments?: MomentCandidate[] } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg = payload.error || `Moment finder failed (HTTP ${response.status}).`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const fallbackMoments = findOfflineMoments({
            rawTranscript,
            topicFocus,
            language,
            maxMoments,
          });
          if (fallbackMoments.length > 0) {
            setCandidates(fallbackMoments);
            onNotify?.(
              isAr
                ? 'تم بلوغ حد AI — تم استخراج لحظات محلية من النص.'
                : 'AI quota reached — extracted offline moments from transcript.',
              'info'
            );
            return;
          }
        }
        throw new Error(errMsg);
      }

      const list = Array.isArray(payload.moments) ? payload.moments : [];
      if (list.length === 0) {
        throw new Error(
          isAr
            ? 'لم يتم العثور على لحظات مناسبة. جرّب نصاً أطول.'
            : 'No suitable moments were returned. Try a longer transcript.'
        );
      }

      setCandidates(list);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'حدث خطأ أثناء تحليل النص.'
            : 'Could not analyze transcript right now.'
      );
    } finally {
      setLoading(false);
    }
  }

  function buildClipFromCandidate(m: MomentCandidate, index: number): ClipItem {
    const src = permittedSources.find((s) => s.id === sourceId);
    const topic: TopicId = m.topic in TOPIC_META ? m.topic : 'other';
    const slot = publishTimes[index % Math.max(1, publishTimes.length)] ?? '12:00';
    const primaryTag = selectedCustomTopic?.tag ?? TOPIC_META[topic].tag;
    const campaignTags = (src?.campaignRules?.requiredHashtags ?? []).slice(0, 2);
    return {
      id: `clip-${Date.now()}-${index}`,
      sourceId: src?.id ?? sourceId,
      sourceTitle: src?.title ?? 'Permitted source',
      topic,
      customTopicId: selectedCustomTopic?.id,
      customTopicLabel: selectedCustomTopic?.label,
      customTopicTag: selectedCustomTopic?.tag,
      timeRange: formatTimeRange(m.startSec, m.endSec),
      startSec: m.startSec,
      endSec: m.endSec,
      durationSec: m.durationSec,
      hook: m.hook,
      caption: m.caption,
      transcriptSnippet: m.transcriptSnippet,
      scheduleSlot: slot,
      status: 'review',
      views: 0,
      comments: 0,
      likes: 0,
      hashtags: Array.from(new Set(['#debate', primaryTag, ...campaignTags])),
      createdAt: new Date().toISOString(),
    };
  }

  function handleAddOne(m: MomentCandidate, idx: number) {
    onAddClipsToReview([buildClipFromCandidate(m, idx)]);
    setAddedIndexes((prev) => new Set(prev).add(idx));
    onNotify?.(
      isAr ? 'تمت إضافة اللحظة إلى قائمة المراجعة.' : 'Added moment to Review queue.',
      'success'
    );
  }

  function handleAddAllClean() {
    const toAdd: ClipItem[] = [];
    const nextAdded = new Set(addedIndexes);

    candidates.forEach((m, idx) => {
      if (nextAdded.has(idx)) return;
      const check = checkNeutrality(m.hook, m.caption, bannedWords, neutralReplacements);
      if (!check.ok) return;
      toAdd.push(buildClipFromCandidate(m, idx));
      nextAdded.add(idx);
    });

    if (toAdd.length === 0) {
      setError(
        isAr
          ? 'لا توجد لحظات نظيفة إضافية للإضافة.'
          : 'No additional clean moments to add.'
      );
      return;
    }

    onAddClipsToReview(toAdd);
    setAddedIndexes(nextAdded);
    onNotify?.(
      isAr
        ? `تمت إضافة ${toAdd.length} مقاطع إلى المراجعة.`
        : `Added ${toAdd.length} moments to Review queue.`,
      'success'
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'استخراج أفضل لحظات النقاش' : 'AI Moment Finder'}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/65 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              {isAr ? 'استخراج أفضل اللحظات' : 'AI Moment Finder'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {isAr
                ? 'ارفع ملف SRT / VTT / TXT أو الصق نص الحلقة لاستخراج مقاطع محايدة (25-40 ثانية).'
                : 'Upload SRT / VTT / TXT or paste a full transcript to extract neutral 25–40s moments.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق نافذة الاستخراج' : 'Close Moment Finder modal'}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="mf-source" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  {isAr ? 'المصدر المرخص فقط' : 'Permitted source only'}
                </label>
                {selectedSource && (
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide ${
                      selectedSourceCategory === 'debate'
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900/60'
                        : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-900/60'
                    }`}
                  >
                    {selectedSourceCategory === 'debate'
                      ? isAr
                        ? 'نقاش'
                        : 'Debate'
                      : isAr
                        ? 'حملة'
                        : 'Campaign'}
                  </span>
                )}
              </div>
              <select
                id="mf-source"
                value={sourceId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSourceId(nextId);
                  const nextSrc = permittedSources.find((s) => s.id === nextId);
                  setVideoLink(nextSrc?.url ?? '');
                  setHighlightedVideoMeta(null);
                  const linked = resolveTopicFocusForSource(nextSrc, campaignTopics, activeTheme);
                  setTopicFocusValue(linked.choice);
                  setTopicFocusAutoLinked(linked.isAutoLinked);
                }}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
              >
                {permittedSources.length === 0 ? (
                  <option value="">
                    {isAr ? 'لا توجد مصادر مرخصة متاحة' : 'No permitted sources available'}
                  </option>
                ) : (
                  permittedSources.map((s) => {
                    const cat = classifySourceCategory(s);
                    const prefix = cat === 'debate' ? (isAr ? '[نقاش]' : '[Debate]') : isAr ? '[حملة]' : '[Campaign]';
                    return (
                      <option key={s.id} value={s.id}>
                        {prefix} {s.title}
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="mf-topic" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  {isAr ? 'التركيز على الموضوع' : 'Topic focus'}
                </label>
                {topicFocusAutoLinked && (
                  <span
                    id="mf-topic-linked-badge"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400"
                  >
                    <Link2 className="w-3 h-3" aria-hidden="true" />
                    {isAr ? 'مرتبط تلقائياً' : 'Auto-linked'}
                  </span>
                )}
              </div>
              <select
                id="mf-topic"
                value={topicFocusValue}
                onChange={(e) => {
                  setTopicFocusValue(e.target.value);
                  setTopicFocusAutoLinked(false);
                }}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
              >
                <option value="any">{isAr ? 'أي موضوع' : 'Any topic'}</option>
                {linkedSourceTopics.length > 0 && (
                  <optgroup
                    label={
                      selectedSourceCategory === 'debate'
                        ? isAr
                          ? 'مرتبط بهذا النقاش'
                          : 'Linked to this debate'
                        : isAr
                          ? 'مرتبط بهذه الحملة'
                          : 'Linked to this campaign'
                    }
                  >
                    {linkedSourceTopics.map((ct) => (
                      <option key={ct.id} value={`custom:${ct.id}`}>
                        {isAr ? ct.labelAr : `${ct.label} (${ct.tag})`}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label={isAr ? 'المواضيع الأساسية' : 'Core themes'}>
                  {(['cosmos', 'evolution', 'morality', 'miracles'] as const).map((t) => (
                    <option key={t} value={t}>
                      {isAr ? TOPIC_META[t].labelAr : `${TOPIC_META[t].label} · ${TOPIC_META[t].labelAr}`}
                    </option>
                  ))}
                </optgroup>
                {otherCampaignTopics.length > 0 && (
                  <optgroup label={isAr ? 'مواضيع حملات أخرى' : 'Other campaign topics'}>
                    {otherCampaignTopics.map((ct) => (
                      <option key={ct.id} value={`custom:${ct.id}`}>
                        {isAr ? ct.labelAr : `${ct.label} (${ct.tag})`}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>

          {selectedSource && (() => {
            const about = summarizeSourceSubject(
              selectedSource,
              campaignTopics,
              language,
              activeTheme
            );
            return (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 px-3.5 py-2.5 flex items-start gap-2 text-xs">
                <Info className="w-3.5 h-3.5 text-[#E8590C] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-semibold text-neutral-800 dark:text-neutral-200">
                    {about.category === 'campaign'
                      ? isAr
                        ? 'عن ماذا تدور هذه الحملة؟'
                        : 'What this campaign is about'
                      : isAr
                        ? 'عن ماذا يدور هذا النقاش؟'
                        : 'What this debate is about'}
                  </div>
                  <p dir="auto" className="bidi-text text-neutral-600 dark:text-neutral-400">
                    {about.summary}
                  </p>
                </div>
              </div>
            );
          })()}

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="mf-video-link"
                className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 inline-flex items-center gap-1.5"
              >
                <Link2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                {isAr ? 'رابط الفيديو (اختياري)' : 'Video link (optional)'}
              </label>
              <span
                className={`text-[11px] font-medium ${
                  hasDirectVideoLink
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {hasDirectVideoLink
                  ? selectedSourceCategory === 'debate'
                    ? isAr
                      ? 'نقاش مع فيديو — استخراج اللحظات المتاحة'
                      : 'Debate video detected — will find moments'
                    : isAr
                      ? 'رابط فيديو متاح — استخراج اللحظات'
                      : 'Video detected — will highlight moments'
                  : selectedSourceCategory === 'campaign'
                    ? isAr
                      ? 'حملة بدون فيديو — سيتم توليد فيديو بالذكاء الاصطناعي'
                      : 'Campaign without video — will generate one with AI'
                    : isAr
                      ? 'لا يوجد فيديو — سيتم التوليد بالذكاء الاصطناعي'
                      : 'No video found — will generate with AI'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="mf-video-link"
                type="url"
                dir="ltr"
                value={videoLink}
                onChange={(e) => {
                  setVideoLink(e.target.value);
                  setHighlightedVideoMeta(null);
                  setError(null);
                }}
                placeholder="https://www.youtube.com/watch?v=... (leave blank to generate AI video)"
                className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm font-mono text-neutral-900 dark:text-neutral-100"
              />
              {videoLink && (
                <button
                  type="button"
                  onClick={() => {
                    setVideoLink('');
                    setHighlightedVideoMeta(null);
                  }}
                  aria-label={isAr ? 'مسح رابط الفيديو' : 'Clear video link'}
                  className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:bg-white dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {isAr
                ? 'إذا تم تقديم رابط فيديو، سيستخرج ClipFlow أفضل اللحظات منه. إذا لم يوجد فيديو، سيفتح مولّد الفيديو بالذكاء الاصطناعي تلقائياً.'
                : 'Uses your video link to highlight best 25–40s moments. If blank or no video is found in the link, ClipFlow opens AI Video Generator automatically.'}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="mf-transcript" className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                {isAr ? 'نص الحلقة أو ملف الترجمة' : 'Episode transcript / subtitles'}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".srt,.vtt,.txt,text/plain"
                  onChange={handleFileSelect}
                  className="hidden"
                />
                {uploadedFileName && (
                  <span dir="ltr" className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    {uploadedFileName}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleAutoGenerateTranscript}
                  disabled={generatingTranscript}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E8590C]/40 text-xs font-semibold text-[#E8590C] hover:bg-[#E8590C]/10 disabled:opacity-60 cursor-pointer"
                >
                  {generatingTranscript ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {generatingTranscript
                    ? isAr
                      ? 'جاري التوليد...'
                      : 'Drafting...'
                    : isAr
                      ? 'توليد نص الحلقة'
                      : 'Auto-draft transcript'}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  {isAr ? 'رفع SRT / VTT / TXT' : 'Upload SRT / VTT / TXT'}
                </button>
                {rawTranscript.trim().length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportSrt}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      .srt
                    </button>
                    <button
                      type="button"
                      onClick={handleExportTxt}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      .txt
                    </button>
                  </>
                )}
              </div>
            </div>

            <textarea
              id="mf-transcript"
              rows={6}
              dir="auto"
              value={rawTranscript}
              onChange={(e) => {
                setRawTranscript(e.target.value);
                setError(null);
              }}
              placeholder={
                isAr
                  ? 'الصق نص الحلقة هنا أو ارفع ملف .srt / .vtt / .txt...'
                  : 'Paste SRT, VTT, timestamped text (e.g. [14:02] ...), or plain debate transcript...'
              }
              className="bidi-text w-full px-3 py-2.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-sans text-neutral-900 dark:text-neutral-100"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800">
                  {([
                    { id: 'both', label: 'EN + AR' },
                    { id: 'en', label: 'English' },
                    { id: 'ar', label: 'Darija/AR' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLanguage(opt.id)}
                      className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                        language === opt.id
                          ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-400">
                  <span>{isAr ? 'عدد اللحظات' : 'Moments'}</span>
                  <select
                    value={maxMoments}
                    onChange={(e) => setMaxMoments(Number(e.target.value))}
                    className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                  >
                    {[3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>

                {parsedSegments.length > 0 && (
                  <span dir="ltr" className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                    {parsedSegments.length} segments · ~{formatSecondsAsTimestamp(estimatedDurationSec)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onOpenInVideo && (
                  <button
                    type="button"
                    onClick={() => launchAiVideoFallback()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                    {isAr ? 'توليد فيديو AI' : 'Generate AI Video'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  )}
                  {loading
                    ? isAr
                      ? 'جاري التحليل...'
                      : 'Finding moments...'
                    : shouldAutoGenerateCampaignVideo
                      ? isAr
                        ? 'توليد فيديو للحملة'
                        : 'Generate Video (No Video)'
                      : parsedSegments.length === 0 && !videoLinkTrimmed
                        ? isAr
                          ? 'توليد فيديو AI'
                          : 'Generate with AI'
                        : isAr
                          ? 'استخراج اللحظات'
                          : 'Find Moments'}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {highlightedVideoMeta && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/80 dark:bg-emerald-950/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200">
              <div className="inline-flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span className="truncate">
                  {isAr ? 'تم إبراز أفضل اللحظات من: ' : 'Highlighted from video: '}
                  <strong>{highlightedVideoMeta.title}</strong>
                  {highlightedVideoMeta.author ? ` · ${highlightedVideoMeta.author}` : ''}
                </span>
              </div>
              {isSafeHttpUrl(highlightedVideoMeta.url) && (
                <a
                  href={highlightedVideoMeta.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300 hover:underline shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  {isAr ? 'فتح الفيديو' : 'Open video'}
                </a>
              )}
            </div>
          )}

          {candidates.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  {isAr
                    ? `${candidates.length} لحظات مقترحة`
                    : `${candidates.length} ranked moments`}
                </h3>
                <button
                  type="button"
                  onClick={handleAddAllClean}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  {isAr ? 'إضافة الكل النظيف للمراجعة' : 'Add all clean to Review'}
                </button>
              </div>

              <div className="space-y-3">
                {candidates.map((m, idx) => {
                  const check = checkNeutrality(
                    m.hook,
                    m.caption,
                    bannedWords,
                    neutralReplacements
                  );
                  const added = addedIndexes.has(idx);
                  const topicMeta = TOPIC_META[m.topic in TOPIC_META ? m.topic : 'other'];

                  return (
                    <div
                      key={idx}
                      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#0D0E10]/60 p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div dir="ltr" className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                            <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                              {formatTimeRange(m.startSec, m.endSec)} ({m.durationSec}s)
                            </span>
                            <span>·</span>
                            <span>{selectedCustomTopic?.tag ?? topicMeta.tag}</span>
                            <span>·</span>
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              Balance {m.balanceScore}/10
                            </span>
                          </div>
                          <div dir="auto" className="bidi-text text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                            {m.hook}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {onOpenInVideo && (
                            <button
                              type="button"
                              onClick={() => {
                                const clip = buildClipFromCandidate(m, idx);
                                const script = buildDefaultScriptFromClip({
                                  hook: clip.hook,
                                  transcript: clip.transcriptSnippet,
                                  durationSec: Math.min(24, Math.max(14, clip.durationSec)),
                                  topic: clip.topic,
                                });
                                onOpenInVideo(clip, script);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E8590C]/40 text-xs font-semibold text-[#E8590C] hover:bg-[#E8590C]/10 cursor-pointer"
                            >
                              <Film className="w-3.5 h-3.5" aria-hidden="true" />
                              {isAr ? 'استوديو الفيديو' : 'Video Studio'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={added}
                            onClick={() => handleAddOne(m, idx)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                              added
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 cursor-default'
                                : 'bg-[#E8590C] hover:bg-[#D04E09] text-white'
                            }`}
                          >
                            {added ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                {isAr ? 'تمت الإضافة' : 'Added'}
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                {isAr ? 'أضف للمراجعة' : 'Add to Review'}
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <p dir="auto" className="bidi-text text-xs text-neutral-600 dark:text-neutral-300">
                        {m.reason}
                      </p>

                      <div
                        className={`text-[11px] font-medium inline-flex items-center gap-1.5 ${
                          check.ok
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {check.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{check.logMessage}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
