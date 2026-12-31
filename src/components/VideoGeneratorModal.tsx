import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  AudioLines,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Film,
  GalleryHorizontalEnd,
  Gauge,
  Globe,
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
  Video,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { TOPIC_META } from '../data/defaults';
import type {
  CampaignKind,
  CampaignReferenceMaterial,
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
  buildSeparatedWorkflowBrief,
  classifyCampaignKind,
  classifySourceCategory,
  getLinkedCampaignTopicsForSource,
  resolveStudioWorkflow,
  resolveTopicFocusForSource,
  type SourceCategory,
} from '../utils/sourceCategories';
import {
  encodeTrimmedMonoWav16k,
  syncTranscriptToScenes,
} from '../utils/publishHelpers';
import {
  buildDefaultScriptFromClip,
  type CanvasBackgroundMedia,
  computeWaveformPeaks,
  drawReelFrame,
  type ExportAspectMode,
  inferVideoFileExtension,
  probeVideoAudioTrack,
  renderReelToWebm,
  resolveVideoExportDimensions,
  shouldUseStoryboardScenes,
} from '../utils/videoRenderer';
import { exportClipPostPackZip } from '../utils/postPack';
import {
  buildOfflineVisualBackgroundPlan,
  renderBackgroundOnlyToWebm,
  VISUAL_MOTIF_LABELS,
  VISUAL_MOTIF_LIST,
} from '../utils/visualBgGenerator';
import { summarizeSourceSubject } from '../utils/slideshow';
import {
  buildReferenceDownloadUrl,
  buildReferenceProxyUrl,
  isDirectRenderableVideoUrl,
  isDownloadableReferenceUrl,
  isSourceFootageRequired,
  partitionReferenceMaterials,
  sanitizeDownloadFilename,
} from '../utils/referenceMaterials';
import { downloadBlob } from '../utils/storage';
import type { AiDecisionVerdict } from '../utils/aiHelpers';
import {
  type CaptionStyleConfig,
  clampTrimWindow,
  DEFAULT_CAPTION_STYLE,
  type ExportContainerPreference,
  rescaleScenesToDuration,
  updateSceneBoundary,
} from '../utils/videoEditor';
import {
  canAddVideoToPlaylist,
  computePlaylistTimeline,
  type PlaylistSegment,
  reorderPlaylistItem,
  resolvePlaylistFrame,
  type VideoPlaylistItem,
} from '../utils/videoPlaylist';
import {
  buildAssSubtitles,
  buildComposeClipPlan,
  renderBrandOverlayPng,
} from '../utils/serverVideoExport';
import { AiDecisionBadge } from './AiDecisionBadge';
import { SearchGroundingPanel } from './SearchGroundingPanel';
import { SlideshowGeneratorPanel } from './SlideshowGeneratorPanel';
import { VideoPlaylistStrip } from './VideoPlaylistStrip';
import { VideoStudioEditorStrip } from './VideoStudioEditorStrip';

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
  onSaveClipToQueue?: (clip: ClipItem, isEdit: boolean) => void;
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
  onSaveClipToQueue,
  onNotify,
}: VideoGeneratorModalProps) {
  const isAr = uiLanguage === 'ar';
  const [studioMode, setStudioMode] = useState<'video' | 'slideshow'>(initialMode);
  const [showFactCheck, setShowFactCheck] = useState(false);
  const [scoringHook, setScoringHook] = useState(false);
  const [hookVerdict, setHookVerdict] = useState<AiDecisionVerdict | null>(null);
  const permittedSources = useMemo(() => sources.filter((s) => s.permission), [sources]);
  const initialSourceObj =
    initialSource ??
    (initialClip?.sourceId ? sources.find((s) => s.id === initialClip.sourceId) ?? null : null) ??
    permittedSources[0] ??
    null;

  const [selectedSourceId, setSelectedSourceId] = useState<string>(initialSourceObj?.id ?? '');
  const [workflowTab, setWorkflowTab] = useState<SourceCategory>(() =>
    initialSourceObj ? classifySourceCategory(initialSourceObj) : 'debate'
  );
  const [campaignKindOverride, setCampaignKindOverride] = useState<CampaignKind | null>(null);
  const debateSources = useMemo(
    () => permittedSources.filter((s) => classifySourceCategory(s) === 'debate'),
    [permittedSources]
  );
  const campaignSources = useMemo(
    () => permittedSources.filter((s) => classifySourceCategory(s) === 'campaign'),
    [permittedSources]
  );
  const visibleSources = workflowTab === 'campaign' ? campaignSources : debateSources;
  const activeSource = useMemo(() => {
    if (selectedSourceId) {
      const found = sources.find((s) => s.id === selectedSourceId) ?? null;
      if (found && classifySourceCategory(found) === workflowTab) return found;
    }
    return visibleSources[0] ?? null;
  }, [selectedSourceId, sources, workflowTab, visibleSources]);
  const activeCampaignKind: CampaignKind = useMemo(() => {
    if (campaignKindOverride) return campaignKindOverride;
    if (activeSource && classifySourceCategory(activeSource) === 'campaign') {
      return classifyCampaignKind(activeSource);
    }
    return 'clipping';
  }, [campaignKindOverride, activeSource]);
  const activeWorkflow = useMemo(
    () =>
      workflowTab === 'debate'
        ? 'debate'
        : resolveStudioWorkflow(activeSource, activeCampaignKind) === 'campaign_ugc'
          ? 'campaign_ugc'
          : 'campaign_clipping',
    [workflowTab, activeSource, activeCampaignKind]
  );
  const sourceRefs = useMemo(
    () => partitionReferenceMaterials(activeSource?.campaignRules?.referenceMaterials),
    [activeSource]
  );
  const hasCampaignMedia =
    workflowTab === 'campaign' &&
    (sourceRefs.directVideos.length > 0 || sourceRefs.directImages.length > 0);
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
  const [audioSourceKind, setAudioSourceKind] = useState<'uploaded' | 'video' | 'auto' | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioStartSec, setAudioStartSec] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0.85);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [decodingAudio, setDecodingAudio] = useState(false);
  const [synthesizingAudio, setSynthesizingAudio] = useState(false);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [voicePreviewEnabled, setVoicePreviewEnabled] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [autoRunning, setAutoRunning] = useState(false);
  const [autoStatusNote, setAutoStatusNote] = useState<string | null>(null);
  const [generatingScript, setGeneratingScript] = useState(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const [usedOfflineDraft, setUsedOfflineDraft] = useState(false);
  const [usedMediaFirstScript, setUsedMediaFirstScript] = useState(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState(true);

  const [rendering, setRendering] = useState(false);
  const [normalizingReels, setNormalizingReels] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderElapsedSec, setRenderElapsedSec] = useState(0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [renderedBlob, setRenderedBlob] = useState<Blob | null>(null);
  const [renderedExt, setRenderedExt] = useState<string>('.mp4');
  const [renderedDurationSec, setRenderedDurationSec] = useState<number | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportAspectMode>('original');
  const [exportContainer, setExportContainer] = useState<ExportContainerPreference>('mp4');
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleConfig>(DEFAULT_CAPTION_STYLE);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState<number | null>(null);
  const mp4Supported = useMemo(() => {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return false;
    }
    try {
      return (
        MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2') ||
        MediaRecorder.isTypeSupported('video/mp4;codecs=avc1') ||
        MediaRecorder.isTypeSupported('video/mp4')
      );
    } catch {
      return false;
    }
  }, []);
  const [exportingPack, setExportingPack] = useState(false);

  // Speaker photo / video background state
  const [bgMediaEl, setBgMediaEl] = useState<CanvasBackgroundMedia>(null);
  const [bgMediaName, setBgMediaName] = useState<string | null>(null);
  const [bgMediaKind, setBgMediaKind] = useState<'image' | 'video' | null>(null);
  const [bgVideoDims, setBgVideoDims] = useState<{ width: number; height: number } | null>(null);
  const [videoHasAudio, setVideoHasAudio] = useState(false);
  const [checkingVideoAudio, setCheckingVideoAudio] = useState(false);
  const [forceStoryboardOnVideoAudio, setForceStoryboardOnVideoAudio] = useState(false);
  const [bgObjectUrl, setBgObjectUrl] = useState<string | null>(null);
  const [bgMediaUrl, setBgMediaUrl] = useState<string | null>(null);
  const [bgLoadingUrl, setBgLoadingUrl] = useState<string | null>(null);
  const [bgDim, setBgDim] = useState(0.45);
  const [bgError, setBgError] = useState<string | null>(null);
  const [preferAiWithMedia, setPreferAiWithMedia] = useState(false);
  const [cycleCampaignPhotos, setCycleCampaignPhotos] = useState(true);
  const [campaignImageEls, setCampaignImageEls] = useState<HTMLImageElement[]>([]);
  const [videoPlaylist, setVideoPlaylist] = useState<VideoPlaylistItem[]>([]);
  const [addingPlaylistAll, setAddingPlaylistAll] = useState(false);
  const [activePlaylistItemId, setActivePlaylistItemId] = useState<string | null>(null);
  const playlistElsRef = useRef<
    Map<string, { element: HTMLVideoElement; audioBuffer: AudioBuffer | null }>
  >(new Map());
  const playlistUrlsRef = useRef<Set<string>>(new Set());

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
  const manualBgChosenRef = useRef(false);
  const bgFetchTokenRef = useRef(0);
  const campaignPhotoUrlsRef = useRef<string[]>([]);
  const audioSourceKindRef = useRef<'uploaded' | 'video' | 'auto' | null>(null);
  const videoHasAudioRef = useRef(false);
  const bgSourceBlobRef = useRef<Blob | null>(null);

  const skipStoryboardScenes = !shouldUseStoryboardScenes({
    bgMediaKind,
    videoHasAudio,
    forceStoryboardOverride: forceStoryboardOnVideoAudio,
  });

  useEffect(() => {
    audioSourceKindRef.current = audioSourceKind;
  }, [audioSourceKind]);

  useEffect(() => {
    videoHasAudioRef.current = videoHasAudio;
  }, [videoHasAudio]);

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
    if (hasCampaignMedia && !preferAiWithMedia) return;
    autoBgOpenedRef.current = true;
    void handleGenerateVisualPlan(prompt, script.scenes, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenerateVisualBgOnOpen, hasCampaignMedia, preferAiWithMedia]);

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
    if (!voicePreviewEnabled || !isPlayingPreview || videoUrl || rendering || skipStoryboardScenes) {
      return;
    }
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
  }, [voicePreviewEnabled, isPlayingPreview, videoUrl, rendering, skipStoryboardScenes, script.scenes]);

  const neutrality = useMemo(() => {
    const combinedCaptions = script.scenes.map((s) => s.caption).join(' ');
    return checkNeutrality(script.hook, combinedCaptions, bannedWords, neutralReplacements);
  }, [script, bannedWords, neutralReplacements]);

  const activeBgMediaList = useMemo<CanvasBackgroundMedia[] | undefined>(() => {
    if (!cycleCampaignPhotos || bgMediaKind === 'video' || campaignImageEls.length < 2) {
      return undefined;
    }
    return campaignImageEls;
  }, [cycleCampaignPhotos, bgMediaKind, campaignImageEls]);

  const useOriginalFormat =
    bgMediaKind === 'video' && exportFormat === 'original' && Boolean(bgVideoDims);
  const activeMediaFit: 'cover' | 'contain' = useOriginalFormat ? 'contain' : 'cover';
  const previewDims = useMemo(() => {
    if (!useOriginalFormat || !bgVideoDims) return { width: 360, height: 640 };
    const longest = Math.max(bgVideoDims.width, bgVideoDims.height);
    const scale = longest > 640 ? 640 / longest : 1;
    return {
      width: Math.max(2, Math.round((bgVideoDims.width * scale) / 2) * 2),
      height: Math.max(2, Math.round((bgVideoDims.height * scale) / 2) * 2),
    };
  }, [useOriginalFormat, bgVideoDims]);
  const isLandscapePreview = previewDims.width > previewDims.height;

  const playlistSourceId = selectedSourceId || activeSource?.id || 'local-upload';
  const playlistTimeline = useMemo(
    () => computePlaylistTimeline(videoPlaylist, 8),
    [videoPlaylist]
  );
  const hasMultiVideoPlaylist = videoPlaylist.length >= 2;
  const lockedPlaylistSourceLabel = useMemo(() => {
    if (videoPlaylist.length === 0) return '';
    const sid = videoPlaylist[0].sourceId;
    if (sid === 'local-upload') return isAr ? 'ملفات محلية' : 'Local upload';
    return sources.find((s) => s.id === sid)?.title ?? sid;
  }, [videoPlaylist, sources, isAr]);

  const sourceDurationSec = useMemo(() => {
    if (hasMultiVideoPlaylist && playlistTimeline.totalDurationSec > 1) {
      return Math.min(180, playlistTimeline.totalDurationSec);
    }
    if (
      bgMediaKind === 'video' &&
      typeof HTMLVideoElement !== 'undefined' &&
      bgMediaEl instanceof HTMLVideoElement &&
      Number.isFinite(bgMediaEl.duration) &&
      bgMediaEl.duration > 1
    ) {
      return Math.min(180, Math.round(bgMediaEl.duration * 10) / 10);
    }
    if (audioBuffer && Number.isFinite(audioBuffer.duration) && audioBuffer.duration > 1) {
      return Math.min(180, Math.round(audioBuffer.duration * 10) / 10);
    }
    return Math.max(12, durationSec, script.durationSec);
  }, [hasMultiVideoPlaylist, playlistTimeline.totalDurationSec, bgMediaKind, bgMediaEl, audioBuffer, durationSec, script.durationSec]);

  const activeTrim = useMemo(
    () => clampTrimWindow(trimStartSec, trimEndSec ?? (hasMultiVideoPlaylist ? sourceDurationSec : durationSec), sourceDurationSec, 1),
    [trimStartSec, trimEndSec, hasMultiVideoPlaylist, durationSec, sourceDurationSec]
  );
  const isVideoTrimmed =
    activeTrim.startSec > 0.05 ||
    (bgMediaKind === 'video' && activeTrim.endSec < sourceDurationSec - 0.15);

  // Live animated canvas preview loop (ref avoids 60fps React re-renders)
  useEffect(() => {
    // Pause preview loop during export so it never competes with renderReelToWebm
    // over the same HTMLVideoElement instances, decoder pipeline, or main thread.
    if (videoUrl || rendering) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const topicTag = activeTopicTag;
    let rafId = 0;
    let lastPreviewClipId: string | null = null;
    const startRef = performance.now() - previewTimeRef.current * 1000;
    const previewBgVideo =
      !hasMultiVideoPlaylist &&
      typeof HTMLVideoElement !== 'undefined' &&
      bgMediaEl instanceof HTMLVideoElement
        ? bgMediaEl
        : null;

    const resolveActiveFrameMedia = (tSec: number): CanvasBackgroundMedia => {
      if (!hasMultiVideoPlaylist) return bgMediaEl;
      const match = resolvePlaylistFrame(playlistTimeline.segments, activeTrim.startSec + tSec);
      if (!match) return bgMediaEl;
      const entry = playlistElsRef.current.get(match.segment.item.id);
      if (!entry) return bgMediaEl;
      if (lastPreviewClipId !== match.segment.item.id) {
        if (lastPreviewClipId) {
          playlistElsRef.current.get(lastPreviewClipId)?.element.pause();
        }
        lastPreviewClipId = match.segment.item.id;
        setActivePlaylistItemId(match.segment.item.id);
        try {
          entry.element.currentTime = match.localTimeSec;
        } catch {
          // ignore seek error
        }
        if (isPlayingPreview) {
          entry.element.play().catch(() => {});
        }
      } else if (isPlayingPreview && entry.element.paused) {
        entry.element.play().catch(() => {});
      }
      return entry.element;
    };

    const frame = (now: number) => {
      const nextTime = isPlayingPreview
        ? ((now - startRef) / 1000) % Math.max(1, script.durationSec)
        : previewTimeRef.current;
      previewTimeRef.current = nextTime;
      const frameMedia = resolveActiveFrameMedia(nextTime);
      if (previewBgVideo && isPlayingPreview && previewBgVideo.duration > 0.2) {
        const effEnd = Math.min(activeTrim.endSec, previewBgVideo.duration);
        if (previewBgVideo.currentTime < activeTrim.startSec - 0.15 || previewBgVideo.currentTime >= effEnd - 0.05) {
          try {
            previewBgVideo.currentTime = activeTrim.startSec;
          } catch {
            // ignore seek error
          }
        }
      }
      drawReelFrame(
        ctx,
        script,
        nextTime,
        canvas.width,
        canvas.height,
        topicTag,
        waveformPeaks,
        frameMedia,
        bgDim,
        visualPlan,
        visualPlanDim,
        hasMultiVideoPlaylist ? undefined : activeBgMediaList,
        skipStoryboardScenes,
        activeMediaFit,
        captionStyle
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
      resolveActiveFrameMedia(previewTimeRef.current),
      bgDim,
      visualPlan,
      visualPlanDim,
      hasMultiVideoPlaylist ? undefined : activeBgMediaList,
      skipStoryboardScenes,
      activeMediaFit,
      captionStyle
    );
    if (isPlayingPreview) {
      rafId = window.requestAnimationFrame(frame);
    }

    return () => window.cancelAnimationFrame(rafId);
  }, [script, activeTopicTag, isPlayingPreview, videoUrl, rendering, waveformPeaks, bgMediaEl, bgDim, visualPlan, visualPlanDim, activeBgMediaList, skipStoryboardScenes, activeMediaFit, previewDims, captionStyle, activeTrim.startSec, activeTrim.endSec, hasMultiVideoPlaylist, playlistTimeline.segments]);

  useEffect(() => {
    return () => {
      if (bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
    };
  }, [bgObjectUrl]);

  useEffect(() => {
    if (!bgMediaEl || !(typeof HTMLVideoElement !== 'undefined' && bgMediaEl instanceof HTMLVideoElement)) {
      return;
    }
    // Never pause bgMediaEl while renderReelToWebm is actively recording frames from it!
    if (rendering) return;
    if (isPlayingPreview && !videoUrl) {
      bgMediaEl.play().catch(() => {});
    } else {
      bgMediaEl.pause();
    }
  }, [bgMediaEl, isPlayingPreview, videoUrl, rendering]);

  // Track elapsed render time cleanly for export feedback
  useEffect(() => {
    if (!rendering) {
      setRenderElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setRenderElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [rendering]);

  // Editor keyboard shortcuts: Space play/pause, I trim in, O trim out
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (rendering || videoUrl) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlayingPreview((p) => !p);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        const at = Math.max(0, Math.min(sourceDurationSec - 1, previewTimeRef.current));
        const clamped = clampTrimWindow(at, activeTrim.endSec, sourceDurationSec, 1);
        setTrimStartSec(clamped.startSec);
        setTrimEndSec(clamped.endSec);
        setDurationSec(clamped.durationSec);
        setScript((prev) => ({
          ...prev,
          durationSec: clamped.durationSec,
          scenes: rescaleScenesToDuration(prev.scenes, clamped.durationSec),
        }));
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        const at = Math.max(activeTrim.startSec + 1, Math.min(sourceDurationSec, previewTimeRef.current));
        const clamped = clampTrimWindow(activeTrim.startSec, at, sourceDurationSec, 1);
        setTrimStartSec(clamped.startSec);
        setTrimEndSec(clamped.endSec);
        setDurationSec(clamped.durationSec);
        setScript((prev) => ({
          ...prev,
          durationSec: clamped.durationSec,
          scenes: rescaleScenesToDuration(prev.scenes, clamped.durationSec),
        }));
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rendering, videoUrl, sourceDurationSec, activeTrim.startSec, activeTrim.endSec]);

  async function loadRemoteBackgroundRef(
    item: CampaignReferenceMaterial,
    options: { silent?: boolean; manual?: boolean } = {}
  ) {
    const { silent = false, manual = false } = options;
    if (manual) manualBgChosenRef.current = true;
    const isVideo = item.kind === 'video' && isDirectRenderableVideoUrl(item.url);
    const token = ++bgFetchTokenRef.current;
    setBgLoadingUrl(item.url);
    if (!silent) setBgError(null);

    try {
      const response = await fetch(buildReferenceProxyUrl(item.url));
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      if (bgFetchTokenRef.current !== token) return;

      const mime = blob.type.toLowerCase();
      const loadAsVideo = isVideo || mime.startsWith('video/');
      const objectUrl = URL.createObjectURL(blob);

      if (loadAsVideo) {
        const video = document.createElement('video');
        video.src = objectUrl;
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.onloadeddata = () => {
          if (bgFetchTokenRef.current !== token) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          setBgObjectUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return objectUrl;
          });
          bgSourceBlobRef.current = blob;
          setBgVideoDims(
            video.videoWidth > 0 && video.videoHeight > 0
              ? { width: video.videoWidth, height: video.videoHeight }
              : null
          );
          setExportFormat('original');
          setBgMediaEl(video);
          setBgMediaName(item.title || 'Campaign video');
          setBgMediaKind('video');
          setBgMediaUrl(item.url);
          setVisualPlan(null);
          setBgLoadingUrl(null);
          setBgError(null);
          video.play().catch(() => {});
          void applyVideoAudioProbe(video, blob, item.title || 'Campaign video', token, silent);
          if (!silent) {
            onNotify(
              isAr
                ? `تم استخدام فيديو الحملة كخلفية (${item.title}).`
                : `Using campaign video as background (${item.title}).`,
              'success'
            );
          }
        };
        video.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          if (bgFetchTokenRef.current !== token) return;
          setBgLoadingUrl(null);
          if (!silent) {
            setBgError(
              isAr
                ? 'تعذر تحميل فيديو المرجع في المتصفح.'
                : 'Could not decode this campaign video in the browser.'
            );
          }
        };
      } else {
        const img = new Image();
        img.onload = () => {
          if (bgFetchTokenRef.current !== token) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          setBgObjectUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return objectUrl;
          });
          bgSourceBlobRef.current = null;
          setBgVideoDims(null);
          setExportFormat('vertical_9_16');
          setBgMediaEl(img);
          setBgMediaName(item.title || 'Campaign image');
          setBgMediaKind('image');
          setBgMediaUrl(item.url);
          resetVideoAudioState();
          setVisualPlan(null);
          setBgLoadingUrl(null);
          setBgError(null);
          if (!silent) {
            onNotify(
              isAr
                ? `تم استخدام صورة الحملة كخلفية (${item.title}).`
                : `Using campaign image as background (${item.title}).`,
              'success'
            );
          }
        };
        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          if (bgFetchTokenRef.current !== token) return;
          setBgLoadingUrl(null);
          if (!silent) {
            setBgError(
              isAr
                ? 'تعذر تحميل صورة المرجع كخلفية.'
                : 'Could not load this campaign image as a background.'
            );
          }
        };
        img.src = objectUrl;
      }
    } catch {
      if (bgFetchTokenRef.current !== token) return;
      setBgLoadingUrl(null);
      if (!silent) {
        setBgError(
          isAr
            ? 'تعذر جلب ملف المرجع (قد يكون الرابط محمياً أو غير متاح).'
            : 'Could not fetch this campaign asset (host may block hotlinking).'
        );
      }
    }
  }

  const [downloadingRefUrl, setDownloadingRefUrl] = useState<string | null>(null);

  async function handleDownloadRefAsset(item: CampaignReferenceMaterial) {
    setDownloadingRefUrl(item.url);
    try {
      const response = await fetch(buildReferenceDownloadUrl(item.url, item.title));
      if (!response.ok) {
        let msg = isAr
          ? 'تعذر التحميل المباشر. افتح الرابط لتحميله.'
          : 'Could not download directly. Open the link to save it.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) msg = payload.error;
        } catch {
          // ignore
        }
        onNotify(`${item.title}: ${msg}`, 'error');
        return;
      }
      const blob = await response.blob();
      const contentType = response.headers.get('content-type') ?? blob.type ?? '';
      const filename = sanitizeDownloadFilename(item.title, contentType, item.url);
      downloadBlob(filename, blob);
      onNotify(
        isAr ? `تم تحميل ${filename} للتحرير.` : `Downloaded ${filename} for editing.`,
        'success'
      );
    } catch {
      onNotify(
        isAr ? 'تعذر تحميل ملف المصدر.' : 'Could not download source footage file.',
        'error'
      );
    } finally {
      setDownloadingRefUrl(null);
    }
  }

  // Automatically apply the best fetched campaign media (required source footage video first, then direct video, else raster image)
  useEffect(() => {
    if (manualBgChosenRef.current) return;
    const requiredDirectVideo = sourceRefs.requiredFootage.find(
      (item) => item.kind === 'video' && isDirectRenderableVideoUrl(item.url)
    );
    const requiredDirectImage = sourceRefs.requiredFootage.find(
      (item) => item.kind === 'image' && sourceRefs.directImages.some((i) => i.url === item.url)
    );
    const preferred =
      requiredDirectVideo ??
      requiredDirectImage ??
      sourceRefs.directVideos[0] ??
      sourceRefs.directImages[0] ??
      null;
    if (!preferred) return;
    if (bgMediaUrl === preferred.url) return;
    void loadRemoteBackgroundRef(preferred, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSource?.id, sourceRefs.requiredFootage, sourceRefs.directVideos, sourceRefs.directImages]);

  // Preload up to 6 campaign photos via our CORS-safe proxy so Reels cycle through real photos per scene
  useEffect(() => {
    const imgs = sourceRefs.directImages.slice(0, 6);
    if (imgs.length < 2) {
      campaignPhotoUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      campaignPhotoUrlsRef.current = [];
      setCampaignImageEls([]);
      return;
    }

    let cancelled = false;
    let committed = false;
    const loadedUrls: string[] = [];

    void (async () => {
      const results = await Promise.all(
        imgs.map(async (item) => {
          try {
            const response = await fetch(buildReferenceProxyUrl(item.url));
            if (!response.ok) return null;
            const blob = await response.blob();
            if (cancelled) return null;
            const objectUrl = URL.createObjectURL(blob);
            loadedUrls.push(objectUrl);
            const img = await new Promise<HTMLImageElement | null>((resolve) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => resolve(null);
              el.src = objectUrl;
            });
            return img;
          } catch {
            return null;
          }
        })
      );

      if (cancelled) {
        loadedUrls.forEach((u) => URL.revokeObjectURL(u));
        return;
      }
      campaignPhotoUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      campaignPhotoUrlsRef.current = loadedUrls;
      committed = true;
      setCampaignImageEls(results.filter((el): el is HTMLImageElement => Boolean(el)));
    })();

    return () => {
      cancelled = true;
      if (!committed) {
        loadedUrls.forEach((u) => URL.revokeObjectURL(u));
      }
    };
  }, [activeSource?.id, sourceRefs.directImages]);

  useEffect(() => {
    return () => {
      campaignPhotoUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      campaignPhotoUrlsRef.current = [];
    };
  }, []);

  function resetVideoAudioState() {
    videoHasAudioRef.current = false;
    setVideoHasAudio(false);
    setCheckingVideoAudio(false);
    setForceStoryboardOnVideoAudio(false);
    if (audioSourceKindRef.current === 'video') {
      stopPreviewAudio();
      audioSourceKindRef.current = null;
      setAudioSourceKind(null);
      setAudioBuffer(null);
      setAudioFileName(null);
      setAudioStartSec(0);
      setLastSyncedAt(null);
    }
  }

  async function applyVideoAudioProbe(
    video: HTMLVideoElement,
    sourceBlob: Blob,
    label: string,
    token: number,
    silent = false
  ) {
    setCheckingVideoAudio(true);
    try {
      const result = await probeVideoAudioTrack(video, sourceBlob);
      if (bgFetchTokenRef.current !== token) return;

      if (result.hasAudio) {
        videoHasAudioRef.current = true;
        setVideoHasAudio(true);
        setForceStoryboardOnVideoAudio(false);
        setUsedMediaFirstScript(false);
        setUsedOfflineDraft(false);
        setVisualPlan(null);
        setBgDim(0);

        if (result.audioBuffer && audioSourceKindRef.current !== 'uploaded') {
          stopPreviewAudio();
          audioSourceKindRef.current = 'video';
          setAudioSourceKind('video');
          setAudioBuffer(result.audioBuffer);
          setAudioFileName(label);
          setAudioStartSec(0);
          setLastSyncedAt(null);
          setAudioError(null);
          previewTimeRef.current = 0;
        }

        if (!silent || result.audioBuffer) {
          onNotify(
            isAr
              ? 'تم اكتشاف صوت في الفيديو — تم تخطي مشاهد الستوري بورد والاحتفاظ بالصوت الأصلي.'
              : 'Video already has audio — Storyboard scenes skipped and original audio kept.',
            'info'
          );
        }
      } else {
        resetVideoAudioState();
      }
    } finally {
      if (bgFetchTokenRef.current === token) {
        setCheckingVideoAudio(false);
      }
    }
  }

  function clearVideoPlaylist(silent = true) {
    playlistElsRef.current.forEach(({ element }) => {
      try {
        element.pause();
      } catch {
        // ignore
      }
    });
    playlistElsRef.current.clear();
    playlistUrlsRef.current.forEach((url) => {
      URL.revokeObjectURL(url);
    });
    playlistUrlsRef.current.clear();
    setVideoPlaylist([]);
    setActivePlaylistItemId(null);
    if (!silent) {
      onNotify(
        isAr ? 'تم مسح قائمة الفيديوهات.' : 'Cleared video sequence.',
        'info'
      );
    }
  }

  useEffect(() => {
    const elsMap = playlistElsRef.current;
    const urlsSet = playlistUrlsRef.current;
    return () => {
      elsMap.forEach(({ element }) => {
        try {
          element.pause();
        } catch {
          // ignore
        }
      });
      elsMap.clear();
      urlsSet.forEach((url) => URL.revokeObjectURL(url));
      urlsSet.clear();
    };
  }, []);

  async function decodeVideoFileForPlaylist(
    blob: Blob,
    label: string,
    sourceId: string,
    origin: 'upload' | 'reference',
    url?: string
  ): Promise<{ item: VideoPlaylistItem; element: HTMLVideoElement; audioBuffer: AudioBuffer | null }> {
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.src = objectUrl;
    video.muted = true;
    video.loop = false;
    video.playsInline = true;
    video.preload = 'metadata';

    await new Promise<void>((resolve, reject) => {
      const done = () => {
        video.onloadedmetadata = null;
        video.onerror = null;
        resolve();
      };
      video.onloadedmetadata = done;
      video.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`Could not decode video "${label}".`));
      };
      window.setTimeout(done, 4000);
    });

    const probe = await probeVideoAudioTrack(video, blob).catch(() => ({
      hasAudio: false,
      audioBuffer: null,
    }));

    const item: VideoPlaylistItem = {
      id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sourceId,
      label,
      origin,
      url,
      objectUrl,
      durationSec: Number.isFinite(video.duration) && video.duration > 0.2 ? Math.min(180, Math.round(video.duration * 10) / 10) : 8,
      width: video.videoWidth || 1280,
      height: video.videoHeight || 720,
      hasAudio: Boolean(probe.hasAudio),
      blob,
    };
    return { item, element: video, audioBuffer: probe.audioBuffer ?? null };
  }

  function applyPlaylistTimelineDuration(nextItems: VideoPlaylistItem[]) {
    if (nextItems.length === 0) return;
    const { totalDurationSec } = computePlaylistTimeline(nextItems, 8);
    const clampedTotal = Math.min(180, Math.max(1, totalDurationSec));
    setTrimStartSec(0);
    setTrimEndSec(clampedTotal);
    setDurationSec(clampedTotal);
    setScript((prev) => ({
      ...prev,
      durationSec: clampedTotal,
      scenes: rescaleScenesToDuration(prev.scenes, clampedTotal),
    }));
    const first = nextItems[0];
    if (first && first.width > 0 && first.height > 0) {
      setBgVideoDims({ width: first.width, height: first.height });
      setExportFormat('original');
    }
    if (nextItems.some((it) => it.hasAudio)) {
      videoHasAudioRef.current = true;
      setVideoHasAudio(true);
      setBgDim(0);
    }
    setBgMediaKind('video');
    setBgMediaName(
      nextItems.length > 1
        ? `${nextItems.length} videos (${first.label}...)`
        : first.label
    );
    const firstEl = playlistElsRef.current.get(first.id)?.element;
    if (firstEl) {
      setBgMediaEl(firstEl);
    }
    setVisualPlan(null);
    setActivePlaylistItemId(first.id);
    previewTimeRef.current = 0;
  }

  async function handleAddRemoteVideoToPlaylist(item: CampaignReferenceMaterial) {
    const check = canAddVideoToPlaylist(videoPlaylist, playlistSourceId);
    if (!check.ok) {
      setBgError(check.reason ?? 'All videos must come from the same source.');
      return;
    }
    if (videoPlaylist.some((p) => p.url && p.url === item.url)) {
      onNotify(isAr ? 'هذا الفيديو مضاف بالفعل.' : 'Video is already in your sequence.', 'info');
      return;
    }
    setBgLoadingUrl(item.url);
    setBgError(null);
    try {
      const resp = await fetch(buildReferenceProxyUrl(item.url));
      if (!resp.ok) {
        throw new Error(`Could not fetch "${item.title}" (HTTP ${resp.status}).`);
      }
      const blob = await resp.blob();
      const decoded = await decodeVideoFileForPlaylist(
        blob,
        item.title || 'Campaign video',
        playlistSourceId,
        'reference',
        item.url
      );
      playlistUrlsRef.current.add(decoded.item.objectUrl!);
      playlistElsRef.current.set(decoded.item.id, {
        element: decoded.element,
        audioBuffer: decoded.audioBuffer,
      });
      setVideoPlaylist((prev) => {
        const next = [...prev, decoded.item];
        applyPlaylistTimelineDuration(next);
        return next;
      });
      onNotify(
        isAr
          ? `تمت إضافة "${item.title}" إلى قائمة المقاطع.`
          : `Added "${item.title}" to video sequence.`,
        'success'
      );
    } catch (err) {
      setBgError(
        err instanceof Error ? err.message : 'Could not add video to sequence.'
      );
    } finally {
      setBgLoadingUrl(null);
    }
  }

  async function handleAddAllSourceVideosToPlaylist() {
    if (sourceRefs.directVideos.length === 0) return;
    setAddingPlaylistAll(true);
    setBgError(null);
    try {
      let addedCount = 0;
      const existingUrls = new Set(videoPlaylist.map((p) => p.url).filter(Boolean));
      const nextAdded: VideoPlaylistItem[] = [];

      for (const refItem of sourceRefs.directVideos) {
        if (existingUrls.has(refItem.url)) continue;
        const check = canAddVideoToPlaylist([...videoPlaylist, ...nextAdded], playlistSourceId);
        if (!check.ok) {
          setBgError(check.reason ?? 'All videos must come from the same source.');
          break;
        }
        try {
          const resp = await fetch(buildReferenceProxyUrl(refItem.url));
          if (!resp.ok) continue;
          const blob = await resp.blob();
          const decoded = await decodeVideoFileForPlaylist(
            blob,
            refItem.title || 'Campaign video',
            playlistSourceId,
            'reference',
            refItem.url
          );
          playlistUrlsRef.current.add(decoded.item.objectUrl!);
          playlistElsRef.current.set(decoded.item.id, {
            element: decoded.element,
            audioBuffer: decoded.audioBuffer,
          });
          nextAdded.push(decoded.item);
          addedCount += 1;
        } catch {
          // skip unreadable individual clip and continue
        }
      }

      if (nextAdded.length > 0) {
        setVideoPlaylist((prev) => {
          const combined = [...prev, ...nextAdded];
          applyPlaylistTimelineDuration(combined);
          return combined;
        });
        onNotify(
          isAr
            ? `تمت إضافة ${addedCount} مقاطع فيديو من نفس المصدر.`
            : `Added ${addedCount} video${addedCount === 1 ? '' : 's'} from this source.`,
          'success'
        );
      } else {
        setBgError(
          isAr
            ? 'تعذر تحميل مقاطع جديدة من هذا المصدر.'
            : 'No additional videos could be loaded from this source.'
        );
      }
    } finally {
      setAddingPlaylistAll(false);
    }
  }

  function handleRemovePlaylistItem(id: string) {
    const entry = playlistElsRef.current.get(id);
    if (entry) {
      entry.element.pause();
      playlistElsRef.current.delete(id);
    }
    setVideoPlaylist((prev) => {
      const removed = prev.find((p) => p.id === id);
      if (removed?.objectUrl && playlistUrlsRef.current.has(removed.objectUrl)) {
        URL.revokeObjectURL(removed.objectUrl);
        playlistUrlsRef.current.delete(removed.objectUrl);
      }
      const next = prev.filter((p) => p.id !== id);
      if (next.length > 0) {
        applyPlaylistTimelineDuration(next);
      } else {
        handleClearBgMedia();
      }
      return next;
    });
  }

  function handleMovePlaylistItem(index: number, direction: -1 | 1) {
    setVideoPlaylist((prev) => {
      const next = reorderPlaylistItem(prev, index, direction);
      applyPlaylistTimelineDuration(next);
      return next;
    });
  }

  function handleBgFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) return;
    e.target.value = '';
    manualBgChosenRef.current = true;
    setBgError(null);

    const videoFiles = fileList.filter((f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv)$/i.test(f.name));
    if (videoFiles.length > 1 || (videoFiles.length === 1 && videoPlaylist.length > 0)) {
      const check = canAddVideoToPlaylist(videoPlaylist, playlistSourceId);
      if (!check.ok) {
        setBgError(check.reason ?? 'All videos must come from the same source.');
        return;
      }
      void (async () => {
        setBgLoadingUrl('local-upload');
        try {
          const decodedItems: VideoPlaylistItem[] = [];
          for (const vf of videoFiles) {
            const decoded = await decodeVideoFileForPlaylist(
              vf,
              vf.name,
              playlistSourceId,
              'upload'
            );
            playlistUrlsRef.current.add(decoded.item.objectUrl!);
            playlistElsRef.current.set(decoded.item.id, {
              element: decoded.element,
              audioBuffer: decoded.audioBuffer,
            });
            decodedItems.push(decoded.item);
          }
          setVideoPlaylist((prev) => {
            const next = [...prev, ...decodedItems];
            applyPlaylistTimelineDuration(next);
            return next;
          });
          onNotify(
            isAr
              ? `تمت إضافة ${decodedItems.length} مقاطع فيديو إلى القائمة.`
              : `Added ${decodedItems.length} video${decodedItems.length === 1 ? '' : 's'} to sequence.`,
            'success'
          );
        } catch (err) {
          setBgError(err instanceof Error ? err.message : 'Could not decode selected videos.');
        } finally {
          setBgLoadingUrl(null);
        }
      })();
      return;
    }

    const file = fileList[0];
    if (!file) return;
    const token = ++bgFetchTokenRef.current;
    setBgLoadingUrl(null);
    setBgMediaUrl(null);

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
        if (bgFetchTokenRef.current !== token) return;
        bgSourceBlobRef.current = file;
        setBgVideoDims(
          video.videoWidth > 0 && video.videoHeight > 0
            ? { width: video.videoWidth, height: video.videoHeight }
            : null
        );
        setExportFormat('original');
        setBgMediaEl(video);
        setBgMediaName(file.name);
        setBgMediaKind('video');
        setVisualPlan(null);
        video.play().catch(() => {});
        onNotify(`Loaded speaker video background (${file.name}).`, 'success');
        void applyVideoAudioProbe(video, file, file.name, token, false);
      };
      video.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        setBgObjectUrl(null);
        setBgError('Could not load video file. Try MP4 or WebM.');
      };
    } else {
      const img = new Image();
      img.onload = () => {
        if (bgFetchTokenRef.current !== token) return;
        bgSourceBlobRef.current = null;
        setBgVideoDims(null);
        setExportFormat('vertical_9_16');
        setBgMediaEl(img);
        setBgMediaName(file.name);
        setBgMediaKind('image');
        resetVideoAudioState();
        setVisualPlan(null);
        onNotify(`Loaded speaker photo background (${file.name}).`, 'success');
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        setBgObjectUrl(null);
        setBgError('Could not load image file. Try JPG, PNG, or WebP.');
      };
      img.src = objectUrl;
    }
  }

  function handleClearBgMedia() {
    manualBgChosenRef.current = true;
    bgFetchTokenRef.current += 1;
    clearVideoPlaylist(true);
    setBgLoadingUrl(null);
    setBgMediaUrl(null);
    if (bgMediaEl && typeof HTMLVideoElement !== 'undefined' && bgMediaEl instanceof HTMLVideoElement) {
      bgMediaEl.pause();
    }
    if (bgObjectUrl) URL.revokeObjectURL(bgObjectUrl);
    bgSourceBlobRef.current = null;
    setBgVideoDims(null);
    setExportFormat('original');
    setTrimStartSec(0);
    setTrimEndSec(null);
    setBgObjectUrl(null);
    setBgMediaEl(null);
    setBgMediaName(null);
    setBgMediaKind(null);
    resetVideoAudioState();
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
    if (silent && videoHasAudioRef.current) {
      return null;
    }
    setSynthesizingAudio(true);
    setAudioError(null);
    try {
      const generated = await synthesizeStudioAudioBed(targetScript, targetTopic);
      if (silent && videoHasAudioRef.current) {
        return null;
      }
      audioSourceKindRef.current = 'auto';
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
        audioSourceKindRef.current = 'uploaded';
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

  async function handleTranscribeAndSyncAudio() {
    if (!audioBuffer) return;
    setTranscribingAudio(true);
    setAudioError(null);
    try {
      const segDuration = Math.min(Math.max(1, durationSec), 90);
      const wavBlob = encodeTrimmedMonoWav16k(
        audioBuffer.getChannelData(0),
        audioBuffer.sampleRate,
        audioStartSec,
        segDuration
      );
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read audio segment.'));
        reader.readAsDataURL(wavBlob);
      });

      const res = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataBase64: dataUrl,
          mimeType: 'audio/wav',
          filename: audioFileName || `clip-${topic}.wav`,
          language: language === 'ar' ? 'ar' : language === 'en' ? 'en' : 'auto',
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        transcript?: string;
        error?: string;
      };
      if (!res.ok || !payload.transcript) {
        throw new Error(payload.error || `Transcription failed (HTTP ${res.status}).`);
      }

      const { cleanedTranscript, updatedScenes } = syncTranscriptToScenes(
        payload.transcript,
        script.scenes,
        durationSec
      );
      setScript((prev) => ({
        ...prev,
        scenes: updatedScenes,
      }));
      setPrompt(cleanedTranscript);
      setLastSyncedAt(
        isAr
          ? `تم تفريغ الصوت (${updatedScenes.length} مشاهد)`
          : `Transcribed & synced (${updatedScenes.length} scenes)`
      );
      onNotify(
        isAr
          ? 'تم تفريغ الصوت ومزامنة الترجمات تلقائياً.'
          : 'Transcribed real audio and synced captions to scenes.',
        'success'
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر تفريغ الصوت.'
            : 'Audio transcription failed.';
      setAudioError(msg);
      onNotify(msg, 'error');
    } finally {
      setTranscribingAudio(false);
    }
  }

  function handleClearAudio() {
    stopPreviewAudio();
    audioSourceKindRef.current = null;
    setAudioBuffer(null);
    setAudioSourceKind(null);
    setAudioFileName(null);
    setAudioStartSec(0);
    setLastSyncedAt(null);
    setAudioError(null);
  }

  function applySourceSelection(nextSrc: SourceItem, nextTab: SourceCategory) {
    setWorkflowTab(nextTab);
    setSelectedSourceId(nextSrc.id);
    setCampaignKindOverride(null);
    if (videoPlaylist.length > 0 && videoPlaylist[0].sourceId !== nextSrc.id) {
      clearVideoPlaylist(true);
      onNotify(
        isAr
          ? 'تم مسح قائمة المقاطع السابقة للحفاظ على نفس المصدر.'
          : 'Cleared previous videos so all clips stay from the same source.',
        'info'
      );
    }
    manualBgChosenRef.current = false;
    setBgMediaUrl(null);
    setPreferAiWithMedia(false);
    setVisualPlan(null);
    const linked = resolveTopicFocusForSource(nextSrc, campaignTopics, winningTheme);
    setTopicFocus(linked.choice as TopicFocusChoice);
    setTopicFocusAutoLinked(linked.isAutoLinked);
    setTopic(linked.coreTopic);
    const nextWf = nextTab === 'debate' ? 'debate' : resolveStudioWorkflow(nextSrc);
    setStyle(nextWf === 'debate' ? pickBestStyleForTopic(linked.coreTopic) : 'minimal');
    const nextBrief = buildSeparatedWorkflowBrief({
      workflow: nextWf,
      source: nextSrc,
      customTopic: linked.customTopic,
      language,
      debateFallbackBrief:
        nextWf === 'debate'
          ? buildAutoBriefForTopic(linked.coreTopic, nextSrc.title, language)
          : undefined,
    });
    setPrompt(nextBrief);
  }

  function handleSourceChange(nextId: string) {
    const nextSrc = sources.find((s) => s.id === nextId) ?? null;
    if (!nextSrc) return;
    applySourceSelection(nextSrc, classifySourceCategory(nextSrc));
  }

  function handleWorkflowTabChange(nextTab: SourceCategory) {
    if (nextTab === workflowTab) return;
    setWorkflowTab(nextTab);
    setCampaignKindOverride(null);
    setAutoStatusNote(null);
    const pool = nextTab === 'campaign' ? campaignSources : debateSources;
    if (pool.length > 0) {
      applySourceSelection(pool[0], nextTab);
    } else {
      setSelectedSourceId('');
      setTopicFocus('auto');
      setTopicFocusAutoLinked(false);
      const nextWf = nextTab === 'debate' ? 'debate' : 'campaign_clipping';
      setPrompt(
        buildSeparatedWorkflowBrief({
          workflow: nextWf,
          source: null,
          customTopic: null,
          language,
          debateFallbackBrief:
            nextTab === 'debate'
              ? buildAutoBriefForTopic(winningTheme === 'any' ? 'cosmos' : winningTheme, '', language)
              : undefined,
        })
      );
    }
  }

  function handleCampaignKindChange(nextKind: CampaignKind) {
    setCampaignKindOverride(nextKind);
    const nextWf = nextKind === 'ugc' ? 'campaign_ugc' : 'campaign_clipping';
    setPrompt(
      buildSeparatedWorkflowBrief({
        workflow: nextWf,
        source: activeSource,
        customTopic: activeCustomTopic,
        language,
      })
    );
    onNotify(
      nextKind === 'ugc'
        ? isAr
          ? 'تم التبديل إلى وضع حملة UGC (ملخص إبداعي).'
          : 'Switched to UGC Campaign brief.'
        : isAr
          ? 'تم التبديل إلى وضع حملة القصّ (Clipping).'
          : 'Switched to Clipping Campaign brief.',
      'info'
    );
  }

  function handleTopicFocusChange(nextChoice: TopicFocusChoice) {
    setTopicFocus(nextChoice);
    setTopicFocusAutoLinked(false);
    const resolved = resolveEffectiveTopic(nextChoice, winningTheme, prompt);
    setTopic(resolved);
    setStyle(
      activeWorkflow === 'debate'
        ? nextChoice.startsWith('custom:')
          ? 'debate_split'
          : pickBestStyleForTopic(resolved)
        : pickBestStyleForTopic(resolved)
    );
  }

  function handleAutoDraftBrief() {
    const resolved = resolveEffectiveTopic(topicFocus, winningTheme, prompt);
    setTopic(resolved);
    const nextBrief = buildSeparatedWorkflowBrief({
      workflow: activeWorkflow,
      source: activeSource,
      customTopic: activeCustomTopic,
      language,
      debateFallbackBrief:
        activeWorkflow === 'debate'
          ? buildAutoBriefForTopic(resolved, defaultSourceTitle, language)
          : undefined,
    });
    setPrompt(nextBrief);
    setStyle(
      activeWorkflow === 'debate'
        ? activeCustomTopic
          ? 'debate_split'
          : pickBestStyleForTopic(resolved)
        : pickBestStyleForTopic(resolved)
    );
    const label = activeCustomTopic
      ? isAr
        ? activeCustomTopic.labelAr
        : activeCustomTopic.label
      : isAr
        ? TOPIC_META[resolved].labelAr
        : TOPIC_META[resolved].label;
    onNotify(
      activeWorkflow === 'debate'
        ? isAr
          ? `تم ملء ملخص النقاش تلقائياً لموضوع ${label}.`
          : `Auto-drafted balanced debate brief for ${label}.`
        : activeWorkflow === 'campaign_ugc'
          ? isAr
            ? `تم ملء الملخص الإبداعي لحملة UGC (${label}).`
            : `Auto-drafted UGC creative brief (${label}).`
          : isAr
            ? `تم ملء ملخص حملة القصّ (${label}).`
            : `Auto-drafted Clipping campaign brief (${label}).`,
      'success'
    );
  }

  async function generateScriptInternal(
    targetPrompt: string,
    targetTopic: TopicId,
    targetStyle: ReelVisualStyle
  ): Promise<{ nextScript: ReelVideoScript; offline: boolean; mediaFirst?: boolean }> {
    setGeneratingScript(true);
    setScriptError(null);
    setUsedOfflineDraft(false);
    setUsedMediaFirstScript(false);

    if (hasCampaignMedia && !preferAiWithMedia) {
      try {
        const localScript = generateOfflineReelScript({
          prompt: targetPrompt.trim(),
          hook: '',
          topic: targetTopic,
          durationSec,
          language,
          style: targetStyle,
        });
        setScript(localScript);
        setVisualPlan(null);
        setUsedMediaFirstScript(true);
        previewTimeRef.current = 0;
        setIsPlayingPreview(true);
        return { nextScript: localScript, offline: true, mediaFirst: true };
      } finally {
        setGeneratingScript(false);
      }
    }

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
    if (skipStoryboardScenes) {
      onNotify(
        isAr
          ? 'هذا الفيديو يحتوي على صوت بالفعل — تم تخطي مشاهد الستوري بورد.'
          : 'This video already has audio — Storyboard scenes are skipped.',
        'info'
      );
      return;
    }
    const cleanPrompt =
      prompt.trim() || buildAutoBriefForTopic(topic, defaultSourceTitle, language);
    if (!prompt.trim()) {
      setPrompt(cleanPrompt);
    }
    try {
      const { offline, mediaFirst } = await generateScriptInternal(cleanPrompt, topic, style);
      onNotify(
        mediaFirst
          ? isAr
            ? 'تم إعداد سيناريو محلي باستخدام وسائط الحملة (بدون ذكاء اصطناعي).'
            : 'Using local script with your campaign media (no AI used).'
          : offline
            ? isAr
              ? 'تم استخدام مسودة محلية (تم بلوغ حد الحصة اليومية).'
              : 'AI quota reached — loaded local offline storyboard draft.'
            : isAr
              ? 'تم توليد سيناريو محايد من 4 مشاهد.'
              : 'Generated neutral 4-scene Reel script.',
        offline && !mediaFirst ? 'info' : 'success'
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
      const matchedStyle =
        activeWorkflow === 'debate' && activeCustomTopic
          ? 'debate_split'
          : pickBestStyleForTopic(resolvedTopic);
      setTopic(resolvedTopic);
      setStyle(matchedStyle);

      // 2. Auto-fill workflow-specific brief (never mixes debate & campaign briefs)
      const nextBrief = buildSeparatedWorkflowBrief({
        workflow: activeWorkflow,
        source: activeSource,
        customTopic: activeCustomTopic,
        language,
        debateFallbackBrief:
          activeWorkflow === 'debate'
            ? buildAutoBriefForTopic(resolvedTopic, defaultSourceTitle, language)
            : undefined,
      });
      setPrompt(nextBrief);

      // When the loaded video already has its own audio, skip Storyboard scenes and preserve its audio
      if (skipStoryboardScenes) {
        setVisualPlan(null);
        const summary = isAr
          ? 'الفيديو يحتوي على صوت بالفعل — تم تخطي مشاهد الستوري بورد والاحتفاظ بالصوت الأصلي.'
          : 'Original video audio kept — Storyboard scenes skipped.';
        setAutoStatusNote(summary);
        onNotify(summary, 'success');
        return;
      }

      // 3. Auto-generate 4 balanced storyboard scenes (local when campaign media exists)
      const { nextScript, offline, mediaFirst } = await generateScriptInternal(
        nextBrief,
        resolvedTopic,
        matchedStyle
      );

      // 4. Auto-generate synced studio audio bed (or re-sync existing uploaded podcast audio)
      if ((audioSourceKind === 'uploaded' || audioSourceKind === 'video') && audioBuffer) {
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

      // 5. Use real campaign/uploaded media instead of generating AI backgrounds when available
      let summary: string;
      if (mediaFirst || ((hasCampaignMedia || Boolean(bgMediaEl)) && !preferAiWithMedia)) {
        setVisualPlan(null);
        summary = isAr
          ? `تم البناء من وسائطك الحقيقية (بدون ذكاء اصطناعي): ${activeTopicLabel} + 4 مشاهد + صوت متزامن.`
          : `Automated from your real media (no AI used): ${activeTopicLabel} + 4 scenes + synced audio.`;
      } else {
        const bgPlan = await handleGenerateVisualPlan(nextBrief, nextScript.scenes, true);
        summary = isAr
          ? `تمت الأتمتة: ${activeTopicLabel} + ملخص + 4 مشاهد + خلفية (${bgPlan.title}) + صوت متزامن${offline ? ' (مسودة محلية)' : ''}.`
          : `Automated: ${activeTopicLabel} + brief + 4 scenes + 9:16 BG (${bgPlan.title}) + synced audio${offline ? ' (offline draft)' : ''}.`;
      }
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
    if (!skipStoryboardScenes && !neutrality.ok) {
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
      const effectiveMode: ExportAspectMode =
        bgMediaKind === 'video' ? exportFormat : 'vertical_9_16';
      const origBlob = bgSourceBlobRef.current;
      const canPassThroughOriginal =
        bgMediaKind === 'video' &&
        skipStoryboardScenes &&
        effectiveMode === 'original' &&
        bgDim === 0 &&
        audioSourceKind !== 'uploaded' &&
        !isVideoTrimmed &&
        !hasMultiVideoPlaylist &&
        Boolean(origBlob);

      if (canPassThroughOriginal && origBlob) {
        const ext = inferVideoFileExtension(origBlob.type || bgMediaName);
        const nextUrl = URL.createObjectURL(origBlob);
        setRenderedBlob(origBlob);
        setRenderedExt(ext);
        setVideoUrl(nextUrl);
        setRenderProgress(1);
        onNotify(
          isAr
            ? `تم الاحتفاظ بالفيديو بصيغته الأصلية (${ext}) مع الصوت!`
            : `Kept original video format (${ext}) with original audio!`,
          'success'
        );
        return;
      }

      const { width, height } = resolveVideoExportDimensions({
        mode: effectiveMode,
        quality,
        sourceWidth: bgVideoDims?.width,
        sourceHeight: bgVideoDims?.height,
      });

      // Primary path for real video(s): compose directly on the server with ffmpeg from the
      // original source Blob(s) so exports are guaranteed 30fps CFR with ZERO browser lag or freezes.
      const MAX_SERVER_PART_BYTES = 28 * 1024 * 1024;
      const sourceClipsForServer = hasMultiVideoPlaylist
        ? videoPlaylist.map((item) => ({
            blob: item.blob ?? null,
            durationSec: item.durationSec,
            hasAudio: item.hasAudio,
          }))
        : bgMediaKind === 'video' && origBlob
          ? [
              {
                blob: origBlob,
                durationSec: sourceDurationSec,
                hasAudio: videoHasAudioRef.current,
              },
            ]
          : [];
      const canUseServerCompose =
        exportContainer === 'mp4' &&
        audioSourceKind !== 'uploaded' &&
        sourceClipsForServer.length >= 1 &&
        sourceClipsForServer.length <= 6 &&
        sourceClipsForServer.every(
          (c) => Boolean(c.blob) && (c.blob?.size ?? 0) >= 1024 && (c.blob?.size ?? 0) <= MAX_SERVER_PART_BYTES
        );

      let serverComposeWarning: string | null = null;
      if (canUseServerCompose && !controller.signal.aborted) {
        try {
          const slices = buildComposeClipPlan(
            sourceClipsForServer.map((c) => ({ durationSec: c.durationSec, hasAudio: c.hasAudio })),
            activeTrim.startSec,
            activeTrim.endSec
          );
          if (slices.length > 0) {
            setRenderProgress(0.08);
            const overlayBlob = await renderBrandOverlayPng({
              width,
              height,
              topicTag: activeTopicTag,
              backgroundDim: bgDim,
              skipStoryboardScenes,
            });
            const assSubtitles = !skipStoryboardScenes
              ? buildAssSubtitles({
                  scenes: script.scenes,
                  width,
                  height,
                  captionStyle,
                  hook: script.hook,
                })
              : null;

            const startRes = await fetch('/api/video/compose-start', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                width,
                height,
                mediaFit: effectiveMode === 'original' ? 'contain' : 'cover',
                totalClips: sourceClipsForServer.length,
                slices: slices.map((s) => ({
                  clipIndex: s.clipIndex,
                  trimStartSec: s.trimStartSec,
                  trimDurationSec: s.trimDurationSec,
                })),
                hasOverlayPng: Boolean(overlayBlob),
                assSubtitles,
              }),
              signal: controller.signal,
            });
            if (!startRes.ok) {
              const errData = (await startRes.json().catch(() => ({}))) as { error?: string };
              throw new Error(errData.error || `HTTP ${startRes.status}`);
            }
            const { jobId } = (await startRes.json()) as { jobId: string };

            const uniqueIndices = Array.from(new Set(slices.map((s) => s.clipIndex)));
            for (let i = 0; i < uniqueIndices.length; i += 1) {
              const idx = uniqueIndices[i];
              const clipBlob = sourceClipsForServer[idx].blob!;
              const clipMime = (clipBlob.type || 'video/mp4').split(';')[0].trim() || 'video/mp4';
              const upRes = await fetch(`/api/video/compose-upload/${jobId}/${idx}`, {
                method: 'POST',
                headers: { 'Content-Type': clipMime },
                body: clipBlob,
                signal: controller.signal,
              });
              if (!upRes.ok) {
                const errData = (await upRes.json().catch(() => ({}))) as { error?: string };
                throw new Error(errData.error || `Clip upload HTTP ${upRes.status}`);
              }
              setRenderProgress(0.12 + 0.48 * ((i + 1) / uniqueIndices.length));
            }

            if (overlayBlob) {
              const ovRes = await fetch(`/api/video/compose-upload/${jobId}/overlay`, {
                method: 'POST',
                headers: { 'Content-Type': 'image/png' },
                body: overlayBlob,
                signal: controller.signal,
              });
              if (!ovRes.ok) {
                const errData = (await ovRes.json().catch(() => ({}))) as { error?: string };
                throw new Error(errData.error || `Overlay upload HTTP ${ovRes.status}`);
              }
            }

            setRenderProgress(0.76);
            setNormalizingReels(true);
            const finishRes = await fetch(`/api/video/compose-finish/${jobId}`, {
              method: 'POST',
              signal: controller.signal,
            });
            if (!finishRes.ok) {
              const errData = (await finishRes.json().catch(() => ({}))) as { error?: string };
              throw new Error(errData.error || `Compose HTTP ${finishRes.status}`);
            }

            const composedBlob = await finishRes.blob();
            if (composedBlob.size <= 1024) {
              throw new Error('Composed MP4 was empty.');
            }
            const hdrDur = Number(finishRes.headers.get('X-Video-Duration-Sec') || NaN);
            const verifiedDur = Number.isFinite(hdrDur) && hdrDur > 0 ? hdrDur : null;
            const nextUrl = URL.createObjectURL(composedBlob);
            setRenderedBlob(composedBlob);
            setRenderedExt('.mp4');
            setRenderedDurationSec(verifiedDur);
            setVideoUrl(nextUrl);
            setRenderProgress(1);
            const durNote = verifiedDur ? ` · ${verifiedDur.toFixed(1)}s` : '';
            onNotify(
              isAr
                ? `تم تصدير فيديو MP4 سلس (30fps · ${width}×${height}${durNote}) بدون تقطيع!`
                : `Exported smooth 30fps MP4 (${width}×${height}${durNote}) directly from source!`,
              'success'
            );
            return;
          }
        } catch (composeErr) {
          setNormalizingReels(false);
          if (controller.signal.aborted) {
            throw composeErr;
          }
          serverComposeWarning =
            composeErr instanceof Error
              ? `Direct ffmpeg export skipped (${composeErr.message}); used browser export.`
              : 'Direct ffmpeg export unavailable; used browser export.';
        }
      }

      const renderPlaylistEntries = hasMultiVideoPlaylist
        ? playlistTimeline.segments
            .map((seg) => {
              const entry = playlistElsRef.current.get(seg.item.id);
              if (!entry) return null;
              return {
                element: entry.element,
                startSec: seg.startSec,
                endSec: seg.endSec,
                durationSec: seg.durationSec,
                audioBuffer: entry.audioBuffer,
              };
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x))
        : undefined;
      let resolvedExt: '.mp4' | '.webm' = exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm';
      const blob = await renderReelToWebm(script, {
        width,
        height,
        fps: 24,
        topicTag: activeTopicTag,
        signal: controller.signal,
        onProgress: setRenderProgress,
        audioBuffer: hasMultiVideoPlaylist && audioSourceKind !== 'uploaded' ? null : audioBuffer,
        audioStartSec,
        audioVolume,
        waveformPeaks,
        backgroundMedia: bgMediaEl,
        backgroundMediaList: hasMultiVideoPlaylist ? undefined : activeBgMediaList,
        videoPlaylist: renderPlaylistEntries,
        backgroundDim: bgDim,
        backgroundPlan: visualPlan,
        backgroundPlanDim: visualPlanDim,
        skipStoryboardScenes,
        mediaFit: effectiveMode === 'original' ? 'contain' : 'cover',
        captionStyle,
        preferMp4: exportContainer === 'mp4',
        trimStartSec: activeTrim.startSec,
        trimEndSec: activeTrim.endSec,
        onFormatResolved: (info) => {
          resolvedExt = info.extension;
        },
      });

      let finalBlob: Blob = blob;
      let finalExt: '.mp4' | '.webm' = resolvedExt;
      let verifiedDurationSec: number | null = null;
      let normalizeWarning: string | null = null;

      // Re-mux/encode MediaRecorder output into a non-fragmented fast-start H.264/AAC MP4
      // so Instagram Reels reads the full duration and plays at steady 30fps CFR.
      if (exportContainer === 'mp4' && finalBlob.size <= 45 * 1024 * 1024 && !controller.signal.aborted) {
        setNormalizingReels(true);
        try {
          const baseContentType = (
            finalBlob.type || (resolvedExt === '.mp4' ? 'video/mp4' : 'video/webm')
          )
            .split(';')[0]
            .trim() || 'video/mp4';
          const normRes = await fetch('/api/video/normalize-reels', {
            method: 'POST',
            headers: {
              'Content-Type': baseContentType,
            },
            body: finalBlob,
            signal: controller.signal,
          });
          if (normRes.ok) {
            const normBlob = await normRes.blob();
            if (normBlob.size > 1024) {
              finalBlob = normBlob;
              finalExt = '.mp4';
              const hdrDur = Number(normRes.headers.get('X-Video-Duration-Sec') || NaN);
              if (Number.isFinite(hdrDur) && hdrDur > 0) {
                verifiedDurationSec = hdrDur;
              }
            } else {
              normalizeWarning = isAr
                ? 'تم حفظ الملف الخام لأن مخرجات تحسين MP4 كانت فارغة.'
                : 'Saved browser export because Reels MP4 optimization returned an empty file.';
            }
          } else {
            const errPayload = (await normRes.json().catch(() => ({}))) as { error?: string };
            normalizeWarning =
              errPayload.error ||
              (isAr
                ? `تعذر تحسين MP4 تلقائياً (HTTP ${normRes.status}).`
                : `Reels MP4 optimization skipped (HTTP ${normRes.status}).`);
          }
        } catch (normErr) {
          if (!controller.signal.aborted) {
            normalizeWarning =
              normErr instanceof Error && normErr.message
                ? `Reels MP4 optimization skipped: ${normErr.message}`
                : isAr
                  ? 'تعذر الاتصال بخادم تحسين MP4.'
                  : 'Reels MP4 optimization unavailable; kept browser export.';
          }
        } finally {
          setNormalizingReels(false);
        }
      }

      const nextUrl = URL.createObjectURL(finalBlob);
      setRenderedBlob(finalBlob);
      setRenderedExt(finalExt);
      setRenderedDurationSec(verifiedDurationSec);
      setVideoUrl(nextUrl);
      const formatLabel = finalExt === '.mp4' ? 'MP4' : 'WebM';
      const durNote = verifiedDurationSec ? ` · ${verifiedDurationSec.toFixed(1)}s` : '';
      onNotify(
        isAr
          ? `تم تصدير الفيديو (${width}×${height} ${formatLabel}${durNote})${audioBuffer ? ' مع الصوت' : ''}!`
          : `Rendered ${width}×${height} ${effectiveMode === 'original' ? 'original-aspect ' : 'vertical '}${formatLabel}${durNote}${audioBuffer ? ' with synced audio' : ''}!`,
        'success'
      );
      if (normalizeWarning || serverComposeWarning) {
        onNotify(normalizeWarning ?? serverComposeWarning!, 'info');
      }
    } catch (err) {
      setRenderError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر تصدير الفيديو في هذا المتصفح.'
            : 'Unable to render video in this browser.'
      );
    } finally {
      setNormalizingReels(false);
      setRendering(false);
    }
  }

  function handleDownloadVideo() {
    if (!videoUrl) return;
    const slug = (initialClip?.id ?? `clipflow-${topic}`).replace(/[^a-zA-Z0-9_-]/g, '');
    const suffix = useOriginalFormat ? 'original' : '9x16';
    const filename = `${slug}-${suffix}${renderedExt}`;
    const a = document.createElement('a');
    a.href = videoUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify(isAr ? `تم تحميل ${filename}` : `Downloaded ${filename}`, 'success');
  }

  function buildStudioClipItem(asNewQueueItem = false): ClipItem {
    const duration = Math.max(1, Math.round(script.durationSec));
    const endFormatted = `00:00-${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`;
    const campaignTags =
      workflowTab === 'campaign'
        ? (activeSource?.campaignRules?.requiredHashtags ?? []).filter(Boolean)
        : ['#debate'];
    const mergedTags = Array.from(
      new Set([
        ...(initialClip?.hashtags ?? []),
        ...campaignTags,
        activeTopicTag,
      ].filter(Boolean))
    ).slice(0, 6);

    if (initialClip && !asNewQueueItem) {
      return {
        ...initialClip,
        hook: script.hook,
        durationSec: script.durationSec,
        storyboardScenes: script.scenes,
        customTopicId: activeCustomTopic?.id ?? initialClip.customTopicId,
        customTopicLabel: activeCustomTopic?.label ?? initialClip.customTopicLabel,
        customTopicTag: activeCustomTopic?.tag ?? initialClip.customTopicTag,
        hashtags: mergedTags,
      };
    }

    const srcId =
      activeSource?.id ??
      initialClip?.sourceId ??
      permittedSources[0]?.id ??
      (workflowTab === 'campaign' ? 'campaign-studio' : 'studio');
    const srcTitle =
      activeSource?.title ??
      (defaultSourceTitle || 'ClipFlow Studio');
    const defaultCaption =
      activeWorkflow === 'campaign_ugc'
        ? `${script.hook} ${isAr ? 'شاركني رأيك في التعليقات.' : 'Share your thoughts below.'}`
        : activeWorkflow === 'campaign_clipping'
          ? `${script.hook} ${srcTitle}`.trim()
          : `${script.hook} Do you agree? Comment below`;

    return {
      id: initialClip?.id ?? `clip-${Date.now()}`,
      sourceId: srcId,
      sourceTitle: srcTitle,
      topic,
      customTopicId: activeCustomTopic?.id ?? initialClip?.customTopicId,
      customTopicLabel: activeCustomTopic?.label ?? initialClip?.customTopicLabel,
      customTopicTag: activeCustomTopic?.tag ?? initialClip?.customTopicTag,
      timeRange: initialClip?.timeRange ?? endFormatted,
      startSec: initialClip?.startSec ?? 0,
      endSec: initialClip?.endSec ?? duration,
      durationSec: duration,
      hook: script.hook.trim() || srcTitle,
      caption: initialClip?.caption?.trim() || defaultCaption,
      transcriptSnippet:
        script.scenes.map((s) => s.caption).join(' ').trim() ||
        prompt.trim() ||
        script.hook,
      storyboardScenes: script.scenes,
      scheduleSlot: initialClip?.scheduleSlot ?? '18:00',
      status: initialClip?.status ?? 'review',
      views: initialClip?.views ?? 0,
      comments: initialClip?.comments ?? 0,
      likes: initialClip?.likes ?? 0,
      hashtags: mergedTags,
      createdAt: initialClip?.createdAt ?? new Date().toISOString(),
      campaignName:
        workflowTab === 'campaign'
          ? activeSource?.title ?? initialClip?.campaignName
          : initialClip?.campaignName,
      cpmUsd:
        workflowTab === 'campaign'
          ? activeSource?.campaignRules?.cpmUsd ?? initialClip?.cpmUsd
          : initialClip?.cpmUsd,
    };
  }

  function handleSaveClipToQueue() {
    if (!onSaveClipToQueue) return;
    const isEdit = Boolean(initialClip?.id);
    const clipItem = buildStudioClipItem(true);
    onSaveClipToQueue(clipItem, isEdit);
  }

  async function handleExportPostPack() {
    setExportingPack(true);
    try {
      const packClip = buildStudioClipItem(false);
      const zipName = await exportClipPostPackZip(packClip, renderedBlob);
      onNotify(
        renderedBlob
          ? `Downloaded ${zipName} (includes ${renderedExt} video + captions + checklist).`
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
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
              <div
                role="tablist"
                aria-label={isAr ? 'نوع سير العمل' : 'Studio workflow'}
                className="inline-flex items-center p-0.5 rounded-lg bg-neutral-200/70 dark:bg-neutral-800 shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={workflowTab === 'debate'}
                  onClick={() => handleWorkflowTabChange('debate')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    workflowTab === 'debate'
                      ? 'bg-white dark:bg-[#15171A] text-blue-700 dark:text-blue-300 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {isAr ? `نقاشات (${debateSources.length})` : `Debates (${debateSources.length})`}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workflowTab === 'campaign'}
                  onClick={() => handleWorkflowTabChange('campaign')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    workflowTab === 'campaign'
                      ? 'bg-white dark:bg-[#15171A] text-purple-700 dark:text-purple-300 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {isAr ? `حملات (${campaignSources.length})` : `Campaigns (${campaignSources.length})`}
                </button>
              </div>

              {workflowTab === 'campaign' && (
                <div
                  role="group"
                  aria-label={isAr ? 'نوع الحملة' : 'Campaign type'}
                  className="inline-flex items-center p-0.5 rounded-lg border border-purple-200/80 dark:border-purple-900/60 bg-purple-50/70 dark:bg-purple-950/30 shrink-0"
                >
                  <button
                    type="button"
                    aria-pressed={activeCampaignKind === 'clipping'}
                    onClick={() => handleCampaignKindChange('clipping')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide cursor-pointer ${
                      activeCampaignKind === 'clipping'
                        ? 'bg-purple-700 text-white'
                        : 'text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/40'
                    }`}
                  >
                    {isAr ? 'قصّ' : 'Clipping'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeCampaignKind === 'ugc'}
                    onClick={() => handleCampaignKindChange('ugc')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide cursor-pointer ${
                      activeCampaignKind === 'ugc'
                        ? 'bg-amber-600 text-white'
                        : 'text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                    }`}
                  >
                    UGC
                  </button>
                </div>
              )}

              {visibleSources.length > 0 ? (
                <select
                  aria-label={
                    workflowTab === 'debate'
                      ? isAr
                        ? 'مصدر النقاش'
                        : 'Debate source'
                      : isAr
                        ? 'مصدر الحملة'
                        : 'Campaign source'
                  }
                  value={activeSource?.id ?? ''}
                  onChange={(e) => handleSourceChange(e.target.value)}
                  className="min-w-0 flex-1 max-w-full bg-transparent text-xs font-medium text-neutral-800 dark:text-neutral-200 focus:outline-none truncate cursor-pointer"
                >
                  {visibleSources.map((s) => (
                    <option key={s.id} value={s.id} className="bg-white dark:bg-[#15171A]">
                      {workflowTab === 'campaign'
                        ? `[${classifyCampaignKind(s).toUpperCase()}] ${s.title}`
                        : s.title}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {workflowTab === 'debate'
                    ? isAr
                      ? 'لا توجد مصادر نقاش مرخّصة بعد — يمكنك الكتابة يدوياً.'
                      : 'No permitted debate sources yet — draft a brief manually.'
                    : isAr
                      ? 'لا توجد حملات مرخّصة بعد — أضف حملة من صفحة المصادر.'
                      : 'No permitted campaigns yet — import one in Sources.'}
                </span>
              )}
            </div>
            {workflowTab === 'campaign' && (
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
            )}
          </div>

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
                        ? activeWorkflow === 'campaign_ugc'
                          ? isAr
                            ? 'عن ماذا تدور حملة UGC؟'
                            : 'What this UGC campaign is about'
                          : isAr
                            ? 'عن ماذا تدور حملة القصّ؟'
                            : 'What this clipping campaign is about'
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
            <div className={`rounded-xl border p-3.5 space-y-2.5 ${
              hasCampaignMedia && !preferAiWithMedia
                ? 'border-emerald-500/35 bg-emerald-50/60 dark:bg-emerald-950/20'
                : 'border-[#E8590C]/35 bg-[#E8590C]/[0.05] dark:bg-[#E8590C]/[0.09]'
            }`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-1.5">
                    {hasCampaignMedia && !preferAiWithMedia ? (
                      <Video className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                    )}
                    {skipStoryboardScenes
                      ? isAr
                        ? 'فيديو بصوت أصلي (بدون مشاهد الستوري بورد)'
                        : 'Original Video with Audio (No Storyboard Scenes)'
                      : hasCampaignMedia && !preferAiWithMedia
                        ? isAr
                          ? 'بناء الفيديو من وسائط الحملة (بدون AI)'
                          : 'Build Video from Campaign Media (No AI)'
                        : isAr
                          ? 'أتمتة الاستوديو بالكامل (4 خطوات)'
                          : 'Automate All 4 Steps'}
                  </div>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5">
                    {skipStoryboardScenes
                      ? isAr
                        ? 'الفيديو المختار يحتوي على صوت بالفعل، لذلك تم تعطيل مشاهد الستوري بورد والاحتفاظ بالصوت الأصلي.'
                        : 'The loaded video already contains audio, so Storyboard scenes are skipped and the original audio is kept.'
                      : hasCampaignMedia && !preferAiWithMedia
                        ? isAr
                          ? 'يستخدم فيديوهات أو صور الحملة مع مشاهد محلية متزامنة دون استدعاء الذكاء الاصطناعي.'
                          : 'Uses your fetched campaign videos/photos with local scenes and synced studio audio — no AI used.'
                        : activeWorkflow === 'campaign_ugc'
                          ? isAr
                            ? 'يملأ الملخص الإبداعي لـ UGC، ينشئ 4 مشاهد للمبدع، ويصنع صوت وموجة متزامنة بنقرة واحدة.'
                            : 'Drafts the UGC creative brief & talking points, builds 4 creator scenes, and generates synced audio & waveform.'
                          : activeWorkflow === 'campaign_clipping'
                            ? isAr
                              ? 'يملأ ملخص حملة القصّ والقواعد، يبني 4 مشاهد سريعة الإيقاع، ويصنع صوت وموجة متزامنة بنقرة واحدة.'
                              : 'Drafts the Clipping campaign brief & rules, builds 4 high-retention scenes, and generates synced audio & waveform.'
                            : isAr
                              ? 'يضبط التركيز على الموضوع، يكتب ملخص النقاش، يولّد 4 مشاهد محايدة، ويصنع صوت وموجة متزامنة بنقرة واحدة.'
                              : 'Auto-picks Topic focus, drafts Debate brief, builds 4 balanced Storyboard scenes, and generates synced studio audio & waveform.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAutoBuildAll}
                  disabled={autoRunning || generatingScript || synthesizingAudio}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer ${
                    hasCampaignMedia && !preferAiWithMedia
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-[#E8590C] hover:bg-[#D04E09]'
                  }`}
                >
                  {autoRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : hasCampaignMedia && !preferAiWithMedia ? (
                    <Video className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {autoRunning
                    ? isAr
                      ? 'جاري البناء...'
                      : 'Building...'
                    : hasCampaignMedia && !preferAiWithMedia
                      ? isAr
                        ? 'بناء من الوسائط'
                        : 'Build from Media'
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
                  {workflowTab === 'debate' ? (
                    <>
                      {linkedSourceTopics.length > 0 && (
                        <optgroup label={isAr ? 'مرتبط بهذا النقاش' : 'Linked to this debate'}>
                          {linkedSourceTopics.map((ct) => (
                            <option key={ct.id} value={`custom:${ct.id}`}>
                              {isAr ? ct.labelAr : `${ct.label} (${ct.tag})`}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label={isAr ? 'محاور النقاش الأساسية' : 'Core debate themes'}>
                        {(['cosmos', 'evolution', 'morality', 'miracles', 'other'] as TopicId[]).map((t) => (
                          <option key={t} value={t}>
                            {isAr ? TOPIC_META[t].labelAr : TOPIC_META[t].label}
                          </option>
                        ))}
                      </optgroup>
                    </>
                  ) : (
                    <>
                      {linkedSourceTopics.length > 0 && (
                        <optgroup label={isAr ? 'مواضيع هذه الحملة' : 'Linked to this campaign'}>
                          {linkedSourceTopics.map((ct) => (
                            <option key={ct.id} value={`custom:${ct.id}`}>
                              {isAr ? ct.labelAr : `${ct.label} (${ct.tag})`}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherCampaignTopics.length > 0 && (
                        <optgroup label={isAr ? 'مواضيع حملات أخرى' : 'Other campaign topics'}>
                          {otherCampaignTopics.map((ct) => (
                            <option key={ct.id} value={`custom:${ct.id}`}>
                              {isAr ? ct.labelAr : `${ct.label} (${ct.tag})`}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label={isAr ? 'تصنيفات عامة' : 'General categories'}>
                        {(['cosmos', 'evolution', 'morality', 'miracles', 'other'] as TopicId[]).map((t) => (
                          <option key={t} value={t}>
                            {isAr ? TOPIC_META[t].labelAr : TOPIC_META[t].label}
                          </option>
                        ))}
                      </optgroup>
                    </>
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
                  <option value="720p">{useOriginalFormat ? 'Original (720p)' : '720×1280'}</option>
                  <option value="1080p">{useOriginalFormat ? 'Original (1080p)' : '1080×1920'}</option>
                </select>
                {bgMediaKind === 'video' && (
                  <div className="mt-1.5 flex items-center gap-1 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setExportFormat('original')}
                      className={`px-2 py-0.5 rounded border font-semibold cursor-pointer ${
                        exportFormat === 'original'
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-neutral-200 dark:border-neutral-700 text-neutral-500'
                      }`}
                    >
                      {isAr ? 'الأصلي' : 'Original'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setExportFormat('vertical_9_16')}
                      className={`px-2 py-0.5 rounded border font-semibold cursor-pointer ${
                        exportFormat === 'vertical_9_16'
                          ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#E8590C]'
                          : 'border-neutral-200 dark:border-neutral-700 text-neutral-500'
                      }`}
                    >
                      9:16
                    </button>
                  </div>
                )}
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

            {/* Media-first notice & optional AI Transcript-to-9:16 Background Visual Generator */}
            {hasCampaignMedia && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-950/25 p-3 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {sourceRefs.directVideos.length > 0 ? (
                      <Video className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-100">
                        {preferAiWithMedia
                          ? isAr
                            ? 'تم تفعيل وضع الذكاء الاصطناعي يدوياً'
                            : 'AI override enabled for this Reel'
                          : isAr
                            ? `يتم استخدام ${sourceRefs.directImages.length > 0 ? `${sourceRefs.directImages.length} صورة` : ''}${sourceRefs.directImages.length > 0 && sourceRefs.directVideos.length > 0 ? ' و ' : ''}${sourceRefs.directVideos.length > 0 ? `${sourceRefs.directVideos.length} فيديو` : ''} من الحملة بدلاً من الذكاء الاصطناعي`
                            : `Using ${[
                                sourceRefs.directImages.length > 0
                                  ? `${sourceRefs.directImages.length} campaign photo${sourceRefs.directImages.length === 1 ? '' : 's'}`
                                  : '',
                                sourceRefs.directVideos.length > 0
                                  ? `${sourceRefs.directVideos.length} video${sourceRefs.directVideos.length === 1 ? '' : 's'}`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' & ')} instead of AI`}
                      </div>
                      <div className="text-[11px] text-emerald-800/80 dark:text-emerald-200/80">
                        {preferAiWithMedia
                          ? isAr
                            ? 'سيُستخدم الذكاء الاصطناعي لكتابة السيناريو وتوليد الخلفية. يمكنك العودة إلى وسائط الحملة فقط في أي وقت.'
                            : 'AI will draft the script and background visuals. Switch back to campaign media anytime.'
                          : isAr
                            ? 'تُبنى المشاهد والخلفية مباشرة من وسائط حملتك الأصلية دون استدعاء الذكاء الاصطناعي.'
                            : 'Scripts and 9:16 backgrounds use your fetched campaign media directly without calling AI.'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreferAiWithMedia((prev) => !prev)}
                    className="px-2.5 py-1.5 rounded-lg border border-emerald-600/35 bg-white dark:bg-[#15171A] text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    {preferAiWithMedia
                      ? isAr
                        ? 'استخدام الوسائط فقط'
                        : 'Use media only'
                      : isAr
                        ? 'استخدام الذكاء الاصطناعي بدلاً من ذلك'
                        : 'Use AI instead'}
                  </button>
                </div>
                {campaignImageEls.length >= 2 && bgMediaKind !== 'video' && (
                  <label className="inline-flex items-center gap-2 text-[11px] font-medium text-emerald-900 dark:text-emerald-200 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={cycleCampaignPhotos}
                      onChange={(e) => setCycleCampaignPhotos(e.target.checked)}
                      className="rounded border-emerald-500/50 text-emerald-600 focus:ring-emerald-500"
                    />
                    {isAr
                      ? `تبديل جميع الصور (${campaignImageEls.length}) عبر المشاهد مع تقريب هادئ`
                      : `Cycle all ${campaignImageEls.length} photos across scenes`}
                  </label>
                )}
              </div>
            )}

            <div className={`rounded-xl border p-3 space-y-2.5 ${
              hasCampaignMedia && !preferAiWithMedia
                ? 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40'
                : 'border-[#E8590C]/30 bg-[#E8590C]/[0.04] dark:bg-[#E8590C]/[0.07]'
            }`}>
              <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <Sparkles className={`w-4 h-4 shrink-0 mt-0.5 ${
                    hasCampaignMedia && !preferAiWithMedia ? 'text-neutral-500' : 'text-[#E8590C]'
                  }`} aria-hidden="true" />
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
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg disabled:opacity-60 text-xs font-semibold cursor-pointer ${
                      hasCampaignMedia && !preferAiWithMedia
                        ? 'border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                        : 'bg-[#E8590C] hover:bg-[#D04E09] text-white'
                    }`}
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
                        : hasCampaignMedia && !preferAiWithMedia
                          ? isAr
                            ? 'خلفية ذكاء اصطناعي بدلاً من ذلك'
                            : 'Use AI BG instead'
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
                    multiple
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
                    {videoPlaylist.length > 0
                      ? isAr
                        ? 'إضافة مقاطع'
                        : 'Add videos'
                      : bgMediaEl
                        ? isAr
                          ? 'تغيير / إضافة'
                          : 'Replace / Add'
                        : isAr
                          ? 'رفع وسائط'
                          : 'Upload media'}
                  </button>
                  {(bgMediaEl || videoPlaylist.length > 0) && (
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

              {(sourceRefs.directVideos.length > 0 ||
                sourceRefs.directImages.length > 0 ||
                sourceRefs.docs.length > 0 ||
                sourceRefs.requiredFootage.length > 0 ||
                sourceRefs.videos.some((v) => !isDirectRenderableVideoUrl(v.url))) && (
                <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-800 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span>{isAr ? 'من مراجع الحملة' : 'From campaign references'}</span>
                      {sourceRefs.requiredFootage.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[10px] font-semibold">
                          {isAr
                            ? `${sourceRefs.requiredFootage.length} مقاطع مطلوبة`
                            : `${sourceRefs.requiredFootage.length} footage required`}
                        </span>
                      )}
                    </span>
                    {bgLoadingUrl && (
                      <span className="inline-flex items-center gap-1 text-[#C2410C] dark:text-[#FB923C]">
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        {isAr ? 'جاري التحميل...' : 'Loading...'}
                      </span>
                    )}
                  </div>

                  {(sourceRefs.directVideos.length > 0 || sourceRefs.directImages.length > 0) && (
                    <div className="space-y-1.5">
                      {sourceRefs.directVideos.length >= 2 && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-neutral-500 dark:text-neutral-400">
                            {isAr
                              ? `${sourceRefs.directVideos.length} فيديوهات متوفرة من نفس المصدر`
                              : `${sourceRefs.directVideos.length} videos available from this source`}
                          </span>
                          <button
                            type="button"
                            disabled={addingPlaylistAll}
                            onClick={() => void handleAddAllSourceVideosToPlaylist()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#E8590C]/40 bg-[#E8590C]/10 text-[10px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:bg-[#E8590C]/20 disabled:opacity-50 cursor-pointer"
                          >
                            {addingPlaylistAll && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                            {isAr ? 'إضافة الكل للقائمة' : 'Add all to sequence'}
                          </button>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {sourceRefs.directVideos.map((item) => {
                          const inPlaylist = videoPlaylist.some((p) => p.url === item.url);
                          const active = bgMediaUrl === item.url || inPlaylist;
                          const isReq = Boolean(item.isSourceFootage || isSourceFootageRequired(item.title, item.url));
                          const canDl = isDownloadableReferenceUrl(item.url);
                          return (
                            <div key={item.url} className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => void loadRemoteBackgroundRef(item, { manual: true })}
                                disabled={bgLoadingUrl === item.url}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-medium max-w-[190px] cursor-pointer transition-colors ${
                                  active
                                    ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                                    : isReq
                                      ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200 hover:border-amber-500'
                                      : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-300 hover:border-neutral-400'
                                }`}
                              >
                                <Video className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span dir="auto" className="bidi-text truncate">
                                  {item.title}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleAddRemoteVideoToPlaylist(item)}
                                disabled={bgLoadingUrl === item.url || inPlaylist}
                                title={
                                  inPlaylist
                                    ? isAr
                                      ? 'مضاف للقائمة'
                                      : 'Already in sequence'
                                    : isAr
                                      ? 'إضافة لقائمة المقاطع'
                                      : 'Add to multi-video sequence'
                                }
                                className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold cursor-pointer disabled:opacity-45 ${
                                  inPlaylist
                                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                    : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-200 hover:border-[#E8590C]'
                                }`}
                              >
                                {inPlaylist ? '✓' : '+'}
                              </button>
                              {canDl && (
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadRefAsset(item)}
                                  disabled={downloadingRefUrl === item.url}
                                  title={isAr ? 'تحميل ملف الفيديو للتحرير' : 'Download video for editing'}
                                  aria-label={`Download ${item.title}`}
                                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-[#C2410C] dark:text-[#FB923C] hover:bg-[#E8590C]/10 disabled:opacity-50 cursor-pointer"
                                >
                                  {downloadingRefUrl === item.url ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Download className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      {sourceRefs.directImages.slice(0, 6).map((item) => {
                        const active = bgMediaUrl === item.url;
                        return (
                          <button
                            key={item.url}
                            type="button"
                            onClick={() => void loadRemoteBackgroundRef(item, { manual: true })}
                            disabled={bgLoadingUrl === item.url}
                            title={item.title}
                            className={`inline-flex items-center gap-1.5 p-1 pe-2 rounded-lg border text-[11px] font-medium max-w-[180px] cursor-pointer transition-colors ${
                              active
                                ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                                : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-300 hover:border-neutral-400'
                            }`}
                          >
                            <img
                              src={buildReferenceProxyUrl(item.url)}
                              alt={item.title}
                              className="w-6 h-6 rounded object-cover shrink-0 bg-neutral-200 dark:bg-neutral-800"
                              onError={(ev) => {
                                (ev.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                            <span dir="auto" className="bidi-text truncate">
                              {item.title}
                            </span>
                          </button>
                        );
                      })}
                      </div>
                    </div>
                  )}

                  {(sourceRefs.docs.length > 0 ||
                    sourceRefs.videos.some((v) => !isDirectRenderableVideoUrl(v.url))) && (
                    <div className="flex flex-wrap gap-1.5">
                      {sourceRefs.videos
                        .filter((v) => !isDirectRenderableVideoUrl(v.url))
                        .slice(0, 3)
                        .map((item) => {
                          const isReq = Boolean(item.isSourceFootage || isSourceFootageRequired(item.title, item.url));
                          return (
                            <a
                              key={item.url}
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] hover:text-[#E8590C] max-w-[210px] ${
                                isReq
                                  ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200 font-semibold'
                                  : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-600 dark:text-neutral-400'
                              }`}
                            >
                              <Video className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span dir="auto" className="bidi-text truncate">
                                {item.title}
                              </span>
                              {isReq && (
                                <span className="shrink-0 opacity-80">
                                  ({isAr ? 'افتح للتحميل' : 'Open'})
                                </span>
                              )}
                              <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                            </a>
                          );
                        })}
                      {sourceRefs.docs.slice(0, 3).map((item) => {
                        const isReq = Boolean(item.isSourceFootage || isSourceFootageRequired(item.title, item.url));
                        const canDl = isDownloadableReferenceUrl(item.url);
                        return (
                          <div key={item.url} className="inline-flex items-center gap-0.5">
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] hover:text-[#E8590C] max-w-[190px] ${
                                isReq
                                  ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200 font-semibold'
                                  : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-600 dark:text-neutral-400'
                              }`}
                            >
                              <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span dir="auto" className="bidi-text truncate">
                                {item.title}
                              </span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                            </a>
                            {canDl && (
                              <button
                                type="button"
                                onClick={() => void handleDownloadRefAsset(item)}
                                disabled={downloadingRefUrl === item.url}
                                aria-label={`Download ${item.title}`}
                                title={isAr ? 'تحميل الملف' : 'Download file'}
                                className="p-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-[#C2410C] dark:text-[#FB923C] hover:bg-[#E8590C]/10 disabled:opacity-50 cursor-pointer"
                              >
                                {downloadingRefUrl === item.url ? (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                ) : (
                                  <Download className="w-2.5 h-2.5" />
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <VideoPlaylistStrip
                segments={playlistTimeline.segments}
                totalDurationSec={playlistTimeline.totalDurationSec}
                lockedSourceLabel={lockedPlaylistSourceLabel}
                activeItemId={activePlaylistItemId}
                isAr={isAr}
                onSelect={(seg: PlaylistSegment) => {
                  previewTimeRef.current = Math.max(0, seg.startSec - activeTrim.startSec);
                  setActivePlaylistItemId(seg.item.id);
                }}
                onMove={handleMovePlaylistItem}
                onRemove={handleRemovePlaylistItem}
                onClearAll={() => clearVideoPlaylist(false)}
              />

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
                      min={skipStoryboardScenes ? 0 : 0.2}
                      max={0.8}
                      step={0.05}
                      value={bgDim}
                      onChange={(e) => setBgDim(Number(e.target.value))}
                      className="w-full accent-[#E8590C]"
                    />
                    {bgMediaKind === 'video' && (checkingVideoAudio || videoHasAudio) && (
                      <div className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                        {checkingVideoAudio
                          ? isAr
                            ? 'جاري فحص الصوت داخل الفيديو...'
                            : 'Checking video for embedded audio...'
                          : isAr
                            ? 'تم اكتشاف صوت أصلي داخل الفيديو'
                            : 'Original audio detected in video'}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Separated brief input: Debate vs Clipping Campaign vs UGC Campaign */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="video-prompt"
                  className="text-xs font-medium text-neutral-600 dark:text-neutral-400"
                >
                  {activeWorkflow === 'campaign_ugc'
                    ? isAr
                      ? 'الملخص الإبداعي لحملة UGC ونقاط الحديث (خطّاف، زاوية المبدع، دعوة للتفاعل)'
                      : 'UGC creative brief & talking points (hook, creator angle, CTA)'
                    : activeWorkflow === 'campaign_clipping'
                      ? isAr
                        ? 'ملخص حملة القصّ والقواعد (CPM، هاشتاجات، مواد مرجعية، ممنوعات)'
                        : 'Clipping campaign brief & rules (CPM, hashtags, footage notes)'
                      : isAr
                        ? 'ملخص النقاش أو المقتطف (لتوليد 4 مشاهد متوازنة)'
                        : 'Debate brief or excerpt (used to generate 4 balanced scenes)'}
                </label>
                <button
                  type="button"
                  onClick={handleAutoDraftBrief}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline shrink-0 cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" aria-hidden="true" />
                  {activeWorkflow === 'debate'
                    ? isAr
                      ? 'توليد ملخص النقاش'
                      : 'Auto-draft debate brief'
                    : activeWorkflow === 'campaign_ugc'
                      ? isAr
                        ? 'ملء ملخص UGC'
                        : 'Auto-draft UGC brief'
                      : isAr
                        ? 'ملء ملخص القصّ'
                        : 'Auto-draft clipping brief'}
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
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowFactCheck((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    showFactCheck
                      ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                      : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                  {activeWorkflow === 'debate'
                    ? isAr
                      ? 'تحقق من الحقائق (Google)'
                      : 'Fact-Check (Google)'
                    : isAr
                      ? 'تحقق من قواعد/تفاصيل الحملة (Google)'
                      : 'Verify Brand / Rules (Google)'}
                </button>
                <button
                  type="button"
                  onClick={handleGenerateScript}
                  disabled={generatingScript || skipStoryboardScenes}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold cursor-pointer"
                >
                  {generatingScript ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {skipStoryboardScenes
                    ? isAr
                      ? 'تم تخطي المشاهد (الفيديو يحتوي على صوت)'
                      : 'Scenes Skipped (Video Has Audio)'
                    : generatingScript
                      ? isAr
                        ? 'جاري التوليد...'
                        : 'Generating script...'
                      : hasCampaignMedia && !preferAiWithMedia
                        ? isAr
                          ? 'بناء مشاهد محلية (بدون AI)'
                          : 'Build Local Scenes (No AI)'
                        : isAr
                          ? 'توليد المشاهد (AI)'
                          : 'Generate Storyboard Scenes'}
                </button>
              </div>
              {showFactCheck && (
                <div className="mt-2">
                  <SearchGroundingPanel
                    initialQuery={script.hook || prompt.slice(0, 140)}
                    context={prompt}
                    isAr={isAr}
                    onClose={() => setShowFactCheck(false)}
                    placeholder={
                      isAr
                        ? 'تحقق من معلومة أو ترند قبل التصوير...'
                        : 'Fact-check a claim, stat, or recent update...'
                    }
                  />
                </div>
              )}
            </div>

            {usedMediaFirstScript && (
              <div className="rounded-lg border border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/30 px-3 py-2 text-[11px] text-emerald-900 dark:text-emerald-200">
                {isAr
                  ? 'تم بناء المشاهد محلياً لترافق وسائط حملتك الحقيقية دون استخدام الذكاء الاصطناعي.'
                  : 'Built balanced scenes locally to pair with your campaign media — no AI was used.'}
              </div>
            )}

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
                      disabled={transcribingAudio}
                      onClick={handleTranscribeAndSyncAudio}
                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {transcribingAudio ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <AudioLines className="w-3 h-3" aria-hidden="true" />
                      )}
                      {isAr ? 'تفريغ ومزامنة الترجمات' : 'Transcribe & sync'}
                    </button>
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
                      {audioSourceKind === 'video' && (
                        <span className="ms-1.5 text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold">
                          ({isAr ? 'صوت الفيديو الأصلي' : 'video audio'})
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

            {/* Editable Storyboard Scenes (automatically skipped for videos that already have audio) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                  {skipStoryboardScenes
                    ? isAr
                      ? 'مشاهد الستوري بورد (معطلة لهذا الفيديو)'
                      : 'Storyboard scenes (skipped for this video)'
                    : isAr
                      ? 'مشاهد الستوري بورد (قابلة للتعديل)'
                      : 'Storyboard scenes (editable)'}
                </span>
                <div className="flex items-center gap-2">
                  {bgMediaKind === 'video' && videoHasAudio && forceStoryboardOnVideoAudio && (
                    <button
                      type="button"
                      onClick={() => {
                        setForceStoryboardOnVideoAudio(false);
                        setBgDim(0);
                      }}
                      className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {isAr ? 'تخطي المشاهد (صوت أصلي)' : 'Skip scenes (use video audio)'}
                    </button>
                  )}
                  <span dir="ltr" className="text-[11px] font-mono text-neutral-500">
                    {script.durationSec}s
                  </span>
                </div>
              </div>

              {skipStoryboardScenes ? (
                <div className="rounded-xl border border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/30 p-3 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <Volume2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 mt-0.5 shrink-0" aria-hidden="true" />
                    <p className="text-[11px] text-emerald-900 dark:text-emerald-200 leading-relaxed">
                      {isAr
                        ? 'هذا الفيديو يحتوي بالفعل على مسار صوتي، لذلك تم تخطي شريط الهوك ومشاهد الستوري بورد للحفاظ على نظافة الفيديو وصوته الأصلي.'
                        : 'This video already has an audio track, so the hook banner and Storyboard scenes are disabled to keep the video clean with its original audio.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setForceStoryboardOnVideoAudio(true);
                      setBgDim((prev) => (prev < 0.25 ? 0.35 : prev));
                    }}
                    className="px-2.5 py-1 rounded-lg border border-emerald-400/70 dark:border-emerald-700 bg-white dark:bg-[#15171A] text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-50 dark:hover:bg-emerald-900/40 shrink-0 cursor-pointer"
                  >
                    {isAr ? 'استخدام المشاهد على أي حال' : 'Use scenes anyway'}
                  </button>
                </div>
              ) : (
                <>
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
                </>
              )}
            </div>

            <VideoStudioEditorStrip
              scenes={script.scenes}
              sourceDurationSec={sourceDurationSec}
              trimStartSec={activeTrim.startSec}
              trimEndSec={activeTrim.endSec}
              captionStyle={captionStyle}
              exportContainer={exportContainer}
              mp4Supported={mp4Supported}
              skipStoryboardScenes={skipStoryboardScenes}
              isAr={isAr}
              disabled={rendering}
              onChangeTrim={(nextStart, nextEnd) => {
                const clamped = clampTrimWindow(nextStart, nextEnd, sourceDurationSec, 1);
                setTrimStartSec(clamped.startSec);
                setTrimEndSec(clamped.endSec);
                setDurationSec(clamped.durationSec);
                setScript((prev) => ({
                  ...prev,
                  durationSec: clamped.durationSec,
                  scenes: rescaleScenesToDuration(prev.scenes, clamped.durationSec),
                }));
              }}
              onResetTrim={() => {
                setTrimStartSec(0);
                setTrimEndSec(sourceDurationSec);
                setDurationSec(sourceDurationSec);
                setScript((prev) => ({
                  ...prev,
                  durationSec: sourceDurationSec,
                  scenes: rescaleScenesToDuration(prev.scenes, sourceDurationSec),
                }));
              }}
              onSetTrimInFromPlayhead={() => {
                const clamped = clampTrimWindow(
                  previewTimeRef.current,
                  activeTrim.endSec,
                  sourceDurationSec,
                  1
                );
                setTrimStartSec(clamped.startSec);
                setTrimEndSec(clamped.endSec);
                setDurationSec(clamped.durationSec);
                setScript((prev) => ({
                  ...prev,
                  durationSec: clamped.durationSec,
                  scenes: rescaleScenesToDuration(prev.scenes, clamped.durationSec),
                }));
              }}
              onSetTrimOutFromPlayhead={() => {
                const clamped = clampTrimWindow(
                  activeTrim.startSec,
                  previewTimeRef.current,
                  sourceDurationSec,
                  1
                );
                setTrimStartSec(clamped.startSec);
                setTrimEndSec(clamped.endSec);
                setDurationSec(clamped.durationSec);
                setScript((prev) => ({
                  ...prev,
                  durationSec: clamped.durationSec,
                  scenes: rescaleScenesToDuration(prev.scenes, clamped.durationSec),
                }));
              }}
              onEvenSplitScenes={() => {
                setScript((prev) => {
                  const count = prev.scenes.length;
                  if (count <= 1) return prev;
                  const step = activeTrim.durationSec / count;
                  return {
                    ...prev,
                    scenes: prev.scenes.map((scene, idx) => ({
                      ...scene,
                      startSec: Math.round(idx * step * 10) / 10,
                      endSec:
                        idx === count - 1
                          ? Math.round(activeTrim.durationSec * 10) / 10
                          : Math.round((idx + 1) * step * 10) / 10,
                    })),
                  };
                });
              }}
              onUpdateSceneBoundary={(boundaryIdx, nextSec) => {
                setScript((prev) => ({
                  ...prev,
                  scenes: updateSceneBoundary(prev.scenes, boundaryIdx, nextSec, 1),
                }));
              }}
              onChangeCaptionStyle={(patch) =>
                setCaptionStyle((prev) => ({ ...prev, ...patch }))
              }
              onEnableCaptionsOnVideo={() => {
                setForceStoryboardOnVideoAudio(true);
                setBgDim((prev) => (prev < 0.2 ? 0.3 : prev));
              }}
              onChangeExportContainer={setExportContainer}
              onSeekPreview={(sec) => {
                previewTimeRef.current = sec;
              }}
            />

            {skipStoryboardScenes ? (
              <div className="rounded-lg px-3 py-2 text-xs flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-medium">
                  {isAr
                    ? 'وضع الفيديو الأصلي — يتم التصدير بدون نصوص الستوري بورد مع الاحتفاظ بالصوت.'
                    : 'Original video mode — exporting cleanly without Storyboard overlays.'}
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                <div
                  className={`rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    neutrality.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {neutrality.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span dir="auto" className="bidi-text font-medium">
                      {neutrality.logMessage}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={scoringHook}
                    onClick={async () => {
                      setScoringHook(true);
                      try {
                        const res = await fetch('/api/ai/decide', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            kind: 'clip',
                            title: script.title,
                            hook: script.hook,
                            caption: script.scenes.map((s) => s.caption).join(' '),
                            permissionFlag: true,
                          }),
                        });
                        const payload = (await res.json().catch(() => ({}))) as {
                          verdict?: AiDecisionVerdict;
                          error?: string;
                        };
                        if (!res.ok || !payload.verdict) {
                          throw new Error(payload.error || `Scoring failed (HTTP ${res.status}).`);
                        }
                        setHookVerdict(payload.verdict);
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Hook scoring failed.', 'error');
                      } finally {
                        setScoringHook(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-current/30 bg-white/70 dark:bg-black/20 text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {scoringHook ? (
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Gauge className="w-3 h-3" aria-hidden="true" />
                    )}
                    {isAr ? 'تقييم الهوك' : 'Score Hook'}
                  </button>
                </div>
                {hookVerdict && <AiDecisionBadge verdict={hookVerdict} isAr={isAr} />}
              </div>
            )}

            {renderError && (
              <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">
                {renderError}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 lg:sticky lg:top-0 self-start flex flex-col items-center gap-3">
            <div
              className={`w-full rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 bg-[#0B1020] shadow-md ${
                isLandscapePreview ? 'max-w-full' : 'max-w-[270px]'
              }`}
              style={{ aspectRatio: `${previewDims.width} / ${previewDims.height}` }}
            >
              {videoUrl ? (
                <video
                  src={videoUrl}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className={`w-full h-full ${useOriginalFormat ? 'object-contain' : 'object-cover'}`}
                />
              ) : (
                <canvas
                  ref={previewCanvasRef}
                  width={previewDims.width}
                  height={previewDims.height}
                  className="w-full h-full block"
                />
              )}
            </div>

            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 text-center">
              {videoUrl
                ? isAr
                  ? `الفيديو جاهز${renderedDurationSec ? ` (${renderedDurationSec.toFixed(1)}ث)` : ''} — متوافق مع إنستغرام ريلز.`
                  : `Rendered video ready${renderedDurationSec ? ` (${renderedDurationSec.toFixed(1)}s)` : ''} — Instagram Reels ready.`
                : useOriginalFormat && bgVideoDims
                  ? isAr
                    ? `معاينة بالصيغة الأصلية (${bgVideoDims.width}×${bgVideoDims.height})`
                    : `Live preview in original format (${bgVideoDims.width}×${bgVideoDims.height})`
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
                    disabled={!skipStoryboardScenes && !neutrality.ok}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    {useOriginalFormat && skipStoryboardScenes && bgDim === 0 && audioSourceKind !== 'uploaded' && !isVideoTrimmed && !hasMultiVideoPlaylist
                      ? isAr
                        ? 'تجهيز الصيغة الأصلية'
                        : 'Keep Original Format'
                      : useOriginalFormat
                        ? isAr
                          ? `تصدير بالصيغة الأصلية (${exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm'})`
                          : `Render Original (${exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm'})`
                        : audioBuffer
                          ? isAr
                            ? `تصدير مع الصوت (${exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm'})`
                            : `Render w/ Audio (${exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm'})`
                          : isAr
                            ? `تصدير 9:16 (${exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm'})`
                            : `Render 9:16 (${exportContainer === 'mp4' && mp4Supported ? '.mp4' : '.webm'})`}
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
                  {isAr ? `تحميل ${renderedExt}` : `Download ${renderedExt}`}
                </button>
              )}

              {onSaveClipToQueue && (
                <button
                  type="button"
                  id="studio-save-to-queue-btn"
                  onClick={handleSaveClipToQueue}
                  disabled={rendering}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 disabled:opacity-50 text-emerald-800 dark:text-emerald-200 text-xs font-semibold cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {initialClip?.id
                    ? isAr
                      ? 'تحديث المقطع في قائمة الانتظار'
                      : 'Update Clip in Queue'
                    : isAr
                      ? 'حفظ في قائمة الانتظار (مراجعة)'
                      : 'Save to Queue (Review)'}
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
                  <p className="text-[11px] text-neutral-500 text-center font-mono tabular-nums">
                    {normalizingReels
                      ? isAr
                        ? `FFmpeg H.264 30fps · ${Math.round(renderProgress * 100)}% (${renderElapsedSec}s)`
                        : `Server FFmpeg · H.264 30fps · ${Math.round(renderProgress * 100)}% (${renderElapsedSec}s)`
                      : isAr
                        ? `المسجل المحلي · ${Math.round(renderProgress * 100)}% (${renderElapsedSec}s) — أبقِ الصفحة مفتوحة`
                        : `Browser recorder · ${Math.round(renderProgress * 100)}% (${renderElapsedSec}s) — keep tab active`}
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
