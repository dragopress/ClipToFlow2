import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  AudioLines,
  CheckCircle2,
  Download,
  Film,
  GalleryHorizontalEnd,
  Image as ImageIcon,
  Info,
  Link2,
  Loader2,
  Music,
  Play,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { TOPIC_META } from '../data/defaults';
import type {
  ClipItem,
  CustomTopic,
  ReelScene,
  ReelVideoScript,
  ReelVisualStyle,
  SourceItem,
  ThemePreference,
  TopicId,
  UiLanguage,
  VisualBackgroundPlan,
  VisualBgMotif,
} from '../types/clipflow';
import {
  applyBoundariesToScenes,
  detectSceneBoundariesFromPeaks,
  exportAudioBufferToWavBlob,
  pickBestStyleForTopic,
  synthesizeStudioAudioBed,
} from '../utils/audioSynth';
import { buildCampaignVideoBrief, checkNeutrality } from '../utils/clipflow';
import {
  buildAutoBriefForTopic,
  generateOfflineReelScript,
  inferTopicFromText,
  isQuotaOrUnavailableError,
} from '../utils/offlineFallback';
import {
  classifySourceCategory,
  getLinkedCampaignTopicsForSource,
  resolveTopicFocusForSource,
} from '../utils/sourceCategories';
import {
  buildDefaultScriptFromClip,
  type CanvasBackgroundMedia,
  computeWaveformPeaks,
  drawReelFrame,
  renderReelToWebm,
} from '../utils/videoRenderer';
import { exportClipPostPackZip } from '../utils/postPack';
import {
  buildOfflineVisualBackgroundPlan,
  renderBackgroundOnlyToWebm,
  VISUAL_MOTIF_LABELS,
  VISUAL_MOTIF_LIST,
} from '../utils/visualBgGenerator';
import { summarizeSourceSubject } from '../utils/slideshow';
import { SlideshowGeneratorPanel } from './SlideshowGeneratorPanel';

interface VideoGeneratorModalProps {
  initialClip?: ClipItem | null;
  initialSource?: SourceItem | null;
  initialScript?: ReelVideoScript | null;
  initialTopic?: TopicId | null;
  initialMode?: 'video' | 'slideshow';
  winningTheme?: ThemePreference;
  sources?: SourceItem[];
  campaignTopics?: CustomTopic[];
  autoGenerateAudioOnOpen?: boolean;
  autoGenerateVisualBgOnOpen?: boolean;
  uiLanguage?: UiLanguage;
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
  onClose: () => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

const STYLE_OPTIONS: Array<{ id: ReelVisualStyle; en: string; ar: string }> = [
  { id: 'cosmos', en: 'Cosmos', ar: 'الكون' },
  { id: 'soundwave', en: 'Soundwave', ar: 'موجات صوتية' },
  { id: 'debate_split', en: 'Debate Split', ar: 'نقاش مقسم' },
  { id: 'minimal', en: 'Minimal', ar: 'بسيط' },
];

type TopicFocusChoice = 'auto' | TopicId | `custom:${string}`;

function resolveEffectiveTopic(
  choice: TopicFocusChoice,
  winningTheme: ThemePreference,
  textHint: string
): TopicId {
  if (choice.startsWith('custom:')) {
    return winningTheme !== 'any' ? winningTheme : inferTopicFromText(textHint, 'cosmos');
  }
  if (choice !== 'auto') return choice as TopicId;
  if (winningTheme !== 'any') return winningTheme;
  return inferTopicFromText(textHint, 'cosmos');
}

function buildBriefForCampaignTopic(
  topic: CustomTopic,
  sourceTitle: string,
  language: 'both' | 'en' | 'ar'
): string {
  const srcNote = sourceTitle ? ` from "${sourceTitle}"` : '';
  if (language === 'ar') {
    return `نقاش متوازن حول موضوع ${topic.labelAr}${sourceTitle ? ` من "${sourceTitle}"` : ''}. قدم وجهة نظر أولى مبنية على الأدلة العملية ووجهة نظر ثانية تناقش الأثر والقيم، ثم اختم بسؤال مفتوح للمتابعين.`;
  }
  return `Balanced debate segment on ${topic.label}${srcNote}. Present one perspective focused on practical outcomes and evidence, followed by a thoughtful counterpoint on tradeoffs and values, ending with an open question for viewers.`;
}

export function VideoGeneratorModal({
  initialClip = null,
  initialSource = null,
  initialScript = null,
  initialTopic = null,
  initialMode = 'video',
  winningTheme = 'cosmos',
  sources = [],
  campaignTopics = [],
  autoGenerateAudioOnOpen = false,
  autoGenerateVisualBgOnOpen = false,
  uiLanguage = 'bilingual',
  bannedWords,
  neutralReplacements,
  onClose,
  onNotify,
}: VideoGeneratorModalProps) {
  const isAr = uiLanguage === 'ar';
  const [studioMode, setStudioMode] = useState<'video' | 'slideshow'>(initialMode);
  const permittedSources = useMemo(() => sources.filter((s) => s.permission), [sources]);
  const initialSourceObj =
    initialSource ??
    (initialClip?.sourceId ? sources.find((s) => s.id === initialClip.sourceId) ?? null : null) ??
    permittedSources[0] ??
    null;

  const [selectedSourceId, setSelectedSourceId] = useState<string>(initialSourceObj?.id ?? '');
  const activeSource = useMemo(
    () =>
      (selectedSourceId ? sources.find((s) => s.id === selectedSourceId) ?? null : null) ??
      initialSourceObj,
    [selectedSourceId, sources, initialSourceObj]
  );
  const activeSourceCategory = useMemo(
    () => (activeSource ? classifySourceCategory(activeSource) : 'debate'),
    [activeSource]
  );
  const defaultSourceTitle =
    activeSource?.title ??
    initialClip?.sourceTitle ??
    permittedSources[0]?.title ??
    '';

  const initialLinkedFocus = resolveTopicFocusForSource(
    initialSourceObj,
    campaignTopics,
    winningTheme
  );

  const initialEffectiveTopic: TopicId =
    initialTopic ??
    initialClip?.topic ??
    initialLinkedFocus.coreTopic;

  const initialCustomChoice: TopicFocusChoice | null =
    initialClip?.customTopicId &&
    campaignTopics.some((ct) => ct.id === initialClip.customTopicId)
      ? (`custom:${initialClip.customTopicId}` as TopicFocusChoice)
      : initialLinkedFocus.customTopic
        ? (`custom:${initialLinkedFocus.customTopic.id}` as TopicFocusChoice)
        : null;

  const initialTopicChoice: TopicFocusChoice =
    initialCustomChoice ??
    (initialTopic
      ? initialTopic
      : initialLinkedFocus.isAutoLinked
        ? (initialLinkedFocus.choice as TopicFocusChoice)
        : initialClip?.topic
          ? initialClip.topic
          : 'auto');

  const [topicFocus, setTopicFocus] = useState<TopicFocusChoice>(initialTopicChoice);
  const [topicFocusAutoLinked, setTopicFocusAutoLinked] = useState<boolean>(
    Boolean(initialCustomChoice || (!initialTopic && initialLinkedFocus.isAutoLinked))
  );
  const [topic, setTopic] = useState<TopicId>(initialEffectiveTopic);
  const linkedSourceTopics = useMemo(
    () => getLinkedCampaignTopicsForSource(activeSource, campaignTopics),
    [activeSource, campaignTopics]
  );
  const otherCampaignTopics = useMemo(() => {
    const linkedIds = new Set(linkedSourceTopics.map((ct) => ct.id));
    return campaignTopics.filter((ct) => !linkedIds.has(ct.id));
  }, [campaignTopics, linkedSourceTopics]);
  const activeCustomTopic = useMemo(() => {
    if (topicFocus.startsWith('custom:')) {
      const id = topicFocus.slice('custom:'.length);
      return campaignTopics.find((ct) => ct.id === id) ?? null;
    }
    return null;
  }, [topicFocus, campaignTopics]);
  const activeTopicTag = activeCustomTopic?.tag ?? TOPIC_META[topic].tag;
  const activeTopicLabel = activeCustomTopic
    ? isAr
      ? activeCustomTopic.labelAr
      : activeCustomTopic.label
    : isAr
      ? TOPIC_META[topic].labelAr
      : TOPIC_META[topic].label;
  const [language, setLanguage] = useState<'both' | 'en' | 'ar'>(
    uiLanguage === 'ar' ? 'ar' : uiLanguage === 'en' ? 'en' : 'both'
  );
  const [durationSec, setDurationSec] = useState<number>(
    initialScript
      ? initialScript.durationSec
      : initialClip
        ? Math.min(45, Math.max(12, initialClip.durationSec))
        : 16
  );
  const [style, setStyle] = useState<ReelVisualStyle>(
    initialScript
      ? initialScript.style
      : pickBestStyleForTopic(initialEffectiveTopic)
  );
  const [quality, setQuality] = useState<'720p' | '1080p'>('720p');
  const [prompt, setPrompt] = useState(() =>
    initialScript
      ? `${initialScript.hook} ${initialScript.scenes
          .filter((s) => s.role === 'side_a' || s.role === 'side_b')
          .map((s) => s.caption)
          .join(' ')}`.trim()
      : initialClip?.transcriptSnippet ??
          (initialSource
            ? buildCampaignVideoBrief(initialSource, uiLanguage === 'ar')
            : buildAutoBriefForTopic(
                initialEffectiveTopic,
                defaultSourceTitle,
                uiLanguage === 'ar' ? 'ar' : 'both'
              ))
  );
  const [script, setScript] = useState<ReelVideoScript>(() =>
    initialScript
      ? initialScript
      : buildDefaultScriptFromClip({
          hook:
            initialClip?.hook ??
            (initialSource
              ? uiLanguage === 'ar'
                ? `ما هي أهم فكرة للنقاش في "${initialSource.title.slice(0, 40)}"؟`
                : `What is the key debate in ${initialSource.title.slice(0, 42)}?`
              : initialEffectiveTopic === 'morality'
                ? 'Is morality objective or shaped by society?'
                : initialEffectiveTopic === 'evolution'
                  ? 'Does biological evolution answer every question about origins?'
                  : initialEffectiveTopic === 'miracles'
                    ? 'Can natural science measure claims outside regular laws?'
                    : 'Can science explain where the universe came from?'),
          transcript:
            initialClip?.transcriptSnippet ??
            (initialSource
              ? buildCampaignVideoBrief(initialSource, uiLanguage === 'ar')
              : buildAutoBriefForTopic(initialEffectiveTopic, '', 'en')),
          durationSec: initialClip ? Math.min(45, Math.max(12, initialClip.durationSec)) : 16,
          topic: initialEffectiveTopic,
          style: pickBestStyleForTopic(initialEffectiveTopic),
        })
  );

  // Podcast audio upload / auto-synthesis + waveform sync state
  const [audioFileName, setAudioFileName] = useState<string | null>(null);
  const [audioSourceKind, setAudioSourceKind] = useState<'uploaded' | 'auto' | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioStartSec, setAudioStartSec] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0.85);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [decodingAudio, setDecodingAudio] = useState(false);
  const [synthesizingAudio, setSynthesizingAudio] = useState(false);
  const [voicePreviewEnabled, setVoicePreviewEnabled] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [autoRunning, setAutoRunning] = useState(false);
  const [autoStatusNote, setAutoStatusNote] = useState<string | null>(null);
  const [generatingScript, setGeneratingScript] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const [usedOfflineDraft, setUsedOfflineDraft] = useState(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState(true);

  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [renderedBlob, setRenderedBlob] = useState<Blob | null>(null);
  const [exportingPack, setExportingPack] = useState(false);

  // Speaker photo / video background state
  const [bgMediaEl, setBgMediaEl] = useState<CanvasBackgroundMedia>(null);
  const [bgMediaName, setBgMediaName] = useState<string | null>(null);
  const [bgMediaKind, setBgMediaKind] = useState<'image' | 'video' | null>(null);
  const [bgObjectUrl, setBgObjectUrl] = useState<string | null>(null);
  const [bgDim, setBgDim] = useState(0.45);
  const [bgError, setBgError] = useState<string | null>(null);

  // Transcript-driven procedural 9:16 AI background visuals state
  const [visualPlan, setVisualPlan] = useState<VisualBackgroundPlan | null>(null);
  const [visualPlanDim, setVisualPlanDim] = useState(0.24);
  const [generatingVisualPlan, setGeneratingVisualPlan] = useState(false);
  const [exportingBgOnly, setExportingBgOnly] = useState(false);
  const [bgExportProgress, setBgExportProgress] = useState(0);

  const previewTimeRef = useRef(0);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const audioFileRef = useRef<HTMLInputElement>(null);
  const bgFileRef = useRef<HTMLInputElement>(null);
  const previewAudioCtxRef = useRef<AudioContext | null>(null);
  const previewAudioSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const autoOpenedRef = useRef(false);
  const autoBgOpenedRef = useRef(false);

  // Compute waveform peaks for the trimmed audio window [audioStartSec .. audioStartSec + durationSec]
  const waveformPeaks = useMemo(() => {
    if (!audioBuffer) return null;
    const sampleRate = audioBuffer.sampleRate;
    const startIdx = Math.max(0, Math.floor(audioStartSec * sampleRate));
    const endIdx = Math.min(
      audioBuffer.length,
      Math.floor((audioStartSec + durationSec) * sampleRate)
    );
    const channelData = audioBuffer.getChannelData(0);
    const slice = endIdx > startIdx ? channelData.subarray(startIdx, endIdx) : channelData;
    return computeWaveformPeaks(slice, 56);
  }, [audioBuffer, audioStartSec, durationSec]);

  useEffect(() => {
    setScript((prev) => ({ ...prev, style, durationSec }));
  }, [style, durationSec]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  function stopPreviewAudio() {
    try {
      previewAudioSrcRef.current?.stop();
    } catch {
      // ignore if already stopped
    }
    previewAudioSrcRef.current = null;
    if (previewAudioCtxRef.current) {
      previewAudioCtxRef.current.close().catch(() => {});
      previewAudioCtxRef.current = null;
    }
  }

  function stopVoicePreview() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopPreviewAudio();
      stopVoicePreview();
    };
  }, []);

  // Optional auto-generated synced studio audio on handoff from New Clip Studio
  useEffect(() => {
    if (!autoGenerateAudioOnOpen || autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    void handleAutoGenerateAudio(script, topic, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenerateAudioOnOpen]);

  // Optional auto-generated 9:16 background visuals on handoff from a campaign without a video
  useEffect(() => {
    if (!autoGenerateVisualBgOnOpen || autoBgOpenedRef.current) return;
    autoBgOpenedRef.current = true;
    void handleGenerateVisualPlan(prompt, script.scenes, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenerateVisualBgOnOpen]);

  // Sync live preview audio playback when playing with uploaded or auto-generated audio
  useEffect(() => {
    stopPreviewAudio();
    if (!audioBuffer || !isPlayingPreview || videoUrl || rendering) return;

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return;

    const ctx = new AudioCtxCtor();
    const gain = ctx.createGain();
    gain.gain.value = audioVolume;
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(gain);
    gain.connect(ctx.destination);

    const offset = Math.min(
      Math.max(0, audioStartSec + previewTimeRef.current),
      Math.max(0, audioBuffer.duration - 0.1)
    );
    const remaining = Math.max(0.1, durationSec - previewTimeRef.current);
    try {
      src.start(0, offset, remaining);
    } catch {
      ctx.close().catch(() => {});
      return;
    }

    previewAudioCtxRef.current = ctx;
    previewAudioSrcRef.current = src;
    return () => stopPreviewAudio();
  }, [audioBuffer, audioStartSec, audioVolume, durationSec, isPlayingPreview, videoUrl, rendering]);

  // Optional browser TTS voiceover preview synced to scene captions
  useEffect(() => {
    stopVoicePreview();
    if (!voicePreviewEnabled || !isPlayingPreview || videoUrl || rendering) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const narrationText = script.scenes.map((s) => s.caption.trim()).filter(Boolean).join('. ');
    if (!narrationText) return;

    const utterance = new SpeechSynthesisUtterance(narrationText);
    const hasArabic = /[\u0600-\u06FF]/.test(narrationText);
    utterance.lang = hasArabic ? 'ar-MA' : 'en-US';
    utterance.rate = 0.98;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      // ignore synthesis failure in restricted browsers
    }
    return () => stopVoicePreview();
  }, [voicePreviewEnabled, isPlayingPreview, videoUrl, rendering, script.scenes]);

  const neutrality = useMemo(() => {
    const combinedCaptions = script.scenes.map((s) => s.caption).join(' ');
    return checkNeutrality(script.hook, combinedCaptions, bannedWords, neutralReplacements);
  }, [script, bannedWords, neutralReplacements]);

  // Live animated canvas preview loop (ref avoids 60fps React re-renders)
  useEffect(() => {
    if (videoUrl) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const topicTag = activeTopicTag;
    let rafId = 0;
    const startRef = performance.now() - previewTimeRef.current * 1000;

    const frame = (now: number) => {
      const nextTime = isPlayingPreview
        ? ((now - startRef) / 1000) % Math.max(1, script.durationSec)
        : previewTimeRef.current;
      previewTimeRef.current = nextTime;
      drawReelFrame(
        ctx,
        script,
        nextTime,
        canvas.width,
        canvas.height,
        topicTag,
        waveformPeaks,
        bgMediaEl,
        bgDim,
        visualPlan,
        visualPlanDim
      );
      if (isPlayingPreview) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    drawReelFrame(
      ctx,
      script,
      previewTimeRef.current,
      canvas.width,
      canvas.height,
      topicTag,
      waveformPeaks,
      bgMediaEl,
      bgDim,
      visualPlan,
      visualPlanDim
    );
    if (isPlayingPreview) {
      rafId = window.requestAnimationFrame(frame);
    }

    return () => window.cancelAnimationFrame(rafId);
  }, [script, activeTopicTag, isPlayingPreview, videoUrl, waveformPeaks, bgMediaEl, bgDim, visualPlan, visualPlanDim]);

  useEffect(() => {
    return () => {
      if (bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
    };
  }, [bgObjectUrl]);

  useEffect(() => {
    if (!bgMediaEl || !(typeof HTMLVideoElement !== 'undefined' && bgMediaEl instanceof HTMLVideoElement)) {
      return;
    }
    if (isPlayingPreview && !videoUrl && !rendering) {
      bgMediaEl.play().catch(() => {});
    } else {
      bgMediaEl.pause();
    }
  }, [bgMediaEl, isPlayingPreview, videoUrl, rendering]);

  function handleBgFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBgError(null);

    if (bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
    const objectUrl = URL.createObjectURL(file);
    setBgObjectUrl(objectUrl);

    if (file.type.startsWith('video/')) {
      const video = document.createElement('video');
      video.src = objectUrl;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.onloadeddata = () => {
        setBgMediaEl(video);
        setBgMediaName(file.name);
        setBgMediaKind('video');
        video.play().catch(() => {});
        onNotify(`Loaded speaker video background (${file.name}).`, 'success');
      };
      video.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        setBgObjectUrl(null);
        setBgError('Could not load video file. Try MP4 or WebM.');
      };
    } else {
      const img = new Image();
      img.onload = () => {
        setBgMediaEl(img);
        setBgMediaName(file.name);
        setBgMediaKind('image');
        onNotify(`Loaded speaker photo background (${file.name}).`, 'success');
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        setBgObjectUrl(null);
        setBgError('Could not load image file. Try JPG, PNG, or WebP.');
      };
      img.src = objectUrl;
    }
    e.target.value = '';
  }

  function handleClearBgMedia() {
    if (bgMediaEl && typeof HTMLVideoElement !== 'undefined' && bgMediaEl instanceof HTMLVideoElement) {
      bgMediaEl.pause();
    }
    if (bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
    setBgObjectUrl(null);
    setBgMediaEl(null);
    setBgMediaName(null);
    setBgMediaKind(null);
    setBgError(null);
  }

  function applyWaveformSyncToScript(peaks: number[], targetDur: number, showToast = true) {
    const bounds = detectSceneBoundariesFromPeaks(peaks, targetDur);
    setScript((prev) => ({
      ...prev,
      durationSec: bounds.durationSec,
      scenes: applyBoundariesToScenes(prev.scenes, bounds),
    }));
    setLastSyncedAt(`${bounds.hookEnd}s · ${bounds.split}s · ${bounds.endStart}s`);
    if (showToast) {
      onNotify(
        isAr
          ? `تمت مزامنة توقيت المشاهد مع الموجة الصوتية (${bounds.hookEnd}ث / ${bounds.split}ث / ${bounds.endStart}ث).`
          : `Auto-synced 4 scene cuts to audio waveform (${bounds.hookEnd}s / ${bounds.split}s / ${bounds.endStart}s).`,
        'success'
      );
    }
  }

  async function handleAutoGenerateAudio(
    targetScript: ReelVideoScript = script,
    targetTopic: TopicId = topic,
    silent = false
  ) {
    setSynthesizingAudio(true);
    setAudioError(null);
    try {
      const generated = await synthesizeStudioAudioBed(targetScript, targetTopic);
      setAudioBuffer(generated);
      setAudioSourceKind('auto');
      setAudioFileName(
        isAr
          ? `صوت استوديو تلقائي (${TOPIC_META[targetTopic].labelAr} · ${Math.round(generated.duration)}ث)`
          : `Auto studio bed — ${TOPIC_META[targetTopic].label} (${Math.round(generated.duration)}s)`
      );
      setAudioStartSec(0);
      previewTimeRef.current = 0;

      const peaks = computeWaveformPeaks(generated.getChannelData(0), 56);
      setLastSyncedAt(
        targetScript.scenes
          .slice(0, 3)
          .map((s) => `${s.endSec}s`)
          .join(' · ')
      );
      if (peaks.length > 0 && !silent) {
        onNotify(
          isAr
            ? 'تم توليد صوت استوديو ومزامنة الموجة الصوتية مع المشاهد تلقائياً.'
            : 'Auto-generated synced studio audio bed & waveform!',
          'success'
        );
      }
      return generated;
    } catch (err) {
      setAudioError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر توليد الصوت تلقائياً في هذا المتصفح.'
            : 'Could not synthesize audio in this browser.'
      );
      return null;
    } finally {
      setSynthesizingAudio(false);
    }
  }

  async function handleAudioFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setDecodingAudio(true);
    setAudioError(null);

    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        throw new Error(
          isAr ? 'هذا المتصفح لا يدعم فك ترميز الصوت.' : 'This browser does not support Web Audio decoding.'
        );
      }
      const arrayBuf = await file.arrayBuffer();
      const ctx = new AudioCtxCtor();
      try {
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        setAudioBuffer(decoded);
        setAudioSourceKind('uploaded');
        setAudioFileName(file.name);
        setAudioStartSec(0);
        previewTimeRef.current = 0;

        // Immediately auto-sync the 4 storyboard scene cuts to the uploaded audio waveform
        const sampleRate = decoded.sampleRate;
        const windowEnd = Math.min(decoded.length, Math.floor(durationSec * sampleRate));
        const peaks = computeWaveformPeaks(decoded.getChannelData(0).subarray(0, windowEnd), 56);
        applyWaveformSyncToScript(peaks, durationSec, false);

        onNotify(
          isAr
            ? `تم تحميل الصوت (${Math.round(decoded.duration)}ث) ومزامنة المشاهد تلقائياً.`
            : `Loaded podcast audio (${Math.round(decoded.duration)}s) & auto-synced scene cuts.`,
          'success'
        );
      } finally {
        ctx.close().catch(() => {});
      }
    } catch (err) {
      setAudioError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر قراءة ملف الصوت. جرّب MP3 أو WAV أو M4A.'
            : 'Could not decode audio file. Try MP3, WAV, M4A, or OGG.'
      );
    } finally {
      setDecodingAudio(false);
      e.target.value = '';
    }
  }

  function handleDownloadWav() {
    if (!audioBuffer) return;
    const blob = exportAudioBufferToWavBlob(audioBuffer);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clipflow-${topic}-audio.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(isAr ? 'تم تحميل ملف الصوت .wav' : 'Downloaded synced audio (.wav)', 'success');
  }

  function handleClearAudio() {
    stopPreviewAudio();
    setAudioBuffer(null);
    setAudioSourceKind(null);
    setAudioFileName(null);
    setAudioStartSec(0);
    setLastSyncedAt(null);
    setAudioError(null);
  }

  function handleSourceChange(nextId: string) {
    setSelectedSourceId(nextId);
    const nextSrc = sources.find((s) => s.id === nextId) ?? null;
    if (!nextSrc) return;
    const linked = resolveTopicFocusForSource(nextSrc, campaignTopics, winningTheme);
    setTopicFocus(linked.choice as TopicFocusChoice);
    setTopicFocusAutoLinked(linked.isAutoLinked);
    setTopic(linked.coreTopic);
    setStyle(linked.customTopic ? 'debate_split' : pickBestStyleForTopic(linked.coreTopic));
    const nextBrief = linked.customTopic
      ? buildBriefForCampaignTopic(linked.customTopic, nextSrc.title, language)
      : buildCampaignVideoBrief(nextSrc, isAr);
    setPrompt(nextBrief);
  }

  function handleTopicFocusChange(nextChoice: TopicFocusChoice) {
    setTopicFocus(nextChoice);
    setTopicFocusAutoLinked(false);
    const resolved = resolveEffectiveTopic(nextChoice, winningTheme, prompt);
    setTopic(resolved);
    setStyle(nextChoice.startsWith('custom:') ? 'debate_split' : pickBestStyleForTopic(resolved));
  }

  function handleAutoDraftBrief() {
    const resolved = resolveEffectiveTopic(topicFocus, winningTheme, prompt);
    setTopic(resolved);
    const nextBrief = activeCustomTopic
      ? buildBriefForCampaignTopic(activeCustomTopic, defaultSourceTitle, language)
      : buildAutoBriefForTopic(resolved, defaultSourceTitle, language);
    setPrompt(nextBrief);
    setStyle(activeCustomTopic ? 'debate_split' : pickBestStyleForTopic(resolved));
    onNotify(
      isAr
        ? `تم ملء ملخص النقاش تلقائياً لموضوع ${activeCustomTopic?.labelAr ?? TOPIC_META[resolved].labelAr}.`
        : `Auto-drafted balanced brief for ${activeCustomTopic?.label ?? TOPIC_META[resolved].label}.`,
      'success'
    );
  }

  async function generateScriptInternal(
    targetPrompt: string,
    targetTopic: TopicId,
    targetStyle: ReelVisualStyle
  ): Promise<{ nextScript: ReelVideoScript; offline: boolean }> {
    setGeneratingScript(true);
    setScriptError(null);
    setUsedOfflineDraft(false);

    try {
      const response = await fetch('/api/generate-reel-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: targetPrompt.trim(),
          hook: script.hook,
          topic: targetTopic,
          durationSec,
          language,
          style: targetStyle,
          bannedWords,
        }),
      });

      let payload: Partial<ReelVideoScript> & { error?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg = payload.error || `Script generation failed (HTTP ${response.status}).`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const fallback = generateOfflineReelScript({
            prompt: targetPrompt.trim(),
            hook: '',
            topic: targetTopic,
            durationSec,
            language,
            style: targetStyle,
          });
          setScript(fallback);
          setUsedOfflineDraft(true);
          previewTimeRef.current = 0;
          setIsPlayingPreview(true);
          return { nextScript: fallback, offline: true };
        }
        throw new Error(errMsg);
      }

      if (!Array.isArray(payload.scenes) || payload.scenes.length === 0) {
        throw new Error(
          isAr
            ? 'لم يتم إرجاع مشاهد. حاول مجدداً أو عدّل المشاهد يدوياً.'
            : 'Empty storyboard returned. Try again or edit the scenes directly.'
        );
      }

      const nextScript: ReelVideoScript = {
        title: String(payload.title || 'Debate Reel'),
        hook: String(payload.hook || script.hook),
        durationSec: typeof payload.durationSec === 'number' ? payload.durationSec : durationSec,
        style: targetStyle,
        accentHex: String(payload.accentHex || '#E8590C'),
        bgHex: String(payload.bgHex || '#0B1020'),
        scenes: payload.scenes as ReelScene[],
        neutralityNote: String(payload.neutralityNote || ''),
      };
      setScript(nextScript);
      previewTimeRef.current = 0;
      setIsPlayingPreview(true);
      return { nextScript, offline: false };
    } finally {
      setGeneratingScript(false);
    }
  }

  async function handleGenerateScript() {
    const cleanPrompt =
      prompt.trim() || buildAutoBriefForTopic(topic, defaultSourceTitle, language);
    if (!prompt.trim()) {
      setPrompt(cleanPrompt);
    }
    try {
      const { offline } = await generateScriptInternal(cleanPrompt, topic, style);
      onNotify(
        offline
          ? isAr
            ? 'تم استخدام مسودة محلية (تم بلوغ حد الحصة اليومية).'
            : 'AI quota reached — loaded local offline storyboard draft.'
          : isAr
            ? 'تم توليد سيناريو محايد من 4 مشاهد.'
            : 'Generated neutral 4-scene Reel script.',
        offline ? 'info' : 'success'
      );
    } catch (err) {
      setScriptError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر الوصول للخادم. يمكنك التعديل والتصدير بدون إنترنت.'
            : 'Could not reach /api/generate-reel-script. You can still edit scenes and render offline.'
      );
    }
  }

  /**
   * One-click end-to-end automation for all 4 requested Studio areas:
   * 1) Topic focus -> winning theme or detected from text
   * 2) Debate brief / excerpt -> auto-drafted from topic + permitted source
   * 3) Storyboard scenes -> 4 neutral balanced scenes (AI or local fallback)
   * 4) Podcast audio & waveform sync -> real studio AudioBuffer + synced cuts
   */
  async function handleAutoBuildAll() {
    setAutoRunning(true);
    setAutoStatusNote(null);
    setScriptError(null);

    try {
      // 1. Auto-select topic focus + matching motif
      const resolvedTopic = resolveEffectiveTopic(topicFocus, winningTheme, prompt);
      const matchedStyle = activeCustomTopic ? 'debate_split' : pickBestStyleForTopic(resolvedTopic);
      setTopic(resolvedTopic);
      setStyle(matchedStyle);

      // 2. Auto-fill debate brief / excerpt
      const nextBrief = activeCustomTopic
        ? buildBriefForCampaignTopic(activeCustomTopic, defaultSourceTitle, language)
        : buildAutoBriefForTopic(resolvedTopic, defaultSourceTitle, language);
      setPrompt(nextBrief);

      // 3. Auto-generate 4 balanced storyboard scenes
      const { nextScript, offline } = await generateScriptInternal(
        nextBrief,
        resolvedTopic,
        matchedStyle
      );

      // 4. Auto-generate synced studio audio bed (or re-sync existing uploaded podcast audio)
      if (audioSourceKind === 'uploaded' && audioBuffer) {
        const windowEnd = Math.min(
          audioBuffer.length,
          Math.floor((audioStartSec + nextScript.durationSec) * audioBuffer.sampleRate)
        );
        const startIdx = Math.max(0, Math.floor(audioStartSec * audioBuffer.sampleRate));
        const peaks = computeWaveformPeaks(
          audioBuffer.getChannelData(0).subarray(startIdx, windowEnd),
          56
        );
        applyWaveformSyncToScript(peaks, nextScript.durationSec, false);
      } else {
        await handleAutoGenerateAudio(nextScript, resolvedTopic, true);
      }

      // 5. Auto-direct matching 9:16 background visuals from the transcript + scenes
      const bgPlan = await handleGenerateVisualPlan(nextBrief, nextScript.scenes, true);

      const summary = isAr
        ? `تمت الأتمتة: ${activeTopicLabel} + ملخص + 4 مشاهد + خلفية (${bgPlan.title}) + صوت متزامن${offline ? ' (مسودة محلية)' : ''}.`
        : `Automated: ${activeTopicLabel} + brief + 4 scenes + 9:16 BG (${bgPlan.title}) + synced audio${offline ? ' (offline draft)' : ''}.`;
      setAutoStatusNote(summary);
      onNotify(summary, 'success');
    } catch (err) {
      setScriptError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذرت الأتمتة الكاملة. حاول مرة أخرى.'
            : 'Auto-build failed. Please try again.'
      );
    } finally {
      setAutoRunning(false);
    }
  }

  function updateSceneCaption(idx: number, caption: string) {
    setScript((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s, i) => (i === idx ? { ...s, caption } : s)),
    }));
  }

  async function handleGenerateVisualPlan(
    targetTranscript?: string,
    targetScenes?: ReelScene[],
    silent = false
  ): Promise<VisualBackgroundPlan> {
    setGeneratingVisualPlan(true);
    setBgError(null);
    const sourceText =
      (targetTranscript ??
        `${prompt}\n${initialClip?.episodeTranscript ?? ''}\n${(targetScenes ?? script.scenes).map((s) => s.caption).join(' ')}`).trim();
    const scenesForPlan = targetScenes ?? script.scenes;

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch('/api/generate-bg-visual-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          transcript: sourceText.slice(0, 6000),
          topic,
          topicLabel: activeTopicLabel,
          scenes: scenesForPlan,
        }),
      });

      let payload: Partial<VisualBackgroundPlan> & { error?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok || !payload.motif || !Array.isArray(payload.sceneBeats)) {
        const offlinePlan = buildOfflineVisualBackgroundPlan({
          transcript: sourceText,
          topicId: topic,
          topicLabel: activeTopicLabel,
          scenes: scenesForPlan,
        });
        setVisualPlan(offlinePlan);
        setIsPlayingPreview(true);
        if (!silent) {
          onNotify(
            isAr
              ? `تم توليد خلفية 9:16 محلياً من النص (${offlinePlan.title}).`
              : `Generated local 9:16 motion background from transcript (${offlinePlan.title}).`,
            'info'
          );
        }
        return offlinePlan;
      }

      const aiPlan = payload as VisualBackgroundPlan;
      setVisualPlan(aiPlan);
      setIsPlayingPreview(true);
      if (!silent) {
        const isLocal = aiPlan.source !== 'ai';
        onNotify(
          isLocal
            ? isAr
              ? `تم توليد خلفية 9:16 محلياً من النص (${aiPlan.title}).`
              : `Generated local 9:16 motion background from transcript (${aiPlan.title}).`
            : isAr
              ? `تم تصميم خلفية 9:16 بالذكاء الاصطناعي: ${aiPlan.title}.`
              : `AI designed 9:16 motion background: ${aiPlan.title}.`,
          isLocal ? 'info' : 'success'
        );
      }
      return aiPlan;
    } catch {
      const offlinePlan = buildOfflineVisualBackgroundPlan({
        transcript: sourceText,
        topicId: topic,
        topicLabel: activeTopicLabel,
        scenes: scenesForPlan,
      });
      setVisualPlan(offlinePlan);
      setIsPlayingPreview(true);
      if (!silent) {
        onNotify(
          isAr
            ? `تم توليد خلفية 9:16 محلياً (${offlinePlan.title}).`
            : `Generated local 9:16 motion background (${offlinePlan.title}).`,
          'info'
        );
      }
      return offlinePlan;
    } finally {
      window.clearTimeout(timeoutId);
      setGeneratingVisualPlan(false);
    }
  }

  async function handleExportBgOnly() {
    if (!visualPlan) return;
    setExportingBgOnly(true);
    setBgExportProgress(0);
    setBgError(null);
    try {
      const width = quality === '1080p' ? 1080 : 720;
      const height = quality === '1080p' ? 1920 : 1280;
      const blob = await renderBackgroundOnlyToWebm(visualPlan, script.scenes, {
        width,
        height,
        durationSec: Math.min(20, script.durationSec),
        fps: 24,
        dimScrim: Math.max(0, visualPlanDim - 0.1),
        waveformPeaks,
        onProgress: setBgExportProgress,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = (initialClip?.id ?? visualPlan.motif).replace(/[^a-zA-Z0-9_-]/g, '');
      a.download = `${slug}-bg-9x16.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(
        isAr ? 'تم تحميل خلفية 9:16 (.webm).' : `Downloaded standalone 9:16 background (${width}×${height}).`,
        'success'
      );
    } catch (err) {
      setBgError(
        err instanceof Error ? err.message : 'Unable to export background video.'
      );
    } finally {
      setExportingBgOnly(false);
      setBgExportProgress(0);
    }
  }

  async function handleRenderVideo() {
    if (!neutrality.ok) {
      setRenderError(neutrality.logMessage);
      return;
    }

    stopPreviewAudio();
    stopVoicePreview();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRendering(true);
    setRenderError(null);
    setRenderProgress(0);
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }

    try {
      const width = quality === '1080p' ? 1080 : 720;
      const height = quality === '1080p' ? 1920 : 1280;
      const blob = await renderReelToWebm(script, {
        width,
        height,
        fps: 24,
        topicTag: activeTopicTag,
        signal: controller.signal,
        onProgress: setRenderProgress,
        audioBuffer,
        audioStartSec,
        audioVolume,
        waveformPeaks,
        backgroundMedia: bgMediaEl,
        backgroundDim: bgDim,
        backgroundPlan: visualPlan,
        backgroundPlanDim: visualPlanDim,
      });

      const nextUrl = URL.createObjectURL(blob);
      setRenderedBlob(blob);
      setVideoUrl(nextUrl);
      onNotify(
        isAr
          ? `تم تصدير الفيديو العمودي (${width}×${height})${audioBuffer ? ' مع الصوت' : ''}!`
          : `Rendered ${width}×${height} vertical WebM${audioBuffer ? ' with synced audio' : ''}!`,
        'success'
      );
    } catch (err) {
      setRenderError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر تصدير الفيديو في هذا المتصفح.'
            : 'Unable to render video in this browser.'
      );
    } finally {
      setRendering(false);
    }
  }

  function handleDownloadVideo() {
    if (!videoUrl) return;
    const slug = (initialClip?.id ?? `clipflow-${topic}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const a = document.createElement('a');
    a.href = videoUrl;
    a.download = `${slug}-9x16.webm`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify(isAr ? `تم تحميل ${slug}-9x16.webm` : `Downloaded ${slug}-9x16.webm`, 'success');
  }

  async function handleExportPostPack() {
    setExportingPack(true);
    try {
      const packClip: ClipItem = initialClip
        ? {
            ...initialClip,
            hook: script.hook,
            durationSec: script.durationSec,
            storyboardScenes: script.scenes,
            customTopicId: activeCustomTopic?.id ?? initialClip.customTopicId,
            customTopicLabel: activeCustomTopic?.label ?? initialClip.customTopicLabel,
            customTopicTag: activeCustomTopic?.tag ?? initialClip.customTopicTag,
            hashtags: Array.from(new Set([...initialClip.hashtags, activeTopicTag])),
          }
        : {
            id: `studio-${activeCustomTopic ? activeCustomTopic.id.replace(/^ct_/, '') : topic}-${Date.now()}`,
            sourceId: permittedSources[0]?.id ?? 'studio',
            sourceTitle: defaultSourceTitle || 'ClipFlow Studio',
            topic,
            customTopicId: activeCustomTopic?.id,
            customTopicLabel: activeCustomTopic?.label,
            customTopicTag: activeCustomTopic?.tag,
            timeRange: `00:00-${String(Math.floor(script.durationSec / 60)).padStart(2, '0')}:${String(Math.round(script.durationSec % 60)).padStart(2, '0')}`,
            startSec: 0,
            endSec: script.durationSec,
            durationSec: script.durationSec,
            hook: script.hook,
            caption: `${script.hook} Do you agree? Comment below`,
            transcriptSnippet: script.scenes.map((s) => s.caption).join(' '),
            storyboardScenes: script.scenes,
            scheduleSlot: '12:00',
            status: 'review',
            views: 0,
            comments: 0,
            likes: 0,
            hashtags: Array.from(new Set(['#debate', activeTopicTag])),
            createdAt: new Date().toISOString(),
          };
      const zipName = await exportClipPostPackZip(packClip, renderedBlob);
      onNotify(
        renderedBlob
          ? `Downloaded ${zipName} (includes 9:16 .webm video + captions + checklist).`
          : `Downloaded ${zipName} (captions, job.json, checklist).`,
        'success'
      );
    } catch {
      onNotify('Failed to generate Post Pack ZIP.', 'error');
    } finally {
      setExportingPack(false);
    }
  }

  const maxAudioOffset = audioBuffer
    ? Math.max(0, Math.floor(audioBuffer.duration - 1))
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'استوديو فيديو AI للريلز' : 'AI Reel Video Generator'}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/65 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-50 flex items-center gap-2">
              {studioMode === 'slideshow' ? (
                <GalleryHorizontalEnd className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              ) : (
                <Film className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              )}
              {studioMode === 'slideshow'
                ? isAr
                  ? 'مولّد السلايدشو 9:16'
                  : '9:16 Slideshow Studio'
                : isAr
                  ? 'استوديو فيديو AI للريلز'
                  : 'AI Reel Video Studio'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {studioMode === 'slideshow'
                ? isAr
                  ? 'يكشف موضوع النقاش أو الحملة ويولّد شرائح محايدة قابلة للتصدير (PNG ZIP / WebM).'
                  : 'Auto-summarizes the debate or campaign and generates editable 9:16 slides (PNG ZIP / WebM).'
                : isAr
                  ? 'أتمتة كاملة للموضوع + الملخص + الستوري بورد + صوت وموجة متزامنة بصيغة WebM 9:16.'
                  : 'Automate topic focus, brief, 4 storyboard scenes & synced audio waveform for 9:16 WebM export.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700">
              <button
                type="button"
                id="studio-mode-video"
                onClick={() => setStudioMode('video')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  studioMode === 'video'
                    ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                <Film className="w-3.5 h-3.5" aria-hidden="true" />
                {isAr ? 'فيديو ريل' : 'Video Reel'}
              </button>
              <button
                type="button"
                id="studio-mode-slideshow"
                onClick={() => setStudioMode('slideshow')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  studioMode === 'slideshow'
                    ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                <GalleryHorizontalEnd className="w-3.5 h-3.5" aria-hidden="true" />
                {isAr ? 'سلايدشو' : 'Slideshow'}
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق استوديو الفيديو' : 'Close AI Video Studio modal'}
              className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {(activeSource || permittedSources.length > 0) && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                    activeSourceCategory === 'debate'
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900/60'
                      : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-900/60'
                  }`}
                >
                  {activeSourceCategory === 'debate'
                    ? isAr
                      ? 'نقاش'
                      : 'Debate'
                    : isAr
                      ? 'حملة'
                      : 'Campaign'}
                </span>
                {permittedSources.length > 0 ? (
                  <select
                    aria-label={isAr ? 'مصدر النقاش أو الحملة' : 'Linked debate or campaign source'}
                    value={selectedSourceId}
                    onChange={(e) => handleSourceChange(e.target.value)}
                    className="min-w-0 flex-1 max-w-full bg-transparent text-xs font-medium text-neutral-800 dark:text-neutral-200 focus:outline-none truncate cursor-pointer"
                  >
                    {permittedSources.map((s) => {
                      const cat = classifySourceCategory(s);
                      const prefix = cat === 'debate' ? (isAr ? '[نقاش]' : '[Debate]') : isAr ? '[حملة]' : '[Campaign]';
                      return (
                        <option key={s.id} value={s.id} className="bg-white dark:bg-[#15171A]">
                          {prefix} {s.title}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <span dir="auto" className="bidi-text text-neutral-700 dark:text-neutral-300 truncate">
                    {activeSource?.title}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono shrink-0">
                {activeSource?.campaignRules?.cpmUsd && (
                  <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                    ${activeSource.campaignRules.cpmUsd.toFixed(2)} CPM
                  </span>
                )}
                {(activeSource?.campaignRules?.requiredHashtags ?? []).slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="px-1.5 py-0.5 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {studioMode === 'slideshow' ? (
            <SlideshowGeneratorPanel
              source={activeSource}
              campaignTopics={campaignTopics}
              winningTheme={winningTheme}
              uiLanguage={uiLanguage}
              bannedWords={bannedWords}
              onNotify={onNotify}
            />
          ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            {activeSource && (() => {
              const about = summarizeSourceSubject(
                activeSource,
                campaignTopics,
                language,
                winningTheme
              );
              return (
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 px-3.5 py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-neutral-800 dark:text-neutral-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                      {about.category === 'campaign'
                        ? isAr
                          ? 'عن ماذا تدور الحملة؟'
                          : 'What this campaign is about'
                        : isAr
                          ? 'عن ماذا يدور النقاش؟'
                          : 'What this debate is about'}
                    </span>
                    <span dir="ltr" className="font-mono text-[10px] text-[#C2410C] dark:text-[#FB923C]">
                      {about.linkedTopicTag}
                    </span>
                  </div>
                  <p dir="auto" className="bidi-text text-xs text-neutral-600 dark:text-neutral-400">
                    {about.summary}
                  </p>
                </div>
              );
            })()}

            {/* 1-Click Full Studio Automation Card */}
            <div className="rounded-xl border border-[#E8590C]/35 bg-[#E8590C]/[0.05] dark:bg-[#E8590C]/[0.09] p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-1.5">
                    <Wand2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                    {isAr ? 'أتمتة الاستوديو بالكامل (4 خطوات)' : 'Automate All 4 Steps'}
                  </div>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5">
                    {isAr
                      ? 'يضبط التركيز على الموضوع، يكتب ملخص النقاش، يولّد 4 مشاهد محايدة، ويصنع صوت وموجة متزامنة بنقرة واحدة.'
                      : 'Auto-picks Topic focus, drafts Debate brief, builds 4 balanced Storyboard scenes, and generates synced studio audio & waveform.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAutoBuildAll}
                  disabled={autoRunning || generatingScript || synthesizingAudio}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {autoRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {autoRunning
                    ? isAr
                      ? 'جاري الأتمتة...'
                      : 'Automating...'
                    : isAr
                      ? 'أتمتة الكل'
                      : 'Auto-fill All'}
                </button>
              </div>

              {autoStatusNote && (
                <p className="text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{autoStatusNote}</span>
                </p>
              )}
            </div>

            {/* Topic focus, Language, Duration, Quality */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label htmlFor="vg-topic-focus" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                    {isAr ? 'التركيز على الموضوع' : 'Topic focus'}
                  </label>
                  {topicFocusAutoLinked && (
                    <span
                      id="vg-topic-linked-badge"
                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400"
                    >
                      <Link2 className="w-2.5 h-2.5" aria-hidden="true" />
                      {isAr ? 'تلقائي' : 'Linked'}
                    </span>
                  )}
                </div>
                <select
                  id="vg-topic-focus"
                  value={topicFocus}
                  onChange={(e) => handleTopicFocusChange(e.target.value as TopicFocusChoice)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                >
                  <option value="auto">
                    {isAr
                      ? `تلقائي (${winningTheme === 'any' ? 'كشف' : TOPIC_META[winningTheme].labelAr})`
                      : `Auto (${winningTheme === 'any' ? 'Detect' : winningTheme})`}
                  </option>
                  {linkedSourceTopics.length > 0 && (
                    <optgroup
                      label={
                        activeSourceCategory === 'debate'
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
                    {(['cosmos', 'evolution', 'morality', 'miracles', 'other'] as TopicId[]).map((t) => (
                      <option key={t} value={t}>
                        {isAr ? TOPIC_META[t].labelAr : TOPIC_META[t].label}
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
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'اللغة' : 'Language'}
                </label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'both' | 'en' | 'ar')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                >
                  <option value="both">{isAr ? 'عربي + إنجليزي' : 'EN + AR'}</option>
                  <option value="en">{isAr ? 'إنجليزي' : 'English'}</option>
                  <option value="ar">{isAr ? 'دارجة / عربي' : 'Darija / AR'}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'المدة' : 'Duration'}
                </label>
                <select
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                >
                  <option value={12}>{isAr ? '12ث (سريع)' : '12s (fast)'}</option>
                  <option value={16}>{isAr ? '16ث' : '16s'}</option>
                  <option value={25}>{isAr ? '25ث' : '25s'}</option>
                  <option value={34}>{isAr ? '34ث' : '34s'}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'الدقة' : 'Export size'}
                </label>
                <select
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as '720p' | '1080p')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                >
                  <option value="720p">720×1280</option>
                  <option value="1080p">1080×1920</option>
                </select>
              </div>
            </div>

            {/* Visual motif */}
            <div className={visualPlan && !bgMediaEl ? 'opacity-65' : ''}>
              <label className="flex items-center justify-between gap-2 text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                <span>{isAr ? 'النمط البصري' : 'Visual motif'}</span>
                {visualPlan && !bgMediaEl && (
                  <span className="text-[10px] font-mono text-[#E8590C]">
                    {isAr ? 'مُستبدل بخلفية 9:16 الذكية' : 'overridden by 9:16 BG'}
                  </span>
                )}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStyle(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      style === opt.id
                        ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#E8590C]'
                        : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {isAr ? opt.ar : opt.en}
                  </button>
                ))}
              </div>
            </div>

            {/* AI Transcript-to-9:16 Background Visual Generator */}
            <div className="rounded-xl border border-[#E8590C]/30 bg-[#E8590C]/[0.04] dark:bg-[#E8590C]/[0.07] p-3 space-y-2.5">
              <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <Sparkles className="w-4 h-4 text-[#E8590C] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      {isAr
                        ? 'خلفيات 9:16 بالذكاء الاصطناعي من النص'
                        : 'AI 9:16 background visuals (from transcript)'}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {isAr
                        ? 'يصمم ألوان وحركة متزامنة مع مشاهد النص ويرسمها مباشرة كفيديو 9:16 بدون تكلفة إضافية.'
                        : 'Directs mood, colors & scene-synced 9:16 motion graphics directly from the source transcript.'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleGenerateVisualPlan()}
                    disabled={generatingVisualPlan}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    {generatingVisualPlan ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {generatingVisualPlan
                      ? isAr
                        ? 'جاري التصميم...'
                        : 'Generating...'
                      : visualPlan
                        ? isAr
                          ? 'إعادة التصميم'
                          : 'Regenerate BG'
                        : isAr
                          ? 'توليد خلفية 9:16'
                          : 'Generate 9:16 BG'}
                  </button>
                  {visualPlan && (
                    <button
                      type="button"
                      onClick={() => setVisualPlan(null)}
                      aria-label={isAr ? 'مسح خلفية 9:16' : 'Clear generated 9:16 background'}
                      className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {visualPlan && (
                <div className="pt-2 border-t border-[#E8590C]/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="flex items-center gap-1 shrink-0" aria-label="Color palette">
                        {[visualPlan.primaryHex, visualPlan.secondaryHex, visualPlan.accentHex].map((hex) => (
                          <span
                            key={hex}
                            title={hex}
                            className="w-3.5 h-3.5 rounded-full border border-white/60 dark:border-neutral-700 shadow-xs"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                      <span className="font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {visualPlan.title}
                      </span>
                      <span className="text-neutral-500 dark:text-neutral-400">
                        · {visualPlan.mood}
                      </span>
                    </div>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/80 dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300">
                      {visualPlan.source === 'ai' ? 'AI-directed' : 'Local plan'}
                    </span>
                  </div>

                  {/* Motion engine selector */}
                  <div className="flex flex-wrap gap-1.5">
                    {VISUAL_MOTIF_LIST.map((m: VisualBgMotif) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          setVisualPlan((prev) => (prev ? { ...prev, motif: m } : prev))
                        }
                        className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                          visualPlan.motif === m
                            ? 'border-[#E8590C] bg-[#E8590C]/15 text-[#C2410C] dark:text-[#FB923C]'
                            : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                        }`}
                      >
                        {isAr ? VISUAL_MOTIF_LABELS[m].ar : VISUAL_MOTIF_LABELS[m].en}
                      </button>
                    ))}
                  </div>

                  {/* Scene beat pills */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {visualPlan.sceneBeats.map((b, i) => (
                      <div
                        key={`${b.role}-${i}`}
                        title={b.motionNote}
                        className="rounded-md border border-neutral-200/80 dark:border-neutral-800 bg-white/80 dark:bg-[#15171A] px-2 py-1 flex items-center gap-1.5 text-[10px]"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: b.colorHex }}
                        />
                        <span className="font-mono font-semibold truncate text-neutral-700 dark:text-neutral-200">
                          {b.label}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Speed, Scrim, and standalone BG video export */}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <label className="flex-1 min-w-[120px] text-[10px] text-neutral-600 dark:text-neutral-400 space-y-0.5">
                      <span className="flex justify-between font-mono">
                        <span>{isAr ? 'السرعة' : 'Speed'}</span>
                        <span>{visualPlan.speed.toFixed(2)}×</span>
                      </span>
                      <input
                        type="range"
                        min={0.4}
                        max={1.8}
                        step={0.05}
                        value={visualPlan.speed}
                        onChange={(e) =>
                          setVisualPlan((prev) =>
                            prev ? { ...prev, speed: Number(e.target.value) } : prev
                          )
                        }
                        className="w-full accent-[#E8590C]"
                      />
                    </label>
                    <label className="flex-1 min-w-[120px] text-[10px] text-neutral-600 dark:text-neutral-400 space-y-0.5">
                      <span className="flex justify-between font-mono">
                        <span>{isAr ? 'تعتيم النص' : 'Caption scrim'}</span>
                        <span>{Math.round(visualPlanDim * 100)}%</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={0.65}
                        step={0.05}
                        value={visualPlanDim}
                        onChange={(e) => setVisualPlanDim(Number(e.target.value))}
                        className="w-full accent-[#E8590C]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleExportBgOnly()}
                      disabled={exportingBgOnly || rendering}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 text-[11px] font-semibold text-neutral-800 dark:text-neutral-100 whitespace-nowrap cursor-pointer"
                    >
                      {exportingBgOnly ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                      )}
                      {exportingBgOnly
                        ? `${Math.round(bgExportProgress * 100)}%`
                        : isAr
                          ? 'تحميل الخلفية (.webm)'
                          : 'Export BG (.webm)'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Speaker Photo / Video Clip 9:16 Background Upload */}
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10]/60 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ImageIcon className="w-4 h-4 text-[#E8590C] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      {isAr ? 'خلفية المتحدث (صورة أو فيديو)' : 'Speaker background (photo or video)'}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {isAr
                        ? 'ارفع صورة (JPG/PNG) أو فيديو (MP4/WebM) ليملأ إطار 9:16 خلف الترجمة.'
                        : 'Upload JPG/PNG/WebP or MP4/WebM clip to fill the 9:16 frame behind captions.'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    ref={bgFileRef}
                    type="file"
                    accept="image/*,video/*,.jpg,.jpeg,.png,.webp,.mp4,.webm,.mov"
                    onChange={handleBgFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => bgFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    {bgMediaEl
                      ? isAr
                        ? 'تغيير'
                        : 'Replace'
                      : isAr
                        ? 'رفع خلفية'
                        : 'Upload media'}
                  </button>
                  {bgMediaEl && (
                    <button
                      type="button"
                      onClick={handleClearBgMedia}
                      aria-label={isAr ? 'إزالة الخلفية' : 'Remove background media'}
                      className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {bgError && (
                <p role="alert" className="text-[11px] text-red-700 dark:text-red-400">
                  {bgError}
                </p>
              )}

              {bgMediaEl && bgObjectUrl && (
                <div className="flex flex-wrap items-center gap-3 pt-1.5 border-t border-neutral-200/70 dark:border-neutral-800">
                  <div className="w-9 h-14 rounded-md overflow-hidden border border-neutral-300 dark:border-neutral-700 bg-black shrink-0">
                    {bgMediaKind === 'video' ? (
                      <video src={bgObjectUrl} muted loop autoPlay playsInline className="w-full h-full object-cover" />
                    ) : (
                      <img src={bgObjectUrl} alt="Speaker background thumbnail" className="w-full h-full object-cover" />
                    )}
                  </div>
                  <div className="flex-1 min-w-[160px] space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-neutral-700 dark:text-neutral-300">
                      <span className="truncate font-medium max-w-[180px]">{bgMediaName}</span>
                      <span dir="ltr" className="font-mono text-neutral-500">
                        {isAr ? 'تعتيم' : 'Dim'} {Math.round(bgDim * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={0.8}
                      step={0.05}
                      value={bgDim}
                      onChange={(e) => setBgDim(Number(e.target.value))}
                      className="w-full accent-[#E8590C]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Debate brief or excerpt with Auto-draft button */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="video-prompt"
                  className="text-xs font-medium text-neutral-600 dark:text-neutral-400"
                >
                  {isAr
                    ? 'ملخص النقاش أو المقتطف (لتوليد 4 مشاهد متوازنة)'
                    : 'Debate brief or excerpt (used to generate 4 balanced scenes)'}
                </label>
                <button
                  type="button"
                  onClick={handleAutoDraftBrief}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline shrink-0 cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" aria-hidden="true" />
                  {isAr ? 'توليد ملخص تلقائي' : 'Auto-draft brief'}
                </button>
              </div>
              <textarea
                id="video-prompt"
                rows={2}
                dir="auto"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
              />
              <div className="mt-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={handleGenerateScript}
                  disabled={generatingScript}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 disabled:opacity-60 text-xs font-semibold cursor-pointer"
                >
                  {generatingScript ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {generatingScript
                    ? isAr
                      ? 'جاري التوليد...'
                      : 'Generating script...'
                    : isAr
                      ? 'توليد المشاهد (AI)'
                      : 'Generate Storyboard Scenes'}
                </button>
              </div>
            </div>

            {usedOfflineDraft && (
              <div className="rounded-lg border border-amber-300/70 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                {isAr
                  ? 'وضع المسودة المحلية: تم بلوغ حد الحصة اليومية لـ AI، لذلك تم إنشاء سيناريو محايد محلياً ويمكنك تعديله بحرية.'
                  : 'Offline fallback draft: AI free-tier daily quota was reached, so a balanced local storyboard was generated for you to edit.'}
              </div>
            )}

            {scriptError && (
              <p
                role="alert"
                className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2"
              >
                {scriptError}
              </p>
            )}

            {/* Podcast Audio Upload OR Auto-Generate + Waveform Sync Panel */}
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10]/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <Music className="w-4 h-4 text-[#E8590C] mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      {isAr ? 'صوت البودكاست ومزامنة الموجة' : 'Podcast audio & waveform sync'}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {isAr
                        ? 'ولّد خلفية صوتية متزامنة تلقائياً أو ارفع MP3 / WAV / M4A مرخص لمزامنة المشاهد مع الصوت.'
                        : 'Auto-generate a synced studio bed & waveform, or upload a permitted MP3/WAV/M4A to auto-snap scene cuts.'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleAutoGenerateAudio(script, topic, false)}
                    disabled={synthesizingAudio}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    {synthesizingAudio ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <AudioLines className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {synthesizingAudio
                      ? isAr
                        ? 'جاري التوليد...'
                        : 'Synthesizing...'
                      : isAr
                        ? 'توليد صوت تلقائي'
                        : 'Auto-generate audio'}
                  </button>

                  <input
                    ref={audioFileRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
                    onChange={handleAudioFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => audioFileRef.current?.click()}
                    disabled={decodingAudio}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    {decodingAudio ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {audioBuffer
                      ? isAr
                        ? 'تغيير'
                        : 'Replace'
                      : isAr
                        ? 'رفع MP3'
                        : 'Upload'}
                  </button>

                  {audioBuffer && (
                    <button
                      type="button"
                      onClick={handleClearAudio}
                      aria-label={isAr ? 'إزالة ملف الصوت' : 'Remove audio'}
                      className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setVoicePreviewEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium cursor-pointer ${
                    voicePreviewEnabled
                      ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#E8590C]'
                      : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  {voicePreviewEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {isAr ? 'معاينة قراءة النص (TTS)' : 'Voiceover preview (TTS)'}
                </button>
                {audioBuffer && waveformPeaks && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => applyWaveformSyncToScript(waveformPeaks, durationSec, true)}
                      className="inline-flex items-center gap-1 font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline cursor-pointer"
                    >
                      <Wand2 className="w-3 h-3" aria-hidden="true" />
                      {isAr ? 'مزامنة المشاهد مع الموجة' : 'Auto-sync scenes'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadWav}
                      className="inline-flex items-center gap-1 font-semibold text-neutral-700 dark:text-neutral-300 hover:underline cursor-pointer"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      .wav
                    </button>
                  </div>
                )}
              </div>

              {audioError && (
                <p role="alert" className="text-[11px] text-red-700 dark:text-red-400">
                  {audioError}
                </p>
              )}

              {audioBuffer && waveformPeaks && (
                <div className="space-y-2.5 pt-2 border-t border-neutral-200/70 dark:border-neutral-800">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                    <span className="truncate font-sans font-medium text-neutral-800 dark:text-neutral-200">
                      {audioFileName}
                      {audioSourceKind === 'auto' && (
                        <span className="ms-1.5 text-[10px] text-[#E8590C] font-semibold">
                          ({isAr ? 'مولّد تلقائياً' : 'auto bed'})
                        </span>
                      )}
                    </span>
                    <span dir="ltr" className="shrink-0">
                      {audioBuffer.duration.toFixed(1)}s
                    </span>
                  </div>

                  {/* Visual Waveform Strip */}
                  <div
                    aria-label={isAr ? 'مخطط الموجة الصوتية' : 'Trimmed audio waveform preview'}
                    className="h-10 rounded-lg bg-neutral-900 px-2 flex items-center gap-[2px] overflow-hidden"
                  >
                    {waveformPeaks.map((p, idx) => (
                      <div
                        key={idx}
                        className="flex-1 rounded-full bg-[#E8590C]/85"
                        style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
                      />
                    ))}
                  </div>

                  {lastSyncedAt && (
                    <p className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                      {isAr ? 'نقاط المزامنة:' : 'Scene cuts synced:'}{' '}
                      <span dir="ltr" className="inline-block">
                        {lastSyncedAt}
                      </span>
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                    <label className="space-y-1">
                      <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-400">
                        <span>{isAr ? 'نقطة البداية (ثانية)' : 'Start offset'}</span>
                        <span dir="ltr" className="font-mono tabular-nums">{audioStartSec}s</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={maxAudioOffset}
                        step={1}
                        value={Math.min(audioStartSec, maxAudioOffset)}
                        onChange={(e) => {
                          setAudioStartSec(Number(e.target.value));
                          previewTimeRef.current = 0;
                        }}
                        className="w-full accent-[#E8590C]"
                      />
                    </label>

                    <label className="space-y-1">
                      <div className="flex items-center justify-between text-neutral-600 dark:text-neutral-400">
                        <span className="inline-flex items-center gap-1">
                          <Volume2 className="w-3 h-3" aria-hidden="true" />
                          {isAr ? 'مستوى الصوت' : 'Audio volume'}
                        </span>
                        <span dir="ltr" className="font-mono tabular-nums">
                          {Math.round(audioVolume * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={audioVolume}
                        onChange={(e) => setAudioVolume(Number(e.target.value))}
                        className="w-full accent-[#E8590C]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Editable Storyboard Scenes */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                  {isAr ? 'مشاهد الستوري بورد (قابلة للتعديل)' : 'Storyboard scenes (editable)'}
                </span>
                <span dir="ltr" className="text-[11px] font-mono text-neutral-500">
                  {script.durationSec}s
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                  {isAr ? 'شريط الهوك العلوي (0–2.5ث)' : 'Top Hook Banner (0–2.5s)'}
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={script.hook}
                  onChange={(e) =>
                    setScript((prev) => ({ ...prev, hook: e.target.value }))
                  }
                  className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="space-y-2">
                {script.scenes.map((scene, idx) => (
                  <div
                    key={`${scene.role}-${idx}`}
                    className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-2.5 bg-neutral-50/50 dark:bg-[#0D0E10]/50 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                        {scene.label}
                      </span>
                      <span dir="ltr" className="font-mono text-neutral-500 tabular-nums">
                        {scene.startSec}s–{scene.endSec}s
                      </span>
                    </div>
                    <input
                      type="text"
                      dir="auto"
                      value={scene.caption}
                      onChange={(e) => updateSceneCaption(idx, e.target.value)}
                      className="bidi-text w-full px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div
              className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 ${
                neutrality.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
              }`}
            >
              {neutrality.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span dir="auto" className="bidi-text font-medium">
                {neutrality.logMessage}
              </span>
            </div>

            {renderError && (
              <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">
                {renderError}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 lg:sticky lg:top-0 self-start flex flex-col items-center gap-3">
            <div className="w-full max-w-[270px] aspect-[9/16] rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-[#0B1020] shadow-md">
              {videoUrl ? (
                <video
                  src={videoUrl}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="w-full h-full object-cover"
                />
              ) : (
                <canvas
                  ref={previewCanvasRef}
                  width={360}
                  height={640}
                  className="w-full h-full block"
                />
              )}
            </div>

            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 text-center">
              {videoUrl
                ? isAr
                  ? 'الفيديو جاهز — عاينه أعلاه أو اضغط تحميل.'
                  : 'Rendered video ready — preview above or click Download.'
                : audioBuffer
                  ? isAr
                    ? 'معاينة مباشرة مع موجة صوتية متزامنة وجاهزة للتصدير'
                    : 'Live 9:16 preview synced to your audio waveform'
                  : isAr
                    ? 'معاينة 9:16 مباشرة (اضغط "أتمتة الكل" لتوليد الصوت والمشاهد)'
                    : 'Live 9:16 canvas preview (click Auto-fill All to sync audio & scenes)'}
            </div>

            <div className="w-full max-w-[290px] flex flex-col gap-2">
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlayingPreview((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
                >
                  {isPlayingPreview ? (
                    <>
                      <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      {isAr ? 'إيقاف' : 'Pause'}
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      {isAr ? 'تشغيل' : 'Play'}
                    </>
                  )}
                </button>

                {rendering ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="flex-1 px-3 py-2 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold cursor-pointer"
                  >
                    {isAr
                      ? `إلغاء (${Math.round(renderProgress * 100)}%)`
                      : `Cancel (${Math.round(renderProgress * 100)}%)`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRenderVideo}
                    disabled={!neutrality.ok}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    {audioBuffer
                      ? isAr
                        ? 'تصدير مع الصوت (.webm)'
                        : 'Render w/ Audio (.webm)'
                      : isAr
                        ? 'تصدير 9:16 (.webm)'
                        : 'Render 9:16 Video (.webm)'}
                  </button>
                )}
              </div>

              {videoUrl && !rendering && (
                <button
                  type="button"
                  onClick={handleDownloadVideo}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  {isAr ? 'تحميل .webm' : 'Download .webm'}
                </button>
              )}

              <button
                type="button"
                onClick={handleExportPostPack}
                disabled={exportingPack || rendering}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 text-neutral-800 dark:text-neutral-100 text-xs font-semibold cursor-pointer"
              >
                {exportingPack ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Archive className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                )}
                {exportingPack
                  ? 'Zipping Post Pack...'
                  : isAr
                    ? 'تصدير حزمة النشر (.zip)'
                    : renderedBlob
                      ? 'Export Post Pack (Video + SRT .zip)'
                      : 'Export Post Pack (.zip)'}
              </button>

              {rendering && (
                <div className="space-y-1">
                  <div className="h-2 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full bg-[#E8590C] transition-all duration-150"
                      style={{ width: `${Math.max(3, Math.round(renderProgress * 100))}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-neutral-500 text-center">
                    {isAr
                      ? `جاري تسجيل الإطارات (${Math.round(renderProgress * 100)}%) — أبقِ الصفحة مفتوحة.`
                      : `Recording frames (${Math.round(renderProgress * 100)}%) — keep tab active.`}
                  </p>
                </div>
              )}
            </div>
          </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
