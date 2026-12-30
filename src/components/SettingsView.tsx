import { useMemo, useRef, useState } from 'react';
import {
  Download,
  Globe,
  Link2,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BANNED_WORD_GROUPS,
  DEFAULT_BANNED_WORDS,
  NEUTRAL_REPLACEMENTS,
  TOPIC_META,
} from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  CustomTopic,
  SourceItem,
  ThemePreference,
  UiLanguage,
  WinningTopicResult,
} from '../types/clipflow';
import { normalizeCustomTopic } from '../utils/campaignTopics';
import { checkNeutrality } from '../utils/clipflow';
import type { CopyBundle } from '../utils/i18n';
import {
  classifySourceCategory,
  findBestSourceForTheme,
  resolveWeeklyThemeFromSource,
} from '../utils/sourceCategories';
import { downloadJson, readJsonFile } from '../utils/storage';
import { AndroidAppSection } from './AndroidAppSection';
import { SettingsAutomationSection } from './SettingsAutomationSection';
import { SettingsIntegrationsSection } from './SettingsIntegrationsSection';
import { SettingsWhopSection } from './SettingsWhopSection';

interface SettingsViewProps {
  settings: ClipFlowSettings;
  sources?: SourceItem[];
  clips?: ClipItem[];
  campaignTopics?: CustomTopic[];
  winner: WinningTopicResult;
  copy: CopyBundle;
  onUpdateSettings: (next: ClipFlowSettings) => void;
  onAddCampaignTopics?: (topics: CustomTopic[]) => void;
  onRemoveCampaignTopic?: (topicId: string) => void;
  onResetAllDemoData: () => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

const THEME_OPTIONS: ThemePreference[] = ['any', 'cosmos', 'evolution', 'morality', 'miracles'];
const UI_LANGUAGE_OPTIONS: Array<{ id: UiLanguage; label: string }> = [
  { id: 'bilingual', label: 'Bilingual' },
  { id: 'en', label: 'English' },
  { id: 'ar', label: 'العربية' },
];

export function SettingsView({
  settings,
  sources = [],
  clips = [],
  campaignTopics = [],
  winner,
  copy,
  onUpdateSettings,
  onAddCampaignTopics,
  onRemoveCampaignTopic,
  onResetAllDemoData,
  onNotify,
}: SettingsViewProps) {
  const isAr = settings.uiLanguage === 'ar';
  const [newWord, setNewWord] = useState('');
  const [newCampaignTopic, setNewCampaignTopic] = useState('');
  const [replaceFrom, setReplaceFrom] = useState('');
  const [replaceTo, setReplaceTo] = useState('');
  const [testPhrase, setTestPhrase] = useState('Can science explain where the universe came from?');
  const [timesInput, setTimesInput] = useState(settings.publishTimes.join(', '));
  const [confirmReset, setConfirmReset] = useState(false);

  function handleAddCampaignTopic(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newCampaignTopic.trim();
    if (!cleaned) return;
    const normalized = normalizeCustomTopic({ label: cleaned });
    if (!normalized) {
      onNotify(
        isAr ? 'أدخل اسم موضوع أطول (3 أحرف على الأقل).' : 'Enter a topic name (at least 3 characters).',
        'info'
      );
      return;
    }
    if (campaignTopics.some((t) => t.id === normalized.id || t.tag === normalized.tag)) {
      onNotify(
        isAr ? 'هذا الموضوع موجود بالفعل.' : `"${normalized.label}" is already saved.`,
        'info'
      );
      setNewCampaignTopic('');
      return;
    }
    onAddCampaignTopics?.([normalized]);
    setNewCampaignTopic('');
    onNotify(
      isAr ? `تمت إضافة موضوع ${normalized.labelAr}.` : `Added campaign topic ${normalized.tag}.`,
      'success'
    );
  }

  const themeFileRef = useRef<HTMLInputElement>(null);

  const testResult = useMemo(
    () =>
      checkNeutrality(
        testPhrase,
        '',
        settings.bannedWords,
        settings.neutralReplacements
      ),
    [testPhrase, settings.bannedWords, settings.neutralReplacements]
  );

  const replacementEntries = useMemo(
    () => Object.entries(settings.neutralReplacements),
    [settings.neutralReplacements]
  );

  function handleAddWord(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newWord.trim();
    if (!cleaned) return;
    if (settings.bannedWords.some((w) => w.toLowerCase() === cleaned.toLowerCase())) {
      onNotify(`"${cleaned}" ${isAr ? 'موجودة بالفعل.' : 'is already in the banned list.'}`, 'info');
      setNewWord('');
      return;
    }
    onUpdateSettings({
      ...settings,
      bannedWords: [cleaned, ...settings.bannedWords],
    });
    setNewWord('');
    onNotify(isAr ? `تمت إضافة "${cleaned}".` : `Added "${cleaned}" to banned words.`, 'success');
  }

  function handleRemoveWord(word: string) {
    onUpdateSettings({
      ...settings,
      bannedWords: settings.bannedWords.filter((w) => w !== word),
    });
  }

  function handleResetWords() {
    onUpdateSettings({
      ...settings,
      bannedWords: [...DEFAULT_BANNED_WORDS],
    });
    onNotify(
      isAr
        ? `تمت استعادة ${DEFAULT_BANNED_WORDS.length} كلمة افتراضية.`
        : `Restored default ${DEFAULT_BANNED_WORDS.length} banned words.`,
      'info'
    );
  }

  function handleAddReplacement(e: React.FormEvent) {
    e.preventDefault();
    const bad = replaceFrom.trim();
    const good = replaceTo.trim();
    if (!bad || !good) {
      onNotify(
        isAr ? 'أدخل الكلمة الممنوعة والبديل المحايد.' : 'Enter both a banned phrase and its neutral replacement.',
        'error'
      );
      return;
    }
    onUpdateSettings({
      ...settings,
      neutralReplacements: {
        ...settings.neutralReplacements,
        [bad]: good,
      },
    });
    setReplaceFrom('');
    setReplaceTo('');
    onNotify(isAr ? `تم حفظ البديل: ${bad} → ${good}` : `Saved replacement: ${bad} → ${good}`, 'success');
  }

  function handleUpdateReplacementValue(key: string, nextValue: string) {
    onUpdateSettings({
      ...settings,
      neutralReplacements: {
        ...settings.neutralReplacements,
        [key]: nextValue,
      },
    });
  }

  function handleDeleteReplacement(key: string) {
    const next = { ...settings.neutralReplacements };
    delete next[key];
    onUpdateSettings({
      ...settings,
      neutralReplacements: next,
    });
  }

  function handleResetReplacements() {
    onUpdateSettings({
      ...settings,
      neutralReplacements: { ...NEUTRAL_REPLACEMENTS },
    });
    onNotify(isAr ? 'تمت استعادة البدائل الافتراضية.' : 'Restored default neutral replacements.', 'info');
  }

  function handleSaveTimes() {
    const parsed = timesInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => /^\d{1,2}:\d{2}$/.test(t));
    if (parsed.length === 0) {
      onNotify(
        isAr
          ? 'أدخل أوقات صحيحة بصيغة HH:MM مفصولة بفاصلة.'
          : 'Enter valid HH:MM times separated by commas (e.g. 12:00, 18:00, 21:00).',
        'error'
      );
      return;
    }
    onUpdateSettings({ ...settings, publishTimes: parsed });
    onNotify(isAr ? `تم حفظ الأوقات: ${parsed.join(', ')}` : `Saved publish times: ${parsed.join(', ')}.`, 'success');
  }

  function handleExportThemeJson() {
    downloadJson('theme.json', {
      theme: settings.theme,
      winner: winner.theme,
      comments: winner.comments,
      totals: winner.totals,
      updated: new Date().toISOString(),
    });
    onNotify(isAr ? `تم تصدير theme.json (${settings.theme}).` : `Exported theme.json (${settings.theme}).`, 'success');
  }

  async function handleImportThemeJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = (await readJsonFile(file)) as { theme?: string };
      if (!data.theme || !THEME_OPTIONS.includes(data.theme as ThemePreference)) {
        throw new Error('theme.json must include "theme": any | cosmos | evolution | morality | miracles.');
      }
      onUpdateSettings({ ...settings, theme: data.theme as ThemePreference });
      onNotify(isAr ? `تم استيراد theme.json: ${data.theme}.` : `Imported theme.json: ${data.theme}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid theme.json', 'error');
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
            {copy.settingsTitle}
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {copy.settingsSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
          <div
            role="group"
            aria-label={copy.uiLanguageLabel}
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-neutral-200/70 dark:bg-neutral-900"
          >
            <Globe className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 mx-1.5" aria-hidden="true" />
            {UI_LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={settings.uiLanguage === opt.id}
                onClick={() => onUpdateSettings({ ...settings, uiLanguage: opt.id })}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  settings.uiLanguage === opt.id
                    ? 'bg-white dark:bg-[#1D2025] text-neutral-900 dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-neutral-200/70 dark:bg-neutral-900">
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, colorMode: 'light' })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                settings.colorMode === 'light'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              {copy.lightMode}
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, colorMode: 'dark' })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                settings.colorMode === 'dark'
                  ? 'bg-[#1D2025] text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              {copy.darkMode}
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
              {copy.weeklyThemeTitle}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {copy.weeklyThemeHint} · {copy.winnerLabel}:{' '}
              {isAr && winner.theme !== 'any' ? TOPIC_META[winner.theme].labelAr : winner.label}{' '}
              <span dir="ltr" className="font-mono tabular-nums">
                ({winner.comments} {copy.commentsLabel})
              </span>
            </p>
          </div>

          <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="weekly-theme-source"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200"
              >
                <Link2 className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                {isAr
                  ? 'ربط الموضوع الأسبوعي بنقاش أو حملة'
                  : 'Link Weekly theme to Debate or Campaign'}
              </label>
              <button
                type="button"
                id="weekly-theme-auto-sync"
                onClick={() => {
                  const best = findBestSourceForTheme(sources, winner.theme, campaignTopics);
                  if (!best) return;
                  const resolved = resolveWeeklyThemeFromSource(best, campaignTopics, winner.theme);
                  onUpdateSettings({
                    ...settings,
                    theme: resolved.theme,
                    weeklyThemeSourceId: best.id,
                  });
                  onNotify(
                    isAr
                      ? `تم ربط الموضوع الأسبوعي تلقائياً بـ "${best.title}".`
                      : `Auto-linked weekly theme to "${best.title}" (${resolved.tag}).`,
                    'success'
                  );
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E8590C]/35 text-[11px] font-semibold text-[#C2410C] dark:text-[#FB923C] hover:bg-[#E8590C]/10 cursor-pointer"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                {isAr ? 'ربط تلقائي' : 'Auto-link'}
              </button>
            </div>
            <select
              id="weekly-theme-source"
              value={settings.weeklyThemeSourceId ?? ''}
              onChange={(e) => {
                const nextId = e.target.value;
                if (!nextId) {
                  onUpdateSettings({ ...settings, weeklyThemeSourceId: undefined });
                  return;
                }
                const nextSrc = sources.find((s) => s.id === nextId);
                if (!nextSrc) return;
                const resolved = resolveWeeklyThemeFromSource(nextSrc, campaignTopics, winner.theme);
                onUpdateSettings({
                  ...settings,
                  theme: resolved.theme,
                  weeklyThemeSourceId: nextSrc.id,
                });
                onNotify(
                  isAr
                    ? `تم ضبط الموضوع الأسبوعي تلقائياً من "${nextSrc.title}".`
                    : `Weekly theme linked to "${nextSrc.title}" → ${resolved.label}.`,
                  'success'
                );
              }}
              className="w-full px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="">
                {isAr ? 'تلقائي حسب الفائز بالتعليقات' : 'Auto (match winning comment theme)'}
              </option>
              {sources
                .filter((s) => s.permission)
                .map((s) => {
                  const cat = classifySourceCategory(s);
                  const prefix = cat === 'debate' ? (isAr ? '[نقاش]' : '[Debate]') : isAr ? '[حملة]' : '[Campaign]';
                  return (
                    <option key={s.id} value={s.id}>
                      {prefix} {s.title}
                    </option>
                  );
                })}
            </select>
            {(() => {
              const linkedSource = settings.weeklyThemeSourceId
                ? sources.find((s) => s.id === settings.weeklyThemeSourceId) ?? null
                : null;
              if (!linkedSource) return null;
              const resolved = resolveWeeklyThemeFromSource(linkedSource, campaignTopics, winner.theme);
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-600 dark:text-neutral-400">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                        resolved.category === 'debate'
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300'
                      }`}
                    >
                      {resolved.category === 'debate' ? (isAr ? 'نقاش' : 'Debate') : isAr ? 'حملة' : 'Campaign'}
                    </span>
                    <span dir="auto" className="bidi-text truncate">
                      {linkedSource.title}
                    </span>
                  </span>
                  <span dir="ltr" className="font-mono text-[#C2410C] dark:text-[#FB923C] font-semibold shrink-0">
                    {resolved.tag}
                  </span>
                </div>
              );
            })()}
          </div>

          <div className="flex flex-wrap gap-2">
            {THEME_OPTIONS.map((t) => {
              const active = settings.theme === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    const matched = findBestSourceForTheme(sources, t, campaignTopics);
                    onUpdateSettings({
                      ...settings,
                      theme: t,
                      weeklyThemeSourceId: t === 'any' ? undefined : matched?.id ?? settings.weeklyThemeSourceId,
                    });
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#E8590C] border-[#E8590C] text-white'
                      : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                  }`}
                >
                  {t === 'any'
                    ? isAr
                      ? 'أي موضوع'
                      : 'any'
                    : isAr
                      ? TOPIC_META[t].labelAr
                      : `${t} · ${TOPIC_META[t].labelAr}`}
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                {isAr ? 'مواضيع الحملات المحفوظة' : 'Campaign topics'}
                <span dir="ltr" className="ms-1.5 font-mono text-[11px] font-normal text-neutral-500">
                  ({campaignTopics.length})
                </span>
              </div>
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                {isAr ? 'تُضاف تلقائياً من الحملات' : 'Auto-added from imported campaigns'}
              </span>
            </div>

            {campaignTopics.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {isAr
                  ? 'لا توجد مواضيع حملات بعد. استورد حملة أو أضف موضوعاً يدوياً.'
                  : 'No campaign topics yet. Import a campaign in Sources or add one below.'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {campaignTopics.map((ct) => (
                  <span
                    key={ct.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E8590C]/25 bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] text-[11px] font-medium"
                  >
                    <span>{isAr ? ct.labelAr : ct.label}</span>
                    <span dir="ltr" className="font-mono text-[10px] opacity-80">
                      {ct.tag}
                    </span>
                    {onRemoveCampaignTopic && (
                      <button
                        type="button"
                        onClick={() => onRemoveCampaignTopic(ct.id)}
                        aria-label={`Remove ${ct.label}`}
                        className="p-0.5 rounded hover:bg-[#E8590C]/20 cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            <form onSubmit={handleAddCampaignTopic} className="flex items-center gap-2">
              <input
                type="text"
                dir="auto"
                value={newCampaignTopic}
                onChange={(e) => setNewCampaignTopic(e.target.value)}
                placeholder={isAr ? 'إضافة موضوع حملة جديد...' : 'Add custom campaign topic (e.g. AI Ethics)...'}
                className="bidi-text flex-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                {isAr ? 'إضافة' : 'Add topic'}
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoTopicLock}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, autoTopicLock: e.target.checked })
                }
                className="w-4 h-4 accent-[#E8590C]"
              />
              {isAr
                ? 'قفل الموضوع الفائز تلقائياً حسب التعليقات'
                : 'Auto-lock winning topic from comments'}
            </label>

            <select
              aria-label="Topic comment ranking window"
              value={settings.topicWindowDays}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  topicWindowDays: Number(e.target.value),
                })
              }
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
            >
              {[1, 3, 7, 14, 30].map((days) => (
                <option key={days} value={days}>
                  {days}d window
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <input
              ref={themeFileRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportThemeJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleExportThemeJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {copy.exportThemeJson}
            </button>
            <button
              type="button"
              onClick={() => themeFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              {copy.importThemeJson}
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
              {copy.igScheduleTitle}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {copy.igScheduleHint}
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="ig-user-id" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {copy.igUserIdLabel}
              </label>
              <input
                id="ig-user-id"
                type="text"
                dir="ltr"
                value={settings.instagramUserId}
                onChange={(e) => onUpdateSettings({ ...settings, instagramUserId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-left text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="publish-times" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {copy.publishTimesLabel}
              </label>
              <div className="flex gap-2">
                <input
                  id="publish-times"
                  type="text"
                  dir="ltr"
                  value={timesInput}
                  onChange={(e) => setTimesInput(e.target.value)}
                  placeholder="12:00, 18:00, 21:00"
                  className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-left text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={handleSaveTimes}
                  className="px-3.5 py-2 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-semibold cursor-pointer"
                >
                  {copy.saveBtn}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-neutral-600 dark:text-neutral-400">
              <Sparkles className="w-4 h-4 text-[#E8590C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{copy.aiServerNotice}</span>
            </div>
          </div>
        </section>
      </div>

      <SettingsAutomationSection
        settings={settings}
        isAr={isAr}
        onUpdateSettings={onUpdateSettings}
        onNotify={onNotify}
      />

      <SettingsIntegrationsSection
        settings={settings}
        sources={sources}
        clips={clips}
        onUpdateSettings={onUpdateSettings}
        onNotify={onNotify}
      />

      <SettingsWhopSection isAr={isAr} onNotify={onNotify} />

      <AndroidAppSection isAr={isAr} onNotify={onNotify} />

      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              {copy.bannedWordsTitle}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 tabular-nums">
              <span dir="ltr" className="font-mono font-semibold">{settings.bannedWords.length}</span>{' '}
              {copy.bannedWordsHint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetWords}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.resetDefaults}
          </button>
        </div>

        <div className="space-y-2 pb-4 border-b border-neutral-200 dark:border-neutral-800">
          <label htmlFor="neutrality-tester" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
            {copy.testPhraseLabel}
          </label>
          <input
            id="neutrality-tester"
            type="text"
            dir="auto"
            value={testPhrase}
            onChange={(e) => setTestPhrase(e.target.value)}
            placeholder={isAr ? 'مثال: سحقو أو destroyed' : 'Try typing: سحقو or destroyed'}
            className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
          />
          <div
            dir="auto"
            className={`bidi-text text-xs font-medium ${
              testResult.ok
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {testResult.logMessage}
            {!testResult.ok && testResult.matches.some((m) => Boolean(m.suggestion)) && (
              <span className="mx-2 text-neutral-600 dark:text-neutral-300 font-normal">
                (
                {testResult.matches
                  .filter((m) => Boolean(m.suggestion))
                  .map((m) => `${m.word} → ${m.suggestion}`)
                  .join(' · ')}
                )
              </span>
            )}
          </div>
        </div>

        <form onSubmit={handleAddWord} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            dir="auto"
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            placeholder={copy.addBannedPlaceholder}
            aria-label={copy.addBannedPlaceholder}
            className="bidi-text flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {copy.addWordBtn}
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {settings.bannedWords.map((word) => (
            <span
              key={word}
              dir="auto"
              className="bidi-text inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs text-neutral-800 dark:text-neutral-200"
            >
              <span>{word}</span>
              <button
                type="button"
                onClick={() => handleRemoveWord(word)}
                aria-label={`Remove ${word}`}
                className="text-neutral-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>

        <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 space-y-1">
          <div className="font-semibold text-neutral-800 dark:text-neutral-200">{copy.categoriesCovered}</div>
          <div dir="ltr" className="text-start">
            {BANNED_WORD_GROUPS.map((g) => `${g.label} (${g.words.length})`).join(' · ')}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
              {copy.replacementsTitle}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 tabular-nums">
              <span dir="ltr" className="font-mono font-semibold">{replacementEntries.length}</span>{' '}
              {copy.replacementsHint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetReplacements}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.resetReplacements}
          </button>
        </div>

        <form onSubmit={handleAddReplacement} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="text"
            dir="auto"
            value={replaceFrom}
            onChange={(e) => setReplaceFrom(e.target.value)}
            placeholder={copy.replaceFromPlaceholder}
            aria-label={copy.replaceFromPlaceholder}
            className="bidi-text sm:col-span-5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
          />
          <input
            type="text"
            dir="auto"
            value={replaceTo}
            onChange={(e) => setReplaceTo(e.target.value)}
            placeholder={copy.replaceToPlaceholder}
            aria-label={copy.replaceToPlaceholder}
            className="bidi-text sm:col-span-5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
          />
          <button
            type="submit"
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.saveRuleBtn}
          </button>
        </form>

        <div className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80 rounded-lg border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          {replacementEntries.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
              {copy.noReplacements}
            </div>
          ) : (
            replacementEntries.map(([bad, good]) => (
              <div
                key={bad}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 bg-white dark:bg-[#15171A]"
              >
                <span
                  dir="auto"
                  className="bidi-text sm:w-44 shrink-0 text-xs font-semibold text-red-700 dark:text-red-400"
                >
                  {bad}
                </span>
                <span className="hidden sm:inline text-neutral-400 text-xs" aria-hidden="true">→</span>
                <input
                  type="text"
                  dir="auto"
                  value={good}
                  aria-label={`Neutral replacement for ${bad}`}
                  onChange={(e) => handleUpdateReplacementValue(bad, e.target.value)}
                  className="bidi-text flex-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={() => handleDeleteReplacement(bad)}
                  aria-label={`Delete replacement for ${bad}`}
                  className="p-1.5 rounded-md text-neutral-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 self-end sm:self-auto cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
            {copy.resetDemoTitle}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            {copy.resetDemoHint}
          </p>
        </div>

        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copy.resetDemoBtn}
          </button>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer"
            >
              {copy.cancel}
            </button>
            <button
              type="button"
              onClick={() => {
                onResetAllDemoData();
                setConfirmReset(false);
              }}
              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
            >
              {copy.confirmResetBtn}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
