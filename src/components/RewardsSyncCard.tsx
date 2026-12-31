import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Wallet,
  Webhook,
} from 'lucide-react';
import type { ClipItem, UiLanguage } from '../types/clipflow';
import {
  reconcileCrSubmissionsWithClips,
  type CrClipSyncUpdate,
  type CrEarningsSummary,
  type CrStatusResponse,
  type CrSubmissionRecord,
} from '../utils/rewardsHelpers';
import type {
  WhopClipSyncUpdate,
  WhopMatchMethod,
  WhopStatusResponse,
  WhopSyncResult,
  WhopWebhookEventSummary,
} from '../utils/whopHelpers';

const WHOP_CACHE_KEY = 'clipflow_whop_sync_cache_v1';
const CR_CACHE_KEY = 'clipflow_cr_sync_cache_v1';

type DetailTab = 'cr_submissions' | 'transfers' | 'payouts' | 'matches' | 'webhooks';

interface CrCachedSync {
  syncedAt: string;
  submissions: CrSubmissionRecord[];
  earnings: CrEarningsSummary | null;
  clipUpdates: CrClipSyncUpdate[];
  warnings: string[];
}

function readJsonCache<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonCache(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSyncTime(iso: string, isAr: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(isAr ? 'ar' : undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function matchMethodLabel(method: WhopMatchMethod | CrClipSyncUpdate['matchMethod'], isAr: boolean): string {
  if (method === 'metadata_clip_id' || method === 'campaign_id') return isAr ? 'المعرّف' : 'ID';
  if (method === 'permalink') return isAr ? 'الرابط' : 'URL';
  return isAr ? 'الحملة' : 'Campaign';
}

interface RewardsSyncCardProps {
  clips: ClipItem[];
  uiLanguage: UiLanguage;
  onApplyWhopUpdates?: (updates: WhopClipSyncUpdate[]) => void;
  onApplyCrUpdates?: (updates: CrClipSyncUpdate[]) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function RewardsSyncCard({
  clips,
  uiLanguage,
  onApplyWhopUpdates,
  onApplyCrUpdates,
  onNotify,
}: RewardsSyncCardProps) {
  const isAr = uiLanguage === 'ar';
  const [whopStatus, setWhopStatus] = useState<WhopStatusResponse | null>(null);
  const [crStatus, setCrStatus] = useState<CrStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [whopResult, setWhopResult] = useState<WhopSyncResult | null>(() =>
    readJsonCache<WhopSyncResult>(WHOP_CACHE_KEY)
  );
  const [crResult, setCrResult] = useState<CrCachedSync | null>(() =>
    readJsonCache<CrCachedSync>(CR_CACHE_KEY)
  );
  const [webhookEvents, setWebhookEvents] = useState<WhopWebhookEventSummary[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [activeTab, setActiveTab] = useState<DetailTab>('cr_submissions');
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [connectingCr, setConnectingCr] = useState(false);
  const crPopupRef = useRef<Window | null>(null);

  const readJsonIfOk = async <T,>(res: Response | null): Promise<T | null> => {
    if (!res?.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.toLowerCase().includes('application/json')) return null;
    return (await res.json().catch(() => null)) as T | null;
  };

  const fetchStatuses = useCallback(async () => {
    try {
      const [wRes, cRes] = await Promise.all([
        fetch('/api/whop/status').catch(() => null),
        fetch('/api/cr/status').catch(() => null),
      ]);
      const [w, c] = await Promise.all([
        readJsonIfOk<WhopStatusResponse>(wRes),
        readJsonIfOk<CrStatusResponse>(cRes),
      ]);
      if (w) setWhopStatus(w);
      if (c) setCrStatus(c);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const fetchWebhookEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/whop/events').catch(() => null);
      const data = await readJsonIfOk<{ events?: WhopWebhookEventSummary[] }>(res);
      if (Array.isArray(data?.events)) {
        setWebhookEvents(data.events);
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void fetchStatuses();
  }, [fetchStatuses]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (crPopupRef.current && event.source !== crPopupRef.current) return;
      const payload = event.data as {
        type?: string;
        provider?: string;
        error?: string;
      } | null;
      if (!payload || payload.provider !== 'content_rewards') return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        setConnectingCr(false);
        crPopupRef.current = null;
        void fetchStatuses();
        onNotify(
          isAr ? 'تم ربط Content Rewards بنجاح.' : 'Content Rewards connected.',
          'success'
        );
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        setConnectingCr(false);
        crPopupRef.current = null;
        const msg = payload.error || 'Authentication failed.';
        setErrorMsg(msg);
        onNotify(msg, 'error');
      }
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [fetchStatuses, isAr, onNotify]);

  async function handleConnectCr() {
    if (connectingCr) return;
    setConnectingCr(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/cr/auth-url', { credentials: 'include' });
      const data = await readJsonIfOk<{ url?: string; error?: string }>(res);
      if (!res.ok || !data?.url) {
        throw new Error(data?.error || 'Could not start Content Rewards sign-in.');
      }
      const popup = window.open(data.url, 'cr_oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnectingCr(false);
        const msg = isAr
          ? 'تم حظر النافذة المنبثقة — يرجى السماح بالنوافذ المنبثقة والمحاولة مجدداً.'
          : 'Popup was blocked. Please allow popups for this site and try again.';
        setErrorMsg(msg);
        onNotify(msg, 'error');
        return;
      }
      crPopupRef.current = popup;
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          crPopupRef.current = null;
          setConnectingCr(false);
          void fetchStatuses();
        }
      }, 600);
    } catch (err) {
      setConnectingCr(false);
      const msg =
        err instanceof Error ? err.message : 'Could not start Content Rewards sign-in.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    }
  }

  // Lightly poll Whop status when configured so arriving webhooks show up promptly.
  useEffect(() => {
    if (!whopStatus?.configured) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void fetch('/api/whop/status')
        .then((r) => readJsonIfOk<WhopStatusResponse>(r))
        .then((d) => {
          if (d) setWhopStatus(d);
        })
        .catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(id);
  }, [whopStatus?.configured]);

  useEffect(() => {
    if (showDetails && activeTab === 'webhooks') {
      void fetchWebhookEvents();
    }
  }, [showDetails, activeTab, whopStatus?.recentWebhookEventsCount, fetchWebhookEvents]);

  async function handleSyncAll() {
    if (syncing) return;
    setSyncing(true);
    setErrorMsg(null);

    const clipPayload = clips.map((c) => ({
      id: c.id,
      campaignName: c.campaignName,
      permalink: c.permalink,
      submissionStatus: c.submissionStatus,
      payoutAmountUsd: c.payoutAmountUsd,
    }));

    const errors: string[] = [];
    let whopMatchedCount = 0;
    let crMatchedCount = 0;
    let didSyncAny = false;

    const tasks: Array<Promise<void>> = [];

    if (whopStatus?.configured) {
      tasks.push(
        (async () => {
          const res = await fetch('/api/whop/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clips: clipPayload }),
          });
          const data = (await res.json().catch(() => null)) as
            | (WhopSyncResult & { error?: string })
            | null;
          if (!res.ok || !data || data.error) {
            errors.push(data?.error || 'Whop sync failed.');
            return;
          }
          didSyncAny = true;
          setWhopResult(data);
          writeJsonCache(WHOP_CACHE_KEY, data);
          whopMatchedCount = data.clipUpdates.length;
          if (data.clipUpdates.length > 0 && onApplyWhopUpdates) {
            onApplyWhopUpdates(data.clipUpdates);
          }
        })().catch(() => {
          errors.push('Network error reaching Whop sync.');
        })
      );
    }

    if (crStatus?.signedIn) {
      tasks.push(
        (async () => {
          const warnings: string[] = [];
          const [subRes, earnRes] = await Promise.all([
            fetch('/api/cr/submissions').catch(() => null),
            fetch('/api/cr/earnings').catch(() => null),
          ]);

          let submissions: CrSubmissionRecord[] = [];
          if (subRes?.ok) {
            const sb = (await subRes.json().catch(() => null)) as {
              submissions?: CrSubmissionRecord[];
            } | null;
            submissions = Array.isArray(sb?.submissions) ? sb.submissions : [];
          } else if (subRes) {
            const errBody = (await subRes.json().catch(() => null)) as {
              error?: string;
            } | null;
            warnings.push(errBody?.error || `CR submissions unavailable (${subRes.status}).`);
          }

          let earnings: CrEarningsSummary | null = null;
          if (earnRes?.ok) {
            const eb = (await earnRes.json().catch(() => null)) as {
              earnings?: CrEarningsSummary | null;
            } | null;
            earnings = eb?.earnings ?? null;
          } else if (earnRes && earnRes.status !== 501) {
            const errBody = (await earnRes.json().catch(() => null)) as {
              error?: string;
            } | null;
            warnings.push(errBody?.error || `CR earnings unavailable (${earnRes.status}).`);
          }

          if (!subRes?.ok && !earnRes?.ok) {
            errors.push(warnings[0] || 'Content Rewards sync unavailable.');
            return;
          }

          const clipUpdates = reconcileCrSubmissionsWithClips(clipPayload, submissions);
          const nextCr: CrCachedSync = {
            syncedAt: new Date().toISOString(),
            submissions,
            earnings,
            clipUpdates,
            warnings,
          };
          didSyncAny = true;
          setCrResult(nextCr);
          writeJsonCache(CR_CACHE_KEY, nextCr);
          crMatchedCount = clipUpdates.length;
          if (clipUpdates.length > 0 && onApplyCrUpdates) {
            onApplyCrUpdates(clipUpdates);
          }
        })().catch(() => {
          errors.push('Network error reaching Content Rewards.');
        })
      );
    }

    if (tasks.length === 0) {
      setSyncing(false);
      const msg = isAr
        ? 'اربط Content Rewards أو أضف WHOP_API_KEY في الإعدادات > الأسرار أولاً.'
        : 'Connect Content Rewards or add WHOP_API_KEY in Settings > Secrets to sync live data.';
      setErrorMsg(msg);
      onNotify(msg, 'info');
      return;
    }

    await Promise.all(tasks);
    setSyncing(false);

    if (errors.length > 0) {
      setErrorMsg(errors.join(' '));
      onNotify(errors[0], didSyncAny ? 'info' : 'error');
    } else if (didSyncAny) {
      const totalMatched = crMatchedCount + whopMatchedCount;
      onNotify(
        isAr
          ? `تمت المزامنة: ${totalMatched} تحديثات للمقاطع.`
          : `Synced rewards: ${totalMatched} matched clip update${totalMatched === 1 ? '' : 's'}.`,
        'success'
      );
    }
  }

  async function handleDisconnectCr() {
    try {
      await fetch('/api/cr/logout', { method: 'POST' });
      setCrStatus((prev) => (prev ? { ...prev, signedIn: false, me: null } : null));
      onNotify(isAr ? 'تم فصل Content Rewards.' : 'Disconnected Content Rewards.', 'info');
    } catch {
      onNotify(isAr ? 'تعذر تسجيل الخروج.' : 'Could not disconnect Content Rewards.', 'error');
    }
  }

  async function handleCopyWebhookUrl() {
    const url =
      whopStatus?.webhookUrl ||
      (typeof window !== 'undefined'
        ? `${window.location.origin}/api/whop/webhook`
        : '/api/whop/webhook');
    try {
      await navigator.clipboard.writeText(url);
      setCopiedWebhook(true);
      onNotify(isAr ? 'تم نسخ رابط Webhook.' : 'Copied Whop webhook URL.', 'success');
      window.setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      onNotify(isAr ? 'تعذر نسخ الرابط تلقائياً.' : 'Could not copy webhook URL.', 'error');
    }
  }

  const whopConnected = Boolean(whopStatus?.configured);
  const crConnected = Boolean(crStatus?.signedIn);
  const webhookCount = whopStatus?.recentWebhookEventsCount ?? webhookEvents.length;
  const totalMatched =
    (crResult?.clipUpdates.length ?? 0) + (whopResult?.clipUpdates.length ?? 0);
  const combinedPendingUsd =
    (crResult?.earnings?.pendingUsd ?? 0) + (whopResult?.balances.pendingUsd ?? 0);

  const warnings = [
    ...(crResult?.warnings ?? []),
    ...(whopResult?.warnings ?? []),
  ].slice(0, 4);

  const lastSyncIso = crResult?.syncedAt || whopResult?.syncedAt || null;
  const hasAnyCachedData = Boolean(crResult || whopResult);
  const totalActivityItems =
    (crResult?.submissions.length ?? 0) +
    (whopResult?.transfers.length ?? 0) +
    (whopResult?.payouts.length ?? 0) +
    webhookCount;

  const clipTitleById = new Map(
    clips.map((c) => [c.id, c.campaignName || c.hook || c.id])
  );

  return (
    <section
      aria-label={isAr ? 'مزامنة مكافآت المحتوى و Whop' : 'Content Rewards & Whop Payouts'}
      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 text-neutral-700 dark:text-neutral-200" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {isAr ? 'مكافآت المحتوى ودفعات Whop' : 'Content Rewards & Whop Payouts'}
              </h2>
              {!loadingStatus && (
                <>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      crConnected
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900'
                        : 'bg-neutral-100 text-neutral-700 border border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    {crConnected ? (
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-3 h-3" aria-hidden="true" />
                    )}
                    CR: {crConnected ? (isAr ? 'متصل' : 'Connected') : isAr ? 'غير متصل' : 'Sign in'}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      whopConnected
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900'
                        : 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
                    }`}
                  >
                    {whopConnected ? (
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-3 h-3" aria-hidden="true" />
                    )}
                    Whop:{' '}
                    {whopConnected
                      ? whopStatus?.sandbox
                        ? isAr
                          ? 'تجريبي'
                          : 'Sandbox'
                        : isAr
                          ? 'متصل'
                          : 'Connected'
                      : isAr
                        ? 'يحتاج مفتاح'
                        : 'Key required'}
                  </span>
                  {webhookCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium bg-neutral-100 text-neutral-700 border border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700">
                      <Webhook className="w-3 h-3" aria-hidden="true" />
                      {webhookCount}
                    </span>
                  )}
                </>
              )}
            </div>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              {lastSyncIso
                ? isAr
                  ? `آخر مزامنة: ${formatSyncTime(lastSyncIso, true)}`
                  : `Last synced ${formatSyncTime(lastSyncIso, false)}`
                : crConnected || whopConnected
                  ? isAr
                    ? 'اضغط مزامنة الكل لجلب الأرباح والتسليمات والدفعات الحقيقية.'
                    : 'Pull live Content Rewards submissions, earnings, and Whop payout balances.'
                  : isAr
                    ? 'اربط حساب Content Rewards أو أضف WHOP_API_KEY في الإعدادات > الأسرار.'
                    : 'Connect Content Rewards or add WHOP_API_KEY in Settings > Secrets to sync live earnings.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!crConnected ? (
            <button
              type="button"
              onClick={() => void handleConnectCr()}
              disabled={connectingCr}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
            >
              {connectingCr ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E8590C]" aria-hidden="true" />
              ) : (
                <Link2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              )}
              {connectingCr
                ? isAr
                  ? 'جاري الربط...'
                  : 'Connecting...'
                : isAr
                  ? 'ربط CR'
                  : 'Connect CR'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleDisconnectCr()}
              title={isAr ? 'فصل Content Rewards' : 'Disconnect Content Rewards'}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 py-2 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{isAr ? 'فصل CR' : 'Disconnect'}</span>
            </button>
          )}

          {(hasAnyCachedData || crConnected || whopConnected || webhookCount > 0) && (
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              {isAr ? 'التفاصيل' : 'Activity'}
              {totalActivityItems > 0 ? ` (${totalActivityItems})` : ''}
              {showDetails ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleSyncAll()}
            disabled={syncing || loadingStatus}
            className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 px-3.5 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {syncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {syncing
              ? isAr
                ? 'جارٍ المزامنة...'
                : 'Syncing...'
              : isAr
                ? 'مزامنة الكل'
                : 'Sync All'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          {errorMsg}
        </div>
      )}

      {hasAnyCachedData && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 px-3 py-2.5">
            <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              {isAr ? 'أرباح CR' : 'CR Earned'}
            </div>
            <div
              dir="ltr"
              className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400"
            >
              {formatUsd(crResult?.earnings?.totalEarnedUsd ?? 0)}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {crResult?.submissions.length ?? 0} {isAr ? 'تسليم' : 'submissions'}
            </div>
          </div>

          <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 px-3 py-2.5">
            <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              {isAr ? 'رصيد Whop المتاح' : 'Whop Available'}
            </div>
            <div
              dir="ltr"
              className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50"
            >
              {formatUsd(whopResult?.balances.availableUsd ?? 0)}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {whopResult?.balances.source === 'ledger'
                ? isAr
                  ? 'دفتر Whop المباشر'
                  : 'Whop ledger'
                : isAr
                  ? 'صافي التحويلات − الدفعات'
                  : 'Net transfers − payouts'}
            </div>
          </div>

          <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 px-3 py-2.5">
            <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              {isAr ? 'قيد الانتظار' : 'Pending'}
            </div>
            <div
              dir="ltr"
              className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400"
            >
              {formatUsd(combinedPendingUsd)}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {isAr ? 'CR + Whop معاً' : 'Combined CR + Whop'}
            </div>
          </div>

          <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 px-3 py-2.5">
            <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              {isAr ? 'مقاطع مطابقة' : 'Matched Clips'}
            </div>
            <div
              dir="ltr"
              className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50"
            >
              {totalMatched}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {isAr ? 'عبر الرابط أو المعرّف أو الحملة' : 'By URL, ID, or campaign'}
            </div>
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-300">
          {warnings.map((w, idx) => (
            <li key={idx}>• {w}</li>
          ))}
        </ul>
      )}

      {showDetails && (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-neutral-50 dark:bg-neutral-900 px-3 py-2 border-b border-neutral-200 dark:border-neutral-800">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  {
                    id: 'cr_submissions',
                    label: `CR (${crResult?.submissions.length ?? 0})`,
                  },
                  {
                    id: 'transfers',
                    label: `${isAr ? 'التحويلات' : 'Transfers'} (${whopResult?.transfers.length ?? 0})`,
                  },
                  {
                    id: 'payouts',
                    label: `${isAr ? 'الدفعات' : 'Payouts'} (${whopResult?.payouts.length ?? 0})`,
                  },
                  {
                    id: 'matches',
                    label: `${isAr ? 'المطابقات' : 'Matched'} (${totalMatched})`,
                  },
                  {
                    id: 'webhooks',
                    label: `Webhooks (${webhookCount})`,
                  },
                ] as Array<{ id: DetailTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {activeTab === 'webhooks' && (
              <button
                type="button"
                onClick={() => void handleCopyWebhookUrl()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:underline cursor-pointer"
              >
                {copiedWebhook ? (
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {copiedWebhook ? (isAr ? 'تم النسخ' : 'Copied URL') : isAr ? 'نسخ رابط Webhook' : 'Copy Webhook URL'}
              </button>
            )}
          </div>

          <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800 max-h-56 overflow-y-auto">
            {activeTab === 'cr_submissions' &&
              (!crResult || crResult.submissions.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {crConnected
                    ? isAr
                      ? 'لا توجد تسليمات مسجلة في Content Rewards بعد.'
                      : 'No Content Rewards submissions returned yet.'
                    : isAr
                      ? 'اربط Content Rewards لعرض تسليماتك الحقيقية.'
                      : 'Connect Content Rewards to view live campaign submissions.'}
                </div>
              ) : (
                crResult.submissions.slice(0, 15).map((sub) => (
                  <div key={sub.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                        {sub.campaignName || sub.id}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate font-mono">
                        {sub.url || sub.id}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div dir="ltr" className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatUsd(sub.earningsUsd)}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                        {sub.status}
                      </div>
                    </div>
                  </div>
                ))
              ))}

            {activeTab === 'transfers' &&
              (!whopResult || whopResult.transfers.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr ? 'لا توجد تحويلات في الحساب.' : 'No Whop transfers synced yet.'}
                </div>
              ) : (
                whopResult.transfers.slice(0, 12).map((t) => (
                  <div key={t.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div dir="ltr" className="font-mono text-[11px] text-neutral-800 dark:text-neutral-200 truncate">
                        {t.id}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {t.originName || t.notes || t.status}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div dir="ltr" className="font-mono font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                        {formatUsd(t.amountUsd)}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                        {t.status}
                      </div>
                    </div>
                  </div>
                ))
              ))}

            {activeTab === 'payouts' &&
              (!whopResult || whopResult.payouts.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr ? 'لا توجد دفعات في الحساب.' : 'No Whop payouts synced yet.'}
                </div>
              ) : (
                whopResult.payouts.slice(0, 12).map((p) => (
                  <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div dir="ltr" className="font-mono text-[11px] text-neutral-800 dark:text-neutral-200 truncate">
                        {p.id}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {p.payoutMethod || p.notes || p.status}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div dir="ltr" className="font-mono font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                        {formatUsd(p.amountUsd)}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                        {p.status}
                      </div>
                    </div>
                  </div>
                ))
              ))}

            {activeTab === 'matches' &&
              (totalMatched === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr ? 'لم تتطابق أي تسليمات أو دفعات مع مقاطعك بعد.' : 'No clips matched synced CR or Whop records yet.'}
                </div>
              ) : (
                <>
                  {(crResult?.clipUpdates ?? []).map((u) => (
                    <div key={`cr-${u.clipId}`} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                            {clipTitleById.get(u.clipId) || u.clipId}
                          </span>
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-orange-50 dark:bg-orange-950/50 text-[#C2410C] dark:text-[#FB923C] shrink-0">
                            CR · {matchMethodLabel(u.matchMethod, isAr)}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate font-mono">
                          {u.submissionId}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div dir="ltr" className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatUsd(u.payoutAmountUsd)}
                        </div>
                        <div className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                          {u.submissionStatus}
                        </div>
                      </div>
                    </div>
                  ))}
                  {(whopResult?.clipUpdates ?? []).map((u) => (
                    <div key={`wh-${u.clipId}`} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                            {clipTitleById.get(u.clipId) || u.clipId}
                          </span>
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 shrink-0">
                            Whop · {matchMethodLabel(u.matchMethod, isAr)}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate font-mono">
                          {u.recordIds.join(', ')}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div dir="ltr" className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatUsd(u.payoutAmountUsd)}
                        </div>
                        <div className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                          {u.submissionStatus}
                        </div>
                      </div>
                    </div>
                  ))}
                </>
              ))}

            {activeTab === 'webhooks' &&
              (webhookEvents.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr ? 'لم تُستقبل أحداث Webhook في هذه الجلسة بعد.' : 'No verified webhook events received in this session yet.'}
                </div>
              ) : (
                webhookEvents.slice(0, 12).map((evt) => (
                  <div key={evt.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div dir="ltr" className="font-mono text-[11px] font-semibold text-neutral-800 dark:text-neutral-200 truncate">
                        {evt.eventType}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {evt.resourceId || evt.id}
                        {evt.status ? ` · ${evt.status}` : ''}
                      </div>
                    </div>
                    <div className="text-[10px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                      {formatSyncTime(evt.receivedAt, isAr)}
                    </div>
                  </div>
                ))
              ))}
          </div>
        </div>
      )}
    </section>
  );
}
