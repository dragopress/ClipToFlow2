import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  Ban,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  Gauge,
  Link2,
  List,
  Loader2,
  Moon,
  Pencil,
  Play,
  Send,
  Share2,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { TOPIC_META } from '../data/defaults';
import type {
  AppScreen,
  CampaignPublishPayload,
  ClipAutoTagResult,
  ClipItem,
  ClipStatus,
  CustomTopic,
  FlowLogEntry,
  PlatformPublishRecord,
  PublishPlatform,
  SocialPlatformId,
  SourceItem,
  SubmissionStatus,
  ThemePreference,
  TopicId,
  UiLanguage,
  WinningTopicResult,
} from '../types/clipflow';
import {
  computePayoutSummary,
  estimateClipPayoutUsd,
  generateAss,
  generateMakeClipJobJson,
  generateSrt,
  getSubmissionCountdown,
  isSafeHttpUrl,
} from '../utils/clipflow';
import {
  applyBoundariesToScenes,
  detectSceneBoundariesFromPeaks,
  pickBestStyleForTopic,
  synthesizeStudioAudioBed,
} from '../utils/audioSynth';
import type { CopyBundle } from '../utils/i18n';
import { exportBatchPostPackZip, exportClipPostPackZip } from '../utils/postPack';
import { downloadJson, downloadTextFile } from '../utils/storage';
import {
  buildDefaultScriptFromClip,
  computeWaveformPeaks,
  renderReelToWebm,
} from '../utils/videoRenderer';
import type { AiDecisionVerdict } from '../utils/aiHelpers';
import { computeDeadlineAlerts } from '../utils/publishHelpers';
import { AiDecisionBadge } from './AiDecisionBadge';
import { ClipAutoTagBadges } from './ClipAutoTagBadges';
import { BatchPublishModal } from './BatchPublishModal';
import { PublishClipModal } from './PublishClipModal';
import { QuickShareModal } from './QuickShareModal';
import { ReelPreview } from './ReelPreview';
import { SwipeableClipCard } from './SwipeableClipCard';
import { RewardsSyncCard } from './RewardsSyncCard';
import type { CrClipSyncUpdate } from '../utils/rewardsHelpers';
import type { WhopClipSyncUpdate } from '../utils/whopHelpers';
import {
  findBlockingComplianceBadges,
  resolveClipWorkflow,
  resolveStudioWorkflow,
  type StudioWorkflow,
} from '../utils/sourceCategories';

interface DashboardViewProps {
  clips: ClipItem[];
  sources?: SourceItem[];
  campaignTopics?: CustomTopic[];
  activeTheme: ThemePreference;
  weeklyThemeSourceId?: string;
  autoTopicLock: boolean;
  topicWindowDays: number;
  publishTimes?: string[];
  winner: WinningTopicResult;
  logs: FlowLogEntry[];
  colorMode: 'light' | 'dark';
  uiLanguage: UiLanguage;
  copy: CopyBundle;
  lastRunAt: string | null;
  bannedWords?: string[];
  neutralReplacements?: Record<string, string>;
  socialLinks?: Partial<Record<SocialPlatformId, string>>;
  onToggleColorMode: () => void;
  onRunFlow: () => void;
  onNewClip: () => void;
  onGenerateWeekQueue?: () => void;
  onOpenMomentFinder: () => void;
  onOpenVideoGenerator: () => void;
  onOpenTopicAutomation: () => void;
  onEditClip: (clip: ClipItem) => void;
  onUpdateClipStatus: (
    clipId: string,
    status: ClipStatus,
    campaignPatch?: CampaignPublishPayload
  ) => void;
  onBulkUpdateClipStatus?: (clipIds: string[], status: ClipStatus) => void;
  onBulkDeleteClips?: (clipIds: string[]) => void;
  onUpdateSubmissionStatus: (clipId: string, submissionStatus: SubmissionStatus) => void;
  onUpdateClipPublishStatus?: (
    clipId: string,
    patch: Partial<Record<PublishPlatform, PlatformPublishRecord>>
  ) => void;
  onUpdateClipAutoTags?: (clipId: string, autoTags: ClipAutoTagResult) => void;
  onApplyWhopUpdates?: (updates: WhopClipSyncUpdate[]) => void;
  onApplyCrUpdates?: (updates: CrClipSyncUpdate[]) => void;
  onDeleteClip: (clipId: string) => void;
  onNavigate: (screen: AppScreen) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

const STATUS_TABS: Array<'all' | 'review' | 'scheduled' | 'published' | 'rejected'> = [
  'all',
  'review',
  'scheduled',
  'published',
  'rejected',
];

export function DashboardView({
  clips,
  sources = [],
  campaignTopics = [],
  activeTheme,
  weeklyThemeSourceId,
  autoTopicLock,
  topicWindowDays,
  publishTimes = ['12:00', '18:00', '21:00'],
  winner,
  logs,
  colorMode,
  uiLanguage,
  copy,
  lastRunAt,
  bannedWords = [],
  neutralReplacements = {},
  socialLinks,
  onToggleColorMode,
  onRunFlow,
  onNewClip,
  onGenerateWeekQueue,
  onOpenMomentFinder,
  onOpenVideoGenerator,
  onOpenTopicAutomation,
  onEditClip,
  onUpdateClipStatus,
  onBulkUpdateClipStatus,
  onBulkDeleteClips,
  onUpdateSubmissionStatus,
  onUpdateClipPublishStatus,
  onUpdateClipAutoTags,
  onApplyWhopUpdates,
  onApplyCrUpdates,
  onDeleteClip,
  onNavigate,
  onNotify,
}: DashboardViewProps) {
  const isAr = uiLanguage === 'ar';
  const [previewClip, setPreviewClip] = useState<ClipItem | null>(null);
  const [directPublishClip, setDirectPublishClip] = useState<ClipItem | null>(null);
  const [batchPublishOpen, setBatchPublishOpen] = useState(false);
  const [quickShareClip, setQuickShareClip] = useState<ClipItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [submittingCrId, setSubmittingCrId] = useState<string | null>(null);

  const [confirmedSubmitOverrideIds, setConfirmedSubmitOverrideIds] = useState<Set<string>>(
    () => new Set()
  );

  async function runAutoTagRequest(clip: ClipItem): Promise<ClipAutoTagResult | null> {
    setTaggingClipId(clip.id);
    try {
      const matchedSource = sources.find((s) => s.id === clip.sourceId);
      const res = await fetch('/api/ai/auto-tag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: clip.episodeTranscript || clip.transcriptSnippet,
          hook: clip.hook,
          caption: clip.caption,
          campaignName: clip.campaignName || matchedSource?.campaignRules?.title || '',
          rulesSummary: matchedSource?.campaignRules?.rulesSummary || '',
          requiredHashtags: matchedSource?.campaignRules?.requiredHashtags || [],
          bannedWords,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        autoTags?: ClipAutoTagResult;
        error?: string;
      };
      if (!res.ok || !payload.autoTags) {
        throw new Error(payload.error || `Auto-tagging failed (HTTP ${res.status}).`);
      }
      onUpdateClipAutoTags?.(clip.id, payload.autoTags);
      return payload.autoTags;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Auto-tagging failed.', 'error');
      return null;
    } finally {
      setTaggingClipId(null);
    }
  }

  async function handleSubmitClipToCr(clip: ClipItem) {
    if (!clip.permalink) {
      onNotify(
        isAr ? 'أضف رابط الفيديو المنشور أولاً قبل التسليم.' : 'Add a published permalink URL before submitting to Content Rewards.',
        'info'
      );
      return;
    }
    if (submittingCrId || taggingClipId === clip.id) return;

    // Auto-run tagging & compliance checks before submitting if not analyzed yet
    let effectiveTags = clip.autoTags ?? null;
    if (!effectiveTags) {
      onNotify(
        isAr
          ? 'جاري تحليل الوسوم وفحص الامتثال تلقائياً قبل التسليم...'
          : 'Auto-running tagging & compliance checks before submit...',
        'info'
      );
      effectiveTags = await runAutoTagRequest(clip);
    }

    const blockingBadges = findBlockingComplianceBadges(effectiveTags?.complianceBadges);
    if (blockingBadges.length > 0 && !confirmedSubmitOverrideIds.has(clip.id)) {
      setConfirmedSubmitOverrideIds((prev) => {
        const next = new Set(prev);
        next.add(clip.id);
        return next;
      });
      const labels = blockingBadges.map((b) => b.label).join(', ');
      onNotify(
        isAr
          ? `تحذير امتثال (${labels}). راجع المقطع ثم اضغط «تسليم لـ CR» مجدداً للتأكيد.`
          : `Compliance check flagged: ${labels}. Review the clip, then click Submit to CR again to confirm.`,
        'info'
      );
      return;
    }

    setSubmittingCrId(clip.id);
    const linkedSource = sources.find((s) => s.id === clip.sourceId);
    try {
      const res = await fetch('/api/cr/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignUrl: linkedSource?.url,
          campaignName: clip.campaignName || linkedSource?.title,
          permalink: clip.permalink,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; ok?: boolean } | null;
      if (!res.ok || !data?.ok) {
        onNotify(
          data?.error || (isAr ? 'تعذر إرسال المقطع إلى Content Rewards.' : 'Could not submit clip to Content Rewards.'),
          'error'
        );
        return;
      }
      setConfirmedSubmitOverrideIds((prev) => {
        const next = new Set(prev);
        next.delete(clip.id);
        return next;
      });
      onUpdateSubmissionStatus(clip.id, 'submitted');
      onNotify(
        isAr ? 'تم إرسال الرابط إلى حملة Content Rewards بنجاح.' : 'Submitted clip link to Content Rewards campaign.',
        'success'
      );
    } catch {
      onNotify(
        isAr ? 'خطأ في الشبكة أثناء الإرسال.' : 'Network error while submitting to Content Rewards.',
        'error'
      );
    } finally {
      setSubmittingCrId(null);
    }
  }
  const [statusFilter, setStatusFilter] = useState<'all' | 'review' | 'scheduled' | 'published' | 'rejected'>('all');
  const [workflowFilter, setWorkflowFilter] = useState<'all' | StudioWorkflow>('all');
  const [collapsedSections, setCollapsedSections] = useState<Partial<Record<StudioWorkflow, boolean>>>({});
  const [queueView, setQueueView] = useState<'list' | 'calendar'>('list');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [publishingClipId, setPublishingClipId] = useState<string | null>(null);
  const [permalinkInput, setPermalinkInput] = useState('');
  const [campaignInput, setCampaignInput] = useState('');
  const [cpmInput, setCpmInput] = useState('');
  const [permalinkError, setPermalinkError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [exportingClipId, setExportingClipId] = useState<string | null>(null);
  const [isExportingBatchPack, setIsExportingBatchPack] = useState(false);
  const [batchRenderState, setBatchRenderState] = useState<{
    active: boolean;
    currentIdx: number;
    total: number;
    currentHook: string;
    itemProgress: number;
  } | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const [decisionByClip, setDecisionByClip] = useState<Record<string, AiDecisionVerdict>>({});
  const [scoringClipId, setScoringClipId] = useState<string | null>(null);
  const [taggingClipId, setTaggingClipId] = useState<string | null>(null);

  async function handleAutoTagClip(clip: ClipItem) {
    const autoTags = await runAutoTagRequest(clip);
    if (autoTags) {
      onNotify(
        isAr
          ? `تم تحليل النص وإضافة ${autoTags.campaignTags.length} وسوم و${autoTags.complianceBadges.length} شارات امتثال.`
          : `Auto-tagged ${autoTags.campaignTags.length} campaign tag(s) & ${autoTags.complianceBadges.length} compliance badge(s).`,
        'success'
      );
    }
  }

  async function handleScoreClip(clip: ClipItem) {
    setScoringClipId(clip.id);
    try {
      const res = await fetch('/api/ai/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'clip',
          title: clip.sourceTitle,
          hook: clip.hook,
          caption: clip.caption,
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
      setDecisionByClip((prev) => ({ ...prev, [clip.id]: payload.verdict! }));
      onNotify(
        `Clip score: ${payload.verdict.summaryBadge}${payload.verdict.hookScore !== null ? ` (${payload.verdict.hookScore.toFixed(1)}/4 hook)` : ''}`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Decision AI scoring failed.', 'error');
    } finally {
      setScoringClipId(null);
    }
  }

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort();
    };
  }, []);

  const hasActiveCountdown = useMemo(
    () =>
      clips.some(
        (c) =>
          c.status === 'published' &&
          c.submissionDeadlineAt &&
          (c.submissionStatus ?? 'not_submitted') === 'not_submitted'
      ),
    [clips]
  );

  useEffect(() => {
    if (!hasActiveCountdown) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActiveCountdown]);

  const workflowCounts = useMemo(() => {
    let debate = 0;
    let campaign_clipping = 0;
    let campaign_ugc = 0;
    for (const c of clips) {
      const wf = resolveClipWorkflow(c, sources);
      if (wf === 'campaign_ugc') campaign_ugc += 1;
      else if (wf === 'campaign_clipping') campaign_clipping += 1;
      else debate += 1;
    }
    return { all: clips.length, debate, campaign_clipping, campaign_ugc };
  }, [clips, sources]);

  const counts = useMemo(() => {
    const scoped =
      workflowFilter === 'all'
        ? clips
        : clips.filter((c) => resolveClipWorkflow(c, sources) === workflowFilter);
    return {
      all: scoped.length,
      review: scoped.filter((c) => c.status === 'review').length,
      scheduled: scoped.filter((c) => c.status === 'scheduled').length,
      published: scoped.filter((c) => c.status === 'published').length,
      rejected: scoped.filter((c) => c.status === 'rejected').length,
    };
  }, [clips, sources, workflowFilter]);

  const payoutSummary = useMemo(() => computePayoutSummary(clips), [clips]);
  const deadlineAlerts = useMemo(() => computeDeadlineAlerts(clips, nowMs), [clips, nowMs]);

  const visibleClips = useMemo(() => {
    return clips.filter((c) => {
      if (workflowFilter !== 'all' && resolveClipWorkflow(c, sources) !== workflowFilter) {
        return false;
      }
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      return true;
    });
  }, [clips, sources, statusFilter, workflowFilter]);

  const groupedVisibleClips = useMemo(() => {
    const buckets: Record<StudioWorkflow, ClipItem[]> = {
      debate: [],
      campaign_clipping: [],
      campaign_ugc: [],
    };
    for (const c of visibleClips) {
      buckets[resolveClipWorkflow(c, sources)].push(c);
    }
    return buckets;
  }, [visibleClips, sources]);

  const calendarDays = useMemo(() => {
    const labelsEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const labelsAr = ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
    return labelsEn.map((en, i) => ({ index: i, label: isAr ? labelsAr[i] : en }));
  }, [isAr]);

  const calendarSlots = useMemo(
    () => (publishTimes.length > 0 ? publishTimes : ['12:00', '18:00', '21:00']),
    [publishTimes]
  );

  // Assign each clip to a (dayIndex, slot) cell deterministically using createdAt weekday
  const calendarMap = useMemo(() => {
    const map = new Map<string, ClipItem[]>();
    visibleClips.forEach((clip, idx) => {
      const parsedMs = Date.parse(clip.createdAt);
      const dayIdx = Number.isFinite(parsedMs)
        ? (new Date(parsedMs).getDay() + 6) % 7 // Mon=0 .. Sun=6
        : idx % 7;
      const slot = calendarSlots.includes(clip.scheduleSlot)
        ? clip.scheduleSlot
        : calendarSlots[idx % calendarSlots.length];
      const key = `${dayIdx}-${slot}`;
      const list = map.get(key) ?? [];
      list.push(clip);
      map.set(key, list);
    });
    return map;
  }, [visibleClips, calendarSlots]);

  function toggleSelected(clipId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(clipId)) next.delete(clipId);
      else next.add(clipId);
      return next;
    });
  }

  function handleSelectReview() {
    const reviewIds = clips.filter((c) => c.status === 'review').map((c) => c.id);
    if (reviewIds.length === 0) {
      onNotify(isAr ? 'لا توجد مقاطع قيد المراجعة.' : 'No clips currently need review.', 'info');
      return;
    }
    setSelectedIds(new Set(reviewIds));
  }

  function handleToggleSelectAllVisible() {
    const visibleIds = visibleClips.map((c) => c.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    setSelectedIds(allSelected ? new Set() : new Set(visibleIds));
  }

  function handleBulkStatus(status: ClipStatus) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (onBulkUpdateClipStatus) {
      onBulkUpdateClipStatus(ids, status);
    } else {
      ids.forEach((id) => onUpdateClipStatus(id, status));
    }
    setSelectedIds(new Set());
  }

  function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (onBulkDeleteClips) {
      onBulkDeleteClips(ids);
    } else {
      ids.forEach((id) => onDeleteClip(id));
    }
    setSelectedIds(new Set());
  }

  async function handleExportSinglePack(clip: ClipItem) {
    setExportingClipId(clip.id);
    try {
      const zipName = await exportClipPostPackZip(clip);
      onNotify(
        isAr ? `تم تحميل حزمة النشر: ${zipName}` : `Downloaded Post Pack: ${zipName}`,
        'success'
      );
    } catch {
      onNotify(
        isAr ? 'تعذر إنشاء حزمة النشر (.zip).' : 'Could not build Post Pack (.zip).',
        'error'
      );
    } finally {
      setExportingClipId(null);
    }
  }

  async function handleExportBatchPack() {
    const selectedClips = clips.filter((c) => selectedIds.has(c.id));
    if (selectedClips.length === 0 || isExportingBatchPack) return;
    setIsExportingBatchPack(true);
    try {
      const zipName = await exportBatchPostPackZip(selectedClips);
      onNotify(
        isAr
          ? `تم تحميل حزمة الدفعة (${selectedClips.length} مقاطع): ${zipName}`
          : `Exported ${selectedClips.length}-reel Batch Post Pack: ${zipName}`,
        'success'
      );
    } catch {
      onNotify(
        isAr ? 'تعذر تصدير حزمة الدفعة.' : 'Could not export batch Post Pack.',
        'error'
      );
    } finally {
      setIsExportingBatchPack(false);
    }
  }

  async function handleBatchRenderQueue() {
    const selectedClips = clips.filter((c) => selectedIds.has(c.id));
    if (selectedClips.length === 0 || batchRenderState?.active) return;

    const controller = new AbortController();
    batchAbortRef.current = controller;
    const videoBlobsByClipId: Record<string, Blob> = {};

    try {
      for (let i = 0; i < selectedClips.length; i++) {
        if (controller.signal.aborted) break;
        const clip = selectedClips[i];
        setBatchRenderState({
          active: true,
          currentIdx: i + 1,
          total: selectedClips.length,
          currentHook: clip.hook,
          itemProgress: 0,
        });

        const baseScript = buildDefaultScriptFromClip({
          hook: clip.hook,
          transcript: clip.transcriptSnippet || clip.caption,
          durationSec: Math.min(34, Math.max(12, clip.durationSec || 16)),
          topic: clip.topic,
          style: pickBestStyleForTopic(clip.topic),
        });
        const script =
          clip.storyboardScenes && clip.storyboardScenes.length === 4
            ? { ...baseScript, scenes: clip.storyboardScenes }
            : baseScript;

        let audioBuffer: AudioBuffer | null = null;
        let waveformPeaks: number[] | null = null;
        let syncedScript = script;
        try {
          audioBuffer = await synthesizeStudioAudioBed(script, clip.topic);
          waveformPeaks = computeWaveformPeaks(audioBuffer.getChannelData(0), 64);
          const bounds = detectSceneBoundariesFromPeaks(waveformPeaks, script.durationSec);
          syncedScript = {
            ...script,
            scenes: applyBoundariesToScenes(script.scenes, bounds),
          };
        } catch {
          // Proceed silently without audio bed if browser restricts OfflineAudioContext
        }

        const blob = await renderReelToWebm(syncedScript, {
          width: 720,
          height: 1280,
          fps: 24,
          topicTag: TOPIC_META[clip.topic].tag,
          audioBuffer,
          audioVolume: 0.9,
          waveformPeaks,
          signal: controller.signal,
          onProgress: (ratio) => {
            setBatchRenderState((prev) =>
              prev ? { ...prev, itemProgress: Math.round(ratio * 100) } : null
            );
          },
        });
        videoBlobsByClipId[clip.id] = blob;
      }

      if (!controller.signal.aborted && Object.keys(videoBlobsByClipId).length > 0) {
        const zipName = await exportBatchPostPackZip(selectedClips, videoBlobsByClipId);
        onNotify(
          isAr
            ? `تم إنتاج وتصدير ${Object.keys(videoBlobsByClipId).length} فيديوهات في ${zipName}`
            : `Rendered ${Object.keys(videoBlobsByClipId).length} videos & exported ${zipName}`,
          'success'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (controller.signal.aborted || msg.toLowerCase().includes('cancelled')) {
        onNotify(
          isAr ? 'تم إلغاء الإنتاج الجماعي.' : 'Batch render queue cancelled.',
          'info'
        );
      } else {
        onNotify(
          isAr ? 'حدث خطأ أثناء الإنتاج الجماعي.' : `Batch render failed: ${msg || 'Unknown error'}`,
          'error'
        );
      }
    } finally {
      batchAbortRef.current = null;
      setBatchRenderState(null);
    }
  }

  const totalViews = clips.reduce((sum, c) => sum + c.views, 0);
  const topicOrder: Array<Exclude<TopicId, 'other'>> = ['cosmos', 'morality', 'evolution', 'miracles'];
  const maxComments = Math.max(1, ...topicOrder.map((t) => winner.totals[t] ?? 0));
  const recentLogs = logs.slice(0, 5);

  function handleCopyText(id: string, text: string, label: string) {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    onNotify(label, 'success');
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  }

  function handleConfirmPublish(clip: ClipItem) {
    const clean = permalinkInput.trim();
    if (clean && !isSafeHttpUrl(clean)) {
      setPermalinkError(
        uiLanguage === 'ar'
          ? 'أدخل رابط https:// صالح أو اتركه فارغاً.'
          : 'Enter a valid https:// Instagram Reel URL (or leave empty).'
      );
      return;
    }
    const parsedCpm = cpmInput.trim() === '' ? clip.cpmUsd : Number(cpmInput);
    onUpdateClipStatus(clip.id, 'published', {
      permalink: clean || clip.permalink,
      campaignName: campaignInput.trim() || clip.campaignName,
      cpmUsd:
        parsedCpm !== undefined && Number.isFinite(parsedCpm) && parsedCpm > 0
          ? parsedCpm
          : undefined,
      startTimer: true,
    });
    setPublishingClipId(null);
    setPermalinkInput('');
    setCampaignInput('');
    setCpmInput('');
    setPermalinkError(null);
  }

  function statusLabel(status: ClipStatus): string {
    if (status === 'review') return copy.needsReviewLabel;
    if (status === 'scheduled') return copy.scheduledLabel;
    if (status === 'published') return copy.publishedLabel;
    if (status === 'rejected') return copy.rejectedLabel;
    return copy.blockedLabel;
  }

  function tabLabel(tab: 'all' | 'review' | 'scheduled' | 'published' | 'rejected'): string {
    if (tab === 'all') return copy.allTab;
    if (tab === 'review') return copy.reviewTab;
    if (tab === 'scheduled') return copy.scheduledTab;
    if (tab === 'published') return copy.publishedTab;
    return copy.rejectedTab;
  }

  return (
    <div className="space-y-8">
      {/* Page Title & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50 text-balance">
            {copy.dashboardTitle}
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {uiLanguage === 'bilingual' && (
              <>
                <span dir="rtl" lang="ar">نظرة عامة</span>{' '}
              </>
            )}
            <span>
              {uiLanguage === 'bilingual' ? '· ' : ''}
              {copy.dashboardSubtitle}
              {lastRunAt ? ` · ${lastRunAt}` : ''}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={onToggleColorMode}
            aria-label={colorMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            {colorMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {onGenerateWeekQueue && (
            <button
              id="btn-generate-week"
              type="button"
              onClick={onGenerateWeekQueue}
              title={copy.generateThisWeekHint}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CalendarDays className="w-4 h-4" aria-hidden="true" />
              {copy.generateThisWeek}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenMomentFinder}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-900 dark:text-neutral-100 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
            {copy.findMoments}
          </button>

          <button
            type="button"
            onClick={onOpenVideoGenerator}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-900 dark:text-neutral-100 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Film className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
            {copy.aiVideo}
          </button>

          <button
            type="button"
            onClick={onRunFlow}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-900 dark:text-neutral-100 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
            {copy.runFlow}
          </button>
        </div>
      </div>

      {/* 4 KPI Stat Cards */}
      <section aria-label="Key metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-2">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {copy.clipsToday}
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50">
            {counts.scheduled}
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            {counts.review} {copy.needsReviewLabel} · {copy.dailyTarget}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-2">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {copy.clipsThisWeek}
          </div>
          <div className="text-3xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50">
            {counts.all}
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            {counts.published} {copy.publishedLabel} · {counts.scheduled} {copy.scheduledLabel}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-2">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {copy.totalViews}
          </div>
          <div dir="ltr" className="text-3xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50">
            {totalViews.toLocaleString()}
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            {copy.trackedReachOnly}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-2">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {copy.topTopic}
          </div>
          <div className="text-2xl font-bold text-neutral-900 dark:text-neutral-50 truncate">
            {uiLanguage === 'ar' && winner.theme !== 'any'
              ? TOPIC_META[winner.theme].labelAr
              : winner.label}
          </div>
          <div dir="ltr" className="text-xs text-emerald-700 dark:text-emerald-400 font-medium font-mono tabular-nums">
            {winner.comments} {copy.commentsLabel} · {activeTheme}
          </div>
        </div>
      </section>

      {/* Unified Content Rewards & Whop Payouts Sync */}
      <RewardsSyncCard
        clips={clips}
        uiLanguage={uiLanguage}
        onApplyWhopUpdates={onApplyWhopUpdates}
        onApplyCrUpdates={onApplyCrUpdates}
        onNotify={onNotify}
      />

      {/* Campaign Deadline Alerts Banner */}
      {deadlineAlerts.length > 0 && (
        <section
          aria-label={isAr ? 'تنبيهات مواعيد تسليم الحملات' : 'Campaign deadline alerts'}
          className="rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Clock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                {isAr
                  ? `${deadlineAlerts.length} حملات بانتظار تسليم الرابط المباشر`
                  : `${deadlineAlerts.length} published campaign clip${deadlineAlerts.length === 1 ? '' : 's'} awaiting link submission`}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-amber-800 dark:text-amber-300">
                {deadlineAlerts.slice(0, 3).map((alert) => (
                  <span key={alert.clipId} className="inline-flex items-center gap-1.5">
                    <span className="font-medium truncate max-w-[180px]">
                      {alert.campaignName || alert.hook}
                    </span>
                    <span
                      dir="ltr"
                      className={`font-mono font-semibold ${
                        alert.expired ? 'text-red-700 dark:text-red-400' : ''
                      }`}
                    >
                      {alert.expired ? copy.deadlineExpired : alert.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdateSubmissionStatus(alert.clipId, 'submitted')}
                      className="underline font-semibold hover:opacity-80 cursor-pointer"
                    >
                      {isAr ? 'تم التسليم' : 'Mark sent'}
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Reels Review & Lifecycle Queue */}
        <section className="lg:col-span-7 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 space-y-3">
            <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
                  {copy.scheduledReels}
                </h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span>{copy.reelsQueueHint}</span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    ({calendarSlots.join(' · ')})
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center rounded-lg bg-neutral-100 dark:bg-neutral-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setQueueView('list')}
                    aria-label={isAr ? 'عرض القائمة' : 'List view'}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      queueView === 'list'
                        ? 'bg-white dark:bg-[#1D2025] text-neutral-900 dark:text-white shadow-xs'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'قائمة' : 'List'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueueView('calendar')}
                    aria-label={isAr ? 'عرض التقويم الأسبوعي' : 'Weekly slot calendar'}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      queueView === 'calendar'
                        ? 'bg-white dark:bg-[#1D2025] text-neutral-900 dark:text-white shadow-xs'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'الأسبوع' : 'Week'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onNewClip}
                  className="text-xs font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  + {copy.newClip}
                </button>
              </div>
            </div>

            {/* Content Type Filter Bar (Debates / Clipping / UGC) */}
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 overflow-x-auto">
              {([
                {
                  id: 'all',
                  label: isAr ? 'الكل' : 'All types',
                  activeClass: 'bg-white dark:bg-[#1D2025] text-neutral-900 dark:text-white shadow-xs',
                },
                {
                  id: 'debate',
                  label: isAr ? 'نقاشات' : 'Debates',
                  activeClass: 'bg-blue-600 text-white shadow-xs',
                },
                {
                  id: 'campaign_clipping',
                  label: isAr ? 'قصّ' : 'Clipping',
                  activeClass: 'bg-purple-600 text-white shadow-xs',
                },
                {
                  id: 'campaign_ugc',
                  label: 'UGC',
                  activeClass: 'bg-amber-600 text-white shadow-xs',
                },
              ] as const).map((tab) => {
                const active = workflowFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setWorkflowFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? tab.activeClass
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}{' '}
                    <span className="font-mono tabular-nums opacity-75">
                      {workflowCounts[tab.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Interactive Lifecycle Filter Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 overflow-x-auto">
                {STATUS_TABS.map((tab) => {
                  const active = statusFilter === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setStatusFilter(tab)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-[#1D2025] text-neutral-900 dark:text-white shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                      }`}
                    >
                      {tabLabel(tab)} <span className="font-mono tabular-nums opacity-70">{counts[tab]}</span>
                    </button>
                  );
                })}
              </div>

              {queueView === 'list' && visibleClips.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectReview}
                    className="font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    {isAr ? 'تحديد المراجعة' : 'Select review'}
                  </button>
                  <span className="text-neutral-300 dark:text-neutral-700">·</span>
                  <button
                    type="button"
                    onClick={handleToggleSelectAllVisible}
                    className="font-medium text-neutral-600 dark:text-neutral-400 hover:underline cursor-pointer"
                  >
                    {visibleClips.every((c) => selectedIds.has(c.id))
                      ? isAr
                        ? 'إلغاء الكل'
                        : 'Clear'
                      : isAr
                        ? 'تحديد الكل'
                        : 'Select all'}
                  </button>
                </div>
              )}
            </div>

            {/* Bulk Approve & Batch Production Action Bar */}
            {selectedIds.size > 0 && (
              <div className="rounded-lg border border-[#E8590C]/35 bg-[#E8590C]/[0.06] px-3 py-2 flex flex-col gap-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {selectedIds.size} {isAr ? 'مقاطع محددة' : 'selected'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    aria-label={isAr ? 'مسح التحديد' : 'Clear selection'}
                    className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleBulkStatus('scheduled')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'اعتماد وجدولة الكل' : 'Approve & Schedule'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportBatchPack}
                    disabled={isExportingBatchPack}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-[#15171A] border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    {isExportingBatchPack ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Archive className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                    )}
                    {isAr ? 'حزمة النشر (.zip)' : 'Export Pack (.zip)'}
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchRenderQueue}
                    disabled={Boolean(batchRenderState?.active)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#E8590C] hover:bg-[#D04E09] text-white font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    {batchRenderState?.active ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {isAr ? 'إنتاج الكل (.zip)' : 'Batch Render (.zip)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchPublishOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 font-semibold cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'نشر الكل' : 'Batch Publish'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBulkStatus('rejected')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-medium cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'رفض' : 'Reject'}
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDelete}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr ? 'حذف' : 'Delete'}
                  </button>
                </div>

                {batchRenderState?.active && (
                  <div className="pt-2 border-t border-[#E8590C]/20 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span dir="auto" className="bidi-text text-neutral-800 dark:text-neutral-200 font-medium truncate">
                        {isAr
                          ? `جاري الإنتاج ${batchRenderState.currentIdx}/${batchRenderState.total}: ${batchRenderState.currentHook}`
                          : `Rendering ${batchRenderState.currentIdx}/${batchRenderState.total}: ${batchRenderState.currentHook}`}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span dir="ltr" className="font-mono tabular-nums font-bold text-[#E8590C]">
                          {batchRenderState.itemProgress}%
                        </span>
                        <button
                          type="button"
                          onClick={() => batchAbortRef.current?.abort()}
                          className="text-red-700 dark:text-red-400 hover:underline font-semibold cursor-pointer"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                      <div
                        className="h-full bg-[#E8590C] transition-all"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              ((batchRenderState.currentIdx - 1 + batchRenderState.itemProgress / 100) /
                                Math.max(1, batchRenderState.total)) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {queueView === 'calendar' ? (
            <div className="p-4 overflow-x-auto">
              <div className="min-w-[660px] space-y-2">
                <div className="grid grid-cols-[62px_repeat(7,minmax(0,1fr))] gap-1.5 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                  <div className="px-1 py-1 text-center">{isAr ? 'الوقت' : 'GMT+1'}</div>
                  {calendarDays.map((d) => (
                    <div key={d.index} className="px-1 py-1 text-center text-neutral-700 dark:text-neutral-300">
                      {d.label}
                    </div>
                  ))}
                </div>

                {calendarSlots.map((slot) => (
                  <div key={slot} className="grid grid-cols-[62px_repeat(7,minmax(0,1fr))] gap-1.5 items-stretch">
                    <div
                      dir="ltr"
                      className="rounded-lg bg-neutral-50 dark:bg-[#0D0E10] border border-neutral-200/70 dark:border-neutral-800 px-1.5 py-2.5 flex items-center justify-center font-mono text-[11px] font-bold text-[#E8590C] tabular-nums"
                    >
                      {slot}
                    </div>
                    {calendarDays.map((d) => {
                      const itemsInCell = calendarMap.get(`${d.index}-${slot}`) ?? [];
                      return (
                        <div
                          key={d.index}
                          className="min-w-0 min-h-[78px] rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/40 dark:bg-[#0D0E10]/40 p-1.5 space-y-1.5 overflow-hidden"
                        >
                          {itemsInCell.length === 0 ? (
                            <div className="h-full flex items-center justify-center text-[10px] text-neutral-400 dark:text-neutral-600">
                              —
                            </div>
                          ) : (
                            itemsInCell.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => onEditClip(c)}
                                title={`${c.customTopicTag || TOPIC_META[c.topic].tag} — ${c.hook}`}
                                className={`w-full min-w-0 overflow-hidden text-start rounded-md px-1.5 py-1 text-[10px] border transition-colors cursor-pointer ${
                                  c.status === 'published'
                                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                                    : c.status === 'review'
                                      ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
                                      : c.status === 'rejected'
                                        ? 'border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/40 text-red-900 dark:text-red-300'
                                        : 'border-[#E8590C]/40 bg-white dark:bg-[#15171A] text-neutral-900 dark:text-neutral-100'
                                }`}
                              >
                                <div className="font-mono font-semibold text-[9px] opacity-80 truncate">
                                  {c.customTopicLabel || (isAr ? TOPIC_META[c.topic].labelAr : c.topic)}
                                </div>
                                <div dir="auto" className="bidi-text line-clamp-2 font-medium leading-tight break-words">
                                  {c.hook}
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : visibleClips.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                {copy.noClipsInTab}
              </p>
              <button
                type="button"
                onClick={onNewClip}
                className="px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {copy.newClip}
              </button>
            </div>
          ) : (
            <div>
              {(statusFilter === 'all' || statusFilter === 'review') && (
                <div className="md:hidden px-5 py-2 text-[11px] text-neutral-500 dark:text-neutral-400 bg-neutral-50/70 dark:bg-[#0D0E10]/60 border-b border-neutral-200/70 dark:border-neutral-800/70">
                  {copy.swipeHint}
                </div>
              )}
              {([
                {
                  id: 'debate' as StudioWorkflow,
                  label: isAr ? 'النقاشات' : 'Debates',
                  badgeLabel: isAr ? 'نقاش' : 'Debate',
                  dotClass: 'bg-blue-500',
                  badgeClass:
                    'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900/60',
                  emptyLabel: isAr ? 'لا توجد مقاطع نقاش ضمن هذا الفلتر.' : 'No debate clips match this filter.',
                },
                {
                  id: 'campaign_clipping' as StudioWorkflow,
                  label: isAr ? 'حملات القصّ (Clipping)' : 'Clipping Campaigns',
                  badgeLabel: isAr ? 'قصّ' : 'Clipping',
                  dotClass: 'bg-purple-500',
                  badgeClass:
                    'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-900/60',
                  emptyLabel: isAr ? 'لا توجد مقاطع قصّ ضمن هذا الفلتر.' : 'No clipping campaign clips match this filter.',
                },
                {
                  id: 'campaign_ugc' as StudioWorkflow,
                  label: isAr ? 'حملات UGC' : 'UGC Campaigns',
                  badgeLabel: 'UGC',
                  dotClass: 'bg-amber-500',
                  badgeClass:
                    'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-900/60',
                  emptyLabel: isAr ? 'لا توجد مقاطع UGC ضمن هذا الفلتر.' : 'No UGC campaign clips match this filter.',
                },
              ]).filter((sec) => workflowFilter === 'all' || workflowFilter === sec.id).map((sec) => {
                const sectionClips = groupedVisibleClips[sec.id];
                const isCollapsed = Boolean(collapsedSections[sec.id]);
                return (
                  <div key={sec.id} className="border-b border-neutral-200/80 dark:border-neutral-800/80 last:border-b-0">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsedSections((prev) => ({ ...prev, [sec.id]: !prev[sec.id] }))
                      }
                      className="w-full px-5 py-2.5 bg-neutral-50/90 dark:bg-[#0D0E10]/80 hover:bg-neutral-100/80 dark:hover:bg-neutral-900/70 flex items-center justify-between gap-2 text-start transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-neutral-400" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-neutral-400" aria-hidden="true" />
                        )}
                        <span className={`w-2 h-2 rounded-full ${sec.dotClass}`} aria-hidden="true" />
                        <span>{sec.label}</span>
                      </span>
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                        {sectionClips.length}
                      </span>
                    </button>
                    {!isCollapsed && (
                      sectionClips.length === 0 ? (
                        <div className="px-5 py-3.5 text-xs text-neutral-500 dark:text-neutral-400">
                          {sec.emptyLabel}
                        </div>
                      ) : (
                        <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800/70">
              {sectionClips.map((clip) => {
                const isPublishing = publishingClipId === clip.id;
                const safePermalink = clip.permalink && isSafeHttpUrl(clip.permalink) ? clip.permalink : null;
                const isChecked = selectedIds.has(clip.id);
                const canApprove = clip.status === 'review' || clip.status === 'rejected';
                const canReject = clip.status === 'review' || clip.status === 'scheduled';
                return (
                  <SwipeableClipCard
                    key={clip.id}
                    canApprove={canApprove}
                    canReject={canReject}
                    approveLabel={copy.swipeApprove}
                    rejectLabel={copy.swipeReject}
                    isRtl={isAr}
                    disabled={isPublishing}
                    onApprove={() => onUpdateClipStatus(clip.id, 'scheduled')}
                    onReject={() => onUpdateClipStatus(clip.id, 'rejected')}
                  >
                  <div
                    className={`px-5 py-4 space-y-3 transition-colors ${
                      isChecked
                        ? 'bg-[#E8590C]/[0.04] dark:bg-[#E8590C]/[0.08]'
                        : 'hover:bg-neutral-50/70 dark:hover:bg-neutral-900/35'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelected(clip.id)}
                          aria-label={`Select ${clip.hook}`}
                          className="mt-1 w-4 h-4 accent-[#E8590C] shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                            <span
                              className={`font-sans inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide ${sec.badgeClass}`}
                            >
                              {sec.badgeLabel}
                            </span>
                            <span className="inline-flex items-center gap-1 font-semibold text-neutral-900 dark:text-neutral-100">
                              <Clock className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                              {clip.scheduleSlot}
                            </span>
                          <span aria-hidden="true">·</span>
                          <span>{clip.durationSec}s</span>
                          <span aria-hidden="true">·</span>
                          <span>{clip.customTopicTag || TOPIC_META[clip.topic].tag}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-sans font-semibold ${
                              clip.status === 'published'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : clip.status === 'review'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : clip.status === 'rejected'
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            {statusLabel(clip.status)}
                          </span>
                        </div>
                        <div
                          dir="auto"
                          className="bidi-text text-sm font-semibold text-neutral-900 dark:text-neutral-100"
                        >
                          {clip.hook}
                        </div>
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                          {clip.sourceTitle} · {clip.timeRange}
                          {clip.comments > 0 ? ` · ${clip.comments} comments` : ''}
                        </div>
                        {decisionByClip[clip.id] && (
                          <div className="pt-0.5">
                            <AiDecisionBadge verdict={decisionByClip[clip.id]} isAr={isAr} compact />
                          </div>
                        )}
                        {clip.autoTags && (
                          <ClipAutoTagBadges autoTags={clip.autoTags} isAr={isAr} compact />
                        )}
                      </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewClip(clip)}
                          aria-label={`Preview ${clip.hook}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-semibold hover:opacity-90 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          {copy.preview}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportSinglePack(clip)}
                          disabled={exportingClipId === clip.id}
                          aria-label={`Export Post Pack for ${clip.hook}`}
                          title={isAr ? 'تحميل حزمة النشر (.zip)' : 'Export Post Pack (.zip)'}
                          className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                        >
                          {exportingClipId === clip.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Archive className="w-3.5 h-3.5 text-[#E8590C]" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleScoreClip(clip)}
                          disabled={scoringClipId === clip.id}
                          aria-label={`AI score ${clip.hook}`}
                          title={isAr ? 'تقييم الهوك والحياد بالذكاء الاصطناعي' : 'Score hook & neutrality with Decision AI'}
                          className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                        >
                          {scoringClipId === clip.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Gauge className="w-3.5 h-3.5 text-[#E8590C]" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAutoTagClip(clip)}
                          disabled={taggingClipId === clip.id}
                          aria-label={`Auto-tag ${clip.hook}`}
                          title={
                            isAr
                              ? 'وسم تلقائي للنص (حملة، منصات، شارات امتثال)'
                              : 'Auto-tag transcript (campaign tags, platforms & compliance badges)'
                          }
                          className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                        >
                          {taggingClipId === clip.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Tag className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditClip(clip)}
                          aria-label={`Edit ${clip.hook}`}
                          className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteClip(clip.id)}
                          aria-label={`Delete ${clip.hook}`}
                          className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-red-700 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Live Per-Platform Publish Status Badges */}
                    {clip.publishStatus && Object.keys(clip.publishStatus).length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                        {(['instagram', 'tiktok', 'youtube'] as const).map((p) => {
                          const rec = clip.publishStatus?.[p];
                          if (!rec) return null;
                          const label = p === 'instagram' ? 'IG' : p === 'tiktok' ? 'TT' : 'YT';
                          const tone =
                            rec.state === 'published'
                              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                              : rec.state === 'error'
                                ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300';
                          const stateWord =
                            rec.state === 'published'
                              ? 'live'
                              : rec.state === 'sent_to_inbox'
                                ? 'draft'
                                : rec.state;
                          return rec.permalink && isSafeHttpUrl(rec.permalink) ? (
                            <a
                              key={p}
                              href={rec.permalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-semibold hover:underline ${tone}`}
                            >
                              {label}: {stateWord}
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            <span
                              key={p}
                              title={rec.message}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-semibold ${tone}`}
                            >
                              {label}: {stateWord}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {/* Content Rewards Campaign Payout & 30m Timer Row */}
                    {clip.status === 'published' && (clip.campaignName || clip.cpmUsd || clip.submissionDeadlineAt) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-neutral-50 dark:bg-[#0D0E10] border border-neutral-200/80 dark:border-neutral-800 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2 text-neutral-700 dark:text-neutral-300">
                          {clip.campaignName && (
                            <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                              {clip.campaignName}
                            </span>
                          )}
                          {clip.cpmUsd ? (
                            <span dir="ltr" className="font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                              ${clip.cpmUsd.toFixed(2)} CPM
                            </span>
                          ) : null}
                          {(clip.payoutAmountUsd || clip.cpmUsd) ? (
                            <span dir="ltr" className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                              ${(clip.payoutAmountUsd ?? estimateClipPayoutUsd(clip.views, clip.cpmUsd)).toFixed(2)}{' '}
                              {clip.submissionStatus === 'paid' ? copy.paidLabel : copy.estimatedPayoutLabel}
                            </span>
                          ) : null}
                          {(() => {
                            const subStatus = clip.submissionStatus ?? 'not_submitted';
                            if (subStatus !== 'not_submitted') return null;
                            const cd = getSubmissionCountdown(clip.submissionDeadlineAt, nowMs);
                            if (!cd.active) return null;
                            return (
                              <span
                                className={`font-mono tabular-nums font-semibold ${
                                  cd.expired
                                    ? 'text-red-700 dark:text-red-400'
                                    : cd.secondsLeft < 600
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-[#C2410C] dark:text-[#FB923C]'
                                }`}
                              >
                                {cd.expired
                                  ? copy.deadlineExpired
                                  : `${copy.submitWithinPrefix} ${cd.label}`}
                              </span>
                            );
                          })()}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {(clip.submissionStatus ?? 'not_submitted') === 'not_submitted' && clip.permalink && (
                            <button
                              type="button"
                              disabled={submittingCrId === clip.id || taggingClipId === clip.id}
                              onClick={() => void handleSubmitClipToCr(clip)}
                              className={`inline-flex items-center gap-1 rounded disabled:opacity-50 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer ${
                                confirmedSubmitOverrideIds.has(clip.id)
                                  ? 'bg-amber-600 hover:bg-amber-700'
                                  : 'bg-[#E8590C] hover:bg-[#D04E09]'
                              }`}
                            >
                              {submittingCrId === clip.id || taggingClipId === clip.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Send className="w-3 h-3" aria-hidden="true" />
                              )}
                              {taggingClipId === clip.id
                                ? isAr
                                  ? 'فحص الامتثال...'
                                  : 'Checking...'
                                : confirmedSubmitOverrideIds.has(clip.id)
                                  ? isAr
                                    ? 'تأكيد التسليم'
                                    : 'Confirm Submit'
                                  : isAr
                                    ? 'تسليم لـ CR'
                                    : 'Submit to CR'}
                            </button>
                          )}
                          <select
                            aria-label={`Submission status for ${clip.hook}`}
                            value={clip.submissionStatus ?? 'not_submitted'}
                            onChange={(e) =>
                              onUpdateSubmissionStatus(clip.id, e.target.value as SubmissionStatus)
                            }
                            className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-[11px] font-medium text-neutral-800 dark:text-neutral-200"
                          >
                            <option value="not_submitted">{copy.submissionStatusNotSubmitted}</option>
                            <option value="submitted">{copy.submissionStatusSubmitted}</option>
                            <option value="approved">{copy.submissionStatusApproved}</option>
                            <option value="paid">{copy.submissionStatusPaid}</option>
                            <option value="rejected">{copy.submissionStatusRejected}</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {/* Lifecycle Action Row */}
                    <div className="flex flex-wrap items-center gap-2">
                      {(clip.status === 'review' || clip.status === 'rejected') && (
                        <button
                          type="button"
                          onClick={() => onUpdateClipStatus(clip.id, 'scheduled')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {copy.approve}
                        </button>
                      )}

                      {(clip.status === 'review' || clip.status === 'scheduled') && (
                        <button
                          type="button"
                          onClick={() => setDirectPublishClip(clip)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-white bg-[#E8590C] hover:bg-[#D04E09] cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" aria-hidden="true" />
                          {copy.publishBtn}
                        </button>
                      )}

                      {(clip.status === 'review' || clip.status === 'scheduled') && (
                        <button
                          type="button"
                          onClick={() => {
                            setPublishingClipId(clip.id);
                            setPermalinkInput(clip.permalink ?? '');
                            setCampaignInput(clip.campaignName ?? '');
                            setCpmInput(clip.cpmUsd ? String(clip.cpmUsd) : '');
                            setPermalinkError(null);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Link2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                          {copy.markPublished}
                        </button>
                      )}

                      {(clip.status === 'review' || clip.status === 'scheduled') && (
                        <button
                          type="button"
                          onClick={() => onUpdateClipStatus(clip.id, 'rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          {copy.reject}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setQuickShareClip(clip)}
                        aria-label={`Quick share ${clip.hook} to TikTok, Instagram, or YouTube`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-neutral-800 dark:text-neutral-100 border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                        {copy.quickShare}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            `cap-${clip.id}`,
                            `${clip.hook}\n\n${clip.caption}\n${clip.hashtags.join(' ')}`,
                            uiLanguage === 'ar' ? 'تم نسخ الوصف والهاشتاغات.' : 'Copied caption & hashtags.'
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        {copiedId === `cap-${clip.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {copy.copyCaption}
                      </button>

                      {safePermalink && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyText(
                                `link-${clip.id}`,
                                safePermalink,
                                uiLanguage === 'ar' ? 'تم نسخ رابط IG.' : 'Copied IG permalink for Content Rewards.'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-[#C2410C] dark:text-[#FB923C] hover:bg-[#E8590C]/10 cursor-pointer"
                          >
                            {copiedId === `link-${clip.id}` ? (
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {copy.copyIgLink}
                          </button>
                          <a
                            href={safePermalink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            {copy.openLink}
                          </a>
                        </>
                      )}
                    </div>

                    {/* Inline Mark Published / Permalink + Campaign Input */}
                    {isPublishing && (
                      <div className="pt-2 space-y-2 border-t border-neutral-200/70 dark:border-neutral-800/70">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="url"
                            dir="ltr"
                            value={permalinkInput}
                            onChange={(e) => {
                              setPermalinkInput(e.target.value);
                              setPermalinkError(null);
                            }}
                            placeholder="https://www.instagram.com/reel/..."
                            aria-label="Instagram Reel permalink"
                            className="sm:col-span-3 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-left text-neutral-900 dark:text-neutral-100"
                          />
                          <input
                            type="text"
                            dir="auto"
                            value={campaignInput}
                            onChange={(e) => setCampaignInput(e.target.value)}
                            placeholder={copy.campaignNamePlaceholder}
                            aria-label="Campaign name"
                            className="bidi-text sm:col-span-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                          />
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            dir="ltr"
                            value={cpmInput}
                            onChange={(e) => setCpmInput(e.target.value)}
                            placeholder={copy.cpmPlaceholder}
                            aria-label="Campaign CPM USD"
                            className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-left text-neutral-900 dark:text-neutral-100"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPublishingClipId(null);
                              setPermalinkError(null);
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs text-neutral-600 dark:text-neutral-300 cursor-pointer"
                          >
                            {copy.cancel}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmPublish(clip)}
                            className="px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs font-semibold cursor-pointer"
                          >
                            {copy.savePublished}
                          </button>
                        </div>
                        {permalinkError && (
                          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                            {permalinkError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  </SwipeableClipCard>
                );
              })}
                        </div>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Comments Analytics (Double Down Rule) */}
        <section className="lg:col-span-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-[200px]">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
                {copy.winningTopicTitle}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {copy.winningTopicHint}
                {autoTopicLock ? ` · ${copy.autoLockOn} (${topicWindowDays}d)` : ''}
              </p>
              {(() => {
                const linkedSource = weeklyThemeSourceId
                  ? sources.find((s) => s.id === weeklyThemeSourceId) ?? null
                  : null;
                if (!linkedSource) return null;
                const linkedWf = resolveStudioWorkflow(linkedSource);
                return (
                  <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-neutral-600 dark:text-neutral-300 max-w-full">
                    <Link2 className="w-3 h-3 text-[#E8590C] shrink-0" aria-hidden="true" />
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase shrink-0 ${
                        linkedWf === 'campaign_ugc'
                          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                          : linkedWf === 'campaign_clipping'
                            ? 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300'
                            : 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                      }`}
                    >
                      {linkedWf === 'campaign_ugc'
                        ? 'UGC'
                        : linkedWf === 'campaign_clipping'
                          ? isAr
                            ? 'قصّ'
                            : 'Clipping'
                          : isAr
                            ? 'نقاش'
                            : 'Debate'}
                    </span>
                    <span dir="auto" className="bidi-text truncate font-medium">
                      {linkedSource.title}
                    </span>
                  </div>
                );
              })()}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenTopicAutomation}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E8590C]/10 hover:bg-[#E8590C]/20 text-[#C2410C] dark:text-[#FB923C] text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                {copy.autoPlanTopics}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                theme.json
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="p-5 space-y-4">
            {topicOrder.map((topicKey) => {
              const count = winner.totals[topicKey] ?? 0;
              const pct = Math.round((count / maxComments) * 100);
              const isWinner = winner.theme === topicKey;
              return (
                <div key={topicKey} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">
                      {uiLanguage === 'ar'
                        ? TOPIC_META[topicKey].labelAr
                        : (
                          <>
                            {TOPIC_META[topicKey].label}{' '}
                            <span className="text-xs text-neutral-500 dark:text-neutral-400">
                              · {TOPIC_META[topicKey].labelAr}
                            </span>
                          </>
                        )}
                    </span>
                    <span className="font-mono tabular-nums text-xs text-neutral-600 dark:text-neutral-300">
                      {count} {copy.commentsLabel}{isWinner ? ` · ${copy.winnerLabel}` : ''}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isWinner ? 'bg-[#E8590C]' : 'bg-neutral-400 dark:bg-neutral-600'
                      }`}
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {campaignTopics.length > 0 && (
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                    {isAr ? 'مواضيع الحملات المضافة تلقائياً' : 'Campaign topics'}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenTopicAutomation}
                    className="text-[11px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline cursor-pointer"
                  >
                    {isAr ? 'توليد المزيد' : '+ Generate more'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {campaignTopics.slice(0, 8).map((ct) => (
                    <span
                      key={ct.id}
                      dir="ltr"
                      title={ct.campaignName ? `${ct.label} (${ct.campaignName})` : ct.label}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] text-[10px] font-mono font-semibold"
                    >
                      {ct.tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
              <span>{copy.nextWeekRule}</span>
              <span dir="ltr" className="font-mono text-neutral-900 dark:text-neutral-100">
                {`{"theme":"${winner.theme}"}`}
              </span>
            </div>

            {/* Content Rewards Payout Summary */}
            <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                {copy.payoutsTitle}
              </span>
              <span dir="ltr" className="font-mono tabular-nums text-neutral-600 dark:text-neutral-300">
                {payoutSummary.submittedCount} {copy.submittedLabel} ·{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  ${payoutSummary.paidUsd.toFixed(2)} {copy.paidLabel}
                </strong>{' '}
                · ${payoutSummary.estimatedUsd.toFixed(2)} {copy.estimatedPayoutLabel}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Recent Activity Log */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
            {copy.recentActivity}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('pipeline')}
            className="text-xs font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copy.navPipeline}
          </button>
        </div>

        <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800/70">
          {recentLogs.map((entry) => (
            <div
              key={entry.id}
              className="px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 text-xs"
            >
              <span className="font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-14 shrink-0">
                {entry.timestamp}
              </span>
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 w-40 shrink-0 truncate">
                {entry.nodeTitle}
              </span>
              <span
                dir="auto"
                className={`bidi-text flex-1 ${
                  entry.level === 'error'
                    ? 'text-red-700 dark:text-red-400 font-medium'
                    : entry.level === 'success'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-neutral-600 dark:text-neutral-300'
                }`}
              >
                {entry.message}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Preview Modal with SRT / ASS / job.json Exports */}
      {previewClip && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reel preview"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setPreviewClip(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 truncate">
                  {previewClip.sourceTitle}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                  Slot {previewClip.scheduleSlot} · {previewClip.timeRange} · {previewClip.durationSec}s
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewClip(null)}
                aria-label="Close preview"
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ReelPreview
              hook={previewClip.hook}
              transcript={previewClip.transcriptSnippet}
              durationSec={previewClip.durationSec}
              topicTag={TOPIC_META[previewClip.topic].tag}
              compact
            />

            <p dir="auto" className="bidi-text text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              {previewClip.caption}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => {
                  downloadTextFile(
                    `${previewClip.id}.srt`,
                    generateSrt(previewClip.transcriptSnippet, previewClip.durationSec)
                  );
                  onNotify(`Exported ${previewClip.id}.srt`, 'success');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                SRT
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadTextFile(
                    `${previewClip.id}.ass`,
                    generateAss(previewClip.hook, previewClip.transcriptSnippet, previewClip.durationSec)
                  );
                  onNotify(`Exported ${previewClip.id}.ass`, 'success');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                ASS
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadJson(
                    'job.json',
                    generateMakeClipJobJson({
                      id: previewClip.id,
                      startSec: previewClip.startSec,
                      endSec: previewClip.endSec,
                      hook: previewClip.hook,
                      topic: previewClip.topic,
                      caption: previewClip.caption,
                      scheduleSlot: previewClip.scheduleSlot,
                    })
                  );
                  onNotify('Exported job.json for make_clip.sh', 'success');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                job.json
              </button>
              <button
                type="button"
                onClick={() => setQuickShareClip(previewClip)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs font-semibold ms-auto cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                {copy.quickShare}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct Publish to Instagram / TikTok / YouTube Modal */}
      {directPublishClip && (
        <PublishClipModal
          clip={directPublishClip}
          source={sources?.find((s) => s.id === directPublishClip.sourceId) ?? null}
          isAr={isAr}
          bannedWords={bannedWords}
          neutralReplacements={neutralReplacements}
          onClose={() => setDirectPublishClip(null)}
          onOpenSettings={() => {
            setDirectPublishClip(null);
            onNavigate('settings');
          }}
          onPublished={(clipId, permalink) => {
            onUpdateClipStatus(clipId, 'published', {
              permalink,
              startTimer: true,
            });
          }}
          onUpdatePublishStatus={onUpdateClipPublishStatus}
          onNotify={onNotify}
        />
      )}

      {/* Batch Publish Queue Modal */}
      {batchPublishOpen && selectedIds.size > 0 && (
        <BatchPublishModal
          clips={clips.filter((c) => selectedIds.has(c.id))}
          isAr={isAr}
          onClose={() => setBatchPublishOpen(false)}
          onPublished={(clipId, permalink) => {
            onUpdateClipStatus(clipId, 'published', {
              permalink,
              startTimer: true,
            });
          }}
          onUpdatePublishStatus={onUpdateClipPublishStatus}
          onNotify={onNotify}
        />
      )}

      {/* Quick Share Sheet for TikTok, Instagram, and YouTube */}
      {quickShareClip && (
        <QuickShareModal
          clip={quickShareClip}
          isAr={isAr}
          socialLinks={socialLinks}
          onClose={() => setQuickShareClip(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
