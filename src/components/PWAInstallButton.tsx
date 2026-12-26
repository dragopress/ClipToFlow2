import { useState } from 'react';
import { CheckCircle2, Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'topbar' | 'card';
  isAr?: boolean;
  onNotify?: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function PWAInstallButton({
  variant = 'topbar',
  isAr = false,
  onNotify,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isAndroid, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  async function handleInstallClick() {
    const accepted = await install();
    if (accepted) {
      onNotify?.(
        isAr ? 'تم تثبيت تطبيق ClipFlow على جهازك.' : 'ClipFlow installed on your device.',
        'success'
      );
    }
  }

  if (variant === 'topbar') {
    if (isInstalled || !isInstallable) return null;
    return (
      <button
        type="button"
        onClick={handleInstallClick}
        aria-label={isAr ? 'تثبيت التطبيق' : 'Install Android app'}
        className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-100 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-[#E8590C] shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{isAr ? 'تثبيت' : 'Install'}</span>
      </button>
    );
  }

  if (isInstalled) {
    return (
      <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        {isAr ? 'التطبيق مثبّت ويعمل بوضع مستقل' : 'Installed in standalone mode'}
      </div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        id="pwa-install-btn"
        onClick={handleInstallClick}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
        {isAr ? 'تثبيت تطبيق أندرويد' : 'Install Android App'}
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        id="pwa-guide-btn"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
        {isIOS
          ? isAr
            ? 'تثبيت على iPhone / iPad'
            : 'Install on iOS'
          : isAndroid
            ? isAr
              ? 'طريقة التثبيت على أندرويد'
              : 'How to install on Android'
            : isAr
              ? 'تثبيت التطبيق على الهاتف'
              : 'Install on Phone'}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="ClipFlow app icon"
                  className="w-10 h-10 rounded-xl border border-neutral-200 dark:border-neutral-700"
                />
                <div>
                  <h3
                    id="pwa-guide-title"
                    className="text-base font-semibold text-neutral-900 dark:text-neutral-50"
                  >
                    {isIOS
                      ? isAr
                        ? 'تثبيت ClipFlow على iOS'
                        : 'Install ClipFlow on iPhone / iPad'
                      : isAr
                        ? 'تثبيت ClipFlow على أندرويد'
                        : 'Install ClipFlow on Android'}
                  </h3>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    {isAr
                      ? 'يفتح بملء الشاشة مثل تطبيق أصلي'
                      : 'Opens full-screen like a native app'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-sm text-neutral-700 dark:text-neutral-300 list-decimal list-inside">
                <li>
                  {isAr ? (
                    <>
                      افتح التطبيق في متصفح <strong>Safari</strong>.
                    </>
                  ) : (
                    <>
                      Open the Shared App URL in <strong>Safari</strong>.
                    </>
                  )}
                </li>
                <li>
                  {isAr ? (
                    <>
                      اضغط على زر <strong>مشاركة (Share)</strong> أسفل الشاشة.
                    </>
                  ) : (
                    <>
                      Tap the <strong>Share</strong> button in the toolbar.
                    </>
                  )}
                </li>
                <li>
                  {isAr ? (
                    <>
                      اختر <strong>إضافة إلى الشاشة الرئيسية</strong> ثم{' '}
                      <strong>إضافة</strong>.
                    </>
                  ) : (
                    <>
                      Scroll down and tap <strong>Add to Home Screen</strong>, then{' '}
                      <strong>Add</strong>.
                    </>
                  )}
                </li>
              </ol>
            ) : (
              <ol className="space-y-2 text-sm text-neutral-700 dark:text-neutral-300 list-decimal list-inside">
                <li>
                  {isAr ? (
                    <>
                      افتح رابط التطبيق في <strong>Google Chrome</strong> على هاتفك الأندرويد.
                    </>
                  ) : (
                    <>
                      Open the Shared App URL directly in <strong>Google Chrome</strong> on
                      your Android phone (not inside an embedded preview frame).
                    </>
                  )}
                </li>
                <li>
                  {isAr ? (
                    <>
                      اضغط على قائمة النقاط الثلاث <strong>⋮</strong> في الأعلى.
                    </>
                  ) : (
                    <>
                      Tap the three-dot menu <strong>⋮</strong> in the top corner.
                    </>
                  )}
                </li>
                <li>
                  {isAr ? (
                    <>
                      اختر <strong>تثبيت التطبيق</strong> أو{' '}
                      <strong>الإضافة إلى الشاشة الرئيسية</strong>.
                    </>
                  ) : (
                    <>
                      Tap <strong>Install app</strong> (or{' '}
                      <strong>Add to Home screen</strong>) and confirm.
                    </>
                  )}
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold cursor-pointer"
            >
              {isAr ? 'حسناً' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
