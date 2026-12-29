import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  Settings,
  X,
} from 'lucide-react';
import type {
  ClipItem,
  PlatformPublishRecord,
  PlatformPublishState,
  PublishPlatform,
  SourceItem,
} from '../types/clipflow';
import { checkNeutrality, isSafeHttpUrl } from '../utils/clipflow';
import {
  buildCampaignSubmissionChecklist,
  buildYouTubeShortMetadata,
} from '../utils/publishHelpers';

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
  youtube: {
    connected: boolean;
    ready: boolean;
    displayName: string | null;
    accountId: string | null;
  };
}

interface PublishClipModalProps {
  clip: ClipItem;
  source?: SourceItem | null;
  isAr: boolean;
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
  onClose: () => void;
  onOpenSettings: () => void;
  onPublished: (clipId: string, permalink?: string) => void;
  onUpdatePublishStatus?: (
    clipId: string,
    patch: Partial<Record<PublishPlatform, PlatformPublishRecord>>
  ) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

interface PublishApiOutcome {
  platform: PublishPlatform;
  ok: boolean;
  state: PlatformPublishState;
  id?: string;
  permalink?: string;
  pending?: boolean;
  message?: string;
  error?: string;
}

const PLATFORM_LABELS: Record<PublishPlatform, { en: string; ar: string }> = {
  instagram: { en: 'Instagram', ar: 'إنستغرام' },
  tiktok: { en: 'TikTok', ar: 'تيك توك' },
  youtube: { en: 'YouTube Shorts', ar: 'يوتيوب Shorts' },
};

function statusLabel(state: PlatformPublishState, isAr: boolean): string {
  switch (state) {
    case 'queued':
      return isAr ? 'بالانتظار' : 'Queued';
    case 'uploading':
      return isAr ? 'جاري الرفع...' : 'Uploading…';
    case 'processing':
      return isAr ? 'قيد المعالجة' : 'Processing';
    case 'sent_to_inbox':
      return isAr ? 'في المسودات' : 'In drafts';
    case 'published':
      return isAr ? 'منشور' : 'Published';
    case 'error':
      return isAr ? 'خطأ' : 'Error';
  }
}

export function PublishClipModal({
  clip,
  source = null,
  isAr,
  bannedWords,
  neutralReplacements,
  onClose,
  onOpenSettings,
  onPublished,
  onUpdatePublishStatus,
  onNotify,
}: PublishClipModalProps) {
  const initialYt = useMemo(
    () => buildYouTubeShortMetadata(clip.hook, clip.caption, clip.hashtags),
    [clip.hook, clip.caption, clip.hashtags]
  );

  const [platform, setPlatform] = useState<PublishPlatform>('instagram');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState<'video' | 'image'>('video');
  const [tiktokMode, setTiktokMode] = useState<'draft' | 'direct'>('draft');
  const [tiktokPrivacy, setTiktokPrivacy] = useState<
    'SELF_ONLY' | 'MUTUAL_FOLLOW_FRIENDS' | 'PUBLIC_TO_EVERYONE'
  >('SELF_ONLY');
  const [ytTitle, setYtTitle] = useState(initialYt.title);
  const [ytPrivacy, setYtPrivacy] = useState<'private' | 'unlisted' | 'public'>('private');
  const [madeForKids, setMadeForKids] = useState(false);
  const [captionText, setCaptionText] = useState(() => {
    const tags = clip.hashtags?.length ? `\n\n${clip.hashtags.join(' ')}` : '';
    return `${clip.caption}${tags}`.trim();
  });

  const [readiness, setReadiness] = useState<PublishReadiness | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [publishingAll, setPublishingAll] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [liveMap, setLiveMap] = useState<Partial<Record<PublishPlatform, PlatformPublishRecord>>>(
    () => clip.publishStatus ?? {}
  );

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
  const captionLimit = platform === 'youtube' ? 5000 : 2200;
  const captionLengthOk = captionText.trim().length > 0 && captionText.length <= captionLimit;

  const readyPlatforms = useMemo<PublishPlatform[]>(() => {
    if (!readiness) return [];
    const list: PublishPlatform[] = [];
    if (readiness.instagram?.ready) list.push('instagram');
    if (readiness.tiktok?.ready) list.push('tiktok');
    if (readiness.youtube?.ready) list.push('youtube');
    return list;
  }, [readiness]);

  const checklist = useMemo(
    () =>
      buildCampaignSubmissionChecklist({
        clip,
        source,
        captionText,
        platform,
        hasHttpsUrl,
        accountReady: isReady,
        bannedWords,
        neutralReplacements,
      }),
    [clip, source, captionText, platform, hasHttpsUrl, isReady, bannedWords, neutralReplacements]
  );

  const hasRefreshableIds = useMemo(
    () =>
      (['instagram', 'tiktok', 'youtube'] as const).some((p) => {
        const rec = liveMap[p];
        return Boolean(rec?.remoteId && (rec.state === 'processing' || rec.state === 'sent_to_inbox'));
      }),
    [liveMap]
  );

  function commitLivePatch(patch: Partial<Record<PublishPlatform, PlatformPublishRecord>>) {
    setLiveMap((prev) => ({ ...prev, ...patch }));
    onUpdatePublishStatus?.(clip.id, patch);
  }

  function handleCopyCaptionForPlatform() {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(captionText.trim()).catch(() => {});
    }
    onNotify(
      isAr
        ? 'تم نسخ الوصف والهاشتاغات.'
        : `Copied caption & hashtags for ${PLATFORM_LABELS[platform].en}.`,
      'success'
    );
  }

  async function handlePublishSingle() {
    setError(null);
    setSuccessMsg(null);
    if (!hasHttpsUrl) {
      setError(
        isAr
          ? 'أدخل رابط فيديو عام يبدأ بـ https:// (MP4 / MOV / WebM).'
          : 'Enter a public https:// media URL (MP4/MOV/WebM for video, JPG/PNG for IG post).'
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
    const nowIso = new Date().toISOString();
    commitLivePatch({ [platform]: { state: 'uploading', updatedAt: nowIso } });

    try {
      const endpoint =
        platform === 'instagram'
          ? '/api/publish/instagram'
          : platform === 'tiktok'
            ? '/api/publish/tiktok'
            : '/api/publish/youtube';
      const body =
        platform === 'instagram'
          ? { mediaUrl: mediaUrl.trim(), mediaType, caption: captionText.trim() }
          : platform === 'tiktok'
            ? {
                mediaUrl: mediaUrl.trim(),
                caption: captionText.trim(),
                mode: tiktokMode,
                privacyLevel: tiktokPrivacy,
              }
            : {
                mediaUrl: mediaUrl.trim(),
                title: ytTitle.trim() || initialYt.title,
                caption: captionText.trim(),
                hashtags: clip.hashtags,
                privacyStatus: ytPrivacy,
                madeForKids,
              };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = (await res.json().catch(() => ({}))) as PublishApiOutcome;
      if (!res.ok || !payload.ok) {
        const msg = payload.error || `Publish failed (HTTP ${res.status}).`;
        commitLivePatch({
          [platform]: { state: 'error', message: msg, updatedAt: new Date().toISOString() },
        });
        setError(msg);
        return;
      }

      const nextRec: PlatformPublishRecord = {
        state: payload.state || (payload.pending ? 'processing' : 'published'),
        remoteId: payload.id,
        permalink: payload.permalink,
        message: payload.message,
        updatedAt: new Date().toISOString(),
      };
      commitLivePatch({ [platform]: nextRec });

      const msg = payload.message || `Published to ${PLATFORM_LABELS[platform].en}.`;
      setSuccessMsg(msg);
      onNotify(msg, 'success');

      if (
        (platform === 'instagram' && !payload.pending) ||
        (platform === 'tiktok' && tiktokMode === 'direct') ||
        (platform === 'youtube' && payload.ok)
      ) {
        onPublished(clip.id, payload.permalink);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر الاتصال بخادم النشر.'
            : 'Could not reach the publishing server.';
      commitLivePatch({
        [platform]: { state: 'error', message: msg, updatedAt: new Date().toISOString() },
      });
      setError(msg);
    } finally {
      setPublishing(false);
    }
  }

  async function handlePublishAllConnected() {
    setError(null);
    setSuccessMsg(null);
    if (readyPlatforms.length === 0) {
      setError(
        isAr
          ? 'اربط حساب إنستغرام أو تيك توك أو يوتيوب في الإعدادات أولاً.'
          : 'Connect at least one account (Instagram, TikTok, or YouTube) in Settings first.'
      );
      return;
    }
    if (!hasHttpsUrl) {
      setError(
        isAr
          ? 'أدخل رابط فيديو عام يبدأ بـ https:// قبل النشر لجميع المنصات.'
          : 'Enter a public https:// video URL before publishing to all platforms.'
      );
      return;
    }
    if (!neutrality.ok) {
      setError(
        isAr
          ? 'عدّل الكلمات غير المحايدة قبل النشر.'
          : 'Resolve flagged neutrality terms before publishing.'
      );
      return;
    }

    setPublishingAll(true);
    const nowIso = new Date().toISOString();
    const pendingPatch: Partial<Record<PublishPlatform, PlatformPublishRecord>> = {};
    for (const p of readyPlatforms) {
      pendingPatch[p] = { state: 'uploading', updatedAt: nowIso };
    }
    commitLivePatch(pendingPatch);

    try {
      const res = await fetch('/api/publish/all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platforms: readyPlatforms,
          mediaUrl: mediaUrl.trim(),
          mediaType,
          title: ytTitle.trim() || initialYt.title,
          caption: captionText.trim(),
          hashtags: clip.hashtags,
          tiktokMode,
          tiktokPrivacy,
          youtubePrivacy: ytPrivacy,
          madeForKids,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        results?: PublishApiOutcome[];
      };

      if (!Array.isArray(payload.results)) {
        const msg = payload.error || `Multi-platform publish failed (HTTP ${res.status}).`;
        setError(msg);
        return;
      }

      const patch: Partial<Record<PublishPlatform, PlatformPublishRecord>> = {};
      let firstPermalink: string | undefined;
      let okCount = 0;

      for (const r of payload.results) {
        patch[r.platform] = {
          state: r.ok ? r.state : 'error',
          remoteId: r.id,
          permalink: r.permalink,
          message: r.ok ? r.message : r.error,
          updatedAt: new Date().toISOString(),
        };
        if (r.ok) {
          okCount += 1;
          if (!firstPermalink && r.permalink) firstPermalink = r.permalink;
        }
      }
      commitLivePatch(patch);

      if (okCount > 0) {
        const msg = isAr
          ? `تم الإرسال إلى ${okCount} من ${payload.results.length} منصات متصلة.`
          : `Published/queued on ${okCount} of ${payload.results.length} connected platform(s).`;
        setSuccessMsg(msg);
        onNotify(msg, 'success');
        onPublished(clip.id, firstPermalink);
      } else {
        setError(isAr ? 'فشل النشر على المنصات المتصلة.' : 'All connected platforms rejected the publish request.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Multi-platform publish failed.');
    } finally {
      setPublishingAll(false);
    }
  }

  async function handleRefreshLiveStatuses() {
    setRefreshingStatus(true);
    try {
      const patch: Partial<Record<PublishPlatform, PlatformPublishRecord>> = {};
      await Promise.all(
        (['instagram', 'tiktok', 'youtube'] as const).map(async (p) => {
          const rec = liveMap[p];
          if (!rec?.remoteId || (rec.state !== 'processing' && rec.state !== 'sent_to_inbox')) return;
          const res = await fetch(
            `/api/publish/status/${encodeURIComponent(p)}/${encodeURIComponent(rec.remoteId)}`
          );
          if (!res.ok) return;
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            state?: PlatformPublishState;
            permalink?: string;
            message?: string;
          };
          if (data.ok && data.state) {
            patch[p] = {
              ...rec,
              state: data.state,
              permalink: data.permalink || rec.permalink,
              message: data.message || rec.message,
              updatedAt: new Date().toISOString(),
            };
          }
        })
      );
      if (Object.keys(patch).length > 0) {
        commitLivePatch(patch);
        onNotify(isAr ? 'تم تحديث حالة النشر.' : 'Updated live post status.', 'info');
      }
    } finally {
      setRefreshingStatus(false);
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
        className="w-full max-w-xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="publish-modal-title"
              className="text-base font-semibold text-neutral-900 dark:text-neutral-50"
            >
              {isAr ? 'النشر المباشر (إنستغرام / تيك توك / يوتيوب)' : 'Publish to Instagram, TikTok & YouTube'}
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

        {/* Platform Switch with live connection dots */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800/80">
          {(['instagram', 'tiktok', 'youtube'] as const).map((p) => {
            const pReady = Boolean(readiness?.[p]?.ready);
            return (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPlatform(p);
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`py-2 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                  platform === p
                    ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    loadingReadiness
                      ? 'bg-neutral-400'
                      : pReady
                        ? 'bg-emerald-500'
                        : 'bg-amber-400'
                  }`}
                />
                {isAr ? PLATFORM_LABELS[p].ar : PLATFORM_LABELS[p].en}
              </button>
            );
          })}
        </div>

        {/* Connection Readiness */}
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E10] px-3 py-2 flex items-center justify-between gap-2 text-xs">
          {loadingReadiness ? (
            <span className="inline-flex items-center gap-1.5 text-neutral-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {isAr ? 'جاري التحقق من ربط الحسابات...' : 'Checking connected accounts…'}
            </span>
          ) : isReady ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {selectedStatus?.displayName || PLATFORM_LABELS[platform].en}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {isAr
                ? `اربط حساب ${PLATFORM_LABELS[platform].ar} في الإعدادات أولاً.`
                : `Connect ${PLATFORM_LABELS[platform].en} in Settings first.`}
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

        {/* Public HTTPS Media URL */}
        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="publish-media-url"
              className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1"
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
          </div>

          {platform === 'instagram' && (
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
          )}

          {platform === 'tiktok' && (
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
                  value={tiktokPrivacy}
                  onChange={(e) =>
                    setTiktokPrivacy(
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

          {platform === 'youtube' && (
            <div className="space-y-2">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="yt-title" className="font-medium text-neutral-700 dark:text-neutral-300">
                    {isAr ? 'عنوان Shorts' : 'YouTube Shorts Title'}
                  </label>
                  <span dir="ltr" className="font-mono text-[11px] text-neutral-500">
                    {ytTitle.length}/100
                  </span>
                </div>
                <input
                  id="yt-title"
                  type="text"
                  dir="auto"
                  maxLength={100}
                  value={ytTitle}
                  onChange={(e) => setYtTitle(e.target.value)}
                  className="bidi-text w-full px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <select
                  aria-label="YouTube visibility"
                  value={ytPrivacy}
                  onChange={(e) =>
                    setYtPrivacy(e.target.value as 'private' | 'unlisted' | 'public')
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-medium"
                >
                  <option value="private">{isAr ? 'خاص (للمراجعة)' : 'Private (review first)'}</option>
                  <option value="unlisted">{isAr ? 'غير مدرج' : 'Unlisted'}</option>
                  <option value="public">{isAr ? 'عام للجميع' : 'Public'}</option>
                </select>
                <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={madeForKids}
                    onChange={(e) => setMadeForKids(e.target.checked)}
                    className="accent-[#E8590C]"
                  />
                  {isAr ? 'مخصص للأطفال' : 'Made for kids'}
                </label>
              </div>
            </div>
          )}
        </div>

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
            rows={3}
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

        {/* Auto-filled Campaign Submission Checklist */}
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
              <ClipboardCheck className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              {source?.campaignRules
                ? isAr
                  ? `قائمة التحقق للحملة: ${source.campaignRules.title}`
                  : `Campaign checklist: ${source.campaignRules.title}`
                : isAr
                  ? 'قائمة التحقق قبل النشر'
                  : 'Pre-publish checklist'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
            {checklist.map((item) => (
              <div
                key={item.id}
                title={item.detail}
                className={`flex items-start gap-1.5 px-2 py-1 rounded border ${
                  item.status === 'pass'
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25 text-emerald-800 dark:text-emerald-300'
                    : item.status === 'warn'
                      ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 text-amber-800 dark:text-amber-300'
                      : 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 text-red-700 dark:text-red-300'
                }`}
              >
                {item.status === 'pass' ? (
                  <CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" />
                )}
                <div className="min-w-0">
                  <span className="font-semibold">{item.label}</span>
                  <p className="text-[10px] opacity-80 truncate">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Live Post Status Panel */}
        {Object.keys(liveMap).length > 0 && (
          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                {isAr ? 'حالة النشر المباشرة' : 'Live post status'}
              </span>
              {hasRefreshableIds && (
                <button
                  type="button"
                  disabled={refreshingStatus}
                  onClick={handleRefreshLiveStatuses}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingStatus ? 'animate-spin' : ''}`} />
                  {isAr ? 'تحديث' : 'Refresh'}
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {(['instagram', 'tiktok', 'youtube'] as const).map((p) => {
                const rec = liveMap[p];
                if (!rec) return null;
                return (
                  <div
                    key={p}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-neutral-50 dark:bg-[#0D0E10]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold">{PLATFORM_LABELS[p].en}</span>
                      <span
                        className={`text-[11px] font-medium ${
                          rec.state === 'published'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : rec.state === 'error'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {statusLabel(rec.state, isAr)}
                      </span>
                      {rec.message && (
                        <span className="text-[10px] text-neutral-500 truncate">{rec.message}</span>
                      )}
                    </div>
                    {rec.permalink && isSafeHttpUrl(rec.permalink) && (
                      <a
                        href={rec.permalink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C2410C] dark:text-[#FB923C] shrink-0 hover:underline"
                      >
                        {isAr ? 'فتح' : 'View'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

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

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
          {platform === 'youtube' ? (
            <a
              href="https://studio.youtube.com/channel/upload"
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleCopyCaptionForPlatform}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400 hover:underline"
            >
              <ExternalLink className="w-3 h-3" />
              {isAr ? 'فتح YouTube Studio يدوياً' : 'Open YouTube Studio instead'}
            </a>
          ) : (
            <span />
          )}

          <div className="flex flex-wrap items-center gap-2 ms-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>

            {readyPlatforms.length > 1 && (
              <button
                type="button"
                disabled={publishing || publishingAll || !neutrality.ok}
                onClick={handlePublishAllConnected}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 disabled:opacity-50 text-xs font-semibold cursor-pointer"
              >
                {publishingAll ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Layers className="w-3.5 h-3.5" />
                )}
                {isAr
                  ? `نشر للكل (${readyPlatforms.length})`
                  : `Publish All (${readyPlatforms.length})`}
              </button>
            )}

            <button
              type="button"
              disabled={publishing || publishingAll || !isReady || !neutrality.ok}
              onClick={handlePublishSingle}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {publishing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {platform === 'instagram'
                ? isAr
                  ? 'نشر Reel'
                  : 'Publish Reel'
                : platform === 'tiktok'
                  ? tiktokMode === 'draft'
                    ? isAr
                      ? 'إرسال للمسودات'
                      : 'Send Draft'
                    : isAr
                      ? 'نشر على تيك توك'
                      : 'Post to TikTok'
                  : isAr
                    ? 'رفع YouTube Short'
                    : 'Upload Short'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
