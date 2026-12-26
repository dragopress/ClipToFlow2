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
import {
  applyNeutralReplacements,
  checkNeutrality,
  computeAutoLayoutNodes,
  exportN8nWorkflow,
  exportWindmillFlow,
  pickNextPermittedSource,
  validateHook,
} from '../utils/clipflow';
import { inferTopicFromText } from '../utils/offlineFallback';
import { buildClipFromPipelineRun } from '../utils/postPack';
import { computeWinningTopicForWindow } from '../utils/topicAutomation';
import type { CopyBundle } from '../utils/i18n';
import { downloadJson } from '../utils/storage';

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
  onOpenDashboard?: () => void;
  onOpenTopicAutomation?: () => void;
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
  onOpenDashboard,
  onOpenTopicAutomation,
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
  const activeHook = String(hookNode?.config.sample_hook ?? clips[0]?.hook ?? '');
  const activeHookMaxChars = Number(hookNode?.config.max_chars ?? 80) || 80;
  const activeCaption = String(neutralityNode?.config.sample_caption ?? clips[0]?.caption ?? '');

  const liveNeutrality = useMemo(
    () => checkNeutrality(activeHook, activeCaption, settings.bannedWords, settings.neutralReplacements),
    [activeHook, activeCaption, settings.bannedWords, settings.neutralReplacements]
  );

  const liveHookCheck = useMemo(
    () => validateHook(activeHook, settings.bannedWords, activeHookMaxChars, settings.neutralReplacements),
    [activeHook, settings.bannedWords, activeHookMaxChars, settings.neutralReplacements]
  );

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
    const permittedSource = pickNextPermittedSource(sources);
    const neutrality = checkNeutrality(activeHook, activeCaption, settings.bannedWords, settings.neutralReplacements);
    const hookValidation = validateHook(activeHook, settings.bannedWords, activeHookMaxChars, settings.neutralReplacements);
    const winner = computeWinningTopicForWindow(clips, settings.topicWindowDays);
    let generatedClip: ClipItem | null = null;

    let working: PipelineNode[] = sequence.map((n) => ({
      ...n,
      status: 'idle',
      lastMessage: undefined,
    }));
    onUpdateNodes(working);

    const stepDelay = 340;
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
        if (node.kind === 'sources' && !permittedSource) {
          blockAt(idx, node, 'Stopped: no source with permission == true and status == new.');
          return;
        }

        // Strict hook rules gate on Node 5
        if (node.kind === 'hook' && !hookValidation.valid) {
          blockAt(idx, node, `Blocked on hook step: ${hookValidation.issues.join(' ')}`);
          return;
        }

        // Critical Neutrality Check guardrail on Node 8
        if (node.kind === 'neutrality' && !neutrality.ok) {
          blockAt(idx, node, neutrality.logMessage);
          return;
        }

        let message = 'Completed';
        if (node.kind === 'schedule') message = `Trigger ready (${settings.publishTimes.length} slots/day)`;
        if (node.kind === 'sources' && permittedSource) message = `Picked permitted source: ${permittedSource.title}`;
        if (node.kind === 'transcribe') message = 'Whisper word_timestamps ready (auto language)';
        if (node.kind === 'topic_finder') {
          const textHint = permittedSource
            ? `${permittedSource.title} ${permittedSource.campaignRules?.rulesSummary ?? ''} ${activeHook}`
            : activeHook;
          const fallbackTheme =
            node.config.prefer_winning_theme !== false && winner.theme !== 'any'
              ? winner.theme
              : settings.theme !== 'any'
                ? settings.theme
                : 'cosmos';
          const detectedCore = inferTopicFromText(textHint, fallbackTheme);
          const autoAdd = node.config.auto_add_campaign_topics !== false;
          const maxNew = Math.max(1, Number(node.config.max_new_topics ?? 3) || 3);
          const newlyDerived =
            permittedSource && autoAdd
              ? deriveCampaignTopicsFromSource(permittedSource, campaignTopics).slice(0, maxNew)
              : [];
          if (newlyDerived.length > 0 && onAddCampaignTopics) {
            onAddCampaignTopics(newlyDerived);
          }
          message =
            newlyDerived.length > 0
              ? `Found topic "${TOPIC_META[detectedCore].tag}" + added ${newlyDerived.length} campaign topic(s): ${newlyDerived.map((t) => t.tag).join(', ')}`
              : `Auto-detected topic: ${TOPIC_META[detectedCore].tag} (${campaignTopics.length} campaign topic(s) tracked)`;
        }
        if (node.kind === 'moment') message = `Best 25–40s moment matched (${settings.theme})`;
        if (node.kind === 'hook') message = `Hook validated (${activeHook.length}/${activeHookMaxChars} chars, question-first)`;
        if (node.kind === 'cut') message = 'Cut 1080×1920 9:16 structure';
        if (node.kind === 'captions') message = '3 words/line white + yellow active word';
        if (node.kind === 'neutrality') message = neutrality.logMessage;
        if (node.kind === 'publish') {
          if (permittedSource) {
            generatedClip = buildClipFromPipelineRun({
              source: permittedSource,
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
        if (node.kind === 'comments') message = `Comments ranked (${settings.topicWindowDays}d): ${winner.comments} on ${TOPIC_META[winner.theme === 'any' ? 'cosmos' : winner.theme].tag}`;
        if (node.kind === 'doubledown') {
          if (settings.autoTopicLock && winner.theme !== 'any') {
            onApplyWinningTheme(winner.theme);
            message = `Auto-locked theme.json → {"theme":"${winner.theme}"} (${settings.topicWindowDays}d)`;
          } else {
            message = `Auto-lock off — kept active theme "${settings.theme}" (winner: ${winner.theme})`;
          }
        }

        working = working.map((n) =>
          n.id === node.id ? { ...n, status: 'success', lastMessage: message } : n
        );
        onUpdateNodes(working);
        onAppendLog({ nodeTitle: node.title, level: 'success', message });

        if (idx === sequence.length - 1) {
          if (permittedSource) {
            const derivedTopics = deriveCampaignTopicsFromSource(permittedSource, campaignTopics);
            if (derivedTopics.length > 0 && onAddCampaignTopics) {
              onAddCampaignTopics(derivedTopics);
            }
            if (!generatedClip) {
              generatedClip = buildClipFromPipelineRun({
                source: permittedSource,
                settings,
                winningTheme: winner.theme,
                hook: activeHook,
                caption: activeCaption,
                existingClips: clips,
              });
            }
            const firstCampaignTopic =
              derivedTopics[0] ??
              campaignTopics.find((t) => t.sourceId === permittedSource.id);
            if (generatedClip && firstCampaignTopic && permittedSource.campaignRules) {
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
          }
          if (generatedClip) {
            onCreateClipFromRun?.(generatedClip);
            setCreatedClipInfo(generatedClip);
            onAppendLog({
              nodeTitle: 'Clip Created',
              level: 'success',
              message: `Created Review clip (${generatedClip.id}) from "${generatedClip.sourceTitle}" at slot ${generatedClip.scheduleSlot}.`,
            });
          }
          setIsRunning(false);
          onMarkRunComplete();
        }
      }, idx * stepDelay + 220);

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
      message: 'Reset pipeline layout to the 12 default nodes.',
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
                        ? node.kind === 'hook'
                          ? 'Blocked — hook rules failed'
                          : 'Blocked — banned word'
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
