import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Lock,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { TOPIC_META } from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  CustomTopic,
  PlannedTopicItem,
  SourceItem,
  TopicPlanMode,
  WinningTopicResult,
} from '../types/clipflow';
import {
  buildOfflineCampaignTopicIdeas,
  deriveCampaignTopicsFromSource,
  normalizeCustomTopic,
} from '../utils/campaignTopics';
import {
  checkNeutrality,
  pickNextPermittedSource,
  validateHook,
} from '../utils/clipflow';
import { downloadJson } from '../utils/storage';
import {
  isQuotaOrUnavailableError,
  planOfflineTopics,
} from '../utils/offlineFallback';
import {
  buildClipFromPlannedTopic,
  exportTopicPlanJson,
} from '../utils/topicAutomation';

interface TopicAutomationModalProps {
  winner: WinningTopicResult;
  settings: ClipFlowSettings;
  clips: ClipItem[];
  sources: SourceItem[];
  campaignTopics?: CustomTopic[];
  onAddCampaignTopics?: (topics: CustomTopic[]) => void;
  onClose: () => void;
  onUpdateSettings: (next: ClipFlowSettings) => void;
  onAddClipsToReview: (newClips: ClipItem[]) => void;
  onOpenPlannedInVideo: (item: PlannedTopicItem) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

const WINDOW_OPTIONS = [1, 3, 7, 14, 30];

export function TopicAutomationModal({
  winner,
  settings,
  clips,
  sources,
  campaignTopics = [],
  onAddCampaignTopics,
  onClose,
  onUpdateSettings,
  onAddClipsToReview,
  onOpenPlannedInVideo,
  onNotify,
}: TopicAutomationModalProps) {
  const isAr = settings.uiLanguage === 'ar';
  const [mode, setMode] = useState<TopicPlanMode>('double_down');
  const [count, setCount] = useState<number>(5);
  const [language, setLanguage] = useState<'both' | 'en' | 'ar'>(
    settings.uiLanguage === 'ar' ? 'ar' : settings.uiLanguage === 'en' ? 'en' : 'both'
  );
  const [customFocus, setCustomFocus] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usedOfflineDraft, setUsedOfflineDraft] = useState(false);
  const [items, setItems] = useState<PlannedTopicItem[]>([]);
  const [queuedIds, setQueuedIds] = useState<Record<string, boolean>>({});

  const permittedSources = useMemo(() => sources.filter((s) => s.permission), [sources]);
  const permittedSource = useMemo(() => pickNextPermittedSource(sources), [sources]);
  const defaultCampaignId = useMemo(() => {
    const withRules = permittedSources.find((s) => Boolean(s.campaignRules));
    return withRules?.id ?? permittedSource?.id ?? permittedSources[0]?.id ?? '';
  }, [permittedSources, permittedSource]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(defaultCampaignId);

  const activeCampaignSource = useMemo(
    () =>
      selectedCampaignId === 'none'
        ? null
        : permittedSources.find((s) => s.id === selectedCampaignId) ?? null,
    [selectedCampaignId, permittedSources]
  );

  const activeCampaignTopics = useMemo(() => {
    if (!activeCampaignSource) return [];
    const linked = campaignTopics.filter(
      (t) =>
        t.sourceId === activeCampaignSource.id ||
        t.campaignName === (activeCampaignSource.campaignRules?.title || activeCampaignSource.title)
    );
    return linked.length > 0
      ? linked
      : deriveCampaignTopicsFromSource(activeCampaignSource, []);
  }, [activeCampaignSource, campaignTopics]);

  const evaluatedItems = useMemo(() => {
    return items.map((item) => {
      const neutrality = checkNeutrality(
        item.hook,
        `${item.caption} ${item.sideA} ${item.sideB}`,
        settings.bannedWords,
        settings.neutralReplacements
      );
      const hookCheck = validateHook(
        item.hook,
        settings.bannedWords,
        80,
        settings.neutralReplacements
      );
      return {
        item,
        neutrality,
        hookCheck,
        clean: neutrality.ok && hookCheck.valid,
      };
    });
  }, [items, settings.bannedWords, settings.neutralReplacements]);

  const cleanUnqueued = useMemo(
    () => evaluatedItems.filter((e) => e.clean && !queuedIds[e.item.id]),
    [evaluatedItems, queuedIds]
  );

  function persistTopicsFromPlan(planned: PlannedTopicItem[]) {
    if (!onAddCampaignTopics || !activeCampaignSource) return;
    const derived = deriveCampaignTopicsFromSource(activeCampaignSource, campaignTopics);
    const fromPlan: CustomTopic[] = [];
    for (const p of planned) {
      if (p.topicLabel) {
        const normalized = normalizeCustomTopic(
          { label: p.topicLabel, labelAr: p.topicLabel, tag: p.topicTag },
          {
            sourceId: activeCampaignSource.id,
            campaignName: activeCampaignSource.campaignRules?.title || activeCampaignSource.title,
            requiredHashtags: activeCampaignSource.campaignRules?.requiredHashtags,
          }
        );
        if (normalized) fromPlan.push(normalized);
      }
    }
    const combined = [...derived, ...fromPlan];
    if (combined.length > 0) {
      onAddCampaignTopics(combined);
    }
  }

  async function handleGeneratePlan() {
    setGenerating(true);
    setError(null);
    setUsedOfflineDraft(false);
    setQueuedIds({});

    const campaignContext = activeCampaignSource
      ? {
          title: activeCampaignSource.campaignRules?.title || activeCampaignSource.title,
          rulesSummary: activeCampaignSource.campaignRules?.rulesSummary ?? '',
          requiredHashtags: activeCampaignSource.campaignRules?.requiredHashtags ?? [],
          bannedContentRules: activeCampaignSource.campaignRules?.bannedContentRules ?? [],
          topics: activeCampaignTopics.map((t) => t.label),
        }
      : null;

    try {
      const response = await fetch('/api/plan-topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          winningTheme: winner.theme,
          mode,
          count,
          language,
          publishTimes: settings.publishTimes,
          existingHooks: clips.slice(0, 15).map((c) => c.hook),
          customFocus: customFocus.trim(),
          bannedWords: settings.bannedWords,
          campaignContext,
        }),
      });

      let payload: { items?: PlannedTopicItem[]; error?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg = payload.error || `Topic planning failed (HTTP ${response.status}).`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const fallbackItems = activeCampaignSource
            ? buildOfflineCampaignTopicIdeas({
                source: activeCampaignSource,
                campaignTopics,
                count,
                language,
                publishTimes: settings.publishTimes,
              })
            : planOfflineTopics({
                winningTheme: winner.theme,
                mode,
                count,
                language,
                publishTimes: settings.publishTimes,
              });
          setItems(fallbackItems);
          persistTopicsFromPlan(fallbackItems);
          setUsedOfflineDraft(true);
          if (settings.autoTopicLock && winner.theme !== 'any' && settings.theme !== winner.theme) {
            onUpdateSettings({ ...settings, theme: winner.theme });
          }
          onNotify(
            isAr
              ? `تم بلوغ حد AI — تم إنشاء ${fallbackItems.length} مواضيع مخصصة للحملة محلياً.`
              : `AI quota reached — generated ${fallbackItems.length} campaign-tailored offline topic${fallbackItems.length === 1 ? '' : 's'}.`,
            'info'
          );
          return;
        }
        throw new Error(errMsg);
      }

      if (!Array.isArray(payload.items) || payload.items.length === 0) {
        throw new Error(
          isAr ? 'لم يتم إرجاع أفكار مواضيع. حاول مجدداً.' : 'No topic ideas were returned. Try again.'
        );
      }

      setItems(payload.items);
      persistTopicsFromPlan(payload.items);
      if (settings.autoTopicLock && winner.theme !== 'any' && settings.theme !== winner.theme) {
        onUpdateSettings({ ...settings, theme: winner.theme });
      }
      onNotify(
        isAr
          ? `تم توليد خطة من ${payload.items.length} مواضيع${activeCampaignSource ? ' حسب الحملة' : ''}.`
          : `Generated ${payload.items.length} topic${payload.items.length === 1 ? '' : 's'}${activeCampaignSource ? ` for "${activeCampaignSource.title}"` : ''}.`,
        'success'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر الوصول للخادم الآن.'
            : 'Unable to reach /api/plan-topics right now.'
      );
    } finally {
      setGenerating(false);
    }
  }

  function handleQueueSingle(item: PlannedTopicItem) {
    const clip = buildClipFromPlannedTopic(item, activeCampaignSource ?? permittedSource);
    onAddClipsToReview([clip]);
    setQueuedIds((prev) => ({ ...prev, [item.id]: true }));
    onNotify(
      isAr ? 'تمت إضافة الموضوع إلى المراجعة.' : `Queued "${item.hook.slice(0, 40)}" to Review.`,
      'success'
    );
  }

  function handleQueueAllClean() {
    if (cleanUnqueued.length === 0) return;
    const newClips = cleanUnqueued.map((e) =>
      buildClipFromPlannedTopic(e.item, activeCampaignSource ?? permittedSource)
    );
    onAddClipsToReview(newClips);
    const patch: Record<string, boolean> = {};
    cleanUnqueued.forEach((e) => {
      patch[e.item.id] = true;
    });
    setQueuedIds((prev) => ({ ...prev, ...patch }));
    onNotify(
      isAr
        ? `تمت إضافة ${newClips.length} مواضيع نظيفة إلى المراجعة.`
        : `Queued ${newClips.length} clean topic${newClips.length === 1 ? '' : 's'} to Review.`,
      'success'
    );
  }

  function handleExportPlan() {
    if (items.length === 0) return;
    const data = exportTopicPlanJson(items, winner, settings, mode);
    downloadJson('topic-plan.json', data);
    onNotify(isAr ? 'تم تصدير topic-plan.json.' : 'Exported topic-plan.json.', 'success');
  }

  function handleApplyWinnerNow() {
    if (winner.theme === 'any') return;
    onUpdateSettings({ ...settings, theme: winner.theme });
    onNotify(
      isAr
        ? `تم تحديث الموضوع النشط إلى ${TOPIC_META[winner.theme].labelAr}.`
        : `Locked active theme to ${winner.theme} (${winner.comments} comments).`,
      'success'
    );
  }

  const winnerLabel =
    isAr && winner.theme !== 'any' ? TOPIC_META[winner.theme].labelAr : winner.label;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Topic Automation planner"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/65 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-50 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              {isAr ? 'أتمتة المواضيع الأسبوعية' : 'Topic Automation Planner'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {isAr
                ? 'يركز تلقائياً على الموضوع الأعلى تعليقاً ويجهز خطة أسبوعية محايدة.'
                : 'Auto-ranks #topic_* comments, locks your winning theme, and drafts neutral weekly Reels.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Topic Automation modal"
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {/* Auto-lock & Evaluation Window Bar */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                <span>{isAr ? 'الموضوع الفائز حالياً' : 'Current winning topic'}</span>
                <span className="font-mono text-neutral-700 dark:text-neutral-300">
                  ({settings.topicWindowDays}d)
                </span>
              </div>
              <div className="text-sm font-bold text-neutral-900 dark:text-neutral-50">
                {winnerLabel}{' '}
                <span dir="ltr" className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  · {winner.comments} {isAr ? 'تعليق' : 'comments'}
                </span>
              </div>
              {winner.usedWindowFallback && (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {isAr
                    ? 'لا توجد تعليقات حديثة ضمن هذه المدة؛ تم الحساب من كل المقاطع.'
                    : `No commented clips inside ${settings.topicWindowDays}d; ranked across all non-rejected clips.`}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoTopicLock}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, autoTopicLock: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#E8590C]"
                />
                {isAr ? 'قفل الفائز تلقائياً' : 'Auto-lock winner'}
              </label>

              <select
                aria-label="Comment ranking window"
                value={settings.topicWindowDays}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    topicWindowDays: Number(e.target.value),
                  })
                }
                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono text-neutral-900 dark:text-neutral-100"
              >
                {WINDOW_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {isAr ? `${d} أيام` : `${d}d window`}
                  </option>
                ))}
              </select>

              {winner.theme !== 'any' && settings.theme !== winner.theme && (
                <button
                  type="button"
                  onClick={handleApplyWinnerNow}
                  className="px-3 py-1.5 rounded-lg border border-[#E8590C]/50 text-[#C2410C] dark:text-[#FB923C] text-xs font-semibold hover:bg-[#E8590C]/10 cursor-pointer"
                >
                  {isAr ? 'تطبيق الفائز' : `Lock ${winner.theme}`}
                </button>
              )}
            </div>
          </div>

          {/* Active Campaign Source Selector */}
          <div className="rounded-xl border border-[#E8590C]/25 bg-[#E8590C]/[0.04] p-3.5 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label
                htmlFor="topic-campaign-select"
                className="text-xs font-semibold text-neutral-900 dark:text-neutral-100"
              >
                {isAr ? 'الحملة النشطة (إضافة مواضيع تلقائياً حسب الحملة)' : 'Campaign focus (always adds topics matching campaign)'}
              </label>
              <select
                id="topic-campaign-select"
                value={selectedCampaignId}
                onChange={(e) => setSelectedCampaignId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100 sm:max-w-[300px]"
              >
                <option value="none">
                  {isAr ? 'بدون حملة (4 مواضيع أساسية)' : 'No campaign (default 4 themes)'}
                </option>
                {permittedSources.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.title}{src.campaignRules ? ' ★' : ''}
                  </option>
                ))}
              </select>
            </div>
            {activeCampaignTopics.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeCampaignTopics.map((t) => (
                  <span
                    key={t.id}
                    dir="ltr"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-[#15171A] border border-[#E8590C]/25 text-[11px] font-medium text-[#C2410C] dark:text-[#FB923C]"
                  >
                    <span>{t.label}</span>
                    <span className="font-mono text-[10px] opacity-75">{t.tag}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Planner Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'الاستراتيجية' : 'Strategy'}
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as TopicPlanMode)}
                className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              >
                <option value="double_down">
                  {isAr ? 'تركيز على الفائز (70/30)' : 'Double down (70% winner / 30% test)'}
                </option>
                <option value="balanced">
                  {isAr ? 'توزيع متوازن على 4 مواضيع' : 'Balanced rotation (all 4 themes)'}
                </option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'عدد المواضيع' : 'Reels to plan'}
              </label>
              <select
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
              >
                <option value={3}>{isAr ? '3 ريلز' : '3 Reels'}</option>
                <option value={5}>{isAr ? '5 ريلز' : '5 Reels'}</option>
                <option value={7}>{isAr ? '7 ريلز (أسبوع كامل)' : '7 Reels (full week)'}</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'اللغة' : 'Language'}
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'both' | 'en' | 'ar')}
                className="w-full px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              >
                <option value="both">{isAr ? 'إنجليزي + دارجة' : 'EN + Darija'}</option>
                <option value="en">{isAr ? 'إنجليزي' : 'English'}</option>
                <option value="ar">{isAr ? 'دارجة / عربي' : 'Darija / AR'}</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              dir="auto"
              value={customFocus}
              onChange={(e) => setCustomFocus(e.target.value)}
              placeholder={
                isAr
                  ? 'ملاحظة اختيارية (مثال: ركز على أسئلة الكون والوعي بأسلوب بسيط)...'
                  : 'Optional angle hint (e.g., focus on physics vs philosophy questions)...'
              }
              className="bidi-text flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
            />
            <button
              type="button"
              onClick={handleGeneratePlan}
              disabled={generating}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {generating ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4" aria-hidden="true" />
              )}
              {generating
                ? isAr
                  ? 'جاري التوليد...'
                  : 'Planning...'
                : isAr
                  ? 'توليد خطة المواضيع'
                  : 'Generate Topic Plan'}
            </button>
          </div>

          {usedOfflineDraft && (
            <div className="rounded-lg border border-amber-300/70 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
              {isAr
                ? 'وضع المسودة المحلية: تم بلوغ حد الحصة اليومية لـ AI، لذلك تم إنشاء خطة محلية محايدة.'
                : 'Offline fallback plan: AI free-tier daily quota was reached, so a balanced local weekly plan was generated.'}
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2"
            >
              {error}
            </p>
          )}

          {/* Planned Topic Cards */}
          {evaluatedItems.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                  {evaluatedItems.length} {isAr ? 'مواضيع مقترحة' : 'planned topics'} ·{' '}
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {evaluatedItems.filter((e) => e.clean).length} {isAr ? 'مطابقة للحياد' : 'neutral & ready'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportPlan}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    topic-plan.json
                  </button>
                  <button
                    type="button"
                    onClick={handleQueueAllClean}
                    disabled={cleanUnqueued.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 disabled:opacity-50 text-xs font-semibold cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                    {isAr
                      ? `إضافة الكل (${cleanUnqueued.length})`
                      : `Queue all clean (${cleanUnqueued.length})`}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {evaluatedItems.map(({ item, neutrality, hookCheck, clean }) => {
                  const isQueued = Boolean(queuedIds[item.id]);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3.5 space-y-2 ${
                        clean
                          ? 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A]'
                          : 'border-red-300 dark:border-red-900 bg-red-50/40 dark:bg-red-950/20'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
                          <span className="font-bold text-neutral-900 dark:text-neutral-100">
                            {item.dayLabel} {item.scheduleSlot}
                          </span>
                          <span>·</span>
                          <span className="text-[#C2410C] dark:text-[#FB923C] font-semibold">
                            {item.topicTag || TOPIC_META[item.topic].tag}
                          </span>
                          <span>·</span>
                          <span className={hookCheck.lengthOk ? '' : 'text-red-600 font-semibold'}>
                            {hookCheck.length}/80 chars
                          </span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            clean
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {clean ? (
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          {clean
                            ? isAr
                              ? 'جاهز ومحايد'
                              : 'Ready'
                            : !neutrality.ok
                              ? neutrality.logMessage
                              : hookCheck.issues[0]}
                        </span>
                      </div>

                      <div dir="auto" className="bidi-text text-sm font-bold text-neutral-900 dark:text-neutral-50">
                        {item.hook}
                      </div>

                      {item.angle && (
                        <div dir="auto" className="bidi-text text-xs text-neutral-600 dark:text-neutral-400">
                          {item.angle}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1">
                        <div className="rounded-lg bg-neutral-50 dark:bg-[#0D0E10] px-2.5 py-2">
                          <span className="font-semibold text-[#C2410C] dark:text-[#FB923C]">
                            {isAr ? 'الطرف أ: ' : 'Side A: '}
                          </span>
                          <span dir="auto" className="bidi-text text-neutral-700 dark:text-neutral-300">
                            {item.sideA}
                          </span>
                        </div>
                        <div className="rounded-lg bg-neutral-50 dark:bg-[#0D0E10] px-2.5 py-2">
                          <span className="font-semibold text-sky-700 dark:text-sky-400">
                            {isAr ? 'الطرف ب: ' : 'Side B: '}
                          </span>
                          <span dir="auto" className="bidi-text text-neutral-700 dark:text-neutral-300">
                            {item.sideB}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap gap-1.5 text-[11px] font-mono text-neutral-500">
                          {item.hashtags.map((tag) => (
                            <span key={tag}>{tag}</span>
                          ))}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenPlannedInVideo(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                          >
                            <Film className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                            {isAr ? 'فيديو AI' : 'Video Studio'}
                          </button>

                          <button
                            type="button"
                            disabled={!clean || isQueued}
                            onClick={() => handleQueueSingle(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                          >
                            {isQueued ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                {isAr ? 'تمت الإضافة' : 'Queued'}
                              </>
                            ) : (
                              <>
                                <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                {isAr ? 'أضف للمراجعة' : 'Queue to Review'}
                              </>
                            )}
                          </button>
                        </div>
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
