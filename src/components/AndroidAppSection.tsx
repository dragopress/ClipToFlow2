import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  KeyRound,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  computeAndroidWorkflowProgress,
  createDefaultAndroidWorkflow,
  exportAndroidBuildKitZip,
  generateAssetLinksJson,
  isValidSha256Fingerprint,
  loadAndroidWorkflow,
  saveAndroidWorkflow,
  validateAndroidConfig,
  type AndroidChecklistState,
  type AndroidWorkflowConfig,
  type AndroidWorkflowStepId,
} from '../utils/androidWorkflow';
import { buildAndroidPackageCommands, normalizeAppOrigin } from '../utils/pwa';
import { downloadBlob } from '../utils/storage';
import { PWAInstallButton } from './PWAInstallButton';

interface AndroidAppSectionProps {
  isAr: boolean;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

const STEP_ICONS: Record<AndroidWorkflowStepId, typeof Smartphone> = {
  vision: Layers,
  icons: Smartphone,
  signing: KeyRound,
  build: FolderArchive,
  device_test: ShieldCheck,
  play_store: Play,
};

export function AndroidAppSection({ isAr, onNotify }: AndroidAppSectionProps) {
  const defaultOrigin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://your-app-domain.com';
  }, []);

  const [config, setConfig] = useState<AndroidWorkflowConfig>(() =>
    loadAndroidWorkflow(defaultOrigin)
  );
  const [activeStep, setActiveStep] = useState<AndroidWorkflowStepId>('vision');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  useEffect(() => {
    saveAndroidWorkflow(config);
  }, [config]);

  const progress = useMemo(() => computeAndroidWorkflowProgress(config), [config]);
  const validation = useMemo(() => validateAndroidConfig(config), [config]);
  const packageGuide = useMemo(
    () => buildAndroidPackageCommands(config.targetUrl || defaultOrigin),
    [config.targetUrl, defaultOrigin]
  );
  const assetLinksText = useMemo(
    () => JSON.stringify(generateAssetLinksJson(config), null, 2),
    [config]
  );
  const safeOrigin = normalizeAppOrigin(config.targetUrl) || defaultOrigin;

  const activeIndex = progress.steps.findIndex((s) => s.id === activeStep);

  function updateField<K extends keyof AndroidWorkflowConfig>(
    key: K,
    value: AndroidWorkflowConfig[K]
  ) {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }

  function toggleChecklist(key: keyof AndroidChecklistState) {
    setConfig((prev) => ({
      ...prev,
      checklist: {
        ...prev.checklist,
        [key]: !prev.checklist[key],
      },
    }));
  }

  function handleResetWorkflow() {
    const fresh = createDefaultAndroidWorkflow(defaultOrigin);
    setConfig(fresh);
    setActiveStep('vision');
    onNotify(
      isAr ? 'تمت إعادة ضبط مسار بناء أندرويد.' : 'Android build workflow reset.',
      'info'
    );
  }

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

  async function handleDownloadKit() {
    if (!validation.valid) {
      onNotify(
        isAr
          ? 'صحّح أخطاء الهوية أو الرابط أولاً قبل تحميل الحزمة.'
          : 'Fix the validation errors in App Vision / Signing before downloading.',
        'error'
      );
      return;
    }
    setExportingZip(true);
    try {
      const blob = await exportAndroidBuildKitZip(config, isAr);
      const slug =
        config.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
        'cliptoflow';
      downloadBlob(`${slug}-android-build-kit-v${config.versionName}.zip`, blob);
      onNotify(
        isAr
          ? 'تم تحميل حزمة بناء أندرويد (.zip) بنجاح.'
          : 'Downloaded Android build kit (.zip).',
        'success'
      );
    } catch {
      onNotify(
        isAr ? 'تعذر إنشاء ملف الحزمة.' : 'Could not generate the build kit ZIP.',
        'error'
      );
    } finally {
      setExportingZip(false);
    }
  }

  const deviceTestItems: Array<{
    key: keyof AndroidChecklistState;
    labelEn: string;
    labelAr: string;
  }> = [
    {
      key: 'pwaInstalledOnPhone',
      labelEn: 'Install the app on a real Android phone via Chrome',
      labelAr: 'تثبيت التطبيق على هاتف أندرويد حقيقي عبر Chrome',
    },
    {
      key: 'standaloneFullScreenVerified',
      labelEn: 'Confirm it launches full-screen without the browser address bar',
      labelAr: 'التأكد من فتح التطبيق بملء الشاشة بدون شريط المتصفح',
    },
    {
      key: 'offlineLaunchVerified',
      labelEn: 'Enable airplane mode and verify cached UI & offline notice appear',
      labelAr: 'تفعيل وضع الطيران والتأكد من فتح الواجهة وظهور تنبيه عدم الاتصال',
    },
    {
      key: 'shortcutsTested',
      labelEn: 'Long-press the app icon and test New Clip, Sources, Pipeline, Settings shortcuts',
      labelAr: 'الضغط المطول على الأيقونة وتجربة الاختصارات الأربعة',
    },
    {
      key: 'oauthRedirectTested',
      labelEn: 'Verify sign-in and Instagram / TikTok redirect callbacks return smoothly',
      labelAr: 'التحقق من عودة روابط تسجيل الدخول وربط الحسابات بسلاسة',
    },
  ];

  const playStoreItems: Array<{
    key: keyof AndroidChecklistState;
    labelEn: string;
    labelAr: string;
  }> = [
    {
      key: 'storeAssetsReady',
      labelEn: 'Prepare Play Store screenshots, feature graphic, and short description',
      labelAr: 'تجهيز لقطات الشاشة والوصف وصورة المتجر لـ Google Play',
    },
    {
      key: 'legalUrlsVerified',
      labelEn: 'Verify Privacy Policy (/privacy) and Terms (/terms) URLs load publicly',
      labelAr: 'التأكد من عمل روابط سياسة الخصوصية والشروط بشكل علني',
    },
    {
      key: 'aabUploadedInternal',
      labelEn: 'Upload signed .aab bundle to Google Play Internal Testing track',
      labelAr: 'رفع ملف .aab الموقّع إلى مسار الاختبار الداخلي في Google Play',
    },
    {
      key: 'playShaUpdated',
      labelEn: 'Update assetlinks.json with Google Play App Signing SHA-256 fingerprint',
      labelAr: 'تحديث assetlinks.json ببصمة SHA-256 من Google Play App Signing',
    },
  ];

  return (
    <section
      id="android-app-settings"
      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-5"
    >
      {/* Header */}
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
              {isAr ? 'مسار بناء نسخة أندرويد' : 'Android Build Workflow'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 max-w-xl">
              {isAr
                ? 'حوّل رؤية التطبيق إلى نسخة أندرويد جاهزة للتثبيت أو ملف APK/AAB لمتجر Google Play عبر 6 خطوات منظمة.'
                : 'Turn your app vision into an installable Android version, test APK, and Google Play AAB release in 6 guided steps.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <PWAInstallButton variant="card" isAr={isAr} onNotify={onNotify} />
          <button
            type="button"
            onClick={handleResetWorkflow}
            title={isAr ? 'إعادة ضبط المسار' : 'Reset workflow'}
            className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            aria-label={isAr ? 'إعادة ضبط المسار' : 'Reset workflow'}
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-neutral-700 dark:text-neutral-300">
            {isAr
              ? `تقدّم الإعداد: ${progress.completedCount} من ${progress.totalCount} خطوات`
              : `Release readiness: ${progress.completedCount} of ${progress.totalCount} steps ready`}
          </span>
          <span className="font-mono font-semibold text-[#E8590C] tabular-nums">
            {progress.percent}%
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#E8590C] transition-all duration-300"
            style={{ width: `${progress.percent}%` }}
          />
        </div>
      </div>

      {/* Step Navigation Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2" role="tablist">
        {progress.steps.map((step, idx) => {
          const Icon = STEP_ICONS[step.id];
          const isActive = step.id === activeStep;
          return (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              id={`android-step-tab-${step.id}`}
              onClick={() => setActiveStep(step.id)}
              className={`text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer flex flex-col gap-1 ${
                isActive
                  ? 'border-[#E8590C] bg-[#E8590C]/8 dark:bg-[#E8590C]/15'
                  : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10] hover:border-neutral-300 dark:hover:border-neutral-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-neutral-500 dark:text-neutral-400">
                  <Icon className="w-3 h-3" aria-hidden="true" />
                  {idx + 1}
                </span>
                {step.status === 'done' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : step.status === 'warning' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-neutral-300 dark:bg-neutral-600" aria-hidden="true" />
                )}
              </div>
              <span
                className={`text-[11px] font-semibold leading-tight ${
                  isActive
                    ? 'text-[#C2410C] dark:text-[#FB923C]'
                    : 'text-neutral-800 dark:text-neutral-200'
                }`}
              >
                {isAr ? step.titleAr : step.titleEn}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active Step Panel */}
      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10] p-4 space-y-4">
        {activeStep === 'vision' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                {isAr ? '1. تحديد هوية التطبيق والنسخة' : '1. Define App Vision & Package Identity'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isAr
                  ? 'هذه القيم تُستخدم داخل ملفات بناء أندرويد (twa-manifest.json و Google Play).'
                  : 'These values populate your Android TWA manifest, APK metadata, and Play Store configuration.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label htmlFor="android-app-name" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'اسم التطبيق' : 'App Name'}
                </label>
                <input
                  id="android-app-name"
                  type="text"
                  value={config.appName}
                  onChange={(e) => updateField('appName', e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="android-short-name" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'الاسم المختصر (≤ 12 حرفاً)' : 'Launcher Short Name (≤ 12 chars)'}
                </label>
                <input
                  id="android-short-name"
                  type="text"
                  maxLength={12}
                  value={config.shortName}
                  onChange={(e) => updateField('shortName', e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="android-package-id" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'معرّف الحزمة (Package ID)' : 'Android Package ID'}
                </label>
                <input
                  id="android-package-id"
                  type="text"
                  dir="ltr"
                  value={config.packageId}
                  onChange={(e) => updateField('packageId', e.target.value.toLowerCase())}
                  placeholder="com.cliptoflow.app"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm font-mono text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="android-version-name" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'رقم الإصدار (Version Name)' : 'Version Name'}
                </label>
                <input
                  id="android-version-name"
                  type="text"
                  dir="ltr"
                  value={config.versionName}
                  onChange={(e) => updateField('versionName', e.target.value)}
                  placeholder="1.0.0"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm font-mono text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="android-version-code" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'رمز الإصدار (Version Code)' : 'Version Code'}
                </label>
                <input
                  id="android-version-code"
                  type="number"
                  min={1}
                  step={1}
                  value={config.versionCode}
                  onChange={(e) =>
                    updateField('versionCode', Math.max(1, Math.round(Number(e.target.value) || 1)))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm font-mono text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="android-orientation" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'اتجاه الشاشة' : 'Orientation'}
                </label>
                <select
                  id="android-orientation"
                  value={config.orientation}
                  onChange={(e) =>
                    updateField('orientation', e.target.value === 'any' ? 'any' : 'portrait')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="portrait">{isAr ? 'عمودي (Portrait)' : 'Portrait'}</option>
                  <option value="any">{isAr ? 'تلقائي (Any)' : 'Any orientation'}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="android-target-url" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'الرابط المباشر للتطبيق (HTTPS)' : 'Live App URL (HTTPS)'}
                </label>
                <input
                  id="android-target-url"
                  type="url"
                  dir="ltr"
                  value={config.targetUrl}
                  onChange={(e) => updateField('targetUrl', e.target.value)}
                  placeholder="https://ais-pre-..."
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-sm font-mono text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label htmlFor="android-theme-color" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  {isAr ? 'لون شريط الحالة' : 'Theme Color'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="android-theme-color"
                    type="color"
                    value={config.themeColor}
                    onChange={(e) => {
                      updateField('themeColor', e.target.value.toUpperCase());
                      updateField('backgroundColor', e.target.value.toUpperCase());
                    }}
                    className="h-9 w-12 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] cursor-pointer"
                  />
                  <span className="font-mono text-xs text-neutral-700 dark:text-neutral-300" dir="ltr">
                    {config.themeColor}
                  </span>
                </div>
              </div>
            </div>

            {validation.errors.length > 0 && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 space-y-1">
                {validation.errors.map((err) => (
                  <p key={err}>• {err}</p>
                ))}
              </div>
            )}
          </div>
        )}

        {activeStep === 'icons' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                {isAr ? '2. التحقق من الأيقونات والاختصارات' : '2. Verify App Icons & Launcher Shortcuts'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isAr
                  ? 'تم توليد جميع المقاسات القياسية لأندرويد (بما في ذلك الأيقونة القابلة للقص الآمن Maskable).'
                  : 'All required Android and iOS PNG resolutions are generated and linked in manifest.webmanifest.'}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { src: '/pwa-192x192.png', label: '192×192 PNG', note: 'any' },
                { src: '/pwa-512x512.png', label: '512×512 PNG', note: 'any / Play Store' },
                { src: '/pwa-maskable-512x512.png', label: '512×512 Maskable', note: 'circle-safe' },
                { src: '/apple-touch-icon.png', label: '180×180 PNG', note: 'iOS Safari' },
              ].map((icon) => (
                <div
                  key={icon.src}
                  className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-3 flex flex-col items-center gap-2 text-center"
                >
                  <img
                    src={icon.src}
                    alt={icon.label}
                    className={`w-14 h-14 border border-neutral-200 dark:border-neutral-700 ${
                      icon.note === 'circle-safe' ? 'rounded-full' : 'rounded-xl'
                    }`}
                  />
                  <div>
                    <p className="text-[11px] font-semibold text-neutral-900 dark:text-neutral-100">
                      {icon.label}
                    </p>
                    <p className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                      {icon.note}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-3">
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-2">
                {isAr ? 'اختصارات الضغط المطوّل على أيقونة أندرويد:' : 'Android long-press launcher shortcuts:'}
              </p>
              <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                {['/?action=new-clip (New Clip)', '/?screen=sources (Sources)', '/?screen=pipeline (Pipeline)', '/?screen=settings (Settings)'].map((s) => (
                  <span
                    key={s}
                    dir="ltr"
                    className="px-2 py-1 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeStep === 'signing' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                {isAr ? '3. بصمة التوقيع وربط النطاق (assetlinks.json)' : '3. Signing Fingerprint & Digital Asset Links'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isAr
                  ? 'أضف بصمة SHA-256 من مفتاح التوقيع أو من Google Play لإخفاء شريط عنوان المتصفح بالكامل.'
                  : 'Optional before your first test build. Paste your SHA-256 certificate fingerprint to verify domain ownership and remove the browser bar.'}
              </p>
            </div>

            <div>
              <label htmlFor="android-sha256" className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'بصمة SHA-256 (اختيارية الآن)' : 'SHA-256 Cert Fingerprint (optional now)'}
              </label>
              <input
                id="android-sha256"
                type="text"
                dir="ltr"
                value={config.sha256Fingerprint}
                onChange={(e) => updateField('sha256Fingerprint', e.target.value.toUpperCase())}
                placeholder="AA:BB:CC:DD:... (32 hex pairs)"
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-mono text-neutral-900 dark:text-neutral-100"
              />
              {config.sha256Fingerprint.trim() && !isValidSha256Fingerprint(config.sha256Fingerprint) && (
                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  {isAr
                    ? 'يجب أن تتكون البصمة من 32 ثنائي ست عشري مفصولة بنقطتين رأسيتين (:).'
                    : 'Expected 32 colon-separated hex pairs (e.g. AA:BB:CC:...).'}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-neutral-200 dark:border-neutral-800">
                <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400" dir="ltr">
                  /.well-known/assetlinks.json
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('assetlinks', assetLinksText)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  {copiedKey === 'assetlinks' ? (
                    <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                  {isAr ? 'نسخ' : 'Copy'}
                </button>
              </div>
              <pre
                dir="ltr"
                className="p-3 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 overflow-x-auto max-h-44"
              >
                {assetLinksText}
              </pre>
            </div>
          </div>
        )}

        {activeStep === 'build' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                  {isAr ? '4. تحميل حزمة البناء وإصدار APK / AAB' : '4. Export Build Kit & Generate APK / AAB'}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {isAr
                    ? 'حمّل ملفات الإعداد الكاملة (twa-manifest + GitHub Actions + الدليل) أو استخدم PWABuilder مباشرة.'
                    : 'Download your ready-to-build ZIP kit (TWA manifest, assetlinks, GitHub Actions CI, and guide) or package online with PWABuilder.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  id="download-android-kit-btn"
                  disabled={exportingZip}
                  onClick={handleDownloadKit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  {isAr ? 'تحميل حزمة البناء (.zip)' : 'Download Build Kit (.zip)'}
                </button>
                <a
                  href={packageGuide.pwaBuilderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-100"
                >
                  PWABuilder
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="space-y-2">
              {[
                { key: 'manifest', label: 'Manifest URL', value: packageGuide.manifestUrl },
                { key: 'init', label: 'Bubblewrap Init', value: packageGuide.bubblewrapInitCmd },
                { key: 'build', label: 'Bubblewrap Build', value: packageGuide.bubblewrapBuildCmd },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      {item.label}
                    </span>
                    <code className="block truncate font-mono text-[11px] text-neutral-800 dark:text-neutral-200" dir="ltr">
                      {item.value}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(item.key, item.value)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                  >
                    {copiedKey === item.key ? (
                      <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                    {isAr ? 'نسخ' : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeStep === 'device_test' && (
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                {isAr ? '5. قائمة التحقق على هاتف أندرويد' : '5. Android Device QA Checklist'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isAr
                  ? 'علّم على كل خطوة بعد اختبارها على جهازك الفعلي.'
                  : 'Check off each verification item as you test on an Android device.'}
              </p>
            </div>
            <div className="space-y-2">
              {deviceTestItems.map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2.5 text-xs text-neutral-800 dark:text-neutral-200 cursor-pointer hover:border-[#E8590C]/60"
                >
                  <input
                    type="checkbox"
                    checked={config.checklist[item.key]}
                    onChange={() => toggleChecklist(item.key)}
                    className="mt-0.5 accent-[#E8590C] rounded cursor-pointer"
                  />
                  <span>{isAr ? item.labelAr : item.labelEn}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {activeStep === 'play_store' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
                {isAr ? '6. تجهيز النشر على متجر Google Play' : '6. Google Play Release Checklist'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isAr
                  ? 'الروابط القانونية المطلوبة جاهزة تلقائياً انطلاقاً من نطاق تطبيقك.'
                  : 'Required policy URLs are derived automatically from your target origin.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                { key: 'privacy', label: 'Privacy Policy URL', value: `${safeOrigin}/privacy` },
                { key: 'terms', label: 'Terms of Service URL', value: `${safeOrigin}/terms` },
              ].map((link) => (
                <div
                  key={link.key}
                  className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                      {link.label}
                    </span>
                    <span className="block truncate font-mono text-[11px] text-neutral-800 dark:text-neutral-200" dir="ltr">
                      {link.value}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(link.key, link.value)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                  >
                    {copiedKey === link.key ? (
                      <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              {playStoreItems.map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] px-3 py-2.5 text-xs text-neutral-800 dark:text-neutral-200 cursor-pointer hover:border-[#E8590C]/60"
                >
                  <input
                    type="checkbox"
                    checked={config.checklist[item.key]}
                    onChange={() => toggleChecklist(item.key)}
                    className="mt-0.5 accent-[#E8590C] rounded cursor-pointer"
                  />
                  <span>{isAr ? item.labelAr : item.labelEn}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Step Navigation Footer */}
        <div className="flex items-center justify-between pt-3 border-t border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            disabled={activeIndex <= 0}
            onClick={() => {
              if (activeIndex > 0) setActiveStep(progress.steps[activeIndex - 1].id);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-300 disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            {isAr ? 'الخطوة السابقة' : 'Previous'}
          </button>

          <span className="text-[11px] font-mono text-neutral-400">
            {activeIndex + 1} / {progress.totalCount}
          </span>

          <button
            type="button"
            disabled={activeIndex >= progress.totalCount - 1}
            onClick={() => {
              if (activeIndex < progress.totalCount - 1) {
                setActiveStep(progress.steps[activeIndex + 1].id);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold disabled:opacity-40 cursor-pointer"
          >
            {isAr ? 'الخطوة التالية' : 'Next step'}
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
