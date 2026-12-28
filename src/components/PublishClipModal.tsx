import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Send,
  Settings,
  X,
} from 'lucide-react';
import type { ClipItem } from '../types/clipflow';
import { checkNeutrality } from '../utils/clipflow';

interface PublishReadiness {
  instagram: {
    connected: boolean;
    ready: boolean;
    displayName: string | null;
    accountId: string | null;
    pageName: string | null;
  };
  tiktok: {
    connected: boolean;
    ready: boolean;
    displayName: string | null;
    accountId: string | null;
  };
  youtube?: {
    connected: boolean;
    ready: boolean;
    displayName: string | null;
    accountId: string | null;
  };
}

interface PublishClipModalProps {
  clip: ClipItem;
  isAr: boolean;
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
  onClose: () => void;
  onOpenSettings: () => void;
  onPublished: (clipId: string, permalink?: string) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function PublishClipModal({
  clip,
  isAr,
  bannedWords,
  neutralReplacements,
  onClose,
  onOpenSettings,
  onPublished,
  onNotify,
}: PublishClipModalProps) {
  const [platform, setPlatform] = useState<'instagram' | 'tiktok' | 'youtube'>('instagram');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState<'video' | 'image'>('video');
  const [tiktokMode, setTiktokMode] = useState<'draft' | 'direct'>('draft');
  const [privacyLevel, setPrivacyLevel] = useState<
    'SELF_ONLY' | 'MUTUAL_FOLLOW_FRIENDS' | 'PUBLIC_TO_EVERYONE'
  >('SELF_ONLY');
  const [captionText, setCaptionText] = useState(() => {
    const tags = clip.hashtags?.length ? `\n\n${clip.hashtags.join(' ')}` : '';
    return `${clip.caption}${tags}`.trim();
  });
  const [readiness, setReadiness] = useState<PublishReadiness | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingReadiness(true);
    fetch('/api/publish/readiness')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublishReadiness | null) => {
        if (active && data) setReadiness(data);
      })
      .catch(() => {
        // Ignore offline readiness check
      })
      .finally(() => {
        if (active) setLoadingReadiness(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const neutrality = checkNeutrality(clip.hook, captionText, bannedWords, neutralReplacements);
  const selectedStatus = readiness ? readiness[platform] ?? null : null;
  const isReady = Boolean(selectedStatus?.ready);
  const hasHttpsUrl = mediaUrl.trim().startsWith('https://');
  const hasHashtags = /#\S+/.test(captionText);
  const captionLimit = platform === 'youtube' ? 5000 : platform === 'tiktok' ? 2200 : 2200;
  const captionLengthOk = captionText.trim().length > 0 && captionText.length <= captionLimit;

  function handleCopyCaptionForPlatform() {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(captionText.trim()).catch(() => {});
    }
    onNotify(
      isAr
        ? 'تم نسخ الوصف والهاشتاغات.'
        : `Copied caption & hashtags for ${platform === 'youtube' ? 'YouTube Shorts' : platform === 'tiktok' ? 'TikTok' : 'Instagram'}.`,
      'success'
    );
  }

  async function handlePublish() {
    setError(null);
    setSuccessMsg(null);
    if (!mediaUrl.trim().startsWith('https://')) {
      setError(
        isAr
          ? 'أدخل رابط وسائط عام يبدأ بـ https:// (مثل MP4 للريلز).'
          : 'Enter a public https:// media URL (MP4 for Reels/TikTok or JPG/PNG for IG post).'
      );
      return;
    }
    if (!neutrality.ok) {
      setError(
        isAr
          ? 'عدّل الكلمات غير المحايدة قبل النشر المباشر.'
          : 'Resolve flagged neutrality terms before publishing.'
      );
      return;
    }

    setPublishing(true);
    try {
      const endpoint =
        platform === 'instagram' ? '/api/publish/instagram' : '/api/publish/tiktok';
      const body =
        platform === 'instagram'
          ? { mediaUrl: mediaUrl.trim(), mediaType, caption: captionText.trim() }
          : {
              mediaUrl: mediaUrl.trim(),
              caption: captionText.trim(),
              mode: tiktokMode,
              privacyLevel,
            };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        permalink?: string;
        pending?: boolean;
        status?: string;
      };
      if (!res.ok || !payload.ok) {
        setError(payload.error || `Publish failed (HTTP ${res.status}).`);
        return;
      }

      if (platform === 'instagram') {
        const msg = payload.pending
          ? isAr
            ? 'إنستغرام يعالج الفيديو الآن — تحقق من حسابك بعد قليل.'
            : payload.message || 'Instagram is processing your Reel now.'
          : isAr
            ? 'تم نشر الريل بنجاح على إنستغرام.'
            : 'Published directly to Instagram.';
        setSuccessMsg(msg);
        onNotify(msg, 'success');
        if (!payload.pending) {
          onPublished(clip.id, payload.permalink);
        }
      } else {
        const msg =
          tiktokMode === 'draft'
            ? isAr
              ? 'تم إرسال الفيديو إلى صندوق مسودات تيك توك للمراجعة والنشر.'
              : 'Video sent to your TikTok drafts inbox.'
            : isAr
              ? 'بدأ نشر الفيديو على تيك توك.'
              : 'TikTok direct publish started.';
        setSuccessMsg(msg);
        onNotify(msg, 'success');
        if (tiktokMode === 'direct') {
          onPublished(clip.id);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر الاتصال بخادم النشر.'
            : 'Could not reach the publishing server.'
      );
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="publish-modal-title"
              className="text-base font-semibold text-neutral-900 dark:text-neutral-50"
            >
              {isAr ? 'النشر (إنستغرام / تيك توك / يوتيوب)' : 'Publish to Instagram, TikTok & YouTube'}
            </h2>
            <p dir="auto" className="bidi-text text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 line-clamp-1">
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

        {/* Platform Switch */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800/80">
          {(['instagram', 'tiktok', 'youtube'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setPlatform(p);
                setError(null);
                setSuccessMsg(null);
              }}
              className={`py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                platform === p
                  ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              {p === 'instagram'
                ? isAr
                  ? 'إنستغرام'
                  : 'Instagram'
                : p === 'tiktok'
                  ? isAr
                    ? 'تيك توك'
                    : 'TikTok'
                  : isAr
                    ? 'يوتيوب Shorts'
                    : 'YouTube'}
            </button>
          ))}
        </div>

        {/* Connection Readiness */}
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E10] px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
          {loadingReadiness ? (
            <span className="inline-flex items-center gap-1.5 text-neutral-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {isAr ? 'جاري التحقق من ربط الحساب...' : 'Checking connected account…'}
            </span>
          ) : isReady ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {selectedStatus?.displayName ||
                (platform === 'instagram'
                  ? 'Instagram'
                  : platform === 'tiktok'
                    ? 'TikTok'
                    : 'YouTube')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {platform === 'instagram'
                ? isAr
                  ? 'اربط حساب إنستغرام للأعمال في الإعدادات أولاً.'
                  : 'Connect Instagram Business in Settings first.'
                : platform === 'tiktok'
                  ? isAr
                    ? 'اربط حساب تيك توك في الإعدادات أولاً.'
                    : 'Connect TikTok in Settings first.'
                  : isAr
                    ? 'اربط حساب يوتيوب في الإعدادات (أو انسخ الوصف وافتح Studio).'
                    : 'Connect YouTube in Settings (or copy caption & open Studio).'}
            </span>
          )}
          {!loadingReadiness && !isReady && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-[11px] font-semibold cursor-pointer shrink-0"
            >
              <Settings className="w-3 h-3" />
              {isAr ? 'الإعدادات' : 'Settings'}
            </button>
          )}
        </div>

        {/* Public HTTPS Media URL (IG / TikTok direct publish) */}
        {platform !== 'youtube' ? (
          <div className="space-y-2">
            <label
              htmlFor="publish-media-url"
              className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
            >
              {isAr ? 'رابط الفيديو/الصورة العام (HTTPS)' : 'Public HTTPS Media URL'}
            </label>
            <input
              id="publish-media-url"
              type="url"
              dir="ltr"
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder="https://cdn.example.com/reel.mp4"
              className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-neutral-900 dark:text-neutral-100"
            />

            {platform === 'instagram' ? (
              <div className="flex items-center gap-2 text-xs">
                {(['video', 'image'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setMediaType(t)}
                    className={`px-2.5 py-1 rounded border font-medium cursor-pointer ${
                      mediaType === t
                        ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                        : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    {t === 'video' ? (isAr ? 'فيديو Reel (MP4)' : 'Reel Video (MP4)') : isAr ? 'صورة' : 'Image'}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={tiktokMode}
                  onChange={(e) => setTiktokMode(e.target.value === 'direct' ? 'direct' : 'draft')}
                  className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-medium"
                >
                  <option value="draft">{isAr ? 'إرسال إلى المسودات' : 'Send to TikTok Drafts'}</option>
                  <option value="direct">{isAr ? 'نشر مباشر' : 'Direct Post'}</option>
                </select>
                {tiktokMode === 'direct' && (
                  <select
                    value={privacyLevel}
                    onChange={(e) =>
                      setPrivacyLevel(
                        e.target.value as
                          | 'SELF_ONLY'
                          | 'MUTUAL_FOLLOW_FRIENDS'
                          | 'PUBLIC_TO_EVERYONE'
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-medium"
                  >
                    <option value="SELF_ONLY">{isAr ? 'خاص (أنا فقط)' : 'Only me'}</option>
                    <option value="MUTUAL_FOLLOW_FRIENDS">{isAr ? 'الأصدقاء' : 'Friends'}</option>
                    <option value="PUBLIC_TO_EVERYONE">{isAr ? 'عام للجميع' : 'Public'}</option>
                  </select>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 p-3 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
            {isAr
              ? 'انسخ العنوان والوصف والهاشتاغات الجاهزة بالأسفل ثم افتح YouTube Studio لرفع ملف الفيديو بأفضل جودة.'
              : 'Copy the ready title, description, and #Shorts tags below, then open YouTube Studio to upload your rendered video at original quality.'}
          </div>
        )}

        {/* Caption */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="publish-caption"
              className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
            >
              {isAr ? 'الوصف والهاشتاغات' : 'Caption & Hashtags'}
            </label>
            <div className="flex items-center gap-2 text-[11px]">
              <span dir="ltr" className={`font-mono ${captionLengthOk ? 'text-neutral-500' : 'text-red-600'}`}>
                {captionText.length}/{captionLimit}
              </span>
              <button
                type="button"
                onClick={handleCopyCaptionForPlatform}
                className="inline-flex items-center gap-1 font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline cursor-pointer"
              >
                <Copy className="w-3 h-3" aria-hidden="true" />
                {isAr ? 'نسخ' : 'Copy'}
              </button>
            </div>
          </div>
          <textarea
            id="publish-caption"
            rows={4}
            dir="auto"
            value={captionText}
            onChange={(e) => setCaptionText(e.target.value)}
            className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
          />
          {!neutrality.ok && (
            <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
              {neutrality.logMessage}
            </p>
          )}
        </div>

        {/* Pre-flight Checklist */}
        <div className="flex flex-wrap gap-2 text-[11px]">
          {[
            { ok: neutrality.ok, label: isAr ? 'الحياد' : 'Neutrality' },
            { ok: captionLengthOk, label: isAr ? 'طول الوصف' : 'Caption length' },
            { ok: hasHashtags, label: isAr ? 'هاشتاغات' : 'Hashtags' },
            ...(platform !== 'youtube'
              ? [{ ok: hasHttpsUrl, label: 'HTTPS URL' }]
              : []),
            { ok: isReady, label: isAr ? 'الحساب مرتبط' : 'Account linked' },
          ].map((item) => (
            <span
              key={item.label}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${
                item.ok
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              {item.ok ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
              {item.label}
            </span>
          ))}
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {successMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium cursor-pointer"
          >
            {isAr ? 'إلغاء' : 'Close'}
          </button>
          {platform === 'youtube' ? (
            <a
              href="https://studio.youtube.com/channel/upload"
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleCopyCaptionForPlatform}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              {isAr ? 'نسخ وفتح YouTube Studio' : 'Copy & Open YouTube Studio'}
            </a>
          ) : (
            <button
              type="button"
              disabled={publishing || !isReady || !neutrality.ok}
              onClick={handlePublish}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {publishing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {isAr
                ? platform === 'instagram'
                  ? 'نشر الآن'
                  : tiktokMode === 'draft'
                    ? 'إرسال للمسودات'
                    : 'نشر على تيك توك'
                : platform === 'instagram'
                  ? 'Publish Reel'
                  : tiktokMode === 'draft'
                    ? 'Send Draft'
                    : 'Post to TikTok'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
