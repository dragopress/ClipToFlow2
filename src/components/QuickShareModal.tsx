import { useEffect } from 'react';
import { ExternalLink, Instagram, Share2, X, Youtube } from 'lucide-react';
import type { ClipItem, SocialPlatformId } from '../types/clipflow';
import {
  buildQuickSharePayload,
  QUICK_SHARE_PLATFORMS,
  type QuickSharePlatformId,
} from '../utils/fastLinks';

interface QuickShareModalProps {
  clip: ClipItem;
  isAr: boolean;
  socialLinks?: Partial<Record<SocialPlatformId, string>>;
  onClose: () => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
    </svg>
  );
}

const PLATFORM_STYLE: Record<QuickSharePlatformId, string> = {
  tiktok: 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900',
  instagram: 'bg-gradient-to-tr from-amber-500 via-pink-600 to-purple-600 text-white',
  youtube: 'bg-red-600 text-white',
};

export function QuickShareModal({
  clip,
  isAr,
  socialLinks,
  onClose,
  onNotify,
}: QuickShareModalProps) {
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  function copyPayload(text: string, platformLabel: string) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    onNotify(
      isAr
        ? `تم نسخ الوصف والهاشتاغات لـ ${platformLabel}.`
        : `Copied caption & hashtags for ${platformLabel}.`,
      'success'
    );
  }

  async function handleNativeShare() {
    const payload = buildQuickSharePayload(clip, 'instagram');
    try {
      await navigator.share({
        title: payload.shareTitle,
        text: payload.shareText,
      });
    } catch {
      // User cancelled native share sheet
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-share-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="quick-share-title"
              className="text-base font-semibold text-neutral-900 dark:text-neutral-50 flex items-center gap-1.5"
            >
              <Share2 className="w-4 h-4 text-[#E8590C] shrink-0" aria-hidden="true" />
              {isAr ? 'مشاركة سريعة' : 'Quick share'}
            </h2>
            <p
              dir="auto"
              className="bidi-text text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 line-clamp-1"
            >
              {clip.hook}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
          {isAr
            ? 'اختر المنصة لنسخ الوصف والهاشتاغات تلقائياً وفتح صفحة الرفع مباشرة.'
            : 'Tap a platform to copy the caption & hashtags automatically and open the upload page.'}
        </p>

        <div className="space-y-2">
          {QUICK_SHARE_PLATFORMS.map((platform) => {
            const payload = buildQuickSharePayload(
              clip,
              platform.id,
              socialLinks?.[platform.id] ?? ''
            );
            return (
              <a
                key={platform.id}
                href={payload.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  copyPayload(payload.copyText, isAr ? platform.labelAr : platform.label);
                  onClose();
                }}
                className="flex items-center justify-between gap-3 w-full px-3.5 py-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#E8590C]/60 bg-neutral-50/70 dark:bg-[#0D0E10] hover:bg-white dark:hover:bg-[#1D2025] transition-colors touch-manipulation"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${PLATFORM_STYLE[platform.id]}`}
                  >
                    {platform.id === 'tiktok' ? (
                      <TikTokIcon className="w-4.5 h-4.5" />
                    ) : platform.id === 'instagram' ? (
                      <Instagram className="w-4.5 h-4.5" aria-hidden="true" />
                    ) : (
                      <Youtube className="w-4.5 h-4.5" aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-50 leading-tight">
                      {isAr ? platform.labelAr : platform.label}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                      {isAr ? platform.hintAr : platform.hintEn}
                    </div>
                  </div>
                </div>
                <ExternalLink
                  className="w-4 h-4 text-neutral-400 shrink-0"
                  aria-hidden="true"
                />
              </a>
            );
          })}
        </div>

        {canNativeShare && (
          <button
            type="button"
            onClick={handleNativeShare}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#1D2025] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-100 cursor-pointer touch-manipulation"
          >
            <Share2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
            {isAr ? 'مشاركة عبر تطبيقات الجهاز' : 'Share via device apps'}
          </button>
        )}
      </div>
    </div>
  );
}
