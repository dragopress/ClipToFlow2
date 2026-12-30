import { useState } from 'react';
import { Loader2, Send, Zap } from 'lucide-react';
import type { AutomationConfig, ClipFlowSettings } from '../types/clipflow';
import { resolveAutomationConfig } from '../utils/automationHelpers';

interface SettingsAutomationSectionProps {
  settings: ClipFlowSettings;
  isAr: boolean;
  onUpdateSettings: (settings: ClipFlowSettings) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function SettingsAutomationSection({
  settings,
  isAr,
  onUpdateSettings,
  onNotify,
}: SettingsAutomationSectionProps) {
  const config = resolveAutomationConfig(settings);
  const [testing, setTesting] = useState(false);

  function patchConfig(patch: Partial<AutomationConfig>) {
    onUpdateSettings({
      ...settings,
      automation: {
        ...config,
        ...patch,
      },
    });
  }

  async function handleTestWebhook() {
    const cleanUrl = config.webhookUrl.trim();
    if (!cleanUrl.startsWith('https://')) {
      onNotify(
        isAr
          ? 'أدخل رابط Webhook يبدأ بـ https:// أولاً.'
          : 'Enter a valid https:// webhook URL first.',
        'error'
      );
      return;
    }
    setTesting(true);
    try {
      const res = await fetch('/api/automation/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl: cleanUrl,
          event: 'test_ping',
          title: 'ClipFlow Test Alert',
          message: 'Your outbound automation webhook is connected and working.',
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || `Webhook returned HTTP ${res.status}.`);
      }
      onNotify(
        isAr ? 'تم إرسال إشعار تجريبي إلى Webhook بنجاح.' : 'Test webhook alert delivered.',
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not deliver test webhook.',
        'error'
      );
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-2">
            <Zap className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
            {isAr ? 'قواعد الأتمتة والإشعارات' : 'Automation Rules & Alerts'}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            {isAr
              ? 'تحكم في ما يتم تنفيذه تلقائياً عند تشغيل المسار وإعدادات Webhook.'
              : 'Choose what runs automatically during Pipeline runs and where failure/deadline alerts go.'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        {(
          [
            {
              key: 'autoScoreDecision',
              label: isAr ? 'تقييم AI تلقائي أثناء التشغيل' : 'Auto-run Decision AI scoring',
              hint: isAr ? 'يقيّم قوة الهوك والسلامة تلقائياً' : 'Scores hook strength & neutrality risk',
            },
            {
              key: 'autoTranscribeSource',
              label: isAr ? 'تفريغ صوت المصدر تلقائياً' : 'Auto-transcribe direct source audio',
              hint: isAr ? 'عند توفر رابط فيديو أو صوت مباشر (≤12MB)' : 'Runs when source has a direct HTTPS media URL',
            },
            {
              key: 'autoFixNeutralityAndTags',
              label: isAr ? 'إصلاح الصياغة وإضافة الهاشتاغات' : 'Auto-fix tone & required hashtags',
              hint: isAr ? 'يستبدل الكلمات الحساسة ويضيف وسوم الحملة' : 'Applies neutral swaps & missing campaign tags',
            },
            {
              key: 'autoPickBestSlot',
              label: isAr ? 'اختيار أفضل وقت نشر متاح' : 'Auto-pick best open publish slot',
              hint: isAr ? 'يتفادى تزاحم المواعيد لكل منصة' : 'Balances open slots to avoid platform collisions',
            },
          ] as const
        ).map((item) => (
          <label
            key={item.key}
            className="flex items-start gap-2.5 p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10]/60 cursor-pointer"
          >
            <input
              type="checkbox"
              checked={Boolean(config[item.key])}
              onChange={(e) => patchConfig({ [item.key]: e.target.checked })}
              className="mt-0.5 w-4 h-4 accent-[#E8590C]"
            />
            <span className="min-w-0">
              <span className="block font-semibold text-neutral-900 dark:text-neutral-100">
                {item.label}
              </span>
              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                {item.hint}
              </span>
            </span>
          </label>
        ))}
      </div>

      {/* Auto-approve threshold */}
      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 font-semibold text-neutral-900 dark:text-neutral-100 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoApproveEnabled}
              onChange={(e) => patchConfig({ autoApproveEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#E8590C]"
            />
            {isAr
              ? 'ترقية المقاطع تلقائياً من المراجعة إلى الجدولة'
              : 'Auto-schedule clips that pass all rules & score threshold'}
          </label>
          <span dir="ltr" className="font-mono font-semibold text-[#C2410C] dark:text-[#FB923C]">
            ≥ {config.autoApproveThreshold.toFixed(1)} / 4.0
          </span>
        </div>
        <input
          type="range"
          min={1.5}
          max={4.0}
          step={0.1}
          disabled={!config.autoApproveEnabled}
          value={config.autoApproveThreshold}
          onChange={(e) => patchConfig({ autoApproveThreshold: Number(e.target.value) })}
          aria-label="Auto-approve hook score threshold"
          className="w-full accent-[#E8590C] disabled:opacity-40"
        />
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
          {isAr
            ? 'يبقى أي مقطع في قائمة المراجعة إذا لم يتجاوز العتبة أو إذا فشل في الحياد.'
            : 'Clips always pause in Review if neutrality fails, a campaign rule fails, or the score is below this threshold.'}
        </p>
      </div>

      {/* Outbound Webhook Alerts */}
      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-2.5 text-xs">
        <label className="inline-flex items-center gap-2 font-semibold text-neutral-900 dark:text-neutral-100 cursor-pointer">
          <input
            type="checkbox"
            checked={config.webhookEnabled}
            onChange={(e) => patchConfig({ webhookEnabled: e.target.checked })}
            className="w-4 h-4 accent-[#E8590C]"
          />
          {isAr
            ? 'إرسال تنبيهات Webhook خارجية (n8n / Windmill / Slack / Discord)'
            : 'Enable outbound webhook alerts (n8n, Windmill, Slack, Discord)'}
        </label>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            dir="ltr"
            value={config.webhookUrl}
            onChange={(e) => patchConfig({ webhookUrl: e.target.value })}
            placeholder="https://hooks.slack.com/services/..."
            className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
          />
          <button
            type="button"
            disabled={testing || !config.webhookUrl.trim()}
            onClick={handleTestWebhook}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {isAr ? 'اختبار Webhook' : 'Test Webhook'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-neutral-600 dark:text-neutral-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.alertOnPublishFailure}
              onChange={(e) => patchConfig({ alertOnPublishFailure: e.target.checked })}
              className="accent-[#E8590C]"
            />
            {isAr ? 'عند فشل النشر أو المسار' : 'On publish or pipeline failure'}
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.alertOnDeadline}
              onChange={(e) => patchConfig({ alertOnDeadline: e.target.checked })}
              className="accent-[#E8590C]"
            />
            {isAr ? 'عند اقتراب موعد تسليم الحملة' : 'On urgent campaign deadlines'}
          </label>
        </div>
      </div>
    </section>
  );
}
