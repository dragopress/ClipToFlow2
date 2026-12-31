import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Link2,
  Loader2,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEFAULT_CTA,
  GOOD_HOOK_EXAMPLES,
  TOPIC_META,
} from '../data/defaults';
import type {
  ClipItem,
  ClipStatus,
  ContentPack,
  CustomTopic,
  ReelScene,
  ReelVideoScript,
  SourceItem,
  SubmissionStatus,
  ThemePreference,
  TopicId,
  UiLanguage,
} from '../types/clipflow';
import {
  applyNeutralReplacements,
  checkNeutrality,
  chunkCaptions,
  estimateClipPayoutUsd,
  formatTimeRange,
  generateAss,
  generateMakeClipJobJson,
  generateSrt,
  isSafeHttpUrl,
  validateHook,
} from '../utils/clipflow';
import {
  buildScriptFromContentPack,
  buildSrtFromEpisodeTranscript,
  normalizeContentPackScenes,
} from '../utils/contentPack';
import {
  buildAutoBriefForTopic,
  draftOfflineHooks,
  generateOfflineContentPack,
  isQuotaOrUnavailableError,
} from '../utils/offlineFallback';
import { evaluateClipAgainstCampaignRules } from '../utils/campaign';
import {
  buildSeparatedWorkflowBrief,
  getLinkedCampaignTopicsForSource,
  resolveStudioWorkflow,
  resolveTopicFocusForSource,
} from '../utils/sourceCategories';
import { buildSourceCaptionExcerpt } from '../utils/slideshow';
import { downloadJson, downloadTextFile } from '../utils/storage';
import { ReelPreview } from './ReelPreview';

interface NewClipModalProps {
  sources: SourceItem[];
  campaignTopics?: CustomTopic[];
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
  publishTimes: string[];
  winningTheme?: ThemePreference;
  uiLanguage?: UiLanguage;
  editingClip?: ClipItem | null;
  onClose: () => void;
  onSaveClip: (clip: ClipItem, isEdit: boolean) => void;
  onOpenVideoGenerator?: (clip: ClipItem, script?: ReelVideoScript) => void;
  onNotify?: (message: string, level?: 'info' | 'success' | 'error') => void;
}

type DraftLanguage = 'en' | 'ar' | 'both';

interface AiDraftResult {
  hooks: string[];
  caption: string;
  neutralityNote: string;
}

export function NewClipModal({
  sources,
  campaignTopics = [],
  bannedWords,
  neutralReplacements,
  publishTimes,
  winningTheme = 'cosmos',
  uiLanguage = 'bilingual',
  editingClip = null,
  onClose,
  onSaveClip,
  onOpenVideoGenerator,
  onNotify,
}: NewClipModalProps) {
  const isAr = uiLanguage === 'ar';
  const isEdit = Boolean(editingClip);
  const permittedSources = useMemo(() => sources.filter((s) => s.permission), [sources]);

  const initialSourceId = editingClip?.sourceId ?? permittedSources[0]?.id ?? '';
  const initialSourceObj = sources.find((s) => s.id === initialSourceId) ?? null;
  const initialLinkedFocus = resolveTopicFocusForSource(
    initialSourceObj,
    campaignTopics,
    winningTheme
  );

  const initialWorkflow = resolveStudioWorkflow(initialSourceObj);
  const initialDefaultHook =
    initialWorkflow === 'debate'
      ? GOOD_HOOK_EXAMPLES[0]
      : initialWorkflow === 'campaign_ugc'
        ? isAr
          ? 'شنو أول ملاحظة لاحظتها ملي جربت هاد المنتج؟'
          : 'What stood out first when I tested this?'
        : isAr
          ? 'شنو هي اللحظة اللي تستاهل المشاهدة فهاد المقطع؟'
          : 'Which moment in this clip deserves your attention?';
  const initialDefaultCaption =
    initialWorkflow === 'debate'
      ? `Two clear perspectives on this question in 34 seconds. ${DEFAULT_CTA}`
      : initialWorkflow === 'campaign_ugc'
        ? `${initialSourceObj?.title ? `${initialSourceObj.title} — ` : ''}Quick creator breakdown. ${DEFAULT_CTA}`
        : `${initialSourceObj?.title ? `${initialSourceObj.title} — ` : ''}Highlight clip ready for campaign review.`;

  const [sourceId, setSourceId] = useState(initialSourceId);
  const [topic, setTopic] = useState<TopicId>(
    editingClip?.topic ??
      (initialLinkedFocus.customTopic ? 'other' : initialLinkedFocus.coreTopic)
  );
  const [customTopicId, setCustomTopicId] = useState<string>(
    editingClip?.customTopicId ?? initialLinkedFocus.customTopic?.id ?? ''
  );
  const [startSec, setStartSec] = useState(editingClip?.startSec ?? 842);
  const [durationSec, setDurationSec] = useState(editingClip?.durationSec ?? 34);
  const [hook, setHook] = useState(editingClip?.hook ?? initialDefaultHook);
  const [caption, setCaption] = useState(editingClip?.caption ?? initialDefaultCaption);
  const [transcript, setTranscript] = useState(
    () =>
      editingClip?.transcriptSnippet ??
      buildSourceCaptionExcerpt(
        initialSourceObj,
        campaignTopics,
        isAr ? 'ar' : 'en',
        winningTheme
      )
  );
  const [transcriptAutoLinked, setTranscriptAutoLinked] = useState<boolean>(
    Boolean(!editingClip && initialSourceObj)
  );
  const [scheduleSlot, setScheduleSlot] = useState(
    editingClip?.scheduleSlot ?? publishTimes[0] ?? '12:00'
  );
  const [status, setStatus] = useState<ClipStatus>(editingClip?.status ?? 'scheduled');
  const [views, setViews] = useState(editingClip?.views ?? 0);
  const [comments, setComments] = useState(editingClip?.comments ?? 0);
  const [likes, setLikes] = useState(editingClip?.likes ?? 0);
  const [permalink, setPermalink] = useState(editingClip?.permalink ?? '');
  const [campaignName, setCampaignName] = useState(editingClip?.campaignName ?? '');
  const [cpmInput, setCpmInput] = useState(
    typeof editingClip?.cpmUsd === 'number' && editingClip.cpmUsd > 0
      ? String(editingClip.cpmUsd)
      : ''
  );
  const [submissionStatus, setSubmissionStatus] = useState<SubmissionStatus>(
    editingClip?.submissionStatus ?? 'not_submitted'
  );
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [draftLang, setDraftLang] = useState<DraftLanguage>('both');
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftResult, setDraftResult] = useState<AiDraftResult | null>(null);

  const [packTopicFocusChoice, setPackTopicFocusChoice] = useState<string>(
    editingClip?.customTopicId
      ? `custom:${editingClip.customTopicId}`
      : editingClip?.topic && editingClip.topic !== 'other'
        ? editingClip.topic
        : initialLinkedFocus.choice
  );
  const [topicFocusAutoLinked, setTopicFocusAutoLinked] = useState<boolean>(
    Boolean(!editingClip && initialLinkedFocus.isAutoLinked)
  );
  const packTopicFocus: ThemePreference = packTopicFocusChoice.startsWith('custom:')
    ? 'any'
    : (packTopicFocusChoice as ThemePreference);
  const [packBrief, setPackBrief] = useState('');
  const [packing, setPacking] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [packNote, setPackNote] = useState<string | null>(null);
  const [packHashtags, setPackHashtags] = useState<string[]>(
    editingClip?.hashtags ?? []
  );
  const [episodeTranscript, setEpisodeTranscript] = useState(
    editingClip?.episodeTranscript ?? ''
  );
  const [storyboardScenes, setStoryboardScenes] = useState<ReelScene[]>(
    editingClip?.storyboardScenes ?? []
  );
  const [showEpisodeTranscript, setShowEpisodeTranscript] = useState(
    Boolean(editingClip?.episodeTranscript)
  );
  const [showStoryboard, setShowStoryboard] = useState(
    Boolean(editingClip?.storyboardScenes?.length)
  );

  const hookCheck = useMemo(
    () => validateHook(hook, bannedWords, 80, neutralReplacements),
    [hook, bannedWords, neutralReplacements]
  );
  const fullNeutrality = useMemo(
    () => checkNeutrality(hook, caption, bannedWords, neutralReplacements),
    [hook, caption, bannedWords, neutralReplacements]
  );

  const selectedSource = useMemo(
    () => sources.find((s) => s.id === sourceId) ?? null,
    [sources, sourceId]
  );
  const selectedWorkflow = useMemo(
    () => resolveStudioWorkflow(selectedSource),
    [selectedSource]
  );
  const linkedSourceTopics = useMemo(
    () => getLinkedCampaignTopicsForSource(selectedSource, campaignTopics),
    [selectedSource, campaignTopics]
  );
  const otherCampaignTopics = useMemo(() => {
    const linkedIds = new Set(linkedSourceTopics.map((ct) => ct.id));
    return campaignTopics.filter((ct) => !linkedIds.has(ct.id));
  }, [campaignTopics, linkedSourceTopics]);

  function handleSourceChange(nextId: string) {
    setSourceId(nextId);
    const nextSrc = sources.find((s) => s.id === nextId) ?? null;
    if (!nextSrc) return;
    const nextWf = resolveStudioWorkflow(nextSrc);
    const linked = resolveTopicFocusForSource(nextSrc, campaignTopics, winningTheme);
    setPackTopicFocusChoice(linked.choice);
    setTopicFocusAutoLinked(linked.isAutoLinked);
    if (linked.customTopic) {
      setCustomTopicId(linked.customTopic.id);
      setTopic('other');
    } else if (linked.isAutoLinked) {
      setCustomTopicId('');
      setTopic(linked.coreTopic);
    }
    const autoExcerpt = buildSourceCaptionExcerpt(
      nextSrc,
      campaignTopics,
      draftLang,
      winningTheme
    );
    setTranscript(autoExcerpt);
    setTranscriptAutoLinked(true);
    if (!isEdit) {
      const reqTags = (nextSrc.campaignRules?.requiredHashtags ?? []).filter(Boolean);
      setPackHashtags(reqTags);
      if (nextWf === 'campaign_ugc') {
        setCaption(
          `${nextSrc.title} — ${isAr ? 'مراجعة سريعة وتجربة مباشرة.' : 'Quick creator breakdown.'} ${DEFAULT_CTA}`
        );
      } else if (nextWf === 'campaign_clipping') {
        setCaption(
          `${nextSrc.title} — ${isAr ? 'أبرز لحظة جاهزة لحملة القصّ.' : 'Highlight clip ready for campaign review.'}`
        );
      } else {
        setCaption(`Two clear perspectives on this question in ${durationSec} seconds. ${DEFAULT_CTA}`);
      }
      setCampaignName(nextWf === 'debate' ? '' : nextSrc.title);
    }
    setDraftError(null);
  }

  function handleAutoFillTranscript() {
    if (!selectedSource) return;
    const nextExcerpt = buildSourceCaptionExcerpt(
      selectedSource,
      campaignTopics,
      draftLang,
      winningTheme
    );
    setTranscript(nextExcerpt);
    setTranscriptAutoLinked(true);
    setDraftError(null);
  }

  const campaignChecks = useMemo(() => {
    if (!selectedSource?.campaignRules) return [];
    return evaluateClipAgainstCampaignRules(
      { hook, caption, durationSec },
      selectedSource.campaignRules,
      bannedWords,
      neutralReplacements
    );
  }, [selectedSource, hook, caption, durationSec, bannedWords, neutralReplacements]);

  function handleAutoFixNeutrality() {
    const hookMatches = fullNeutrality.matches.filter((m) => m.source === 'hook');
    const captionMatches = fullNeutrality.matches.filter((m) => m.source === 'caption');
    if (hookMatches.length > 0) {
      setHook((prev) => applyNeutralReplacements(prev, hookMatches));
    }
    if (captionMatches.length > 0) {
      setCaption((prev) => applyNeutralReplacements(prev, captionMatches));
    }
    setSubmitError(null);
  }

  async function handleDraftWithAi() {
    const cleanTranscript = transcript.trim();
    if (!cleanTranscript) {
      setDraftError('Paste a transcript snippet first so the draft stays grounded.');
      return;
    }

    setDrafting(true);
    setDraftError(null);
    setDraftResult(null);

    try {
      const response = await fetch('/api/draft-hook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: cleanTranscript,
          topic,
          language: draftLang,
          bannedWords,
        }),
      });

      let payload: { error?: string; hooks?: string[]; caption?: string; neutralityNote?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg =
          payload.error ||
          `Draft request failed (HTTP ${response.status}). You can continue editing offline.`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const offline = draftOfflineHooks({
            transcript: cleanTranscript,
            topic,
            language: draftLang,
          });
          setDraftResult(offline);
          setCaption(offline.caption);
          setSubmitError(null);
          onNotify?.(
            isAr
              ? 'تم بلوغ حد AI — تم إنشاء مسودة محلية محايدة.'
              : 'AI quota reached — loaded offline hook draft.',
            'info'
          );
          return;
        }
        throw new Error(errMsg);
      }

      const hooks = Array.isArray(payload.hooks)
        ? payload.hooks.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
        : [];
      const draftedCaption = typeof payload.caption === 'string' ? payload.caption.trim() : '';
      const neutralityNote =
        typeof payload.neutralityNote === 'string' ? payload.neutralityNote.trim() : '';

      if (hooks.length === 0 && !draftedCaption) {
        throw new Error('The draft response was empty. Try again or write your hook manually.');
      }

      setDraftResult({ hooks, caption: draftedCaption, neutralityNote });
      if (draftedCaption) {
        setCaption(draftedCaption);
      }
      setSubmitError(null);
      onNotify?.('Drafted neutral hook options.', 'success');
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Could not reach /api/draft-hook. Check your connection or continue offline.';
      setDraftError(message);
    } finally {
      setDrafting(false);
    }
  }

  async function handleGenerateFullPack() {
    setPacking(true);
    setPackError(null);
    setPackNote(null);

    try {
      const response = await fetch('/api/generate-content-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topicFocus: packTopicFocus,
          brief: packBrief.trim(),
          sourceTitle: selectedSource?.title ?? '',
          episodeTranscript: episodeTranscript.trim(),
          durationSec,
          language: draftLang,
          bannedWords,
        }),
      });

      let payload: Partial<ContentPack> & { error?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg =
          payload.error || `Full pack generation failed (HTTP ${response.status}).`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const fallback = generateOfflineContentPack({
            topicFocus: packTopicFocus,
            brief: packBrief.trim(),
            episodeTranscript: episodeTranscript.trim(),
            durationSec,
            language: draftLang,
            mode: 'clip',
          });
          setTopic(fallback.topic);
          setEpisodeTranscript(fallback.episodeTranscript);
          setShowEpisodeTranscript(true);
          setTranscript(fallback.captionTranscript);
          setTranscriptAutoLinked(false);
          setHook(fallback.hooks[0]);
          setCaption(fallback.instagramCaption);
          setPackHashtags(fallback.hashtags);
          setDraftResult({
            hooks: fallback.hooks,
            caption: fallback.instagramCaption,
            neutralityNote: fallback.neutralityNote,
          });
          setStoryboardScenes(fallback.storyboardScenes);
          setShowStoryboard(true);
          setPackNote(
            isAr
              ? 'تم بلوغ حد AI — تم ملء الحزمة محلياً (6 عناصر محايدة قابلة للتعديل).'
              : fallback.neutralityNote
          );
          setSubmitError(null);
          setDraftError(null);
          onNotify?.(
            isAr
              ? 'تم بلوغ حد AI — تم ملء الحزمة الكاملة محلياً.'
              : 'AI quota reached — auto-filled full pack offline (6 assets).',
            'info'
          );
          return;
        }
        throw new Error(errMsg);
      }

      const nextTopic: TopicId = payload.topic ?? topic;
      const nextHooks = Array.isArray(payload.hooks)
        ? payload.hooks.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
        : [];
      const nextCaptionTranscript =
        typeof payload.captionTranscript === 'string' ? payload.captionTranscript.trim() : '';
      const nextEpisodeTranscript =
        typeof payload.episodeTranscript === 'string' ? payload.episodeTranscript.trim() : '';
      const nextInstagramCaption =
        typeof payload.instagramCaption === 'string' ? payload.instagramCaption.trim() : '';
      const nextHashtags = Array.isArray(payload.hashtags)
        ? payload.hashtags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : selectedWorkflow === 'debate'
          ? ['#debate', TOPIC_META[nextTopic].tag]
          : (selectedSource?.campaignRules?.requiredHashtags ?? []).filter(Boolean);
      const nextScenes = normalizeContentPackScenes(
        payload.storyboardScenes,
        durationSec,
        nextHooks[0] ?? hook,
        nextCaptionTranscript || transcript
      );

      setTopic(nextTopic);
      if (nextEpisodeTranscript) {
        setEpisodeTranscript(nextEpisodeTranscript);
        setShowEpisodeTranscript(true);
      }
      if (nextCaptionTranscript) {
        setTranscript(nextCaptionTranscript);
        setTranscriptAutoLinked(false);
      }
      if (nextHooks.length > 0) {
        setHook(nextHooks[0]);
      }
      if (nextInstagramCaption) {
        setCaption(nextInstagramCaption);
      }
      setPackHashtags(nextHashtags);
      setDraftResult({
        hooks: nextHooks,
        caption: nextInstagramCaption,
        neutralityNote: payload.neutralityNote ?? '',
      });
      setStoryboardScenes(nextScenes);
      setShowStoryboard(true);
      setPackNote(payload.neutralityNote || 'All 6 fields auto-filled neutrally.');
      setSubmitError(null);
      setDraftError(null);
      onNotify?.('Auto-filled full content pack (6 assets ready).', 'success');
    } catch (err) {
      setPackError(
        err instanceof Error
          ? err.message
          : 'Could not reach /api/generate-content-pack. Try again.'
      );
    } finally {
      setPacking(false);
    }
  }

  function handleUpdateSceneCaption(idx: number, value: string) {
    setStoryboardScenes((prev) =>
      prev.map((scene, i) => (i === idx ? { ...scene, caption: value } : scene))
    );
  }

  function exportSlug(): string {
    const base = editingClip?.id ?? `clip-${topic}-${startSec}`;
    return base.replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function handleExportSrt() {
    const content = episodeTranscript.trim()
      ? buildSrtFromEpisodeTranscript(episodeTranscript, durationSec)
      : generateSrt(transcript.trim() || hook.trim(), durationSec, 3);
    downloadTextFile(`${exportSlug()}.srt`, content, 'application/x-subrip;charset=utf-8');
    onNotify?.(`Exported ${exportSlug()}.srt`, 'success');
  }

  function handleExportEpisodeTxt() {
    const content = episodeTranscript.trim() || transcript.trim() || hook.trim();
    downloadTextFile(`${exportSlug()}-episode.txt`, content, 'text/plain;charset=utf-8');
    onNotify?.(`Exported ${exportSlug()}-episode.txt`, 'success');
  }

  function handleExportAss() {
    const content = generateAss(hook.trim(), transcript.trim() || hook.trim(), durationSec, 3);
    downloadTextFile(`${exportSlug()}.ass`, content, 'text/plain;charset=utf-8');
    onNotify?.(`Exported ${exportSlug()}.ass`, 'success');
  }

  function handleExportJobJson() {
    const job = generateMakeClipJobJson({
      id: exportSlug(),
      startSec,
      endSec: startSec + durationSec,
      hook,
      topic,
      caption,
      scheduleSlot,
    });
    downloadJson(`${exportSlug()}.job.json`, job);
    onNotify?.(`Exported ${exportSlug()}.job.json for make_clip.sh`, 'success');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const chosenSource =
      sources.find((s) => s.id === sourceId && (s.permission || isEdit)) ??
      permittedSources[0];

    if (!chosenSource) {
      setSubmitError('Add at least one permitted source before scheduling a clip.');
      return;
    }
    if (!fullNeutrality.ok) {
      setSubmitError(fullNeutrality.logMessage);
      return;
    }
    if (!hookCheck.lengthOk) {
      setSubmitError('Hook must be between 1 and 80 characters.');
      return;
    }
    if (!hookCheck.startsWithQuestion) {
      setSubmitError('Hook must be question-first (include ? or ؟ or open with a question word).');
      return;
    }

    const cleanPermalink = permalink.trim();
    if (cleanPermalink && !isSafeHttpUrl(cleanPermalink)) {
      setSubmitError('Permalink must start with http:// or https://.');
      return;
    }

    const parsedCpm = Number(cpmInput);
    const validCpm =
      cpmInput.trim() !== '' && Number.isFinite(parsedCpm) && parsedCpm > 0
        ? Math.round(parsedCpm * 100) / 100
        : undefined;
    const cleanCampaignName = campaignName.trim() || undefined;
    const cleanViews = Math.max(0, Math.round(Number(views) || 0));
    const computedPayout = validCpm ? estimateClipPayoutUsd(cleanViews, validCpm) : undefined;
    const keepDeadline =
      editingClip?.submissionDeadlineAt ??
      (status === 'published' && (cleanCampaignName || validCpm)
        ? new Date(Date.now() + 30 * 60 * 1000).toISOString()
        : undefined);

    const endSec = startSec + durationSec;
    const saved: ClipItem = {
      id: editingClip?.id ?? `clip-${Date.now()}`,
      sourceId: chosenSource.id,
      sourceTitle: chosenSource.title,
      topic,
      timeRange: formatTimeRange(startSec, endSec),
      startSec,
      endSec,
      durationSec,
      hook: hook.trim(),
      caption: caption.trim(),
      transcriptSnippet: transcript.trim() || hook.trim(),
      scheduleSlot,
      status: isEdit ? status : 'scheduled',
      views: cleanViews,
      comments: Math.max(0, Math.round(Number(comments) || 0)),
      likes: Math.max(0, Math.round(Number(likes) || 0)),
      hashtags: (() => {
        const customTopic = campaignTopics.find((t) => t.id === customTopicId);
        const baseTags =
          packHashtags.length > 0
            ? packHashtags
            : editingClip?.hashtags ??
              (selectedWorkflow === 'debate'
                ? ['#debate', TOPIC_META[topic].tag]
                : (selectedSource?.campaignRules?.requiredHashtags ?? []).filter(Boolean));
        return customTopic
          ? Array.from(new Set([customTopic.tag, ...baseTags])).slice(0, 6)
          : baseTags;
      })(),
      createdAt: editingClip?.createdAt ?? new Date().toISOString(),
      publishedAt:
        status === 'published'
          ? editingClip?.publishedAt ?? new Date().toISOString()
          : editingClip?.publishedAt,
      permalink: cleanPermalink || undefined,
      campaignName: cleanCampaignName,
      cpmUsd: validCpm,
      submissionDeadlineAt: keepDeadline,
      submissionStatus: isEdit ? submissionStatus : editingClip?.submissionStatus,
      payoutAmountUsd:
        isEdit && submissionStatus === 'paid' && editingClip?.payoutAmountUsd
          ? editingClip.payoutAmountUsd
          : computedPayout ?? editingClip?.payoutAmountUsd,
      episodeTranscript: episodeTranscript.trim() || undefined,
      storyboardScenes: storyboardScenes.length > 0 ? storyboardScenes : undefined,
      customTopicId: customTopicId || undefined,
      customTopicLabel: campaignTopics.find((t) => t.id === customTopicId)?.label ?? editingClip?.customTopicLabel,
      customTopicTag: campaignTopics.find((t) => t.id === customTopicId)?.tag ?? editingClip?.customTopicTag,
    };
    onSaveClip(saved, isEdit);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'Edit Reel clip' : 'Create new Reel clip'}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/65 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-50">
              {isAr
                ? isEdit
                  ? 'تعديل المقطع'
                  : 'استوديو مقطع جديد'
                : isEdit
                  ? 'Edit Clip Studio'
                  : 'New Clip Studio'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {isAr ? (
                <span>9:16 ترجمة بدون صوت + أتمتة الحزمة الكاملة</span>
              ) : (
                <>
                  <span dir="rtl" lang="ar">{isEdit ? 'تعديل المقطع' : 'مقطع جديد'}</span>{' '}
                  <span dir="ltr">· 9:16 sound-off captions + full pack automation</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق نافذة المقطع' : 'Close Clip Studio modal'}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-[#E8590C]/30 bg-[#E8590C]/[0.04] dark:bg-[#E8590C]/[0.08] p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-1.5">
                    <Wand2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                    {isAr ? 'تعبئة الحزمة الكاملة تلقائياً' : 'Auto-fill Full Pack'}
                  </div>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                    {isAr
                      ? 'يولّد الموضوع، نص الحلقة والترجمة، نص الكابشن، 3 هوكات، وصف إنستغرام، و4 مشاهد ستوري بورد معاً.'
                      : 'Generates topic, episode transcript/subtitles, caption transcript, 3 hooks, Instagram caption, and 4 storyboard scenes together.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateFullPack}
                  disabled={packing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {packing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {packing
                    ? isAr
                      ? 'جاري التوليد...'
                      : 'Generating...'
                    : isAr
                      ? 'ملء الكل تلقائياً'
                      : 'Auto-fill All'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label htmlFor="pack-topic-focus" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                      {isAr ? 'التركيز على الموضوع' : 'Topic focus'}
                    </label>
                    {topicFocusAutoLinked && (
                      <span
                        id="pack-topic-linked-badge"
                        className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400"
                      >
                        <Link2 className="w-2.5 h-2.5" aria-hidden="true" />
                        {isAr ? 'تلقائي' : 'Linked'}
                      </span>
                    )}
                  </div>
                  <select
                    id="pack-topic-focus"
                    value={packTopicFocusChoice}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPackTopicFocusChoice(val);
                      setTopicFocusAutoLinked(false);
                      if (val.startsWith('custom:')) {
                        setCustomTopicId(val.slice(7));
                        setTopic('other');
                      } else if (val !== 'any') {
                        setCustomTopicId('');
                        setTopic(val as TopicId);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="any">{isAr ? 'تلقائي / أي موضوع' : 'Auto / Any topic'}</option>
                    {linkedSourceTopics.length > 0 && (
                      <optgroup
                        label={
                          selectedWorkflow === 'debate'
                            ? isAr
                              ? 'مرتبط بهذا النقاش'
                              : 'Linked to this debate'
                            : selectedWorkflow === 'campaign_ugc'
                              ? isAr
                                ? 'مرتبط بحملة UGC هذه'
                                : 'Linked to this UGC campaign'
                              : isAr
                                ? 'مرتبط بحملة القصّ هذه'
                                : 'Linked to this clipping campaign'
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
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="pack-brief" className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                      {selectedWorkflow === 'debate'
                        ? isAr
                          ? 'زاوية أو ملخص النقاش (اختياري)'
                          : 'Optional debate angle / brief'
                        : selectedWorkflow === 'campaign_ugc'
                          ? isAr
                            ? 'الملخص الإبداعي لحملة UGC'
                            : 'UGC creative brief / talking points'
                          : isAr
                            ? 'ملخص حملة القصّ والقواعد'
                            : 'Clipping campaign brief / rules'}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const t =
                          packTopicFocus !== 'any'
                            ? packTopicFocus
                            : winningTheme !== 'any'
                              ? winningTheme
                              : topic;
                        const activeCustom = campaignTopics.find((ct) => ct.id === customTopicId) ?? null;
                        setPackBrief(
                          buildSeparatedWorkflowBrief({
                            workflow: selectedWorkflow,
                            source: selectedSource,
                            customTopic: activeCustom,
                            language: draftLang,
                            debateFallbackBrief:
                              selectedWorkflow === 'debate'
                                ? buildAutoBriefForTopic(t, selectedSource?.title ?? '', draftLang)
                                : undefined,
                          })
                        );
                      }}
                      className="text-[10px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline shrink-0 cursor-pointer"
                    >
                      {isAr ? 'ملء تلقائي' : 'Auto-fill brief'}
                    </button>
                  </div>
                  <input
                    id="pack-brief"
                    type="text"
                    dir="auto"
                    value={packBrief}
                    onChange={(e) => setPackBrief(e.target.value)}
                    placeholder={
                      selectedWorkflow === 'debate'
                        ? isAr
                          ? 'مثال: توازن قوانين الكون مقابل فرضية الأكوان المتعددة'
                          : 'e.g. Fine-tuning of physics vs multiverse hypothesis'
                        : selectedWorkflow === 'campaign_ugc'
                          ? isAr
                            ? 'مثال: خطّاف مباشر للكاميرا + تجربة سريعة + دعوة للتفاعل'
                            : 'e.g. Direct-to-camera hook + personal walkthrough + CTA'
                          : isAr
                            ? 'مثال: أقوى لحظة 30 ثانية + الهاشتاجات المطلوبة'
                            : 'e.g. High-retention 30s highlight + required hashtags'
                    }
                    className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              {packError && (
                <p role="alert" className="text-[11px] text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg px-2.5 py-1.5">
                  {packError}
                </p>
              )}
              {packNote && !packError && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{packNote}</span>
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="clip-source" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'المصدر المرخص فقط' : 'Permitted source only'}
                </label>
                <select
                  id="clip-source"
                  value={sourceId}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                >
                  {permittedSources.length === 0 && !isEdit ? (
                    <option value="">{isAr ? 'لا توجد مصادر مرخصة' : 'No permitted sources available'}</option>
                  ) : (
                    (isEdit && !permittedSources.some((s) => s.id === editingClip?.sourceId)
                      ? [
                          ...permittedSources,
                          ...sources.filter((s) => s.id === editingClip?.sourceId),
                        ]
                      : permittedSources
                    ).map((s) => {
                      const wf = resolveStudioWorkflow(s);
                      const prefix =
                        wf === 'debate'
                          ? isAr
                            ? '[نقاش]'
                            : '[Debate]'
                          : wf === 'campaign_ugc'
                            ? '[UGC]'
                            : isAr
                              ? '[قصّ]'
                              : '[CLIPPING]';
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
                <label htmlFor="clip-topic" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'الموضوع' : 'Topic'}
                </label>
                <select
                  id="clip-topic"
                  value={customTopicId ? `custom:${customTopicId}` : topic}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('custom:')) {
                      setCustomTopicId(val.slice(7));
                      setTopic('other');
                      setPackTopicFocusChoice(val);
                    } else {
                      setCustomTopicId('');
                      setTopic(val as TopicId);
                      if (val !== 'other') setPackTopicFocusChoice(val);
                    }
                    setTopicFocusAutoLinked(false);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                >
                  {linkedSourceTopics.length > 0 && (
                    <optgroup
                      label={
                        selectedWorkflow === 'debate'
                          ? isAr
                            ? 'مرتبط بهذا النقاش'
                            : 'Linked to this debate'
                          : selectedWorkflow === 'campaign_ugc'
                            ? isAr
                              ? 'مرتبط بحملة UGC هذه'
                              : 'Linked to this UGC campaign'
                            : isAr
                              ? 'مرتبط بحملة القصّ هذه'
                              : 'Linked to this clipping campaign'
                      }
                    >
                      {linkedSourceTopics.map((ct) => (
                        <option key={ct.id} value={`custom:${ct.id}`}>
                          {ct.label} ({ct.tag})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={isAr ? 'المواضيع الأساسية' : 'Core themes'}>
                    {(['cosmos', 'evolution', 'morality', 'miracles', 'other'] as TopicId[]).map((t) => (
                      <option key={t} value={t}>
                        {isAr ? TOPIC_META[t].labelAr : `${TOPIC_META[t].label} · ${TOPIC_META[t].labelAr}`}
                      </option>
                    ))}
                  </optgroup>
                  {otherCampaignTopics.length > 0 && (
                    <optgroup label={isAr ? 'مواضيع حملات أخرى' : 'Other campaign topics'}>
                      {otherCampaignTopics.map((ct) => (
                        <option key={ct.id} value={`custom:${ct.id}`}>
                          {ct.label} ({ct.tag})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="clip-start" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'البداية (ثانية)' : 'Start (sec)'}
                </label>
                <input
                  id="clip-start"
                  type="number"
                  min={0}
                  value={startSec}
                  onChange={(e) => setStartSec(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono tabular-nums text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="clip-duration" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'المدة (15–45ث)' : 'Duration (15–45s)'}
                </label>
                <input
                  id="clip-duration"
                  type="number"
                  min={15}
                  max={45}
                  value={durationSec}
                  onChange={(e) =>
                    setDurationSec(Math.min(45, Math.max(15, Number(e.target.value))))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono tabular-nums text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="clip-slot" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'وقت النشر' : 'Schedule slot'}
                </label>
                <select
                  id="clip-slot"
                  value={scheduleSlot}
                  onChange={(e) => setScheduleSlot(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-medium tabular-nums text-neutral-900 dark:text-neutral-100"
                >
                  {Array.from(new Set([...publishTimes, scheduleSlot])).map((slot) => (
                    <option key={slot} value={slot}>
                      {isAr ? `${slot} المغرب` : `${slot} Morocco`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {isEdit && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10]/60 p-3.5 space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="clip-status" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Status
                    </label>
                    <select
                      id="clip-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as ClipStatus)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-900 dark:text-neutral-100"
                    >
                      <option value="review">review</option>
                      <option value="scheduled">scheduled</option>
                      <option value="published">published</option>
                      <option value="rejected">rejected</option>
                      <option value="blocked">blocked</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="clip-views" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Views
                    </label>
                    <input
                      id="clip-views"
                      type="number"
                      min={0}
                      value={views}
                      onChange={(e) => setViews(Math.max(0, Number(e.target.value)))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono tabular-nums text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="clip-comments" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Comments
                    </label>
                    <input
                      id="clip-comments"
                      type="number"
                      min={0}
                      value={comments}
                      onChange={(e) => setComments(Math.max(0, Number(e.target.value)))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono tabular-nums text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="clip-likes" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Likes
                    </label>
                    <input
                      id="clip-likes"
                      type="number"
                      min={0}
                      value={likes}
                      onChange={(e) => setLikes(Math.max(0, Number(e.target.value)))}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono tabular-nums text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="clip-permalink" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Instagram Reel permalink (optional · for Content Rewards submission)
                  </label>
                  <input
                    id="clip-permalink"
                    type="url"
                    dir="ltr"
                    value={permalink}
                    onChange={(e) => {
                      setPermalink(e.target.value);
                      setSubmitError(null);
                    }}
                    placeholder="https://www.instagram.com/reel/..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono text-left text-neutral-900 dark:text-neutral-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-neutral-200/70 dark:border-neutral-800">
                  <div>
                    <label htmlFor="clip-campaign" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Campaign name
                    </label>
                    <input
                      id="clip-campaign"
                      type="text"
                      dir="auto"
                      value={campaignName}
                      onChange={(e) => setCampaignName(e.target.value)}
                      placeholder="Debate Clips S1"
                      className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="clip-cpm" className="flex items-center justify-between text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      <span>CPM USD</span>
                      {Number(cpmInput) > 0 && (
                        <span dir="ltr" className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          ~${estimateClipPayoutUsd(views, Number(cpmInput)).toFixed(2)}
                        </span>
                      )}
                    </label>
                    <input
                      id="clip-cpm"
                      type="number"
                      min={0}
                      step="0.01"
                      dir="ltr"
                      value={cpmInput}
                      onChange={(e) => setCpmInput(e.target.value)}
                      placeholder="1.50"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono tabular-nums text-left text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="clip-submission-status" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Submission status
                    </label>
                    <select
                      id="clip-submission-status"
                      value={submissionStatus}
                      onChange={(e) => setSubmissionStatus(e.target.value as SubmissionStatus)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-900 dark:text-neutral-100"
                    >
                      <option value="not_submitted">Not submitted</option>
                      <option value="submitted">Submitted</option>
                      <option value="approved">Approved</option>
                      <option value="paid">Paid</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="clip-transcript"
                  className="inline-flex flex-wrap items-center gap-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-400"
                >
                  <span>
                    {isAr
                      ? 'مقتطف نص الكابشن (3 كلمات / سطر + مصدر الهوك)'
                      : 'Caption transcript excerpt (3 words / line + AI hook source)'}
                  </span>
                  {transcriptAutoLinked && selectedSource && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                      <Link2 className="w-2.5 h-2.5" aria-hidden="true" />
                      {isAr ? 'مرتبط تلقائياً' : 'Auto-linked'}
                    </span>
                  )}
                </label>
                {selectedSource && (
                  <button
                    type="button"
                    id="clip-transcript-autofill"
                    onClick={handleAutoFillTranscript}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer"
                  >
                    <Wand2 className="w-3 h-3 text-[#E8590C]" aria-hidden="true" />
                    {isAr ? 'تعبئة من المصدر' : 'Auto-fill from source'}
                  </button>
                )}
              </div>
              <textarea
                id="clip-transcript"
                rows={3}
                dir="auto"
                value={transcript}
                onChange={(e) => {
                  setTranscript(e.target.value);
                  setTranscriptAutoLinked(false);
                  setDraftError(null);
                }}
                className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
              />
              {(() => {
                const chunks = chunkCaptions(transcript, 3);
                if (chunks.length === 0) return null;
                return (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span className="font-semibold text-neutral-600 dark:text-neutral-300">
                      {isAr
                        ? `${chunks.length} سطر (3 كلمات/سطر):`
                        : `${chunks.length} lines (3w/line):`}
                    </span>
                    {chunks.slice(0, 4).map((line, idx) => (
                      <span
                        key={`${idx}-${line}`}
                        dir="auto"
                        className="bidi-text px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800/80 text-neutral-700 dark:text-neutral-200 font-mono text-[10px]"
                      >
                        {line}
                      </span>
                    ))}
                    {chunks.length > 4 && (
                      <span className="text-[10px] text-neutral-400">
                        +{chunks.length - 4}
                      </span>
                    )}
                  </div>
                );
              })()}

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 px-3 py-2">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800">
                  {([
                    { id: 'both', label: isAr ? 'عربي + إنجليزي' : 'EN + AR' },
                    { id: 'en', label: isAr ? 'إنجليزي' : 'English' },
                    { id: 'ar', label: isAr ? 'دارجة / عربي' : 'Darija/AR' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraftLang(opt.id)}
                      className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                        draftLang === opt.id
                          ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleDraftWithAi}
                  disabled={drafting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 disabled:opacity-60 text-xs font-semibold cursor-pointer"
                >
                  {drafting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {drafting
                    ? isAr
                      ? 'جاري الكتابة...'
                      : 'Drafting...'
                    : isAr
                      ? 'صياغة بالذكاء'
                      : 'Draft with AI'}
                </button>
              </div>

              {draftError && (
                <p
                  role="alert"
                  className="mt-2 text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2"
                >
                  {draftError}
                </p>
              )}

              {draftResult && (
                <div className="mt-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                    Click a drafted hook to apply it
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {draftResult.hooks.map((option, idx) => (
                      <button
                        key={idx}
                        type="button"
                        dir="auto"
                        onClick={() => {
                          setHook(option);
                          setSubmitError(null);
                        }}
                        className="bidi-text text-left text-xs px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-[#15171A] text-neutral-900 dark:text-neutral-100 hover:border-[#E8590C] cursor-pointer"
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                  {draftResult.neutralityNote && (
                    <p dir="auto" className="bidi-text text-[11px] text-neutral-600 dark:text-neutral-400">
                      {draftResult.neutralityNote}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="clip-hook" className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                  {isAr ? 'الهوك (أول 2.5ث · سؤال محايد)' : 'Hook (first 2.5s · question-first · neutral)'}
                </label>
                <span
                  className={`text-xs font-mono tabular-nums ${
                    hookCheck.lengthOk
                      ? 'text-neutral-500 dark:text-neutral-400'
                      : 'text-red-600 dark:text-red-400 font-semibold'
                  }`}
                >
                  {hookCheck.length}/80
                </span>
              </div>
              <input
                id="clip-hook"
                type="text"
                dir="auto"
                value={hook}
                onChange={(e) => {
                  setHook(e.target.value);
                  setSubmitError(null);
                }}
                placeholder="Can science explain where the universe came from?"
                className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
              />
              {!hookCheck.startsWithQuestion && hook.trim().length > 0 && (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                  {isAr
                    ? 'نصيحة: ابدأ بسؤال أو أضف علامة استفهام (؟ / ?) لتجاوز فحص العقدة 5.'
                    : 'Tip: Start with a question word or include ? / ؟ to pass Pipeline Node 5.'}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5 mt-2">
                {GOOD_HOOK_EXAMPLES.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setHook(ex);
                      setSubmitError(null);
                    }}
                    dir="auto"
                    className="bidi-text text-[11px] px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="clip-caption" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'وصف إنستغرام' : 'Instagram caption'}
              </label>
              <textarea
                id="clip-caption"
                rows={2}
                dir="auto"
                value={caption}
                onChange={(e) => {
                  setCaption(e.target.value);
                  setSubmitError(null);
                }}
                className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
              />
              {packHashtags.length > 0 && (
                <div dir="ltr" className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  {packHashtags.map((tag, i) => (
                    <span key={i}>{tag}</span>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#0D0E10]/50 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowEpisodeTranscript((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-neutral-800/40 cursor-pointer"
              >
                <span>
                  {isAr ? 'نص الحلقة والترجمة' : 'Episode transcript / subtitles'}
                  {episodeTranscript.trim()
                    ? isAr
                      ? ' · جاهز'
                      : ' · ready'
                    : isAr
                      ? ' (اختياري)'
                      : ' (optional)'}
                </span>
                {showEpisodeTranscript ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              {showEpisodeTranscript && (
                <div className="px-3 pb-3 space-y-2 border-t border-neutral-200/70 dark:border-neutral-800 pt-2.5">
                  <textarea
                    id="clip-episode-transcript"
                    rows={4}
                    dir="auto"
                    value={episodeTranscript}
                    onChange={(e) => setEpisodeTranscript(e.target.value)}
                    placeholder="[00:00] Speaker A: ...&#10;[00:14] Speaker B: ..."
                    className="bidi-text w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-sans text-neutral-900 dark:text-neutral-100"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportEpisodeTxt}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      {isAr ? 'تحميل .txt' : 'Download .txt'}
                    </button>
                    <button
                      type="button"
                      onClick={handleExportSrt}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      {isAr ? 'تحميل .srt' : 'Download .srt'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#0D0E10]/50 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowStoryboard((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-neutral-800/40 cursor-pointer"
              >
                <span>
                  {isAr ? 'مشاهد الستوري بورد' : 'Storyboard scenes'}
                  {storyboardScenes.length > 0
                    ? ` (${storyboardScenes.length})`
                    : isAr
                      ? ' (توليد تلقائي)'
                      : ' (auto-generated)'}
                </span>
                {showStoryboard ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              {showStoryboard && (
                <div className="px-3 pb-3 space-y-2 border-t border-neutral-200/70 dark:border-neutral-800 pt-2.5">
                  {storyboardScenes.length === 0 ? (
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {selectedWorkflow === 'debate' ? (
                        isAr ? (
                          'اضغط ملء الكل تلقائياً لتوليد 4 مشاهد متوازنة.'
                        ) : (
                          <>Click <strong>Auto-fill All</strong> above to generate 4 balanced scenes (Hook, Side A, Side B, Your View).</>
                        )
                      ) : selectedWorkflow === 'campaign_ugc' ? (
                        isAr ? (
                          'اضغط ملء الكل تلقائياً لتوليد 4 لقطات لفيديو UGC الأصلي.'
                        ) : (
                          <>Click <strong>Auto-fill All</strong> above to generate 4 UGC creator beats (Hook, Story/Insight, Proof/Demo, CTA).</>
                        )
                      ) : isAr ? (
                        'اضغط ملء الكل تلقائياً لتوليد 4 لقطات قصّ عالية الاحتفاظ.'
                      ) : (
                        <>Click <strong>Auto-fill All</strong> above to generate 4 high-retention clip beats (Hook, Context, Peak Moment, CTA).</>
                      )}
                    </p>
                  ) : (
                    storyboardScenes.map((scene, idx) => (
                      <div key={idx} className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                          <span className="font-semibold text-[#E8590C]">{scene.label}</span>
                          <span>
                            {scene.startSec}s–{scene.endSec}s
                          </span>
                        </div>
                        <input
                          type="text"
                          dir="auto"
                          value={scene.caption}
                          onChange={(e) => handleUpdateSceneCaption(idx, e.target.value)}
                          className="bidi-text w-full px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                        />
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div
              className={`rounded-lg px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                fullNeutrality.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
              }`}
            >
              <span dir="auto" className="bidi-text inline-flex items-center gap-2 font-medium">
                {fullNeutrality.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                {fullNeutrality.logMessage}
              </span>
              {!fullNeutrality.ok && fullNeutrality.matches.some((m) => Boolean(m.suggestion)) && (
                <button
                  type="button"
                  onClick={handleAutoFixNeutrality}
                  className="px-2.5 py-1 rounded bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Suggest neutral fix
                </button>
              )}
            </div>

            {campaignChecks.length > 0 && (
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10]/50 px-3 py-2 text-[11px] space-y-1">
                <div className="font-semibold text-neutral-700 dark:text-neutral-300">
                  Campaign rule check ({selectedSource?.title})
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {campaignChecks.map((chk, idx) => (
                    <span
                      key={idx}
                      className={
                        chk.status === 'pass'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : chk.status === 'fail'
                            ? 'text-red-700 dark:text-red-400 font-semibold'
                            : 'text-amber-700 dark:text-amber-400'
                      }
                    >
                      {chk.status === 'pass' ? '✓' : chk.status === 'fail' ? '✕' : '!'} {chk.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportSrt}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  SRT
                </button>
                <button
                  type="button"
                  onClick={handleExportAss}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  ASS
                </button>
                <button
                  type="button"
                  onClick={handleExportJobJson}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  job.json
                </button>
                {onOpenVideoGenerator && (
                  <button
                    type="button"
                    onClick={() => {
                      const clipObj: ClipItem = {
                        id: exportSlug(),
                        sourceId: selectedSource?.id ?? '',
                        sourceTitle: selectedSource?.title ?? '',
                        topic,
                        timeRange: formatTimeRange(startSec, startSec + durationSec),
                        startSec,
                        endSec: startSec + durationSec,
                        durationSec,
                        hook,
                        caption,
                        transcriptSnippet: transcript || hook,
                        scheduleSlot,
                        status,
                        views,
                        comments,
                        likes,
                        hashtags:
                          packHashtags.length > 0
                            ? packHashtags
                            : editingClip?.hashtags ??
                              (selectedWorkflow === 'debate'
                                ? ['#debate', TOPIC_META[topic].tag]
                                : (selectedSource?.campaignRules?.requiredHashtags ?? []).filter(Boolean)),
                        createdAt: editingClip?.createdAt ?? new Date().toISOString(),
                        episodeTranscript: episodeTranscript.trim() || undefined,
                        storyboardScenes:
                          storyboardScenes.length > 0 ? storyboardScenes : undefined,
                      };
                      const script =
                        storyboardScenes.length > 0
                          ? buildScriptFromContentPack(
                              {
                                topic,
                                title: selectedSource?.title || `${TOPIC_META[topic].label} Reel`,
                                hooks: [hook],
                                selectedHook: hook,
                                storyboardScenes,
                                neutralityNote: packNote ?? '',
                              },
                              Math.min(24, Math.max(14, durationSec))
                            )
                          : undefined;
                      onOpenVideoGenerator(clipObj, script);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E8590C]/40 text-xs font-semibold text-[#E8590C] hover:bg-[#E8590C]/10 cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'فيديو AI' : 'AI Video'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-sm font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-sm font-semibold cursor-pointer"
                >
                  {isAr
                    ? isEdit
                      ? 'حفظ التعديلات'
                      : 'جدولة المقطع'
                    : isEdit
                      ? 'Save Changes'
                      : 'Schedule Clip'}
                </button>
              </div>
            </div>

            {submitError && (
              <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">
                {submitError}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 lg:sticky lg:top-0 self-start pt-1">
            <ReelPreview
              hook={hook}
              transcript={transcript || hook}
              durationSec={durationSec}
              topicTag={TOPIC_META[topic].tag}
            />
          </div>
        </form>
      </div>
    </div>
  );
}
