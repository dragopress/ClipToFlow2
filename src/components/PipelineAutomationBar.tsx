import { AudioLines, Clock, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import type { AutomationConfig } from '../types/clipflow';

interface PipelineAutomationBarProps {
  config: AutomationConfig;
  isAr: boolean;
  onChange: (next: AutomationConfig) => void;
  onOpenSettings?: () => void;
}

export function PipelineAutomationBar({
  config,
  isAr,
  onChange,
  onOpenSettings,
}: PipelineAutomationBarProps) {
  const toggles: Array<{
    key: keyof Pick<
      AutomationConfig,
      | 'autoScoreDecision'
      | 'autoTranscribeSource'
      | 'autoFixNeutralityAndTags'
      | 'autoPickBestSlot'
      | 'autoApproveEnabled'
    >;
    label: string;
    icon: typeof Sparkles;
  }> = [
    {
      key: 'autoScoreDecision',
      label: isAr ? 'تقييم AI تلقائي' : 'Auto-score (AI)',
      icon: Sparkles,
    },
    {
      key: 'autoTranscribeSource',
      label: isAr ? 'تفريغ الصوت تلقائياً' : 'Auto-transcribe',
      icon: AudioLines,
    },
    {
      key: 'autoFixNeutralityAndTags',
      label: isAr ? 'إصلاح الصياغة والهاشتاغات' : 'Auto-fix tags & tone',
      icon: Wand2,
    },
    {
      key: 'autoPickBestSlot',
      label: isAr ? 'أفضل وقت نشر' : 'Best open slot',
      icon: Clock,
    },
    {
      key: 'autoApproveEnabled',
      label: isAr
        ? `اعتماد تلقائي ≥ ${config.autoApproveThreshold.toFixed(1)}`
        : `Auto-approve ≥ ${config.autoApproveThreshold.toFixed(1)}`,
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 text-[11px]">
      <span className="font-semibold text-neutral-500 dark:text-neutral-400 me-1">
        {isAr ? 'الأتمتة:' : 'Automation:'}
      </span>
      {toggles.map(({ key, label, icon: Icon }) => {
        const active = Boolean(config[key]);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange({ ...config, [key]: !active })}
            aria-pressed={active}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
              active
                ? 'border-[#E8590C]/45 bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-500 dark:text-neutral-400'
            }`}
          >
            <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
            {label}
          </button>
        );
      })}
      {config.webhookEnabled && config.webhookUrl && (
        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 font-medium ms-auto">
          {isAr ? 'Webhook مفعّل' : 'Webhook active'}
        </span>
      )}
      {onOpenSettings && (
        <button
          type="button"
          onClick={onOpenSettings}
          className={`text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 hover:underline cursor-pointer ${
            config.webhookEnabled && config.webhookUrl ? '' : 'ms-auto'
          }`}
        >
          {isAr ? 'إعدادات Webhook' : 'Webhook settings'}
        </button>
      )}
    </div>
  );
}
