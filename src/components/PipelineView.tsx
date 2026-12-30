import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  LayoutGrid,
  Loader2,
  Maximize2,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createDefaultNodes, TOPIC_META } from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  CustomTopic,
  FlowLogEntry,
  PipelineNode,
  SourceItem,
} from '../types/clipflow';
import { deriveCampaignTopicsFromSource } from '../utils/campaignTopics';
import { evaluateClipAgainstCampaignRules } from '../utils/campaign';
import {
  applyNeutralReplacements,
  checkDuplicateHook,
  checkNeutrality,
  chunkCaptions,
  computeAutoLayoutNodes,
  exportN8nWorkflow,
  exportWindmillFlow,
  getSubmissionCountdown,
  pickNextPermittedSource,
  validateHook,
} from '../utils/clipflow';
import { buildQuickSharePayload } from '../utils/fastLinks';
import { inferTopicFromText } from '../utils/offlineFallback';
import { buildClipFromPipelineRun } from '../utils/postPack';
import { computeWinningTopicForWindow } from '../utils/topicAutomation';
import { isDirectVideoUrl } from '../utils/videoLinks';
import { buildDefaultScriptFromClip } from '../utils/videoRenderer';
import type { CopyBundle } from '../utils/i18n';
import { downloadJson } from '../utils/storage';
import type { AiDecisionVerdict } from '../utils/aiHelpers';
import {
  applyCampaignAutoFixes,
  evaluateAutoApproval,
  pickBestOpenSlotPerPlatform,
  resolveAutomationConfig,
} from '../utils/automationHelpers';
import { partitionReferenceMaterials } from '../utils/referenceMaterials';
import { mergeAutoTagsIntoHashtags } from '../utils/autoTagHelpers';
import type { ClipAutoTagResult } from '../types/clipflow';
import { ClipAutoTagBadges } from './ClipAutoTagBadges';
import { PipelineAutomationBar } from './PipelineAutomationBar';

function getBlockedSubtitle(kind: PipelineNode['kind']): string {
  switch (kind) {
    case 'sources':
      return 'Blocked — no permitted source';
    case 'hook':
      return 'Blocked — hook rules failed';
    case 'duplicate_check':
      return 'Blocked — duplicate hook';
    case 'neutrality':
      return 'Blocked — banned word';
    case 'campaign_check':
      return 'Blocked — campaign rule failed';
    case 'approval_gate':
      return 'Paused — awaiting review';
    case 'error_handler':
      return 'Alert — check failure details';
    default:
      return 'Blocked';
  }
}

interface PipelineViewProps {
  nodes: PipelineNode[];
  sources: SourceItem[];
  clips: ClipItem[];
  campaignTopics?: CustomTopic[];
  settings: ClipFlowSettings;
  logs: FlowLogEntry[];
  copy: CopyBundle;
  autoRunSignal: number;
  onUpdateNodes: (nodes: PipelineNode[]) => void;
  onAppendLog: (entry: Omit<FlowLogEntry, 'id' | 'timestamp'>) => void;
  onAddCampaignTopics?: (topics: CustomTopic[]) => void;
  onApplyWinningTheme: (theme: ClipFlowSettings['theme']) => void;
  onCreateClipFromRun?: (clip: ClipItem) => void;
  onUpdateClipAutoTags?: (clipId: string, autoTags: ClipAutoTagResult) => void;
  onOpenDashboard?: () => void;
  onOpenTopicAutomation?: () => void;
  onUpdateSettings?: (settings: ClipFlowSettings) => void;
  onOpenSettings?: () => void;
  onMarkRunComplete: () => void;
}

const NODE_WIDTH = 264;
const NODE_HEIGHT = 104;

export function PipelineView({
  nodes,
  sources,
  clips,
  campaignTopics = [],
  settings,
  logs,
  copy,
  autoRunSignal,
  onUpdateNodes,
  onAppendLog,
  onAddCampaignTopics,
  onApplyWinningTheme,
  onCreateClipFromRun,
  onUpdateClipAutoTags,
  onOpenDashboard,
  onOpenTopicAutomation,
  onUpdateSettings,
  onOpenSettings,
  onMarkRunComplete,
}: PipelineViewProps) {
  const isAr = settings.uiLanguage === 'ar';
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [lastBlockedMsg, setLastBlockedMsg] = useState<string | null>(null);
  const [createdClipInfo, setCreatedClipInfo] = useState<ClipItem | null>(null);
  const [zoom, setZoom] = useState(1);
  const [autoFit, setAutoFit] = useState(true);
  const [dragState, setDragState] = useState<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const runTimerRef = useRef<number[]>([]);
  const lastHandledAutoRunRef = useRef(0);

  const orderedNodes = useMemo(
    () => [...nodes].sort((a, b) => a.order - b.order),
    [nodes]
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  const hookNode = nodes.find((n) => n.kind === 'hook');
  const neutralityNode = nodes.find((n) => n.kind === 'neutrality');
  const duplicateNode = nodes.find((n) => n.kind === 'duplicate_check');
  const activeHook = String(hookNode?.config.sample_hook ?? clips[0]?.hook ?? '');
  const activeHookMaxChars = Number(hookNode?.config.max_chars ?? 80) || 80;
  const activeCaption = String(neutralityNode?.config.sample_caption ?? clips[0]?.caption ?? '');
  const permittedSource = useMemo(() => pickNextPermittedSource(sources), [sources]);

  const liveNeutrality = useMemo(
    () => checkNeutrality(activeHook, activeCaption, settings.bannedWords, settings.neutralReplacements),
    [activeHook, activeCaption, settings.bannedWords, settings.neutralReplacements]
  );

  const liveHookCheck = useMemo(
    () => validateHook(activeHook, settings.bannedWords, activeHookMaxChars, settings.neutralReplacements),
    [activeHook, settings.bannedWords, activeHookMaxChars, settings.neutralReplacements]
  );

  const liveDuplicateCheck = useMemo(() => {
    const threshold = Number(duplicateNode?.config.similarity_threshold ?? 0.8);
    const ignoreRejected = duplicateNode?.config.ignore_rejected !== false;
    return checkDuplicateHook(activeHook, clips, threshold, ignoreRejected);
  }, [activeHook, clips, duplicateNode]);

  const liveCampaignChecks = useMemo(() => {
    if (!permittedSource?.campaignRules) return null;
    const durationSec = Math.min(40, Math.max(15, clips[0]?.durationSec ?? 34));
    return evaluateClipAgainstCampaignRules(
      { hook: activeHook, caption: activeCaption, durationSec },
      permittedSource.campaignRules,
      settings.bannedWords,
      settings.neutralReplacements
    );
  }, [permittedSource, activeHook, activeCaption, clips, settings.bannedWords, settings.neutralReplacements]);

  const liveQueueStats = useMemo(() => {
    const reviewCount = clips.filter((c) => c.status === 'review').length;
    const scheduledCount = clips.filter((c) => c.status === 'scheduled').length;
    const publishedCampaignPending = clips.filter(
      (c) =>
        c.status === 'published' &&
        Boolean(c.campaignName) &&
        (c.submissionStatus ?? 'not_submitted') === 'not_submitted'
    );
    const expiredPending = publishedCampaignPending.filter(
      (c) => getSubmissionCountdown(c.submissionDeadlineAt).expired
    );
    const urgentPending = publishedCampaignPending.filter((c) => {
      const cd = getSubmissionCountdown(c.submissionDeadlineAt);
      return cd.active && !cd.expired && cd.secondsLeft <= 600;
    });
    return {
      reviewCount,
      scheduledCount,
      pendingSubmissionCount: publishedCampaignPending.length,
      expiredSubmissionCount: expiredPending.length,
      urgentSubmissionCount: urgentPending.length,
    };
  }, [clips]);

  const liveCrossPublish = useMemo(() => {
    const sample = {
      hook: activeHook,
      caption: activeCaption,
      hashtags: clips[0]?.hashtags ?? ['#debate'],
      permalink: clips[0]?.permalink,
    };
    return {
      tiktok: buildQuickSharePayload(sample, 'tiktok'),
      youtube: buildQuickSharePayload(sample, 'youtube'),
    };
  }, [activeHook, activeCaption, clips]);

  const canvasBounds = useMemo(() => {
    const maxX = Math.max(960, ...nodes.map((n) => n.x + NODE_WIDTH + 28));
    const maxY = Math.max(460, ...nodes.map((n) => n.y + NODE_HEIGHT + 36));
    return { width: maxX, height: maxY };
  }, [nodes]);

  function fitCanvasToViewport() {
    const el = viewportRef.current;
    if (!el) return;
    const availW = el.clientWidth;
    if (availW <= 0) return;
    const fit = Math.min(1, Math.max(0.45, Math.floor((availW / canvasBounds.width) * 100) / 100));
    setZoom(fit);
  }

  useEffect(() => {
    if (!autoFit) return;
    fitCanvasToViewport();
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fitCanvasToViewport());
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFit, canvasBounds.width, selectedNodeId]);

  useEffect(() => {
    return () => {
      runTimerRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  useEffect(() => {
    if (autoRunSignal > 0 && autoRunSignal !== lastHandledAutoRunRef.current) {
      lastHandledAutoRunRef.current = autoRunSignal;
      handleRunFlow();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRunSignal]);

  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e: PointerEvent) => {
      const safeZoom = Math.max(0.25, zoom);
      const dx = (e.clientX - dragState.startX) / safeZoom;
      const dy = (e.clientY - dragState.startY) / safeZoom;
      const moved = dragState.moved || Math.abs(e.clientX - dragState.startX) > 4 || Math.abs(e.clientY - dragState.startY) > 4;
      const nextX = Math.max(12, Math.round(dragState.origX + dx));
      const nextY = Math.max(12, Math.round(dragState.origY + dy));

      setDragState((prev) => (prev ? { ...prev, moved } : null));
      onUpdateNodes(
        nodes.map((n) => (n.id === dragState.id ? { ...n, x: nextX, y: nextY } : n))
      );
    };

    const handleUp = () => {
      if (!dragState.moved) {
        setSelectedNodeId(dragState.id);
      }
      setDragState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragState, nodes, onUpdateNodes, zoom]);

  function clearTimers() {
    runTimerRef.current.forEach((id) => window.clearTimeout(id));
    runTimerRef.current = [];
  }

  function handleRunFlow() {
    if (isRunning) return;
    clearTimers();
    setIsRunning(true);
    setLastBlockedMsg(null);
    setCreatedClipInfo(null);

    const sequence = [...nodes].sort((a, b) => a.order - b.order);
    const nextSource = pickNextPermittedSource(sources);
    const autoCfg = resolveAutomationConfig(settings);

    // Optional Auto-Fix: apply neutral replacements + append missing campaign required hashtags
    const autoFixed = autoCfg.autoFixNeutralityAndTags
      ? applyCampaignAutoFixes({
          hook: activeHook,
          caption: activeCaption,
          requiredHashtags: nextSource?.campaignRules?.requiredHashtags,
          neutralReplacements: settings.neutralReplacements,
        })
      : { hook: activeHook, caption: activeCaption, replacedTerms: [], addedHashtags: [] };
    const effectiveHook = autoFixed.hook;
    const effectiveCaption = autoFixed.caption;

    if (autoFixed.replacedTerms.length > 0 || autoFixed.addedHashtags.length > 0) {
      const notes: string[] = [];
      if (autoFixed.replacedTerms.length > 0) {
        notes.push(`replaced ${autoFixed.replacedTerms.join(', ')}`);
      }
      if (autoFixed.addedHashtags.length > 0) {
        notes.push(`added ${autoFixed.addedHashtags.join(' ')}`);
      }
      onAppendLog({
        nodeTitle: 'Auto-Fix',
        level: 'info',
        message: `Applied auto-fixes: ${notes.join(' · ')}.`,
      });
    }

    const neutrality = checkNeutrality(
      effectiveHook,
      effectiveCaption,
      settings.bannedWords,
      settings.neutralReplacements
    );
    const hookValidation = validateHook(
      effectiveHook,
      settings.bannedWords,
      activeHookMaxChars,
      settings.neutralReplacements
    );
    const winner = computeWinningTopicForWindow(clips, settings.topicWindowDays);
    const errorHandlerNode = sequence.find((n) => n.kind === 'error_handler');
    let generatedClip: ClipItem | null = null;
    let detectedTopic = settings.theme === 'any' ? 'cosmos' : settings.theme;
    let campaignHardFail = false;
    let liveTranscript: string | null = null;
    let decisionVerdict: AiDecisionVerdict | null = null;
    let sampleTranscript =
      clips.find((c) => c.sourceId === nextSource?.id)?.transcriptSnippet ??
      clips[0]?.transcriptSnippet ??
      `${effectiveHook} ${effectiveCaption}`;

    // Fire-and-forget async helpers kicked off at run start so they resolve smoothly during animation
    const parts = partitionReferenceMaterials(nextSource?.campaignRules?.referenceMaterials);
    const directMediaUrl =
      (nextSource?.url && isDirectVideoUrl(nextSource.url) ? nextSource.url : null) ??
      parts.directVideos[0]?.url ??
      null;

    const transcribePromise: Promise<string | null> =
      autoCfg.autoTranscribeSource && directMediaUrl && directMediaUrl.startsWith('https://')
        ? fetch('/api/ai/transcribe-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: directMediaUrl,
              language:
                settings.uiLanguage === 'ar'
                  ? 'ar'
                  : settings.uiLanguage === 'en'
                    ? 'en'
                    : 'auto',
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { transcript?: string } | null) =>
              d?.transcript ? String(d.transcript).trim() : null
            )
            .catch(() => null)
        : Promise.resolve(null);

    const decisionPromise: Promise<AiDecisionVerdict | null> =
      autoCfg.autoScoreDecision && nextSource
        ? fetch('/api/ai/decide', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              kind: nextSource.campaignRules ? 'campaign' : 'clip',
              title: nextSource.title,
              hook: effectiveHook,
              caption: effectiveCaption,
              license: nextSource.license,
              rulesSummary: nextSource.campaignRules?.rulesSummary ?? '',
              url: nextSource.url,
              hasVideo: Boolean(directMediaUrl),
              hasImages: parts.directImages.length > 0,
              permissionFlag: nextSource.permission,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { verdict?: AiDecisionVerdict } | null) => d?.verdict ?? null)
            .catch(() => null)
        : Promise.resolve(null);

    let autoTagResult: ClipAutoTagResult | null = null;

    transcribePromise.then((t) => {
      if (t) {
        liveTranscript = t;
        sampleTranscript = t;
      }
    });
    decisionPromise.then((v) => {
      if (v) decisionVerdict = v;
    });

    const autoTagPromise: Promise<ClipAutoTagResult | null> =
      autoCfg.autoFixNeutralityAndTags && nextSource
        ? transcribePromise
            .then((maybeLive) =>
              fetch('/api/ai/auto-tag', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  transcript: maybeLive || sampleTranscript,
                  hook: effectiveHook,
                  caption: effectiveCaption,
                  campaignName: nextSource.campaignRules?.title ?? '',
                  rulesSummary: nextSource.campaignRules?.rulesSummary ?? '',
                  requiredHashtags: nextSource.campaignRules?.requiredHashtags ?? [],
                  bannedWords: settings.bannedWords,
                }),
              })
            )
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { autoTags?: ClipAutoTagResult } | null) => d?.autoTags ?? null)
            .catch(() => null)
        : Promise.resolve(null);

    autoTagPromise.then((tags) => {
      if (tags) autoTagResult = tags;
    });

    let working: PipelineNode[] = sequence.map((n) => ({
      ...n,
      status: 'idle',
      lastMessage: undefined,
    }));
    onUpdateNodes(working);

    const stepDelay = 240;
    let stopAtIndex: number | null = null;

    const blockAt = (idx: number, node: PipelineNode, msg: string) => {
      stopAtIndex = idx;
      clearTimers();
      setLastBlockedMsg(msg);
      working = working.map((n, i) =>
        i === idx
          ? { ...n, status: 'blocked', lastMessage: msg }
          : i > idx
            ? { ...n, status: 'skipped' }
            : n
      );
      onUpdateNodes(working);
      onAppendLog({ nodeTitle: node.title, level: 'error', message: msg });
      if (errorHandlerNode && errorHandlerNode.config.fallback_to_review !== false) {
        const retries = Math.max(0, Number(errorHandlerNode.config.max_retries ?? 2) || 0);
        const channel = String(errorHandlerNode.config.alert_channel ?? 'in_app');
        onAppendLog({
          nodeTitle: errorHandlerNode.title,
          level: 'warn',
          message: `Fallback active: ${retries} retry attempt(s), alert via ${channel}, keeping draft in Review queue.`,
        });
      }
      if (autoCfg.webhookEnabled && autoCfg.alertOnPublishFailure && autoCfg.webhookUrl.startsWith('https://')) {
        fetch('/api/automation/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            webhookUrl: autoCfg.webhookUrl,
            event: 'pipeline_blocked',
            title: `Pipeline blocked at ${node.title}`,
            message: msg,
            campaignName: nextSource?.campaignRules?.title,
          }),
        }).catch(() => {});
      }
      setSelectedNodeId(node.id);
      setIsRunning(false);
      onMarkRunComplete();
    };

    sequence.forEach((node, idx) => {
      const tStart = window.setTimeout(() => {
        if (stopAtIndex !== null) return;
        working = working.map((n) =>
          n.id === node.id ? { ...n, status: 'running' } : n
        );
        onUpdateNodes(working);
      }, idx * stepDelay);

      const tEnd = window.setTimeout(() => {
        if (stopAtIndex !== null && idx > stopAtIndex) return;

        // Real permitted-source gate on Node 2
        if (node.kind === 'sources' && !nextSource) {
          blockAt(idx, node, 'Stopped: no source with permission == true and status == new.');
          return;
        }

        // Strict hook rules gate
        if (node.kind === 'hook' && !hookValidation.valid) {
          blockAt(idx, node, `Blocked on hook step: ${hookValidation.issues.join(' ')}`);
          return;
        }

        // Duplicate hook check gate (warns by default, blocks when block_on_duplicate is enabled)
        let logLevel: FlowLogEntry['level'] = 'success';
        let message = 'Completed';

        if (node.kind === 'duplicate_check') {
          const threshold = Number(node.config.similarity_threshold ?? 0.8);
          const ignoreRejected = node.config.ignore_rejected !== false;
          const dup = checkDuplicateHook(activeHook, clips, threshold, ignoreRejected);
          if (dup.isDuplicate && Boolean(node.config.block_on_duplicate)) {
            blockAt(idx, node, `Blocked: ${dup.message}`);
            return;
          }
          if (dup.isDuplicate) {
            logLevel = 'warn';
            message = `Warning: ${dup.message} (block_on_duplicate is off)`;
          } else {
            message = dup.message;
          }
        }

        // Critical Neutrality Check guardrail
        if (node.kind === 'neutrality' && !neutrality.ok) {
          blockAt(idx, node, neutrality.logMessage);
          return;
        }

        // Campaign rules compliance gate
        if (node.kind === 'campaign_check') {
          if (nextSource?.campaignRules) {
            const cutMax = Math.max(15, Number(sequence.find((n) => n.kind === 'cut')?.config.max_seconds ?? 40) || 40);
            const durationSec = Math.min(45, Math.max(15, clips[0]?.durationSec ?? 34));
            const checks = evaluateClipAgainstCampaignRules(
              { hook: effectiveHook, caption: effectiveCaption, durationSec },
              nextSource.campaignRules,
              settings.bannedWords,
              settings.neutralReplacements
            );
            const hardFails = checks.filter((c) => c.status === 'fail');
            if (hardFails.length > 0) campaignHardFail = true;
            const hashtagWarn = checks.find((c) => c.label === 'Required hashtags' && c.status === 'warn');
            const durationWarn = checks.find((c) => c.label === 'Reel duration' && c.status === 'warn');
            const shouldBlock =
              Boolean(node.config.block_on_fail !== false) &&
              (hardFails.length > 0 ||
                (Boolean(node.config.require_hashtags) && Boolean(hashtagWarn)) ||
                (Boolean(node.config.enforce_duration !== false) && durationSec > cutMax));

            if (shouldBlock) {
              const reason =
                hardFails.map((c) => c.detail).join(' ') ||
                hashtagWarn?.detail ||
                `Duration ${durationSec}s exceeds ${cutMax}s max.`;
              blockAt(idx, node, `Blocked by campaign rules: ${reason}`);
              return;
            }
            const warns = checks.filter((c) => c.status === 'warn');
            if (warns.length > 0 || durationWarn) {
              logLevel = 'warn';
              message = `Campaign "${nextSource.campaignRules.title}" passed with ${warns.length} warning(s): ${warns[0]?.detail ?? ''}`;
            } else {
              message = `Campaign "${nextSource.campaignRules.title}" passed all compliance checks.`;
            }
          } else {
            message = 'Non-campaign debate — standard neutrality rules applied.';
          }
        }

        // Human approval gate before automated publishing
        if (node.kind === 'approval_gate') {
          const requireApproval = node.config.require_approval !== false;
          const bypassIfScheduled = node.config.bypass_if_scheduled !== false;
          const autoApproveNeutral = Boolean(node.config.auto_approve_neutral);
          const scheduledCount = clips.filter((c) => c.status === 'scheduled').length;
          const reviewCount = clips.filter((c) => c.status === 'review').length;

          if (requireApproval && !autoApproveNeutral && !(bypassIfScheduled && scheduledCount > 0)) {
            blockAt(
              idx,
              node,
              `Paused for human approval: ${reviewCount} clip(s) waiting in Dashboard Review queue and 0 scheduled.`
            );
            return;
          }
          message =
            bypassIfScheduled && scheduledCount > 0
              ? `Approved: ${scheduledCount} clip(s) scheduled, ${reviewCount} waiting in Review queue.`
              : autoApproveNeutral
                ? 'Auto-approved (neutrality check passed).'
                : 'Human approval gate disabled — continuing.';
        }

        if (node.kind === 'schedule') {
          message = `Trigger ready (${settings.publishTimes.length} slots/day · Africa/Casablanca)`;
        }
        if (node.kind === 'sources' && nextSource) {
          message = `Picked permitted source: ${nextSource.title}`;
        }
        if (node.kind === 'transcribe') {
          const directVideo = isDirectVideoUrl(nextSource?.url ?? '');
          const words = sampleTranscript.trim().split(/\s+/).filter(Boolean).length;
          const hasAr = /[\u0600-\u06FF]/.test(sampleTranscript);
          const hasEn = /[A-Za-z]{2,}/.test(sampleTranscript);
          const langLabel = hasAr && hasEn ? 'AR + EN' : hasAr ? 'AR' : 'EN';
          message = `Transcript ready (${words} words, ${langLabel}, ${directVideo ? 'direct video URL' : 'campaign/text link'})`;
        }
        if (node.kind === 'topic_finder') {
          const textHint = nextSource
            ? `${nextSource.title} ${nextSource.campaignRules?.rulesSummary ?? ''} ${activeHook}`
            : activeHook;
          const fallbackTheme =
            node.config.prefer_winning_theme !== false && winner.theme !== 'any'
              ? winner.theme
              : settings.theme !== 'any'
                ? settings.theme
                : 'cosmos';
          const detectedCore = inferTopicFromText(textHint, fallbackTheme);
          detectedTopic = detectedCore;
          const autoAdd = node.config.auto_add_campaign_topics !== false;
          const maxNew = Math.max(1, Number(node.config.max_new_topics ?? 3) || 3);
          const newlyDerived =
            nextSource && autoAdd
              ? deriveCampaignTopicsFromSource(nextSource, campaignTopics).slice(0, maxNew)
              : [];
          if (newlyDerived.length > 0 && onAddCampaignTopics) {
            onAddCampaignTopics(newlyDerived);
          }
          message =
            newlyDerived.length > 0
              ? `Found topic "${TOPIC_META[detectedCore].tag}" + added ${newlyDerived.length} campaign topic(s): ${newlyDerived.map((t) => t.tag).join(', ')}`
              : `Auto-detected topic: ${TOPIC_META[detectedCore].tag} (${campaignTopics.length} campaign topic(s) tracked)`;
        }
        if (node.kind === 'moment') {
          const minSec = Math.max(10, Number(node.config.min_seconds ?? 25) || 25);
          const maxSec = Math.max(minSec, Number(node.config.max_seconds ?? 40) || 40);
          const durationSec = Math.min(maxSec, Math.max(minSec, clips[0]?.durationSec ?? 34));
          message = `Balanced ${durationSec}s moment matched (range ${minSec}–${maxSec}s, topic ${TOPIC_META[detectedTopic].tag})`;
        }
        if (node.kind === 'hook') {
          message = `Hook validated (${activeHook.length}/${activeHookMaxChars} chars, question-first)`;
        }
        if (node.kind === 'cut') {
          const maxSec = Math.max(15, Number(node.config.max_seconds ?? 40) || 40);
          const dur = Math.min(maxSec, Math.max(15, clips[0]?.durationSec ?? 34));
          const script = buildDefaultScriptFromClip({
            hook: activeHook,
            transcript: sampleTranscript,
            durationSec: dur,
            topic: detectedTopic,
          });
          message = `Planned ${script.scenes.length} contiguous scenes (${dur}s / ${maxSec}s max · 1080×1920 9:16)`;
        }
        if (node.kind === 'captions') {
          const wpl = Math.max(1, Number(node.config.words_per_line ?? 3) || 3);
          const activeColor = String(node.config.active_color ?? '#FACC15');
          const lines = chunkCaptions(sampleTranscript, wpl);
          message = `Chunked ${lines.length} caption line(s) at ${wpl} words/line (active ${activeColor})`;
        }
        if (node.kind === 'neutrality') {
          message = neutrality.logMessage;
        }
        if (node.kind === 'publish') {
          if (nextSource) {
            generatedClip = buildClipFromPipelineRun({
              source: nextSource,
              settings,
              winningTheme: winner.theme,
              hook: activeHook,
              caption: activeCaption,
              existingClips: clips,
            });
            message = `Queued real clip for ${generatedClip.scheduleSlot} Morocco time (${TOPIC_META[generatedClip.topic].tag})`;
          } else {
            message = `Scheduled for ${settings.publishTimes.join(', ')} Morocco time`;
          }
        }
        if (node.kind === 'cross_publish') {
          const enableTt = node.config.publish_tiktok !== false;
          const enableYt = node.config.publish_youtube_shorts !== false;
          const appendShorts = node.config.append_shorts_tag !== false;
          const mode = String(node.config.tiktok_mode ?? 'draft');
          const targets: string[] = [];
          if (enableTt) targets.push(`TikTok (${mode})`);
          if (enableYt) targets.push(`YouTube${appendShorts ? ' #Shorts' : ''}`);
          const ytPayload = buildQuickSharePayload(
            {
              hook: activeHook,
              caption: activeCaption,
              hashtags: generatedClip?.hashtags ?? clips[0]?.hashtags ?? ['#debate'],
              permalink: generatedClip?.permalink,
            },
            'youtube'
          );
          message =
            targets.length > 0
              ? `Prepared ${targets.join(' + ')} metadata (${ytPayload.copyText.length} chars YT caption)`
              : 'Cross-publishing disabled — Instagram Reels only.';
        }
        if (node.kind === 'submission_tracker') {
          const windowMin = Math.max(5, Number(node.config.window_minutes ?? 30) || 30);
          const warnMin = Math.max(1, Number(node.config.warn_under_minutes ?? 10) || 10);
          const pending = clips.filter(
            (c) =>
              c.status === 'published' &&
              Boolean(c.campaignName) &&
              (c.submissionStatus ?? 'not_submitted') === 'not_submitted'
          );
          const expired = pending.filter((c) => getSubmissionCountdown(c.submissionDeadlineAt).expired);
          const urgent = pending.filter((c) => {
            const cd = getSubmissionCountdown(c.submissionDeadlineAt);
            return cd.active && !cd.expired && cd.secondsLeft <= warnMin * 60;
          });
          if (expired.length > 0 || urgent.length > 0) {
            logLevel = 'warn';
            message = `${pending.length} unsubmitted campaign link(s): ${expired.length} expired, ${urgent.length} under ${warnMin}m left (${windowMin}m window).`;
          } else if (pending.length > 0) {
            logLevel = 'warn';
            message = `${pending.length} published campaign clip(s) waiting for live permalink submission (${windowMin}m window).`;
          } else {
            message = `All published campaign links submitted (monitoring ${windowMin}m payout window).`;
          }
        }
        if (node.kind === 'comments') {
          message = `Comments ranked (${settings.topicWindowDays}d): ${winner.comments} on ${TOPIC_META[winner.theme === 'any' ? 'cosmos' : winner.theme].tag}`;
        }
        if (node.kind === 'doubledown') {
          if (settings.autoTopicLock && winner.theme !== 'any') {
            onApplyWinningTheme(winner.theme);
            message = `Auto-locked theme.json → {"theme":"${winner.theme}"} (${settings.topicWindowDays}d)`;
          } else {
            message = `Auto-lock off — kept active theme "${settings.theme}" (winner: ${winner.theme})`;
          }
        }
        if (node.kind === 'error_handler') {
          const retries = Math.max(0, Number(node.config.max_retries ?? 2) || 0);
          const fallback = node.config.fallback_to_review !== false ? 'Review queue fallback ON' : 'fallback OFF';
          const channel = String(node.config.alert_channel ?? 'in_app');
          const hasSafeMediaUrl = Boolean(nextSource?.url && /^https?:\/\//i.test(nextSource.url));
          if (!hasSafeMediaUrl) {
            logLevel = 'warn';
            message = `Armed (${retries} retries · ${channel} · ${fallback}) — warning: source URL missing.`;
          } else {
            message = `Armed (${retries} retries · ${channel} · ${fallback}) — source URL verified.`;
          }
        }

        working = working.map((n) =>
          n.id === node.id ? { ...n, status: 'success', lastMessage: message } : n
        );
        onUpdateNodes(working);
        onAppendLog({ nodeTitle: node.title, level: logLevel, message });

        if (idx === sequence.length - 1) {
          if (nextSource) {
            const derivedTopics = deriveCampaignTopicsFromSource(nextSource, campaignTopics);
            if (derivedTopics.length > 0 && onAddCampaignTopics) {
              onAddCampaignTopics(derivedTopics);
            }
            if (!generatedClip) {
              generatedClip = buildClipFromPipelineRun({
                source: nextSource,
                settings,
                winningTheme: winner.theme,
                hook: effectiveHook,
                caption: effectiveCaption,
                existingClips: clips,
              });
            }
            const firstCampaignTopic =
              derivedTopics[0] ??
              campaignTopics.find((t) => t.sourceId === nextSource.id);
            if (generatedClip && firstCampaignTopic && nextSource.campaignRules) {
              generatedClip = {
                ...generatedClip,
                customTopicId: firstCampaignTopic.id,
                customTopicLabel: firstCampaignTopic.label,
                customTopicTag: firstCampaignTopic.tag,
                hashtags: Array.from(
                  new Set([firstCampaignTopic.tag, ...generatedClip.hashtags])
                ).slice(0, 6),
              };
            }
            if (generatedClip && autoCfg.autoPickBestSlot) {
              const bestSlot = pickBestOpenSlotPerPlatform(
                settings.publishTimes,
                clips,
                'youtube'
              );
              generatedClip = { ...generatedClip, scheduleSlot: bestSlot };
            }
            if (generatedClip && liveTranscript) {
              generatedClip = {
                ...generatedClip,
                transcriptSnippet: liveTranscript.slice(0, 1200),
                episodeTranscript: liveTranscript,
              };
            }
            if (generatedClip && autoCfg.autoScoreDecision && decisionVerdict) {
              const approval = evaluateAutoApproval({
                config: autoCfg,
                neutralityOk: neutrality.ok,
                campaignHardFail,
                verdict: decisionVerdict,
              });
              generatedClip = { ...generatedClip, status: approval.status };
              onAppendLog({
                nodeTitle: 'Decision AI',
                level: approval.status === 'scheduled' ? 'success' : 'info',
                message: approval.reason,
              });
              if (
                approval.status === 'scheduled' &&
                autoCfg.webhookEnabled &&
                autoCfg.webhookUrl.startsWith('https://')
              ) {
                fetch('/api/automation/webhook', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    webhookUrl: autoCfg.webhookUrl,
                    event: 'clip_auto_scheduled',
                    title: 'Clip auto-scheduled',
                    message: `${generatedClip.hook} (${generatedClip.scheduleSlot})`,
                    clipId: generatedClip.id,
                    campaignName: generatedClip.campaignName,
                  }),
                }).catch(() => {});
              }
            }
          }
          if (generatedClip) {
            if (autoTagResult) {
              generatedClip = {
                ...generatedClip,
                autoTags: autoTagResult,
                hashtags: mergeAutoTagsIntoHashtags(
                  generatedClip.hashtags,
                  autoTagResult.campaignTags,
                  12
                ),
              };
              onAppendLog({
                nodeTitle: 'Auto-Tag AI',
                level: 'success',
                message: `Tagged ${autoTagResult.campaignTags.join(' ')} · ${autoTagResult.platformCategories.map((p) => p.category).join(', ')} · ${autoTagResult.complianceBadges.map((b) => b.label).join(', ')}.`,
              });
            }
            const createdId = generatedClip.id;
            onCreateClipFromRun?.(generatedClip);
            setCreatedClipInfo(generatedClip);
            onAppendLog({
              nodeTitle: 'Clip Created',
              level: 'success',
              message: `Created ${generatedClip.status === 'scheduled' ? 'Scheduled' : 'Review'} clip (${generatedClip.id}) from "${generatedClip.sourceTitle}" at slot ${generatedClip.scheduleSlot}.`,
            });
            if (!autoTagResult && autoCfg.autoFixNeutralityAndTags) {
              void autoTagPromise.then((lateTags) => {
                if (!lateTags) return;
                onUpdateClipAutoTags?.(createdId, lateTags);
                setCreatedClipInfo((prev) =>
                  prev && prev.id === createdId
                    ? {
                        ...prev,
                        autoTags: lateTags,
                        hashtags: mergeAutoTagsIntoHashtags(
                          prev.hashtags,
                          lateTags.campaignTags,
                          12
                        ),
                      }
                    : prev
                );
                onAppendLog({
                  nodeTitle: 'Auto-Tag AI',
                  level: 'success',
                  message: `Tagged ${lateTags.campaignTags.join(' ')} · ${lateTags.complianceBadges.map((b) => b.label).join(', ')}.`,
                });
              });
            }
          }
          setIsRunning(false);
          onMarkRunComplete();
        }
      }, idx * stepDelay + 160);

      runTimerRef.current.push(tStart, tEnd);
    });
  }

  function handleExportN8n() {
    const workflow = exportN8nWorkflow(nodes, settings);
    downloadJson('clipflow-n8n-workflow.json', workflow);
    onAppendLog({
      nodeTitle: 'Export n8n',
      level: 'info',
      message: `Exported ${workflow.nodes.length}-node n8n workflow JSON.`,
    });
  }

  function handleExportWindmill() {
    const flow = exportWindmillFlow(nodes, settings);
    downloadJson('clipflow-windmill-flow.json', flow);
    onAppendLog({
      nodeTitle: 'Export Windmill',
      level: 'info',
      message: `Exported Windmill OpenFlow JSON (${flow.path}).`,
    });
  }

  function handleAddNode() {
    const nextOrder = Math.max(0, ...nodes.map((n) => n.order)) + 1;
    const last = orderedNodes[orderedNodes.length - 1];
    const newNode: PipelineNode = {
      id: `node-${Date.now()}`,
      order: nextOrder,
      kind: 'custom',
      title: `Custom step ${nextOrder}`,
      titleAr: 'خطوة إضافية',
      subtitle: 'Editable workflow node',
      description: 'Custom step appended to your ClipFlow pipeline and included in n8n and Windmill exports.',
      config: { enabled: true, note: 'Add parameters here' },
      x: last ? Math.min(936, last.x + 304) : 24,
      y: last ? (last.x + 304 > 940 ? last.y + 150 : last.y) : 36,
      status: 'idle',
    };
    onUpdateNodes([...nodes, newNode]);
    setSelectedNodeId(newNode.id);
    onAppendLog({
      nodeTitle: newNode.title,
      level: 'info',
      message: 'Added custom node to pipeline.',
    });
  }

  function handleResetLayout() {
    clearTimers();
    setIsRunning(false);
    setLastBlockedMsg(null);
    const defaults = createDefaultNodes();
    onUpdateNodes(defaults);
    setSelectedNodeId(null);
    setAutoFit(true);
    onAppendLog({
      nodeTitle: 'Pipeline',
      level: 'info',
      message: `Reset pipeline layout to the ${defaults.length} default nodes.`,
    });
  }

  function handleAutoArrange() {
    const cols = selectedNode ? 3 : 4;
    const arranged = computeAutoLayoutNodes(nodes, cols);
    onUpdateNodes(arranged);
    setAutoFit(true);
    onAppendLog({
      nodeTitle: 'Pipeline',
      level: 'info',
      message: `Auto-arranged ${nodes.length} nodes into a ${cols}-column serpentine grid.`,
    });
  }

  function handleUpdateNodeField(id: string, patch: Partial<PipelineNode>) {
    onUpdateNodes(nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  }

  function handleUpdateNodeConfig(id: string, key: string, value: string | number | boolean) {
    onUpdateNodes(
      nodes.map((n) =>
        n.id === id ? { ...n, config: { ...n.config, [key]: value } } : n
      )
    );
  }

  function handleDeleteNode(id: string) {
    const target = nodes.find((n) => n.id === id);
    if (!target || target.kind !== 'custom') return;
    onUpdateNodes(nodes.filter((n) => n.id !== id));
    setSelectedNodeId(null);
  }

  function handleApplySuggestionsToNodes() {
    const hookFixes = liveNeutrality.matches.filter((m) => m.source === 'hook');
    const captionFixes = liveNeutrality.matches.filter((m) => m.source === 'caption');

    onUpdateNodes(
      nodes.map((n) => {
        if (n.kind === 'hook' && hookFixes.length > 0) {
          return {
            ...n,
            config: {
              ...n.config,
              sample_hook: applyNeutralReplacements(String(n.config.sample_hook ?? ''), hookFixes),
            },
          };
        }
        if (n.kind === 'neutrality' && captionFixes.length > 0) {
          return {
            ...n,
            config: {
              ...n.config,
              sample_caption: applyNeutralReplacements(String(n.config.sample_caption ?? ''), captionFixes),
            },
          };
        }
        return n;
      })
    );
    setLastBlockedMsg(null);
  }

  const edges = useMemo(() => {
    const list: Array<{ id: string; d: string; active: boolean; blocked: boolean }> = [];
    for (let i = 0; i < orderedNodes.length - 1; i++) {
      const a = orderedNodes[i];
      const b = orderedNodes[i + 1];

      const sameRow = Math.abs(a.y - b.y) < 40;
      let d = '';
      if (sameRow && b.x >= a.x) {
        const x1 = a.x + NODE_WIDTH;
        const y1 = a.y + NODE_HEIGHT / 2;
        const x2 = b.x;
        const y2 = b.y + NODE_HEIGHT / 2;
        const cx = (x1 + x2) / 2;
        d = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
      } else if (sameRow && b.x < a.x) {
        const x1 = a.x;
        const y1 = a.y + NODE_HEIGHT / 2;
        const x2 = b.x + NODE_WIDTH;
        const y2 = b.y + NODE_HEIGHT / 2;
        const cx = (x1 + x2) / 2;
        d = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
      } else {
        const x1 = a.x + NODE_WIDTH / 2;
        const y1 = a.y + NODE_HEIGHT;
        const x2 = b.x + NODE_WIDTH / 2;
        const y2 = b.y;
        const cy = (y1 + y2) / 2;
        d = `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`;
      }

      list.push({
        id: `${a.id}->${b.id}`,
        d,
        active: a.status === 'success' && (b.status === 'success' || b.status === 'running'),
        blocked: b.status === 'blocked' || a.status === 'blocked',
      });
    }
    return list;
  }, [orderedNodes]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
            {copy.pipelineTitle}
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {copy.pipelineSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={handleResetLayout}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.resetBtn}
          </button>
          <button
            type="button"
            onClick={handleAutoArrange}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.autoArrangeBtn}
          </button>
          <button
            type="button"
            onClick={handleAddNode}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.addNodeBtn}
          </button>
          <button
            type="button"
            onClick={handleExportWindmill}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.exportWindmill}
          </button>
          <button
            type="button"
            onClick={handleExportN8n}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.exportN8n}
          </button>
          <button
            type="button"
            onClick={handleRunFlow}
            disabled={isRunning}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
            {isRunning ? copy.running : copy.runFlow}
          </button>
        </div>
      </div>

      {/* Inline Automation Toggles */}
      {onUpdateSettings && (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <PipelineAutomationBar
            config={resolveAutomationConfig(settings)}
            isAr={isAr}
            onChange={(nextAutomation) =>
              onUpdateSettings({ ...settings, automation: nextAutomation })
            }
            onOpenSettings={onOpenSettings}
          />
        </div>
      )}

      {/* Blocked Alert Banner */}
      {lastBlockedMsg && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-sm text-red-800 dark:text-red-200">
            <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span dir="auto" className="bidi-text font-medium">{lastBlockedMsg}</span>
          </div>
          {liveNeutrality.matches.some((m) => Boolean(m.suggestion)) && (
            <button
              type="button"
              onClick={handleApplySuggestionsToNodes}
              className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copy.applyNeutralFix}
            </button>
          )}
        </div>
      )}

      {/* Created Clip Success Banner */}
      {createdClipInfo && !lastBlockedMsg && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-sm text-emerald-900 dark:text-emerald-200 min-w-0">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-semibold">
                {isAr
                  ? `تم إنشاء مقطع حقيقي وإضافته للمراجعة (${createdClipInfo.scheduleSlot})`
                  : `Created real clip in Review queue (slot ${createdClipInfo.scheduleSlot})`}
              </div>
              <div dir="auto" className="bidi-text text-xs opacity-90 truncate mt-0.5">
                {createdClipInfo.sourceTitle} · {TOPIC_META[createdClipInfo.topic].tag} · {createdClipInfo.hook}
              </div>
              {createdClipInfo.autoTags && (
                <div className="mt-2">
                  <ClipAutoTagBadges autoTags={createdClipInfo.autoTags} isAr={isAr} />
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenDashboard && (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {isAr ? 'فتح في لوحة التحكم' : 'View in Dashboard'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCreatedClipInfo(null)}
              aria-label="Dismiss banner"
              className="p-1 text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Visual Canvas + Optional Node Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div
          className={`${
            selectedNode ? 'xl:col-span-8' : 'xl:col-span-12'
          } rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417] overflow-hidden flex flex-col`}
        >
          {/* Canvas Zoom / Fit Bar */}
          <div
            dir="ltr"
            className="px-3 py-2 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-[#15171A] flex items-center justify-between gap-2"
          >
            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
              {orderedNodes.length} nodes
            </div>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => {
                  setAutoFit(false);
                  setZoom((z) => Math.max(0.45, Math.round((z - 0.1) * 100) / 100));
                }}
                className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="w-12 text-center text-[11px] font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => {
                  setAutoFit(false);
                  setZoom((z) => Math.min(1.4, Math.round((z + 0.1) * 100) / 100));
                }}
                className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoFit(true);
                  fitCanvasToViewport();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer ml-1"
              >
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
                {copy.fitViewBtn}
              </button>
            </div>
          </div>

          <div
            ref={viewportRef}
            dir="ltr"
            className="overflow-auto pipeline-grid relative"
          >
            <div
              style={{
                width: Math.round(canvasBounds.width * zoom),
                height: Math.round(canvasBounds.height * zoom),
                position: 'relative',
              }}
            >
              <div
                ref={canvasRef}
                className="relative"
                style={{
                  width: canvasBounds.width,
                  height: canvasBounds.height,
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top left',
                }}
              >
                <svg
                  width={canvasBounds.width}
                  height={canvasBounds.height}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                >
              <defs>
                <marker id="arrow-default" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="currentColor" className="text-neutral-400 dark:text-neutral-600" />
                </marker>
                <marker id="arrow-success" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#16A34A" />
                </marker>
                <marker id="arrow-blocked" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#DC2626" />
                </marker>
              </defs>

              {edges.map((edge) => (
                <path
                  key={edge.id}
                  d={edge.d}
                  fill="none"
                  strokeWidth={edge.active || edge.blocked ? 2.2 : 1.6}
                  stroke={edge.blocked ? '#DC2626' : edge.active ? '#16A34A' : undefined}
                  className={edge.blocked || edge.active ? '' : 'stroke-neutral-300 dark:stroke-neutral-700'}
                  markerEnd={
                    edge.blocked ? 'url(#arrow-blocked)' : edge.active ? 'url(#arrow-success)' : 'url(#arrow-default)'
                  }
                />
              ))}
            </svg>

            {orderedNodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              const borderClass =
                node.status === 'blocked'
                  ? 'border-red-500 dark:border-red-500 ring-2 ring-red-500/20'
                  : node.status === 'success'
                    ? 'border-emerald-500 dark:border-emerald-500'
                    : node.status === 'running'
                      ? 'border-[#E8590C] ring-2 ring-[#E8590C]/20'
                      : isSelected
                        ? 'border-[#E8590C]'
                        : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600';

              return (
                <button
                  key={node.id}
                  type="button"
                  data-testid={`pipeline-node-${node.order}`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    setDragState({
                      id: node.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: node.x,
                      origY: node.y,
                      moved: false,
                    });
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: NODE_WIDTH,
                    height: NODE_HEIGHT,
                  }}
                  className={`absolute text-left rounded-xl border bg-white dark:bg-[#17191D] p-3.5 shadow-sm transition-colors flex flex-col justify-between select-none touch-none cursor-grab active:cursor-grabbing ${borderClass}`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                      <span className="font-mono tabular-nums">{String(node.order).padStart(2, '0')}</span>
                      <span aria-hidden="true">·</span>
                      <span dir="rtl" lang="ar" className="font-sans font-medium">
                        {node.titleAr}
                      </span>
                    </span>
                    {node.status === 'success' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Passed" />
                    )}
                    {node.status === 'blocked' && (
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" aria-label="Blocked" />
                    )}
                    {node.status === 'running' && (
                      <Loader2 className="w-4 h-4 text-[#E8590C] animate-spin shrink-0" aria-label="Running" />
                    )}
                  </div>

                  <div className="w-full min-w-0">
                    <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-50 truncate">
                      {node.title}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                      {node.status === 'blocked'
                        ? getBlockedSubtitle(node.kind)
                        : node.status === 'skipped'
                          ? 'Skipped'
                          : node.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
              </div>
            </div>
          </div>
        </div>

        {/* Node Inspector Side Panel */}
        {selectedNode && (
          <aside
            aria-label="Node inspector"
            className="xl:col-span-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                  <span className="font-mono tabular-nums">Node {selectedNode.order}</span>
                  <span aria-hidden="true">·</span>
                  <span dir="rtl" lang="ar" className="font-sans">
                    {selectedNode.titleAr}
                  </span>
                </div>
                <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-50 mt-0.5">
                  {selectedNode.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close inspector"
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              {selectedNode.description}
            </p>

            <div className="space-y-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  value={selectedNode.title}
                  onChange={(e) => handleUpdateNodeField(selectedNode.id, { title: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Subtitle
                </label>
                <input
                  type="text"
                  value={selectedNode.subtitle}
                  onChange={(e) => handleUpdateNodeField(selectedNode.id, { subtitle: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              {Object.entries(selectedNode.config).map(([key, value]) => {
                if (typeof value === 'boolean') {
                  return (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-3 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                    >
                      <span className="font-mono">{key}</span>
                      <input
                        type="checkbox"
                        checked={value}
                        onChange={(e) => handleUpdateNodeConfig(selectedNode.id, key, e.target.checked)}
                        className="w-4 h-4 accent-[#E8590C]"
                      />
                    </label>
                  );
                }

                const isLong = key.includes('hook') || key.includes('caption') || key.includes('structure') || key.includes('rule');
                return (
                  <div key={key}>
                    <label className="block text-xs font-mono text-neutral-500 dark:text-neutral-400 mb-1">
                      {key}
                    </label>
                    {isLong ? (
                      <textarea
                        rows={2}
                        dir="auto"
                        value={String(value)}
                        onChange={(e) => handleUpdateNodeConfig(selectedNode.id, key, e.target.value)}
                        className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                      />
                    ) : (
                      <input
                        type={typeof value === 'number' ? 'number' : 'text'}
                        value={String(value)}
                        onChange={(e) =>
                          handleUpdateNodeConfig(
                            selectedNode.id,
                            key,
                            typeof value === 'number' ? Number(e.target.value) : e.target.value
                          )
                        }
                        className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-neutral-900 dark:text-neutral-100"
                      />
                    )}
                  </div>
                );
              })}

              {/* Auto Topic Finder live diagnostic on Node 4 */}
              {selectedNode.kind === 'topic_finder' && (
                <div className="rounded-lg bg-[#E8590C]/[0.06] border border-[#E8590C]/25 p-3 text-xs space-y-2">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr
                      ? 'نطاق الاكتشاف النشط'
                      : 'Active topic pool'}
                  </div>
                  <div className="text-[11px] text-neutral-600 dark:text-neutral-300">
                    {isAr
                      ? `4 مواضيع أساسية + ${campaignTopics.length} موضوع حملة مخصص`
                      : `4 core topics + ${campaignTopics.length} campaign topic${campaignTopics.length === 1 ? '' : 's'}`}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(['cosmos', 'evolution', 'morality', 'miracles'] as const).map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 rounded bg-white dark:bg-[#0D0E10] border border-neutral-200 dark:border-neutral-700 text-[10px] font-mono text-neutral-700 dark:text-neutral-300"
                      >
                        {TOPIC_META[t].tag}
                      </span>
                    ))}
                    {campaignTopics.slice(0, 6).map((ct) => (
                      <span
                        key={ct.id}
                        className="px-1.5 py-0.5 rounded bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] text-[10px] font-mono"
                      >
                        {ct.tag}
                      </span>
                    ))}
                  </div>
                  {onOpenTopicAutomation && (
                    <button
                      type="button"
                      onClick={onOpenTopicAutomation}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs font-semibold cursor-pointer"
                    >
                      {isAr ? 'فتح مخطط المواضيع التلقائي' : 'Open Auto Topic Planner'}
                    </button>
                  )}
                </div>
              )}

              {/* Hook Gate live validation on Node 6 */}
              {selectedNode.kind === 'hook' && (
                <div
                  className={`rounded-lg p-3 text-xs space-y-1.5 ${
                    liveHookCheck.valid
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                  }`}
                >
                  <div className="font-semibold">
                    {liveHookCheck.valid
                      ? `Hook gate passed (${liveHookCheck.length}/${liveHookCheck.maxLength})`
                      : liveHookCheck.issues.join(' ')}
                  </div>
                </div>
              )}

              {/* Neutrality Check live diagnostic on Node 8 */}
              {selectedNode.kind === 'neutrality' && (
                <div
                  className={`rounded-lg p-3 text-xs space-y-1.5 ${
                    liveNeutrality.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                  }`}
                >
                  <div dir="auto" className="bidi-text font-semibold">
                    {liveNeutrality.logMessage}
                  </div>
                  {liveNeutrality.matches.some((m) => Boolean(m.suggestion)) && (
                    <div className="space-y-1 pt-1">
                      {liveNeutrality.matches
                        .filter((m) => Boolean(m.suggestion))
                        .map((m, i) => (
                          <div key={`${m.word}-${i}`} dir="auto" className="bidi-text">
                            {m.word} → <strong>{m.suggestion}</strong>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* Duplicate Hook Check live diagnostic */}
              {selectedNode.kind === 'duplicate_check' && (
                <div
                  className={`rounded-lg p-3 text-xs space-y-1.5 ${
                    liveDuplicateCheck.isDuplicate
                      ? selectedNode.config.block_on_duplicate
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  <div dir="auto" className="bidi-text font-semibold">
                    {liveDuplicateCheck.message}
                  </div>
                  <div className="text-[11px] opacity-85">
                    {liveDuplicateCheck.isDuplicate && !selectedNode.config.block_on_duplicate
                      ? isAr
                        ? 'وضع التحذير نشط — فعّل block_on_duplicate لإيقاف التشغيل عند التكرار.'
                        : 'Warn mode active — toggle block_on_duplicate on to stop runs on duplicates.'
                      : isAr
                        ? `تمت المقارنة مع ${clips.length} مقطع.`
                        : `Compared against ${clips.length} clip(s) in workspace.`}
                  </div>
                </div>
              )}

              {/* Campaign Rules Compliance live diagnostic */}
              {selectedNode.kind === 'campaign_check' && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] p-3 text-xs space-y-2">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {permittedSource?.campaignRules
                      ? permittedSource.campaignRules.title
                      : isAr
                        ? 'مصدر نقاش عادي (ليس حملة)'
                        : 'Non-campaign debate source'}
                  </div>
                  {liveCampaignChecks ? (
                    <div className="space-y-1.5">
                      {liveCampaignChecks.map((check) => (
                        <div key={check.label} className="flex items-start justify-between gap-2 text-[11px]">
                          <span className="text-neutral-700 dark:text-neutral-300 font-medium">{check.label}</span>
                          <span
                            className={`font-semibold uppercase shrink-0 ${
                              check.status === 'pass'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : check.status === 'fail'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {check.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {isAr
                        ? 'سيتم تطبيق قواعد الحياد الأساسية على هذا المصدر.'
                        : 'Standard neutrality rules apply. Add a Content Rewards campaign source to enforce required hashtags and duration limits.'}
                    </p>
                  )}
                </div>
              )}

              {/* Human Approval Gate live diagnostic */}
              {selectedNode.kind === 'approval_gate' && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] p-3 text-xs space-y-2">
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-md bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-800 px-2.5 py-2">
                      <div className="text-neutral-500 dark:text-neutral-400">{isAr ? 'قيد المراجعة' : 'In Review'}</div>
                      <div className="text-base font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50">
                        {liveQueueStats.reviewCount}
                      </div>
                    </div>
                    <div className="rounded-md bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-800 px-2.5 py-2">
                      <div className="text-neutral-500 dark:text-neutral-400">{isAr ? 'مجدول' : 'Scheduled'}</div>
                      <div className="text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {liveQueueStats.scheduledCount}
                      </div>
                    </div>
                  </div>
                  {onOpenDashboard && (
                    <button
                      type="button"
                      onClick={onOpenDashboard}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs font-semibold cursor-pointer"
                    >
                      {isAr ? 'فتح قائمة المراجعة في لوحة التحكم' : 'Review clips in Dashboard'}
                    </button>
                  )}
                </div>
              )}

              {/* Cross-Publish preview diagnostic */}
              {selectedNode.kind === 'cross_publish' && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] p-3 text-xs space-y-2">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr ? 'معاينة النشر المتعدد' : 'Multi-platform payload'}
                  </div>
                  <div className="space-y-1 text-[11px] text-neutral-600 dark:text-neutral-300">
                    <div>
                      <strong>TikTok:</strong>{' '}
                      {selectedNode.config.publish_tiktok !== false
                        ? `${String(selectedNode.config.tiktok_mode ?? 'draft')} · ${liveCrossPublish.tiktok.copyText.length} chars`
                        : isAr ? 'معطّل' : 'Disabled'}
                    </div>
                    <div>
                      <strong>YouTube:</strong>{' '}
                      {selectedNode.config.publish_youtube_shorts !== false
                        ? `${selectedNode.config.append_shorts_tag !== false ? '#Shorts appended · ' : ''}${liveCrossPublish.youtube.copyText.length} chars`
                        : isAr ? 'معطّل' : 'Disabled'}
                    </div>
                  </div>
                </div>
              )}

              {/* 30m Submission Tracker live diagnostic */}
              {selectedNode.kind === 'submission_tracker' && (
                <div
                  className={`rounded-lg p-3 text-xs space-y-2 ${
                    liveQueueStats.expiredSubmissionCount > 0 || liveQueueStats.urgentSubmissionCount > 0
                      ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-900'
                  }`}
                >
                  <div className="font-semibold">
                    {liveQueueStats.pendingSubmissionCount > 0
                      ? isAr
                        ? `${liveQueueStats.pendingSubmissionCount} رابط حملة بانتظار الإرسال (${liveQueueStats.expiredSubmissionCount} منتهي)`
                        : `${liveQueueStats.pendingSubmissionCount} unsubmitted campaign link(s) (${liveQueueStats.expiredSubmissionCount} expired)`
                      : isAr
                        ? 'كل روابط الحملات المنشورة مرسلة'
                        : 'No overdue campaign link submissions'}
                  </div>
                  {onOpenDashboard && (
                    <button
                      type="button"
                      onClick={onOpenDashboard}
                      className="w-full px-3 py-1.5 rounded-lg border border-current/25 bg-white/80 dark:bg-black/20 text-xs font-semibold cursor-pointer"
                    >
                      {isAr ? 'فتح متتبع الروابط في لوحة التحكم' : 'Open Dashboard tracker'}
                    </button>
                  )}
                </div>
              )}

              {/* Failure Alert & Retry live diagnostic */}
              {selectedNode.kind === 'error_handler' && (
                <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {isAr ? 'سياسة الحماية من الأعطال' : 'Resilience policy'}
                  </div>
                  <div className="text-[11px] text-neutral-600 dark:text-neutral-300 space-y-0.5">
                    <div>
                      {isAr ? 'إعادة المحاولة:' : 'Retries:'}{' '}
                      <strong className="font-mono">{String(selectedNode.config.max_retries ?? 2)}</strong>
                    </div>
                    <div>
                      {isAr ? 'قناة التنبيه:' : 'Alert channel:'}{' '}
                      <strong className="font-mono">{String(selectedNode.config.alert_channel ?? 'in_app')}</strong>
                    </div>
                    <div>
                      {isAr ? 'الاحتياطي:' : 'Fallback:'}{' '}
                      <strong>
                        {selectedNode.config.fallback_to_review !== false
                          ? isAr ? 'قائمة المراجعة اليدوية' : 'Manual Review queue'
                          : isAr ? 'معطّل' : 'Disabled'}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {selectedNode.kind === 'custom' && (
                <button
                  type="button"
                  onClick={() => handleDeleteNode(selectedNode.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {copy.deleteNode}
                </button>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Execution Log */}
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden">
        <div className="px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
            {copy.executionLog}
          </h2>
          <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400 tabular-nums">
            {logs.length} {copy.eventsLabel}
          </span>
        </div>
        <div className="max-h-48 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-neutral-800/70">
          {logs.slice(0, 12).map((entry) => (
            <div
              key={entry.id}
              className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 text-xs"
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
                    ? 'text-red-700 dark:text-red-400 font-semibold'
                    : entry.level === 'warn'
                      ? 'text-amber-700 dark:text-amber-400 font-medium'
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
    </div>
  );
}
