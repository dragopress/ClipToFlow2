import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import type {
  ClipItem,
  PlatformPublishRecord,
  PlatformPublishState,
  PublishPlatform,
} from '../types/clipflow';

interface BatchPublishModalProps {
  clips: ClipItem[];
  isAr: boolean;
  onClose: () => void;
  onPublished: (clipId: string, permalink?: string) => void;
  onUpdatePublishStatus?: (
    clipId: string,
    patch: Partial<Record<PublishPlatform, PlatformPublishRecord>>
  ) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

interface ReadinessMap {
  instagram?: { ready: boolean };
  tiktok?: { ready: boolean };
  youtube?: { ready: boolean };
}

export function BatchPublishModal({
  clips,
  isAr,
  onClose,
  onPublished,
  onUpdatePublishStatus,
  onNotify,
}: BatchPublishModalProps) {
  const [readiness, setReadiness] = useState<ReadinessMap>({});
  const [selectedPlatforms, setSelectedPlatforms] = useState<PublishPlatform[]>([]);
  const [urlsByClipId, setUrlsByClipId] = useState<Record<string, string>>({});
  const [ytPrivacy, setYtPrivacy] = useState<'private' | 'unlisted' | 'public'>('private');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Record<string, { state: string; detail?: string }>>({});

  useEffect(() => {
    let active = true;
    fetch('/api/publish/readiness')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ReadinessMap | null) => {
        if (!active || !data) return;
        setReadiness(data);
        const auto: PublishPlatform[] = [];
        if (data.instagram?.ready) auto.push('instagram');
        if (data.tiktok?.ready) auto.push('tiktok');
        if (data.youtube?.ready) auto.push('youtube');
        setSelectedPlatforms(auto);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function togglePlatform(p: PublishPlatform) {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  }

  async function handleRunBatch() {
    if (selectedPlatforms.length === 0) {
      onNotify(
        isAr ? 'اختر منصة واحدة متصلة على الأقل.' : 'Select at least one connected platform.',
        'error'
      );
      return;
    }
    const queue = clips.filter((c) => (urlsByClipId[c.id] ?? '').trim().startsWith('https://'));
    if (queue.length === 0) {
      onNotify(
        isAr
          ? 'أدخل رابط فيديو https:// واحد على الأقل للبدء.'
          : 'Enter at least one public https:// video URL to start.',
        'error'
      );
      return;
    }

    setRunning(true);
    let publishedClips = 0;

    for (const clip of queue) {
      const mediaUrl = (urlsByClipId[clip.id] ?? '').trim();
      setProgress((prev) => ({ ...prev, [clip.id]: { state: 'uploading' } }));

      try {
        const tags = clip.hashtags?.length ? `\n\n${clip.hashtags.join(' ')}` : '';
        const res = await fetch('/api/publish/all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platforms: selectedPlatforms,
            mediaUrl,
            mediaType: 'video',
            title: clip.hook,
            caption: `${clip.caption}${tags}`.trim(),
            hashtags: clip.hashtags,
            tiktokMode: 'draft',
            youtubePrivacy: ytPrivacy,
          }),
        });
        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          results?: Array<{
            platform: PublishPlatform;
            ok: boolean;
            state: PlatformPublishState;
            id?: string;
            permalink?: string;
            message?: string;
            error?: string;
          }>;
        };

        if (!Array.isArray(payload.results)) {
          setProgress((prev) => ({
            ...prev,
            [clip.id]: { state: 'error', detail: payload.error || `HTTP ${res.status}` },
          }));
          continue;
        }
        const results = payload.results;

        const patch: Partial<Record<PublishPlatform, PlatformPublishRecord>> = {};
        let firstLink: string | undefined;
        let okCount = 0;
        for (const r of results) {
          patch[r.platform] = {
            state: r.ok ? r.state : 'error',
            remoteId: r.id,
            permalink: r.permalink,
            message: r.ok ? r.message : r.error,
            updatedAt: new Date().toISOString(),
          };
          if (r.ok) {
            okCount += 1;
            if (!firstLink && r.permalink) firstLink = r.permalink;
          }
        }
        onUpdatePublishStatus?.(clip.id, patch);

        if (okCount > 0) {
          publishedClips += 1;
          onPublished(clip.id, firstLink);
          setProgress((prev) => ({
            ...prev,
            [clip.id]: {
              state: 'done',
              detail: `${okCount}/${results.length} ok`,
            },
          }));
        } else {
          setProgress((prev) => ({
            ...prev,
            [clip.id]: {
              state: 'error',
              detail: results[0]?.error || 'Rejected',
            },
          }));
        }
      } catch (err) {
        setProgress((prev) => ({
          ...prev,
          [clip.id]: {
            state: 'error',
            detail: err instanceof Error ? err.message : 'Network error',
          },
        }));
      }
    }

    setRunning(false);
    onNotify(
      isAr
        ? `اكتمل النشر الجماعي: ${publishedClips}/${queue.length} مقاطع.`
        : `Batch publish finished: ${publishedClips}/${queue.length} clip(s) sent.`,
      publishedClips > 0 ? 'success' : 'error'
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-publish-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="batch-publish-title"
              className="text-base font-semibold text-neutral-900 dark:text-neutral-50"
            >
              {isAr
                ? `قائمة النشر الجماعي (${clips.length})`
                : `Batch Publish Queue (${clips.length} clips)`}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {isAr
                ? 'أدخل رابط الفيديو العام (HTTPS) لكل مقطع واختر المنصات المتصلة.'
                : 'Paste each clip’s public https:// video URL and pick connected platforms.'}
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

        {/* Platform toggles */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(['instagram', 'tiktok', 'youtube'] as const).map((p) => {
            const isReady = Boolean(readiness[p]?.ready);
            const active = selectedPlatforms.includes(p);
            return (
              <button
                key={p}
                type="button"
                disabled={!isReady}
                onClick={() => togglePlatform(p)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  active
                    ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isReady ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                {p === 'instagram' ? 'Instagram' : p === 'tiktok' ? 'TikTok' : 'YouTube Shorts'}
              </button>
            );
          })}
          {selectedPlatforms.includes('youtube') && (
            <select
              aria-label="YouTube privacy"
              value={ytPrivacy}
              onChange={(e) => setYtPrivacy(e.target.value as 'private' | 'unlisted' | 'public')}
              className="px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-[11px] font-medium ms-auto"
            >
              <option value="private">YT: Private</option>
              <option value="unlisted">YT: Unlisted</option>
              <option value="public">YT: Public</option>
            </select>
          )}
        </div>

        {/* Clip rows */}
        <div className="space-y-2 max-h-72 overflow-y-auto pe-1">
          {clips.map((clip) => {
            const st = progress[clip.id];
            return (
              <div
                key={clip.id}
                className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span dir="auto" className="bidi-text font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                    {clip.hook}
                  </span>
                  {st && (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                        st.state === 'done'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : st.state === 'error'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {st.state === 'uploading' && <Loader2 className="w-3 h-3 animate-spin" />}
                      {st.state === 'done' && <CheckCircle2 className="w-3 h-3" />}
                      {st.state === 'error' && <AlertCircle className="w-3 h-3" />}
                      {st.detail || st.state}
                    </span>
                  )}
                </div>
                <input
                  type="url"
                  dir="ltr"
                  disabled={running}
                  value={urlsByClipId[clip.id] ?? ''}
                  onChange={(e) =>
                    setUrlsByClipId((prev) => ({ ...prev, [clip.id]: e.target.value }))
                  }
                  placeholder="https://cdn.example.com/clip.mp4"
                  className="w-full px-2.5 py-1.5 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                />
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium cursor-pointer"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
          <button
            type="button"
            disabled={running || selectedPlatforms.length === 0}
            onClick={handleRunBatch}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            {isAr ? 'نشر القائمة' : 'Run Batch Publish'}
          </button>
        </div>
      </div>
    </div>
  );
}
