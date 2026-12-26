import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Package, Smartphone } from 'lucide-react';
import { buildAndroidPackageCommands } from '../utils/pwa';
import { PWAInstallButton } from './PWAInstallButton';

interface AndroidAppSectionProps {
  isAr: boolean;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function AndroidAppSection({ isAr, onNotify }: AndroidAppSectionProps) {
  const [showApkGuide, setShowApkGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const guide = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://your-app-domain.com';
    return buildAndroidPackageCommands(origin);
  }, []);

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
      onNotify(isAr ? 'تم النسخ.' : 'Copied to clipboard.', 'success');
    } catch {
      onNotify(
        isAr ? 'تعذر النسخ تلقائياً — انسخ النص يدوياً.' : 'Could not copy automatically.',
        'info'
      );
    }
  }

  return (
    <section
      id="android-app-settings"
      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <img
            src="/pwa-192x192.png"
            alt="ClipFlow icon"
            className="w-12 h-12 rounded-xl border border-neutral-200 dark:border-neutral-700 shrink-0"
          />
          <div>
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              {isAr ? 'تطبيق أندرويد (تثبيت مباشر)' : 'Android App'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 max-w-xl">
              {isAr
                ? 'ثبّت ClipFlow على شاشة هاتفك الرئيسية بوضع مستقل مع دعم العمل دون إنترنت واختصارات سريعة (مقطع جديد، المصادر، المسار).'
                : 'Install ClipFlow directly onto your Android home screen in standalone full-screen mode with offline caching and long-press shortcuts (New Clip, Sources, Pipeline).'}
            </p>
          </div>
        </div>

        <div className="shrink-0">
          <PWAInstallButton variant="card" isAr={isAr} onNotify={onNotify} />
        </div>
      </div>

      <div className="border-t border-neutral-200 dark:border-neutral-800 pt-3">
        <button
          type="button"
          onClick={() => setShowApkGuide((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
        >
          <Package className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
          {isAr
            ? 'تحويل التطبيق إلى ملف APK أو AAB (متجر Google Play)'
            : 'Package as APK / Google Play (AAB)'}
          {showApkGuide ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>

        {showApkGuide && (
          <div className="mt-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#0D0E10] p-4 space-y-3 text-xs text-neutral-600 dark:text-neutral-300">
            <p>
              {isAr
                ? 'لتصدير ملف APK أو AAB جاهز للنشر على متجر Google Play، استخدم الرابط المباشر (Shared URL) في أداة PWABuilder أو نفّذ أوامر Bubblewrap التالية على جهازك:'
                : 'To generate a signed Android APK or Google Play AAB from the live HTTPS manifest, paste your Shared App URL into PWABuilder or run Bubblewrap locally:'}
            </p>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2">
                <span className="truncate font-mono text-[11px] text-neutral-800 dark:text-neutral-200" dir="ltr">
                  {guide.manifestUrl}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('manifest', guide.manifestUrl)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'manifest' ? (
                    <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                  {isAr ? 'نسخ' : 'Copy'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2">
                <code className="truncate font-mono text-[11px] text-neutral-800 dark:text-neutral-200" dir="ltr">
                  {guide.bubblewrapInitCmd}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('init', guide.bubblewrapInitCmd)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'init' ? (
                    <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                  {isAr ? 'نسخ' : 'Copy'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2">
                <code className="truncate font-mono text-[11px] text-neutral-800 dark:text-neutral-200" dir="ltr">
                  {guide.bubblewrapBuildCmd}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('build', guide.bubblewrapBuildCmd)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'build' ? (
                    <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                  {isAr ? 'نسخ' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
