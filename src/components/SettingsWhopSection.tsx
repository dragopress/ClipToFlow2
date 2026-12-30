import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  ShieldCheck,
  Wallet,
  Webhook,
} from 'lucide-react';
import type {
  WhopStatusResponse,
  WhopWebhookEventSummary,
} from '../utils/whopHelpers';

interface SettingsWhopSectionProps {
  isAr: boolean;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

function formatEventTime(iso: string, isAr: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isAr ? 'ar' : undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SettingsWhopSection({ isAr, onNotify }: SettingsWhopSectionProps) {
  const [status, setStatus] = useState<WhopStatusResponse | null>(null);
  const [events, setEvents] = useState<WhopWebhookEventSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const loadWhopInfo = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const [statusRes, eventsRes] = await Promise.all([
        fetch('/api/whop/status'),
        fetch('/api/whop/events'),
      ]);
      if (statusRes.ok) {
        const s = (await statusRes.json()) as WhopStatusResponse;
        setStatus(s);
      }
      if (eventsRes.ok) {
        const e = (await eventsRes.json()) as {
          events?: WhopWebhookEventSummary[];
        };
        setEvents(Array.isArray(e.events) ? e.events : []);
      }
    } catch {
      // Keep previous state cleanly
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWhopInfo(true);
  }, [loadWhopInfo]);

  const webhookUrl =
    status?.webhookUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/api/whop/webhook`
      : '/api/whop/webhook');

  async function handleCopyWebhookUrl() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedUrl(true);
      onNotify(
        isAr ? 'تم نسخ رابط Webhook الخاص بـ Whop.' : 'Copied Whop webhook URL.',
        'success'
      );
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      onNotify(
        isAr ? 'تعذر نسخ الرابط تلقائياً.' : 'Could not copy webhook URL automatically.',
        'error'
      );
    }
  }

  const secretItems = [
    {
      name: 'WHOP_API_KEY',
      required: true,
      configured: Boolean(status?.configured),
      desc: isAr
        ? 'مفتاح REST API v1 لجلب التحويلات والدفعات والحساب.'
        : 'Server-side API key for transfers, payouts, and account lookup.',
    },
    {
      name: 'WHOP_LEDGER_ACCOUNT_ID',
      required: false,
      configured: Boolean(status?.hasLedgerAccountId),
      desc: isAr
        ? 'اختياري: معرّف دفتر Whop لقراءة الرصيد المتاح والاحتياطي مباشرة.'
        : 'Optional: ledger account ID for direct available/reserve balances.',
    },
    {
      name: 'WHOP_WEBHOOK_SECRET',
      required: false,
      configured: Boolean(status?.hasWebhookSecret),
      desc: isAr
        ? 'اختياري: لتأكيد توقيع HMAC-SHA256 لأحداث Webhook.'
        : 'Optional: verifies HMAC-SHA256 signatures on incoming webhooks.',
    },
  ];

  return (
    <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 text-neutral-700 dark:text-neutral-200" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
              {isAr ? 'تكامل Whop و Webhook لمكافآت المحتوى' : 'Whop Content Rewards API & Webhook'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {isAr
                ? 'تُقرأ جميع المفاتيح من خادم التطبيق (الإعدادات > الأسرار) ولا تُخزّن أبداً في المتصفح أو Firestore.'
                : 'All credentials are read strictly from server environment secrets (Settings > Secrets)—never stored in the browser or Firestore.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadWhopInfo(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isAr ? 'تحديث الحالة' : 'Refresh'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {secretItems.map((item) => (
          <div
            key={item.name}
            className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/50 p-3 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span dir="ltr" className="font-mono text-[11px] font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                {item.name}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                  item.configured
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900'
                    : 'bg-neutral-100 text-neutral-600 border border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700'
                }`}
              >
                {item.configured && <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />}
                {item.configured
                  ? isAr
                    ? 'مضبوط'
                    : 'Set'
                  : item.required
                    ? isAr
                      ? 'مطلوب'
                      : 'Missing'
                    : isAr
                      ? 'اختياري'
                      : 'Optional'}
              </span>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
              {item.desc}
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            <Webhook className="w-3.5 h-3.5" aria-hidden="true" />
            {isAr ? 'رابط Webhook لإضافته في لوحة Whop' : 'Whop Webhook Endpoint URL'}
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-neutral-500 dark:text-neutral-400">
            <ShieldCheck className="w-3 h-3" aria-hidden="true" />
            HMAC-SHA256 · 5m replay window
          </span>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <code
            dir="ltr"
            className="flex-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] px-2.5 py-2 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 truncate"
          >
            {webhookUrl}
          </code>
          <button
            type="button"
            onClick={() => void handleCopyWebhookUrl()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2 text-xs font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
          >
            {copiedUrl ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {copiedUrl ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ الرابط' : 'Copy URL'}
          </button>
        </div>
      </div>

      {events.length > 0 ? (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <div className="bg-neutral-50 dark:bg-neutral-900 px-3 py-2 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 border-b border-neutral-200 dark:border-neutral-800">
            {isAr ? 'أحدث أحداث Webhook المتحقّق منها' : 'Recent Verified Webhook Events'} ({events.length})
          </div>
          <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800 max-h-44 overflow-y-auto">
            {events.slice(0, 10).map((evt) => (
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
                <span className="text-[10px] text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                  {formatEventTime(evt.receivedAt, isAr)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
          {isAr
            ? 'لم تُستقبل أحداث Webhook بعد في هذه الجلسة.'
            : 'No verified webhook events received in this server session yet.'}
        </div>
      )}
    </section>
  );
}
