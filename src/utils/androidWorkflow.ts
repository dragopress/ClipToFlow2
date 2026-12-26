import JSZip from 'jszip';
import { normalizeAppOrigin } from './pwa';

export type AndroidWorkflowStepId =
  | 'vision'
  | 'icons'
  | 'signing'
  | 'build'
  | 'device_test'
  | 'play_store';

export interface AndroidChecklistState {
  pwaInstalledOnPhone: boolean;
  standaloneFullScreenVerified: boolean;
  offlineLaunchVerified: boolean;
  shortcutsTested: boolean;
  oauthRedirectTested: boolean;
  storeAssetsReady: boolean;
  legalUrlsVerified: boolean;
  aabUploadedInternal: boolean;
  playShaUpdated: boolean;
}

export interface AndroidWorkflowConfig {
  appName: string;
  shortName: string;
  packageId: string;
  versionName: string;
  versionCode: number;
  targetUrl: string;
  themeColor: string;
  backgroundColor: string;
  orientation: 'portrait' | 'any';
  sha256Fingerprint: string;
  checklist: AndroidChecklistState;
}

export interface AndroidValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface AndroidStepSummary {
  id: AndroidWorkflowStepId;
  titleEn: string;
  titleAr: string;
  status: 'done' | 'warning' | 'pending';
}

export interface AndroidWorkflowProgress {
  steps: AndroidStepSummary[];
  completedCount: number;
  totalCount: number;
  percent: number;
}

const STORAGE_KEY = 'clipflow_android_workflow_v1';

export const DEFAULT_ANDROID_CHECKLIST: AndroidChecklistState = {
  pwaInstalledOnPhone: false,
  standaloneFullScreenVerified: false,
  offlineLaunchVerified: false,
  shortcutsTested: false,
  oauthRedirectTested: false,
  storeAssetsReady: false,
  legalUrlsVerified: false,
  aabUploadedInternal: false,
  playShaUpdated: false,
};

export function createDefaultAndroidWorkflow(rawOrigin = ''): AndroidWorkflowConfig {
  const safeOrigin = normalizeAppOrigin(rawOrigin) || 'https://your-app-domain.com';
  return {
    appName: 'ClipFlow',
    shortName: 'ClipFlow',
    packageId: 'com.cliptoflow.app',
    versionName: '1.0.0',
    versionCode: 1,
    targetUrl: safeOrigin,
    themeColor: '#0B0E13',
    backgroundColor: '#0B0E13',
    orientation: 'portrait',
    sha256Fingerprint: '',
    checklist: { ...DEFAULT_ANDROID_CHECKLIST },
  };
}

export function loadAndroidWorkflow(rawOrigin = ''): AndroidWorkflowConfig {
  const fallback = createDefaultAndroidWorkflow(rawOrigin);
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AndroidWorkflowConfig>;
    return {
      appName:
        typeof parsed.appName === 'string' && parsed.appName.trim()
          ? parsed.appName.trim().slice(0, 50)
          : fallback.appName,
      shortName:
        typeof parsed.shortName === 'string' && parsed.shortName.trim()
          ? parsed.shortName.trim().slice(0, 12)
          : fallback.shortName,
      packageId:
        typeof parsed.packageId === 'string' && parsed.packageId.trim()
          ? parsed.packageId.trim()
          : fallback.packageId,
      versionName:
        typeof parsed.versionName === 'string' && parsed.versionName.trim()
          ? parsed.versionName.trim()
          : fallback.versionName,
      versionCode:
        typeof parsed.versionCode === 'number' &&
        Number.isInteger(parsed.versionCode) &&
        parsed.versionCode >= 1
          ? parsed.versionCode
          : fallback.versionCode,
      targetUrl:
        typeof parsed.targetUrl === 'string' && normalizeAppOrigin(parsed.targetUrl)
          ? normalizeAppOrigin(parsed.targetUrl)
          : fallback.targetUrl,
      themeColor:
        typeof parsed.themeColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.themeColor)
          ? parsed.themeColor.toUpperCase()
          : fallback.themeColor,
      backgroundColor:
        typeof parsed.backgroundColor === 'string' &&
        /^#[0-9a-fA-F]{6}$/.test(parsed.backgroundColor)
          ? parsed.backgroundColor.toUpperCase()
          : fallback.backgroundColor,
      orientation: parsed.orientation === 'any' ? 'any' : 'portrait',
      sha256Fingerprint:
        typeof parsed.sha256Fingerprint === 'string' ? parsed.sha256Fingerprint.trim() : '',
      checklist: {
        ...DEFAULT_ANDROID_CHECKLIST,
        ...(parsed.checklist && typeof parsed.checklist === 'object' ? parsed.checklist : {}),
      },
    };
  } catch {
    return fallback;
  }
}

export function saveAndroidWorkflow(config: AndroidWorkflowConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

export function isValidAndroidPackageId(packageId: string): boolean {
  // Reverse-domain Java package ID: at least 2 segments, starts with letter, lowercase alphanumeric + underscore
  return /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageId.trim());
}

export function isValidVersionName(versionName: string): boolean {
  return /^\d+\.\d+(\.\d+)?$/.test(versionName.trim());
}

export function isValidSha256Fingerprint(value: string): boolean {
  const cleaned = value.trim();
  if (!cleaned) return false;
  return /^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/.test(cleaned);
}

export function validateAndroidConfig(config: AndroidWorkflowConfig): AndroidValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!config.appName.trim() || config.appName.trim().length < 2) {
    errors.push('App name must be at least 2 characters.');
  }
  if (!config.shortName.trim() || config.shortName.trim().length > 12) {
    errors.push('Short name must be 1 to 12 characters for Android home screens.');
  }
  if (!isValidAndroidPackageId(config.packageId)) {
    errors.push('Package ID must use lowercase reverse-domain format (e.g. com.cliptoflow.app).');
  }
  if (!isValidVersionName(config.versionName)) {
    errors.push('Version name must use semantic format (e.g. 1.0.0).');
  }
  if (!Number.isInteger(config.versionCode) || config.versionCode < 1) {
    errors.push('Version code must be a whole number of 1 or higher.');
  }

  const origin = normalizeAppOrigin(config.targetUrl);
  if (!origin) {
    errors.push('Target URL must be a valid https:// app address.');
  } else if (!origin.startsWith('https://')) {
    warnings.push('Google Play Trusted Web Activities require an https:// URL in production.');
  }

  if (config.sha256Fingerprint.trim() && !isValidSha256Fingerprint(config.sha256Fingerprint)) {
    errors.push('SHA-256 fingerprint must be 32 colon-separated hex pairs (AA:BB:CC:...).');
  } else if (!config.sha256Fingerprint.trim()) {
    warnings.push('Add your keystore SHA-256 fingerprint later to hide the browser bar in Android.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function computeAndroidWorkflowProgress(
  config: AndroidWorkflowConfig
): AndroidWorkflowProgress {
  const validation = validateAndroidConfig(config);
  const visionValid =
    config.appName.trim().length >= 2 &&
    config.shortName.trim().length >= 1 &&
    config.shortName.trim().length <= 12 &&
    isValidAndroidPackageId(config.packageId) &&
    isValidVersionName(config.versionName) &&
    Number.isInteger(config.versionCode) &&
    config.versionCode >= 1 &&
    Boolean(normalizeAppOrigin(config.targetUrl));

  const hasSha = isValidSha256Fingerprint(config.sha256Fingerprint);
  const deviceChecks = [
    config.checklist.pwaInstalledOnPhone,
    config.checklist.standaloneFullScreenVerified,
    config.checklist.offlineLaunchVerified,
    config.checklist.shortcutsTested,
    config.checklist.oauthRedirectTested,
  ];
  const deviceDone = deviceChecks.every(Boolean);
  const deviceAny = deviceChecks.some(Boolean);

  const playChecks = [
    config.checklist.storeAssetsReady,
    config.checklist.legalUrlsVerified,
    config.checklist.aabUploadedInternal,
    config.checklist.playShaUpdated,
  ];
  const playDone = playChecks.every(Boolean);
  const playAny = playChecks.some(Boolean);

  const steps: AndroidStepSummary[] = [
    {
      id: 'vision',
      titleEn: 'App Vision & ID',
      titleAr: 'هوية التطبيق والنسخة',
      status: visionValid ? 'done' : 'warning',
    },
    {
      id: 'icons',
      titleEn: 'Icons & Manifest',
      titleAr: 'الأيقونات والملف التعريفي',
      status: 'done',
    },
    {
      id: 'signing',
      titleEn: 'Signing & Links',
      titleAr: 'التوقيع وربط النطاق',
      status: hasSha
        ? 'done'
        : config.sha256Fingerprint.trim()
          ? 'warning'
          : 'pending',
    },
    {
      id: 'build',
      titleEn: 'Build APK / AAB',
      titleAr: 'بناء APK / AAB',
      status: validation.valid ? 'done' : 'warning',
    },
    {
      id: 'device_test',
      titleEn: 'Device QA',
      titleAr: 'الاختبار على أندرويد',
      status: deviceDone ? 'done' : deviceAny ? 'warning' : 'pending',
    },
    {
      id: 'play_store',
      titleEn: 'Play Release',
      titleAr: 'النشر على Google Play',
      status: playDone ? 'done' : playAny ? 'warning' : 'pending',
    },
  ];

  const completedCount = steps.filter((s) => s.status === 'done').length;
  const totalCount = steps.length;
  return {
    steps,
    completedCount,
    totalCount,
    percent: Math.round((completedCount / totalCount) * 100),
  };
}

export function extractHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return 'your-app-domain.com';
  }
}

export function generateTwaManifest(config: AndroidWorkflowConfig): Record<string, unknown> {
  const origin = normalizeAppOrigin(config.targetUrl) || 'https://your-app-domain.com';
  const host = extractHost(origin);

  return {
    packageId: config.packageId.trim(),
    host,
    name: config.appName.trim(),
    launcherName: config.shortName.trim().slice(0, 12),
    display: 'standalone',
    themeColor: config.themeColor,
    navigationColor: config.backgroundColor,
    navigationColorDark: config.backgroundColor,
    navigationDividerColor: config.backgroundColor,
    navigationDividerColorDark: config.backgroundColor,
    backgroundColor: config.backgroundColor,
    enableNotifications: false,
    startUrl: '/',
    iconUrl: `${origin}/pwa-512x512.png`,
    maskableIconUrl: `${origin}/pwa-maskable-512x512.png`,
    splashScreenFadeOutDuration: 300,
    signingKey: {
      path: './android.keystore',
      alias: 'android',
    },
    appVersionName: config.versionName.trim(),
    appVersionCode: config.versionCode,
    shortcuts: [
      {
        name: 'New Clip',
        shortName: 'New Clip',
        url: `${origin}/?action=new-clip`,
        chosenIconUrl: `${origin}/pwa-192x192.png`,
      },
      {
        name: 'Sources',
        shortName: 'Sources',
        url: `${origin}/?screen=sources`,
        chosenIconUrl: `${origin}/pwa-192x192.png`,
      },
      {
        name: 'Pipeline',
        shortName: 'Pipeline',
        url: `${origin}/?screen=pipeline`,
        chosenIconUrl: `${origin}/pwa-192x192.png`,
      },
      {
        name: 'Settings',
        shortName: 'Settings',
        url: `${origin}/?screen=settings`,
        chosenIconUrl: `${origin}/pwa-192x192.png`,
      },
    ],
    generatorApp: 'bubblewrap-cli',
    webManifestUrl: `${origin}/manifest.webmanifest`,
    fallbackType: 'customtabs',
    orientation: config.orientation,
    isChromeOSOnly: false,
    isMetaQuest: false,
    fingerprints: isValidSha256Fingerprint(config.sha256Fingerprint)
      ? [{ value: config.sha256Fingerprint.trim().toUpperCase() }]
      : [],
  };
}

export function generateAssetLinksJson(
  config: AndroidWorkflowConfig
): Array<Record<string, unknown>> {
  const fingerprint = isValidSha256Fingerprint(config.sha256Fingerprint)
    ? config.sha256Fingerprint.trim().toUpperCase()
    : '<YOUR_SHA256_FINGERPRINT>';

  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: config.packageId.trim() || 'com.cliptoflow.app',
        sha256_cert_fingerprints: [fingerprint],
      },
    },
  ];
}

export function generateGitHubAndroidWorkflowYaml(config: AndroidWorkflowConfig): string {
  const origin = normalizeAppOrigin(config.targetUrl) || 'https://your-app-domain.com';
  return `name: Build Android Release (APK & AAB)

on:
  workflow_dispatch:

jobs:
  build-android:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Node.js 20
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Install Bubblewrap CLI
        run: npm install -g @bubblewrap/cli

      - name: Check live web manifest
        run: curl -fsSL "${origin}/manifest.webmanifest" | head -c 500

      - name: Build Android project
        env:
          ANDROID_KEYSTORE_PASSWORD: \${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          ANDROID_KEY_PASSWORD: \${{ secrets.ANDROID_KEY_PASSWORD }}
        run: |
          if [ -n "\${{ secrets.ANDROID_KEYSTORE_BASE64 }}" ]; then
            echo "\${{ secrets.ANDROID_KEYSTORE_BASE64 }}" | base64 -d > android.keystore
            bubblewrap build --skipPwaValidation
          else
            echo "Add ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, and ANDROID_KEY_PASSWORD secrets to produce a signed AAB/APK."
            exit 1
          fi

      - name: Upload APK and AAB artifacts
        uses: actions/upload-artifact@v4
        with:
          name: ${config.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'android'}-v${config.versionName}
          path: |
            app-release-signed.apk
            app-release-bundle.aab
`;
}

export function generateAndroidBuildGuideMarkdown(
  config: AndroidWorkflowConfig,
  isAr = false
): string {
  const origin = normalizeAppOrigin(config.targetUrl) || 'https://your-app-domain.com';
  if (isAr) {
    return `# دليل بناء نسخة أندرويد — ${config.appName} (v${config.versionName})

- **اسم التطبيق**: ${config.appName}
- **معرّف الحزمة (Package ID)**: \`${config.packageId}\`
- **النسخة**: \`${config.versionName}\` (رمز الإصدار: \`${config.versionCode}\`)
- **الرابط المباشر**: ${origin}

## 1. أسرع طريقة بدون حاسوب (PWABuilder)
1. افتح الرابط: https://www.pwabuilder.com/?site=${encodeURIComponent(origin)}
2. اضغط على **Package for stores** ثم اختر **Android**.
3. استخدم معرّف الحزمة \`${config.packageId}\` وحمّل ملف **APK** للتجربة أو **AAB** للنشر على Google Play.

## 2. طريقة Bubblewrap (APK / AAB محلياً)
\`\`\`bash
npm install -g @bubblewrap/cli
bubblewrap init --manifest ${origin}/manifest.webmanifest
bubblewrap build
\`\`\`

## 3. إزالة شريط المتصفح (Digital Asset Links)
1. استخرج بصمة **SHA-256** من مفتاح التوقيع (Keystore) أو من Google Play App Signing.
2. استبدل القيمة \`<YOUR_SHA256_FINGERPRINT>\` في ملف \`assetlinks.json\`.
3. انشر الملف على المسار: \`${origin}/.well-known/assetlinks.json\`.

## 4. البناء التلقائي عبر GitHub Actions
تم تضمين ملف \`.github/workflows/build-android.yml\` داخل هذه الحزمة.
أضف الأسرار التالية في إعدادات مستودع GitHub:
- \`ANDROID_KEYSTORE_BASE64\`
- \`ANDROID_KEYSTORE_PASSWORD\`
- \`ANDROID_KEY_PASSWORD\`
`;
  }

  return `# Android Build Guide — ${config.appName} (v${config.versionName})

- **App Name**: ${config.appName}
- **Package ID**: \`${config.packageId}\`
- **Version**: \`${config.versionName}\` (versionCode: \`${config.versionCode}\`)
- **Live Origin**: ${origin}

## Option 1 — Fastest (No Android Studio needed): PWABuilder
1. Open https://www.pwabuilder.com/?site=${encodeURIComponent(origin)}
2. Select **Package for stores** → **Android**.
3. Enter package ID \`${config.packageId}\`, version \`${config.versionName}\` (code \`${config.versionCode}\`).
4. Download the generated **APK** (for direct testing) and **AAB** (for Google Play).

## Option 2 — Bubblewrap CLI (Local Build)
\`\`\`bash
npm install -g @bubblewrap/cli
bubblewrap init --manifest ${origin}/manifest.webmanifest
bubblewrap build
\`\`\`

## Remove the Chrome Address Bar (Digital Asset Links)
1. Copy the **SHA-256** fingerprint from your signing keystore (or Google Play App Signing).
2. Replace \`<YOUR_SHA256_FINGERPRINT>\` in \`assetlinks.json\`.
3. Host the file at \`${origin}/.well-known/assetlinks.json\`.

## Option 3 — Cloud Build with GitHub Actions
This kit includes \`.github/workflows/build-android.yml\`.
Add these GitHub Repository Secrets (never commit keystores to source control):
- \`ANDROID_KEYSTORE_BASE64\`
- \`ANDROID_KEYSTORE_PASSWORD\`
- \`ANDROID_KEY_PASSWORD\`

## Store Policy Links
- Privacy Policy: ${origin}/privacy
- Terms of Service: ${origin}/terms
`;
}

export async function exportAndroidBuildKitZip(
  config: AndroidWorkflowConfig,
  isAr = false
): Promise<Blob> {
  const zip = new JSZip();
  zip.file('twa-manifest.json', JSON.stringify(generateTwaManifest(config), null, 2));
  zip.file(
    'public/.well-known/assetlinks.json',
    JSON.stringify(generateAssetLinksJson(config), null, 2)
  );
  zip.file(
    '.github/workflows/build-android.yml',
    generateGitHubAndroidWorkflowYaml(config)
  );
  zip.file('ANDROID_BUILD.md', generateAndroidBuildGuideMarkdown(config, isAr));

  return zip.generateAsync({ type: 'blob' });
}
