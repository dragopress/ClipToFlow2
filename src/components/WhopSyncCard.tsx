import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  RefreshCw,
  Wallet,
  Webhook,
} from 'lucide-react';
import type { ClipItem, UiLanguage } from '../types/clipflow';
import type {
  WhopClipSyncUpdate,
  WhopMatchMethod,
  WhopStatusResponse,
  WhopSyncResult,
  WhopWebhookEventSummary,
} from '../utils/whopHelpers';

const WHOP_CACHE_KEY = 'clipflow_whop_sync_cache_v1';

type DetailTab = 'transfers' | 'payouts' | 'matches' | 'webhooks';

function readCachedSync(): WhopSyncResult | null {
  try {
    const raw = window.localStorage.getItem(WHOP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WhopSyncResult;
    if (!parsed || typeof parsed !== 'object' || !parsed.balances) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedSync(result: WhopSyncResult): void {
  try {
    window.localStorage.setItem(WHOP_CACHE_KEY, JSON.stringify(result));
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

function matchMethodLabel(method: WhopMatchMethod, isAr: boolean): string {
  if (method === 'metadata_clip_id') return isAr ? 'المعرّف' : 'ID';
  if (method === 'permalink') return isAr ? 'الرابط' : 'URL';
  return isAr ? 'الحملة' : 'Campaign';
}

interface WhopSyncCardProps {
  clips: ClipItem[];
  uiLanguage: UiLanguage;
  onApplyWhopUpdates?: (updates: WhopClipSyncUpdate[]) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function WhopSyncCard({
  clips,
  uiLanguage,
  onApplyWhopUpdates,
  onNotify,
}: WhopSyncCardProps) {
  const isAr = uiLanguage === 'ar';
  const [status, setStatus] = useState<WhopStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<WhopSyncResult | null>(() => readCachedSync());
  const [webhookEvents, setWebhookEvents] = useState<WhopWebhookEventSummary[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [activeTab, setActiveTab] = useState<DetailTab>('transfers');
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/whop/status');
      if (!res.ok) return null;
      const data = (await res.json()) as WhopStatusResponse;
      setStatus(data);
      return data;
    } catch {
      return null;
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const fetchWebhookEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/whop/events');
      if (!res.ok) return;
      const data = (await res.json()) as { events?: WhopWebhookEventSummary[] };
      if (Array.isArray(data.events)) {
        setWebhookEvents(data.events);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Poll status lightly every 30s only when Whop is configured and tab is visible.
  useEffect(() => {
    if (!status?.configured) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void fetchStatus();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [status?.configured, fetchStatus]);

  useEffect(() => {
    if (showDetails && activeTab === 'webhooks') {
      void fetchWebhookEvents();
    }
  }, [showDetails, activeTab, status?.recentWebhookEventsCount, fetchWebhookEvents]);

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    setErrorMsg(null);

    try {
      const payload = {
        clips: clips.map((c) => ({
          id: c.id,
          campaignName: c.campaignName,
          permalink: c.permalink,
          submissionStatus: c.submissionStatus,
          payoutAmountUsd: c.payoutAmountUsd,
        })),
      };

      const res = await fetch('/api/whop/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => null)) as
        | (WhopSyncResult & { error?: string })
        | null;

      if (!res.ok || !data || data.error) {
        const message =
          data?.error ||
          (isAr
            ? 'تعذر مزامنة بيانات Whop حالياً.'
            : 'Unable to sync with Whop right now.');
        setErrorMsg(message);
        onNotify(message, 'error');
        return;
      }

      setSyncResult(data);
      writeCachedSync(data);
      setStatus((prev) =>
        prev
          ? { ...prev, configured: true }
          : {
              configured: true,
              sandbox: data.sandbox,
              hasLedgerAccountId: data.balances.source === 'ledger',
              hasWebhookSecret: false,
              recentWebhookEventsCount: webhookEvents.length,
            }
      );

      if (data.clipUpdates.length > 0 && onApplyWhopUpdates) {
        onApplyWhopUpdates(data.clipUpdates);
      }

      onNotify(
        isAr
          ? `تمت مزامنة Whop: ${data.clipUpdates.length} تحديثات للمقاطع و${data.payouts.length} دفعات.`
          : `Synced Whop: ${data.clipUpdates.length} clip update${data.clipUpdates.length === 1 ? '' : 's'}, ${data.transfers.length} transfer${data.transfers.length === 1 ? '' : 's'}, ${data.payouts.length} payout${data.payouts.length === 1 ? '' : 's'}.`,
        'success'
      );
    } catch {
      const msg = isAr
        ? 'خطأ في الشبكة أثناء الاتصال بخادم المزامنة.'
        : 'Network error while reaching the Whop sync route.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setSyncing(false);
    }
  }

  async function handleCopyWebhookUrl() {
    const url =
      status?.webhookUrl ||
      (typeof window !== 'undefined'
        ? `${window.location.origin}/api/whop/webhook`
        : '/api/whop/webhook');
    try {
      await navigator.clipboard.writeText(url);
      setCopiedWebhook(true);
      onNotify(isAr ? 'تم نسخ رابط Webhook.' : 'Copied Whop webhook URL.', 'success');
      window.setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      onNotify(
        isAr ? 'تعذر نسخ الرابط تلقائياً.' : 'Could not copy webhook URL automatically.',
        'error'
      );
    }
  }

  const configured = status?.configured ?? false;
  const webhookCount = status?.recentWebhookEventsCount ?? webhookEvents.length;
  const recentActivityCount =
    (syncResult?.transfers.length ?? 0) +
    (syncResult?.payouts.length ?? 0) +
    webhookCount;
  const canOpenActivity = recentActivityCount > 0 || Boolean(syncResult) || configured;

  const clipTitleById = new Map(
    clips.map((c) => [c.id, c.campaignName || c.hook || c.id])
  );

  return (
    <section
      aria-label={isAr ? 'مزامنة مكافآت المحتوى عبر Whop' : 'Whop Content Rewards sync'}
      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 text-neutral-700 dark:text-neutral-200" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {isAr ? 'مزامنة Whop لمكافآت المحتوى' : 'Whop Content Rewards Sync'}
              </h2>
              {!loadingStatus && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                    configured
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900'
                      : 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
                  }`}
                >
                  {configured ? (
                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="w-3 h-3" aria-hidden="true" />
                  )}
                  {configured
                    ? status?.sandbox
                      ? isAr
                        ? 'متصل (تجريبي)'
                        : 'Connected (Sandbox)'
                      : isAr
                        ? 'متصل'
                        : 'Connected'
                    : isAr
                      ? 'يحتاج مفتاح Whop'
                      : 'Key required'}
                </span>
              )}
              {webhookCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium bg-neutral-100 text-neutral-700 border border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700">
                  <Webhook className="w-3 h-3" aria-hidden="true" />
                  {webhookCount} {isAr ? 'حدث' : webhookCount === 1 ? 'event' : 'events'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              {configured
                ? syncResult
                  ? isAr
                    ? `آخر مزامنة: ${formatSyncTime(syncResult.syncedAt, true)}${syncResult.account?.name ? ` · ${syncResult.account.name}` : ''}`
                    : `Last synced ${formatSyncTime(syncResult.syncedAt, false)}${syncResult.account?.name ? ` · ${syncResult.account.name}` : ''}`
                  : isAr
                    ? 'يسحب التحويلات والدفعات والأرصدة الحقيقية من Whop API v1 ويطابقها مع المقاطع.'
                    : 'Pulls live Whop API v1 transfers, payouts, and balances to reconcile campaign clips.'
                : isAr
                  ? 'أضف WHOP_API_KEY (واختيارياً WHOP_LEDGER_ACCOUNT_ID و WHOP_WEBHOOK_SECRET) في الإعدادات > الأسرار.'
                  : 'Add WHOP_API_KEY (and optional WHOP_LEDGER_ACCOUNT_ID / WHOP_WEBHOOK_SECRET) in Settings > Secrets.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canOpenActivity && (
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              {isAr ? 'التفاصيل' : 'Activity'}
              {recentActivityCount > 0 ? ` (${recentActivityCount})` : ''}
              {showDetails ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSync()}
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
                ? 'مزامنة Whop'
                : 'Sync Whop'}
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

      {syncResult && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 px-3 py-2.5">
            <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              {isAr ? 'الرصيد المتاح' : 'Available'}
            </div>
            <div
              dir="ltr"
              className="mt-1 text-lg font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-50"
            >
              {formatUsd(syncResult.balances.availableUsd)}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {syncResult.balances.source === 'ledger'
                ? isAr
                  ? 'دفتر Whop المباشر'
                  : 'Whop ledger'
                : isAr
                  ? 'محسوب من التحويلات/الدفعات'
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
              {formatUsd(syncResult.balances.pendingUsd)}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {isAr ? 'قيد المراجعة أو التحويل' : 'In review or transit'}
            </div>
          </div>

          <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 px-3 py-2.5">
            <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              {syncResult.balances.source === 'ledger'
                ? isAr
                  ? 'الاحتياطي'
                  : 'Reserve'
                : isAr
                  ? 'إجمالي المدفوع'
                  : 'Paid Out'}
            </div>
            <div
              dir="ltr"
              className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400"
            >
              {formatUsd(
                syncResult.balances.source === 'ledger'
                  ? syncResult.balances.reserveUsd
                  : syncResult.balances.totalPaidOutUsd
              )}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {syncResult.payouts.length} {isAr ? 'دفعة' : 'payouts'} ·{' '}
              {syncResult.transfers.length} {isAr ? 'تحويل' : 'transfers'}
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
              {syncResult.clipUpdates.length}
            </div>
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
              {isAr ? 'عبر المعرّف أو الرابط أو الحملة' : 'By ID, URL, or campaign'}
            </div>
          </div>
        </div>
      )}

      {syncResult && syncResult.warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-300">
          {syncResult.warnings.slice(0, 4).map((warning, idx) => (
            <li key={idx}>• {warning}</li>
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
                    id: 'transfers',
                    label: `${isAr ? 'التحويلات' : 'Transfers'} (${syncResult?.transfers.length ?? 0})`,
                  },
                  {
                    id: 'payouts',
                    label: `${isAr ? 'الدفعات' : 'Payouts'} (${syncResult?.payouts.length ?? 0})`,
                  },
                  {
                    id: 'matches',
                    label: `${isAr ? 'المطابقات' : 'Matched'} (${syncResult?.clipUpdates.length ?? 0})`,
                  },
                  {
                    id: 'webhooks',
                    label: `${isAr ? 'Webhooks' : 'Webhooks'} (${webhookCount})`,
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
                {copiedWebhook
                  ? isAr
                    ? 'تم النسخ'
                    : 'Copied URL'
                  : isAr
                    ? 'نسخ رابط Webhook'
                    : 'Copy Webhook URL'}
              </button>
            )}
          </div>

          <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800 max-h-56 overflow-y-auto">
            {activeTab === 'transfers' &&
              (!syncResult || syncResult.transfers.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr ? 'لا توجد تحويلات في الحساب.' : 'No transfers synced yet.'}
                </div>
              ) : (
                syncResult.transfers.slice(0, 12).map((t) => (
                  <div
                    key={t.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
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
              (!syncResult || syncResult.payouts.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr ? 'لا توجد دفعات في الحساب.' : 'No payouts synced yet.'}
                </div>
              ) : (
                syncResult.payouts.slice(0, 12).map((p) => (
                  <div
                    key={p.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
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
              (!syncResult || syncResult.clipUpdates.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr
                    ? 'لم تتطابق أي تحويلات أو دفعات مع مقاطعك بعد.'
                    : 'No clips matched synced Whop records yet.'}
                </div>
              ) : (
                syncResult.clipUpdates.map((u) => (
                  <div
                    key={u.clipId}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                          {clipTitleById.get(u.clipId) || u.clipId}
                        </span>
                        <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 shrink-0">
                          {matchMethodLabel(u.matchMethod, isAr)}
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
                ))
              ))}

            {activeTab === 'webhooks' &&
              (webhookEvents.length === 0 ? (
                <div className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr
                    ? 'لم تُستقبل أحداث Webhook في هذه الجلسة بعد.'
                    : 'No verified webhook events received in this session yet.'}
                </div>
              ) : (
                webhookEvents.slice(0, 12).map((evt) => (
                  <div
                    key={evt.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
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
