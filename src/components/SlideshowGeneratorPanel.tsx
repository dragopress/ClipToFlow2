import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Film,
  Info,
  Loader2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CustomTopic, SourceItem, ThemePreference, UiLanguage } from '../types/clipflow';
import { isQuotaOrUnavailableError } from '../utils/offlineFallback';
import {
  buildOfflineSlideshowDeck,
  getSlideshowTotalDurationSec,
  normalizeSlideshowDeck,
  reorderSlides,
  SLIDESHOW_THEME_LIST,
  SLIDESHOW_THEMES,
  type SlideshowDeck,
  type SlideshowSlide,
  type SlideshowThemeId,
  summarizeSourceSubject,
} from '../utils/slideshow';
import {
  exportSlideshowZip,
  renderSlideshowToWebmBlob,
  renderSlideToPngBlob,
} from '../utils/slideshowRender';
import { drawSlideToCanvas } from '../utils/slideshowRender';
import { downloadBlob } from '../utils/storage';

interface SlideshowGeneratorPanelProps {
  source: SourceItem | null;
  campaignTopics: CustomTopic[];
  winningTheme: ThemePreference;
  uiLanguage: UiLanguage;
  bannedWords: string[];
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function SlideshowGeneratorPanel({
  source,
  campaignTopics,
  winningTheme,
  uiLanguage,
  bannedWords,
  onNotify,
}: SlideshowGeneratorPanelProps) {
  const isAr = uiLanguage === 'ar';
  const [language, setLanguage] = useState<'both' | 'en' | 'ar'>(
    uiLanguage === 'ar' ? 'ar' : uiLanguage === 'en' ? 'en' : 'both'
  );
  const [slideCount, setSlideCount] = useState<number>(5);
  const [themeId, setThemeId] = useState<SlideshowThemeId>('midnight');

  const subject = useMemo(
    () => summarizeSourceSubject(source, campaignTopics, language, winningTheme),
    [source, campaignTopics, language, winningTheme]
  );

  const [deck, setDeck] = useState<SlideshowDeck>(() =>
    buildOfflineSlideshowDeck({
      source,
      campaignTopics,
      topicFocus: winningTheme,
      language: uiLanguage === 'ar' ? 'ar' : uiLanguage === 'en' ? 'en' : 'both',
      slideCount: 5,
      themeId: 'midnight',
    })
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [exportingWebm, setExportingWebm] = useState(false);
  const [webmProgress, setWebmProgress] = useState(0);
  const [lastSourceId, setLastSourceId] = useState<string>(source?.id ?? '');

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  // Automatically rebuild slideshow when the linked Debate/Campaign source changes
  useEffect(() => {
    const nextId = source?.id ?? '';
    if (nextId === lastSourceId) return;
    setLastSourceId(nextId);
    const nextDeck = buildOfflineSlideshowDeck({
      source,
      campaignTopics,
      topicFocus: winningTheme,
      language,
      slideCount,
      themeId,
    });
    setDeck(nextDeck);
    setActiveIndex(0);
    setIsPlaying(false);
  }, [source, lastSourceId, campaignTopics, winningTheme, language, slideCount, themeId]);

  const safeIndex = Math.min(activeIndex, Math.max(0, deck.slides.length - 1));
  const activeSlide = deck.slides[safeIndex] ?? deck.slides[0];
  const activeTheme = SLIDESHOW_THEMES[deck.themeId] ?? SLIDESHOW_THEMES.midnight;
  const totalDurationSec = useMemo(() => getSlideshowTotalDurationSec(deck.slides), [deck.slides]);

  // Draw active slide live on the 9:16 canvas preview
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !activeSlide) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawSlideToCanvas(
      ctx,
      activeSlide,
      safeIndex,
      deck.slides.length,
      deck.title,
      activeTheme,
      canvas.width,
      canvas.height
    );
  }, [activeSlide, safeIndex, deck.slides.length, deck.title, activeTheme]);

  // Auto-advance slideshow when playing
  useEffect(() => {
    if (!isPlaying || !activeSlide || deck.slides.length <= 1) return;
    const ms = Math.max(1500, (Number(activeSlide.durationSec) || 3.5) * 1000);
    const timer = window.setTimeout(() => {
      setActiveIndex((prev) => (prev + 1) % deck.slides.length);
    }, ms);
    return () => window.clearTimeout(timer);
  }, [isPlaying, activeSlide, deck.slides.length]);

  function handleSelectTheme(nextTheme: SlideshowThemeId) {
    setThemeId(nextTheme);
    setDeck((prev) => ({ ...prev, themeId: nextTheme }));
  }

  function handleUpdateSlide(idx: number, patch: Partial<SlideshowSlide>) {
    setDeck((prev) => ({
      ...prev,
      slides: prev.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  }

  function handleAddSlide() {
    if (deck.slides.length >= 8) return;
    const newSlide: SlideshowSlide = {
      id: `slide-${Date.now()}`,
      role: 'question',
      badge: isAr ? 'نقطة إضافية' : 'KEY POINT',
      headline: isAr ? 'سؤال إضافي للتأمل' : 'Another angle to consider',
      body: isAr
        ? 'أضف فكرة مختصرة وواضحة تدعم توازن النقاش.'
        : 'Add a concise, neutral point that rounds out the conversation.',
      durationSec: 4,
    };
    setDeck((prev) => ({ ...prev, slides: [...prev.slides, newSlide] }));
    setActiveIndex(deck.slides.length);
  }

  function handleDeleteSlide(idx: number) {
    if (deck.slides.length <= 2) return;
    setDeck((prev) => ({
      ...prev,
      slides: prev.slides.filter((_, i) => i !== idx),
    }));
    setActiveIndex((prev) => Math.max(0, Math.min(prev, deck.slides.length - 2)));
  }

  function handleMoveSlide(fromIdx: number, direction: -1 | 1) {
    const toIdx = fromIdx + direction;
    if (toIdx < 0 || toIdx >= deck.slides.length) return;
    setDeck((prev) => ({
      ...prev,
      slides: reorderSlides(prev.slides, fromIdx, toIdx),
    }));
    setActiveIndex(toIdx);
  }

  async function handleGenerateSlideshow() {
    setGenerating(true);
    setIsPlaying(false);
    const offlineFallback = buildOfflineSlideshowDeck({
      source,
      campaignTopics,
      topicFocus: winningTheme,
      language,
      slideCount,
      themeId,
    });

    try {
      const response = await fetch('/api/generate-slideshow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceTitle: source?.title ?? subject.headline,
          category: subject.category,
          subjectSummary: `${subject.summary}\nKey points: ${subject.keyPoints.join('; ')}`,
          topicLabel: subject.linkedTopicLabel,
          language,
          slideCount,
          themeId,
          requiredHashtags: subject.requiredHashtags,
          bannedWords,
        }),
      });

      let payload: unknown = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg =
          typeof (payload as { error?: unknown })?.error === 'string'
            ? (payload as { error: string }).error
            : `HTTP ${response.status}`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          setDeck(offlineFallback);
          setActiveIndex(0);
          onNotify(
            isAr
              ? 'تم توليد السلايدشو محلياً من موضوع المصدر.'
              : 'Generated slideshow locally from source summary.',
            'info'
          );
          return;
        }
        throw new Error(errMsg);
      }

      const normalized = normalizeSlideshowDeck(payload, offlineFallback);
      setDeck(normalized);
      setActiveIndex(0);
      onNotify(
        isAr
          ? `تم توليد ${normalized.slides.length} شرائح بنجاح.`
          : `Generated ${normalized.slides.length} neutral 9:16 slides.`,
        'success'
      );
    } catch {
      setDeck(offlineFallback);
      setActiveIndex(0);
      onNotify(
        isAr
          ? 'تم توليد السلايدشو محلياً بنجاح.'
          : 'Generated slideshow offline from source details.',
        'info'
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleDownloadCurrentPng() {
    if (!activeSlide) return;
    try {
      const png = await renderSlideToPngBlob(activeSlide, safeIndex, deck.slides.length, deck);
      downloadBlob(`clipflow-slide-${String(safeIndex + 1).padStart(2, '0')}.png`, png);
      onNotify(
        isAr ? `تم تحميل الشريحة ${safeIndex + 1} (PNG).` : `Downloaded slide ${safeIndex + 1} (1080×1920 PNG).`,
        'success'
      );
    } catch {
      onNotify(isAr ? 'تعذر تصدير الصورة.' : 'Could not export PNG slide.', 'error');
    }
  }

  async function handleDownloadZip() {
    setExportingZip(true);
    try {
      const name = await exportSlideshowZip(deck);
      onNotify(
        isAr
          ? `تم تحميل ${deck.slides.length} شرائح في ${name}`
          : `Downloaded ${name} (${deck.slides.length} PNG slides + caption).`,
        'success'
      );
    } catch {
      onNotify(isAr ? 'تعذر إنشاء ملف ZIP.' : 'Could not export slideshow ZIP.', 'error');
    } finally {
      setExportingZip(false);
    }
  }

  async function handleExportWebm() {
    setExportingWebm(true);
    setWebmProgress(0);
    setIsPlaying(false);
    try {
      const blob = await renderSlideshowToWebmBlob(deck, (pct) => setWebmProgress(pct));
      downloadBlob(`clipflow-slideshow-${Date.now()}.webm`, blob);
      onNotify(
        isAr ? 'تم تصدير فيديو السلايدشو WebM.' : 'Exported 9:16 slideshow video (.webm).',
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not export WebM slideshow video.',
        'error'
      );
    } finally {
      setExportingWebm(false);
      setWebmProgress(0);
    }
  }

  async function handleCopyCaption() {
    try {
      await navigator.clipboard.writeText(`${deck.caption}`);
      onNotify(isAr ? 'تم نسخ الوصف والهاشتاجات.' : 'Copied caption & hashtags.', 'success');
    } catch {
      onNotify(isAr ? 'تعذر النسخ التلقائي.' : 'Could not copy caption automatically.', 'error');
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 space-y-4">
        {/* Auto-detected "What this Debate/Campaign is about" card */}
        <div
          id="slideshow-about-card"
          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#0D0E10]/80 p-3.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-neutral-900 dark:text-neutral-100">
              <Info className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              {subject.category === 'campaign'
                ? isAr
                  ? 'عن ماذا تدور هذه الحملة؟'
                  : 'What this campaign is about'
                : isAr
                  ? 'عن ماذا يدور هذا النقاش؟'
                  : 'What this debate is about'}
            </div>
            <span
              dir="ltr"
              className="px-1.5 py-0.5 rounded bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] text-[10px] font-mono font-semibold"
            >
              {subject.linkedTopicTag}
            </span>
          </div>
          <p dir="auto" className="bidi-text text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
            {subject.summary}
          </p>
          {subject.keyPoints.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {subject.keyPoints.map((pt, idx) => (
                <span
                  key={idx}
                  dir="auto"
                  className="bidi-text px-2 py-0.5 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300"
                >
                  {pt}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Generation controls */}
        <div className="rounded-xl border border-[#E8590C]/30 bg-[#E8590C]/[0.04] dark:bg-[#E8590C]/[0.08] p-3.5 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="ss-lang" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'اللغة' : 'Language'}
              </label>
              <select
                id="ss-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'both' | 'en' | 'ar')}
                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              >
                <option value="both">EN + AR</option>
                <option value="en">English</option>
                <option value="ar">Darija / AR</option>
              </select>
            </div>
            <div>
              <label htmlFor="ss-count" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'عدد الشرائح' : 'Slides'}
              </label>
              <select
                id="ss-count"
                value={slideCount}
                onChange={(e) => setSlideCount(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
              >
                {[4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    {n} {isAr ? 'شرائح' : 'slides'}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1 flex items-end">
              <button
                type="button"
                id="ss-generate-btn"
                onClick={handleGenerateSlideshow}
                disabled={generating}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {generating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {generating
                  ? isAr
                    ? 'جاري التوليد...'
                    : 'Generating...'
                  : isAr
                    ? 'توليد سلايدشو'
                    : 'Generate Slideshow'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
              {isAr ? 'القالب:' : 'Style:'}
            </span>
            {SLIDESHOW_THEME_LIST.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => handleSelectTheme(t.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                  deck.themeId === t.id
                    ? 'border-[#E8590C] bg-white dark:bg-[#15171A] text-neutral-900 dark:text-white'
                    : 'border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-[#0D0E10]/60 text-neutral-600 dark:text-neutral-400 hover:border-neutral-400'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full border border-black/15"
                  style={{ backgroundColor: t.accent }}
                  aria-hidden="true"
                />
                {isAr ? t.labelAr : t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Slide strip selector */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
              {isAr
                ? `الشرائح (${deck.slides.length}) · ${totalDurationSec}ث`
                : `Slides (${deck.slides.length}) · ${totalDurationSec}s total`}
            </span>
            <button
              type="button"
              onClick={handleAddSlide}
              disabled={deck.slides.length >= 8}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              {isAr ? 'إضافة شريحة' : 'Add slide'}
            </button>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {deck.slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActiveIndex(idx);
                  setIsPlaying(false);
                }}
                className={`shrink-0 w-28 rounded-lg border px-2.5 py-2 text-start transition-colors cursor-pointer ${
                  idx === safeIndex
                    ? 'border-[#E8590C] bg-[#E8590C]/10 text-neutral-900 dark:text-white'
                    : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D0E10] text-neutral-600 dark:text-neutral-400 hover:border-neutral-400'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span>{String(idx + 1).padStart(2, '0')}</span>
                  <span>{s.durationSec}s</span>
                </div>
                <div dir="auto" className="bidi-text text-[11px] font-semibold truncate mt-0.5">
                  {s.headline || s.badge}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Active slide editor */}
        {activeSlide && (
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D0E10] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                {isAr
                  ? `تعديل الشريحة ${safeIndex + 1} من ${deck.slides.length}`
                  : `Edit Slide ${safeIndex + 1} of ${deck.slides.length}`}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleMoveSlide(safeIndex, -1)}
                  disabled={safeIndex === 0}
                  aria-label="Move slide earlier"
                  className="p-1 rounded border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveSlide(safeIndex, 1)}
                  disabled={safeIndex === deck.slides.length - 1}
                  aria-label="Move slide later"
                  className="p-1 rounded border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSlide(safeIndex)}
                  disabled={deck.slides.length <= 2}
                  aria-label="Delete slide"
                  className="p-1 rounded border border-neutral-200 dark:border-neutral-700 text-red-600 dark:text-red-400 disabled:opacity-35 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                  {isAr ? 'الوسم' : 'Badge label'}
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={activeSlide.badge}
                  onChange={(e) => handleUpdateSlide(safeIndex, { badge: e.target.value })}
                  className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                  {isAr ? 'المدة (ث)' : 'Duration (s)'}
                </label>
                <input
                  type="number"
                  min={2}
                  max={8}
                  step={0.5}
                  value={activeSlide.durationSec}
                  onChange={(e) =>
                    handleUpdateSlide(safeIndex, {
                      durationSec: Math.min(8, Math.max(2, Number(e.target.value) || 3.5)),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#15171A] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                {isAr ? 'العنوان' : 'Headline'}
              </label>
              <input
                type="text"
                dir="auto"
                value={activeSlide.headline}
                onChange={(e) => handleUpdateSlide(safeIndex, { headline: e.target.value })}
                className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#15171A] text-sm font-semibold text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                {isAr ? 'المحتوى' : 'Body copy'}
              </label>
              <textarea
                rows={3}
                dir="auto"
                value={activeSlide.body}
                onChange={(e) => handleUpdateSlide(safeIndex, { body: e.target.value })}
                className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                {isAr ? 'سطر سفلي (اختياري)' : 'Footer note (optional)'}
              </label>
              <input
                type="text"
                dir="auto"
                value={activeSlide.footerNote ?? ''}
                onChange={(e) => handleUpdateSlide(safeIndex, { footerNote: e.target.value })}
                placeholder={isAr ? 'مثال: اسحب للمتابعة أو هاشتاجات' : 'e.g. Swipe to explore or hashtags'}
                className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>
        )}

        {/* Post caption & copy button */}
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10]/60 p-3 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
              {isAr ? 'الوصف الجاهز للنشر' : 'Ready-to-post caption'}
            </div>
            <p dir="auto" className="bidi-text text-xs text-neutral-600 dark:text-neutral-400">
              {deck.caption}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyCaption}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            {isAr ? 'نسخ' : 'Copy'}
          </button>
        </div>
      </div>

      {/* Right column: 9:16 live preview + playback + exports */}
      <div className="lg:col-span-5 flex flex-col items-center gap-3.5">
        <div className="w-full max-w-[300px] aspect-[9/16] rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 shadow-lg bg-[#0F1218]">
          <canvas
            ref={previewCanvasRef}
            width={540}
            height={960}
            className="w-full h-full block"
          />
        </div>

        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setActiveIndex((prev) => (prev - 1 + deck.slides.length) % deck.slides.length);
            }}
            aria-label="Previous slide"
            className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold cursor-pointer"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying
              ? isAr
                ? 'إيقاف'
                : 'Pause'
              : isAr
                ? 'معاينة تلقائية'
                : 'Auto-play'}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setActiveIndex((prev) => (prev + 1) % deck.slides.length);
            }}
            aria-label="Next slide"
            className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="w-full max-w-[300px] space-y-2">
          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={exportingZip}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            {exportingZip ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Archive className="w-4 h-4" aria-hidden="true" />
            )}
            {exportingZip
              ? isAr
                ? 'جاري تجهيز ZIP...'
                : 'Packing ZIP...'
              : isAr
                ? `تحميل كل الشرائح (${deck.slides.length} PNG ZIP)`
                : `Download All Slides (${deck.slides.length} PNG ZIP)`}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDownloadCurrentPng}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {isAr ? 'هذه الشريحة PNG' : 'Slide PNG'}
            </button>
            <button
              type="button"
              onClick={handleExportWebm}
              disabled={exportingWebm}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-60 text-xs font-semibold cursor-pointer"
            >
              {exportingWebm ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Film className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              )}
              {exportingWebm
                ? `${webmProgress}%`
                : isAr
                  ? 'تصدير فيديو WebM'
                  : 'Export WebM'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
