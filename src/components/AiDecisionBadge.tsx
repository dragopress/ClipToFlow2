import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { AiDecisionVerdict } from '../utils/aiHelpers';

interface AiDecisionBadgeProps {
  verdict: AiDecisionVerdict;
  isAr?: boolean;
  compact?: boolean;
}

export function AiDecisionBadge({
  verdict,
  isAr = false,
  compact = false,
}: AiDecisionBadgeProps) {
  const toneClass =
    verdict.tone === 'emerald'
      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300'
      : verdict.tone === 'red'
        ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 text-red-800 dark:text-red-300'
        : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300';

  const Icon =
    verdict.tone === 'emerald'
      ? CheckCircle2
      : verdict.tone === 'red'
        ? ShieldAlert
        : AlertTriangle;

  if (compact) {
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${toneClass}`}
        title={`Decision AI: ${verdict.workflowLabel}`}
      >
        <Icon className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        <span>{verdict.summaryBadge}</span>
        {verdict.hookScore !== null && (
          <span dir="ltr" className="font-mono opacity-85">
            {verdict.hookScore.toFixed(1)}/4
          </span>
        )}
      </span>
    );
  }

  return (
    <div className={`rounded-lg border px-3 py-2 text-xs space-y-1.5 ${toneClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {isAr ? 'تقييم الذكاء الاصطناعي:' : 'Decision AI:'} {verdict.summaryBadge}
        </span>
        <span className="text-[11px] font-medium opacity-90">{verdict.workflowLabel}</span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums opacity-95">
        {verdict.repostPermittedProb !== null && (
          <span>
            {isAr ? 'إذن:' : 'Perm:'} {Math.round(verdict.repostPermittedProb * 100)}%
          </span>
        )}
        {verdict.hookScore !== null && (
          <span>
            {isAr ? 'هوك:' : 'Hook:'} {verdict.hookScore.toFixed(1)}/4
          </span>
        )}
        {verdict.neutralityRiskScore !== null && (
          <span>
            {isAr ? 'مخاطر تحيز:' : 'Bias risk:'} {verdict.neutralityRiskScore.toFixed(1)}/4
          </span>
        )}
      </div>
    </div>
  );
}
