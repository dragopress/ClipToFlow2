import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Plus,
  Trash2,
} from 'lucide-react';
import type { CampaignReferenceMaterial, ReferenceMaterialKind } from '../types/clipflow';
import { validatePublicCampaignUrl } from '../utils/campaign';
import {
  buildReferenceDownloadUrl,
  classifyReferenceMaterialUrl,
  isDownloadableReferenceUrl,
  isSourceFootageRequired,
  resolveEffectiveReferenceKind,
  sanitizeDownloadFilename,
} from '../utils/referenceMaterials';
import { downloadBlob } from '../utils/storage';

interface ReferenceMaterialsListProps {
  items: CampaignReferenceMaterial[];
  isAr?: boolean;
  onAdd?: (item: CampaignReferenceMaterial) => void;
  onRemove?: (url: string) => void;
}

function getHostnameLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function ReferenceThumbnail({ item }: { item: CampaignReferenceMaterial }) {
  const [broken, setBroken] = useState(false);

  if (item.kind === 'image' && !broken) {
    return (
      <img
        src={item.url}
        alt={item.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="w-10 h-10 rounded-md object-cover border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 shrink-0"
      />
    );
  }

  if (item.kind === 'doc') {
    return (
      <div className="w-10 h-10 rounded-md border border-blue-200/80 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
        <FileText className="w-4 h-4" aria-hidden="true" />
      </div>
    );
  }

  if (item.kind === 'video') {
    return (
      <div className="w-10 h-10 rounded-md border border-purple-200/80 dark:border-purple-900/60 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 flex items-center justify-center shrink-0">
        <Film className="w-4 h-4" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="w-10 h-10 rounded-md border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
      <ImageIcon className="w-4 h-4" aria-hidden="true" />
    </div>
  );
}

export function ReferenceMaterialsList({
  items,
  isAr = false,
  onAdd,
  onRemove,
}: ReferenceMaterialsListProps) {
  const [filter, setFilter] = useState<'all' | ReferenceMaterialKind>('all');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newKind, setNewKind] = useState<ReferenceMaterialKind>('doc');
  const [newRequiredFootage, setNewRequiredFootage] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [downloadNote, setDownloadNote] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const safeItems = useMemo(
    () =>
      items
        .filter((item) => validatePublicCampaignUrl(item.url).ok)
        .map((item) => {
          const effectiveKind = resolveEffectiveReferenceKind(item);
          return effectiveKind === item.kind ? item : { ...item, kind: effectiveKind };
        }),
    [items]
  );

  const requiredFootageItems = useMemo(
    () =>
      safeItems.filter(
        (item) => item.isSourceFootage || isSourceFootageRequired(item.title, item.url)
      ),
    [safeItems]
  );
  const downloadableFootageItems = useMemo(
    () => requiredFootageItems.filter((item) => isDownloadableReferenceUrl(item.url)),
    [requiredFootageItems]
  );

  const counts = useMemo(() => {
    let doc = 0;
    let video = 0;
    let image = 0;
    for (const item of safeItems) {
      if (item.kind === 'doc') doc += 1;
      else if (item.kind === 'video') video += 1;
      else image += 1;
    }
    return { doc, video, image };
  }, [safeItems]);

  const activeKindCount = [counts.doc, counts.video, counts.image].filter((c) => c > 0).length;
  const visibleItems =
    filter === 'all' ? safeItems : safeItems.filter((item) => item.kind === filter);

  async function handleCopy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      window.setTimeout(() => {
        setCopiedUrl((prev) => (prev === url ? null : prev));
      }, 1600);
    } catch {
      // Ignore clipboard failures in restricted browsers
    }
  }

  async function downloadSingleAsset(item: CampaignReferenceMaterial): Promise<boolean> {
    setDownloadingUrl(item.url);
    setDownloadNote(null);
    try {
      const response = await fetch(buildReferenceDownloadUrl(item.url, item.title));
      if (!response.ok) {
        let msg = isAr
          ? 'تعذر التحميل المباشر. افتح الرابط لتحميل الملف يدوياً.'
          : 'Could not download directly. Open the link to save it manually.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) msg = payload.error;
        } catch {
          // ignore non-JSON error
        }
        setDownloadNote({ text: `${item.title}: ${msg}`, tone: 'error' });
        return false;
      }
      const blob = await response.blob();
      const contentType = response.headers.get('content-type') ?? blob.type ?? '';
      const filename = sanitizeDownloadFilename(item.title, contentType, item.url);
      downloadBlob(filename, blob);
      setDownloadNote({
        text: isAr ? `تم تحميل ${filename}` : `Downloaded ${filename} for editing.`,
        tone: 'success',
      });
      return true;
    } catch {
      setDownloadNote({
        text: isAr
          ? `${item.title}: تعذر الاتصال بالخادم للتحميل.`
          : `${item.title}: Download failed. Try opening the link directly.`,
        tone: 'error',
      });
      return false;
    } finally {
      setDownloadingUrl(null);
    }
  }

  async function handleDownloadAllFootage() {
    if (downloadableFootageItems.length === 0 || downloadingAll) return;
    setDownloadingAll(true);
    setDownloadNote(null);
    let okCount = 0;
    for (const item of downloadableFootageItems) {
      const ok = await downloadSingleAsset(item);
      if (ok) okCount += 1;
    }
    setDownloadingAll(false);
    if (okCount > 0) {
      setDownloadNote({
        text: isAr
          ? `تم تحميل ${okCount} من ${downloadableFootageItems.length} من ملفات المصدر المطلوبة.`
          : `Downloaded ${okCount} of ${downloadableFootageItems.length} required source footage file(s).`,
        tone: okCount === downloadableFootageItems.length ? 'success' : 'error',
      });
    }
  }

  function handleAddSubmit() {
    if (!onAdd) return;
    const check = validatePublicCampaignUrl(newUrl);
    if (!check.ok || !check.normalized) {
      setAddError(check.reason || 'Enter a valid http:// or https:// URL.');
      return;
    }
    const cleanTitle =
      newTitle.trim() ||
      `${getHostnameLabel(check.normalized)} (${
        newKind === 'doc' ? 'Document' : newKind === 'video' ? 'Video' : 'Image'
      })`;
    const flaggedFootage =
      newRequiredFootage || isSourceFootageRequired(cleanTitle, check.normalized);
    onAdd({
      url: check.normalized,
      kind: newKind,
      title: cleanTitle.slice(0, 96),
      source: 'rules',
      ...(flaggedFootage ? { isSourceFootage: true } : {}),
    });
    setNewUrl('');
    setNewTitle('');
    setNewRequiredFootage(false);
    setAddError(null);
    setAdding(false);
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
          <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            {isAr ? 'مواد مرجعية (مستندات، فيديو، صور)' : 'Reference materials'}
          </span>
          <span className="font-mono tabular-nums text-neutral-400">({safeItems.length})</span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {activeKindCount > 1 && (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-neutral-200/70 dark:bg-neutral-800 text-[10px]">
              {(
                [
                  { id: 'all', label: isAr ? 'الكل' : 'All', count: safeItems.length },
                  { id: 'doc', label: isAr ? 'مستندات' : 'Docs', count: counts.doc },
                  { id: 'video', label: isAr ? 'فيديو' : 'Videos', count: counts.video },
                  { id: 'image', label: isAr ? 'صور' : 'Images', count: counts.image },
                ] as const
              )
                .filter((tab) => tab.id === 'all' || tab.count > 0)
                .map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      filter === tab.id
                        ? 'bg-white dark:bg-[#15171A] text-neutral-900 dark:text-neutral-100 shadow-xs'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                ))}
            </div>
          )}

          {onAdd && !adding && (
            <button
              type="button"
              onClick={() => {
                setAdding(true);
                setAddError(null);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              {isAr ? 'إضافة مرجع' : 'Add link'}
            </button>
          )}
        </div>
      </div>

      {adding && onAdd && (
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] p-3 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="url"
              dir="ltr"
              value={newUrl}
              onChange={(e) => {
                const next = e.target.value;
                setNewUrl(next);
                setAddError(null);
                const guessed = classifyReferenceMaterialUrl(next, newTitle, 'a');
                if (guessed) setNewKind(guessed);
              }}
              placeholder="https://drive.google.com/... or video/image link"
              aria-label="Reference material URL"
              className="sm:col-span-6 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
            />
            <input
              type="text"
              dir="auto"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={isAr ? 'الاسم (اختياري)' : 'Label (optional)'}
              aria-label="Reference material title"
              className="bidi-text sm:col-span-4 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
            />
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as ReferenceMaterialKind)}
              aria-label="Reference material type"
              className="sm:col-span-2 px-2 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="doc">{isAr ? 'مستند' : 'Doc'}</option>
              <option value="video">{isAr ? 'فيديو' : 'Video'}</option>
              <option value="image">{isAr ? 'صورة' : 'Image'}</option>
            </select>
          </div>
          {addError && <p className="text-[11px] text-red-600 dark:text-red-400">{addError}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newRequiredFootage}
                onChange={(e) => setNewRequiredFootage(e.target.checked)}
                className="accent-[#E8590C]"
              />
              {isAr ? 'مقاطع مصدر مطلوبة للتحرير' : 'Source footage required'}
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setAddError(null);
                }}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleAddSubmit}
                className="px-3 py-1 rounded-md bg-[#E8590C] hover:bg-[#D04E09] text-white text-[11px] font-semibold cursor-pointer"
              >
                {isAr ? 'حفظ المرجع' : 'Add reference'}
              </button>
            </div>
          </div>
        </div>
      )}

      {requiredFootageItems.length > 0 && (
        <div className="rounded-lg border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/30 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 text-[11px] text-amber-950 dark:text-amber-200 leading-snug">
              <div className="font-semibold">
                {isAr
                  ? `تم العثور على ${requiredFootageItems.length} رابط لمقاطع المصدر المطلوبة`
                  : `Source footage required (${requiredFootageItems.length} link${requiredFootageItems.length === 1 ? '' : 's'})`}
              </div>
              <div className="text-amber-800 dark:text-amber-300/90">
                {downloadableFootageItems.length > 0
                  ? isAr
                    ? `يمكن تحميل ${downloadableFootageItems.length} ملف مباشرة لاستخدامها في التحرير والتوليد.`
                    : `${downloadableFootageItems.length} file${downloadableFootageItems.length === 1 ? '' : 's'} can be downloaded directly for editing and generating.`
                  : isAr
                    ? 'هذا الرابط يشير إلى مجلد أو منصة فيديو. افتحه مباشرة لتحميل اللقطات المطلوبة.'
                    : 'These links point to folders or streaming pages — open them directly to download the required clips.'}
              </div>
            </div>
          </div>
          {downloadableFootageItems.length > 0 && (
            <button
              type="button"
              onClick={() => void handleDownloadAllFootage()}
              disabled={downloadingAll}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
            >
              {downloadingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {downloadingAll
                ? isAr
                  ? 'جاري التحميل...'
                  : 'Downloading...'
                : isAr
                  ? 'تحميل الكل'
                  : 'Download footage'}
            </button>
          )}
        </div>
      )}

      {downloadNote && (
        <p
          role={downloadNote.tone === 'error' ? 'alert' : 'status'}
          className={`text-[11px] px-2.5 py-1.5 rounded-md border ${
            downloadNote.tone === 'error'
              ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {downloadNote.text}
        </p>
      )}

      {visibleItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 bg-white/60 dark:bg-[#15171A]/60 px-3 py-2.5 text-[11px] text-neutral-500 dark:text-neutral-400">
          {isAr
            ? 'لا توجد مستندات أو فيديوهات أو صور عامة في هذه الصفحة. يمكنك لصق روابط Drive أو Docs في مربع القواعد أو إضافتها يدوياً.'
            : 'No public docs, videos, or images found on this page. Paste any Drive/Doc/video links in the rules box above or click Add link.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {visibleItems.map((item) => {
            const safeUrl = validatePublicCampaignUrl(item.url).normalized ?? '#';
            const copied = copiedUrl === item.url;
            const isRequired = Boolean(item.isSourceFootage || isSourceFootageRequired(item.title, item.url));
            const canDownload = isDownloadableReferenceUrl(item.url);
            const isDownloading = downloadingUrl === item.url;
            return (
              <div
                key={item.url}
                className={`flex items-center gap-2.5 rounded-lg border p-2 min-w-0 ${
                  isRequired
                    ? 'border-amber-300 dark:border-amber-800/80 bg-amber-50/40 dark:bg-amber-950/20'
                    : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A]'
                }`}
              >
                <ReferenceThumbnail item={item} />
                <div className="min-w-0 flex-1">
                  <div
                    dir="auto"
                    title={item.title}
                    className="bidi-text text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate"
                  >
                    {item.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-neutral-500 dark:text-neutral-400">
                    <span className="uppercase font-semibold">{item.kind}</span>
                    {isRequired && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900/60 text-amber-950 dark:text-amber-200 font-semibold">
                        {isAr ? 'مطلوب' : 'Required footage'}
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="font-mono truncate">
                      {getHostnameLabel(item.url)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  {canDownload && (
                    <button
                      type="button"
                      onClick={() => void downloadSingleAsset(item)}
                      disabled={isDownloading || downloadingAll}
                      aria-label={`Download ${item.title}`}
                      title={isAr ? 'تحميل للاستخدام في التحرير' : 'Download for editing'}
                      className="p-1.5 rounded-md text-[#C2410C] dark:text-[#FB923C] hover:bg-[#E8590C]/10 disabled:opacity-50 cursor-pointer"
                    >
                      {isDownloading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopy(item.url)}
                    aria-label={`Copy link for ${item.title}`}
                    title={copied ? 'Copied' : 'Copy URL'}
                    className="p-1.5 rounded-md text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${item.title}`}
                    title={isRequired && !canDownload ? 'Open folder/link to download' : 'Open link'}
                    className="p-1.5 rounded-md text-neutral-500 hover:text-[#E8590C] hover:bg-[#E8590C]/10"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  {onRemove && (
                    <button
                      type="button"
                      onClick={() => onRemove(item.url)}
                      aria-label={`Remove ${item.title}`}
                      title="Remove"
                      className="p-1.5 rounded-md text-neutral-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
