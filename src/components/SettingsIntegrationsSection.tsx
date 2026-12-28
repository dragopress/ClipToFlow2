import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Plug,
  Settings2,
  ShieldCheck,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { DEFAULT_SETTINGS } from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  LocalApiKeysConfig,
  McpConfig,
  SourceItem,
} from '../types/clipflow';
import { buildMcpConfigSnippet } from '../utils/fastLinks';
import {
  FIREBASE_AUTH_PROVIDERS_URL,
  FIREBASE_OAUTH_HANDLER_URL,
  firebaseSignOut,
  initFirebaseAuth,
  signInWithFacebook,
  signInWithGoogle,
  type AuthUserSummary,
} from '../utils/firebaseAuth';
import { FacebookSignInButton } from './FacebookSignInButton';
import { GoogleSignInButton } from './GoogleSignInButton';

interface SettingsIntegrationsSectionProps {
  settings: ClipFlowSettings;
  sources: SourceItem[];
  clips: ClipItem[];
  onUpdateSettings: (next: ClipFlowSettings) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

type ServerProviderId = 'instagram' | 'tiktok' | 'youtube';

interface ConnectedInstagramPage {
  pageId: string;
  pageName: string;
  instagramBusinessAccountId?: string;
  instagramUsername?: string;
}

interface ServerProviderStatus {
  configured: boolean;
  source?: 'env' | 'settings' | 'none';
  connected: boolean;
  envVars: [string, string];
  clientIdHint?: string | null;
  hasConfigId?: boolean;
  configIdHint?: string | null;
  account: {
    provider: ServerProviderId;
    displayName?: string;
    accountId?: string;
    pageId?: string;
    pageName?: string;
    instagramBusinessAccountId?: string;
    pages?: ConnectedInstagramPage[];
    connectedAt: string;
  } | null;
}

const SERVER_OAUTH_PROVIDERS: Array<{
  id: ServerProviderId;
  label: string;
  labelAr: string;
  idLabel: string;
  envVars: [string, string];
  consoleUrl: string;
  consoleLabel: string;
  scope: string;
}> = [
  {
    id: 'instagram',
    label: 'Instagram',
    labelAr: 'إنستغرام',
    idLabel: 'Meta App ID (Business app)',
    envVars: ['INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET'],
    consoleUrl: 'https://developers.facebook.com/apps/',
    consoleLabel: 'Meta Console',
    scope:
      'instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_insights,pages_show_list,pages_read_engagement',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    labelAr: 'تيك توك',
    idLabel: 'TikTok Client Key',
    envVars: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
    consoleUrl: 'https://developers.tiktok.com/apps/',
    consoleLabel: 'TikTok Console',
    scope: 'user.info.basic',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    labelAr: 'يوتيوب',
    idLabel: 'Google OAuth Client ID',
    envVars: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
    consoleLabel: 'Google Cloud',
    scope: 'https://www.googleapis.com/auth/youtube.readonly openid profile',
  },
];

const API_KEY_FIELDS: Array<{
  key: keyof LocalApiKeysConfig;
  label: string;
  labelAr: string;
  placeholder: string;
}> = [
  { key: 'anthropicKey', label: 'Anthropic API Key', labelAr: 'مفتاح Anthropic', placeholder: 'sk-ant-...' },
  { key: 'openaiKey', label: 'OpenAI API Key', labelAr: 'مفتاح OpenAI', placeholder: 'sk-...' },
  { key: 'instagramToken', label: 'Instagram Access Token', labelAr: 'رمز Instagram', placeholder: 'IGQVJ...' },
  { key: 'facebookToken', label: 'Facebook Page Token', labelAr: 'رمز Facebook', placeholder: 'EAAG...' },
  { key: 'tiktokToken', label: 'TikTok Access Token', labelAr: 'رمز TikTok', placeholder: 'act...' },
  { key: 'youtubeApiKey', label: 'YouTube Data API Key', labelAr: 'مفتاح YouTube API', placeholder: 'AIza...' },
];

const ENV_TEMPLATE = [
  'INSTAGRAM_CLIENT_ID=',
  'INSTAGRAM_CLIENT_SECRET=',
  'INSTAGRAM_CONFIG_ID=',
  'TIKTOK_CLIENT_KEY=',
  'TIKTOK_CLIENT_SECRET=',
  'YOUTUBE_CLIENT_ID=',
  'YOUTUBE_CLIENT_SECRET=',
].join('\n');

export function SettingsIntegrationsSection({
  settings,
  onUpdateSettings,
  onNotify,
}: SettingsIntegrationsSectionProps) {
  const isAr = settings.uiLanguage === 'ar';
  const apiKeys: LocalApiKeysConfig = {
    ...DEFAULT_SETTINGS.apiKeys!,
    ...(settings.apiKeys ?? {}),
  };
  const mcp: McpConfig = {
    ...DEFAULT_SETTINGS.mcp!,
    ...(settings.mcp ?? {}),
  };

  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [busyProvider, setBusyProvider] = useState<'google' | 'facebook' | null>(null);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);
  const [showFbSetup, setShowFbSetup] = useState(false);

  const [serverStatuses, setServerStatuses] = useState<
    Partial<Record<ServerProviderId, ServerProviderStatus>>
  >({});
  const [serverCallbackUrl, setServerCallbackUrl] = useState<string | null>(null);
  const [connectingServerId, setConnectingServerId] = useState<ServerProviderId | null>(null);
  const [openQuickSetupId, setOpenQuickSetupId] = useState<ServerProviderId | null>(null);
  const [savingQuickId, setSavingQuickId] = useState<ServerProviderId | null>(null);
  const [quickDrafts, setQuickDrafts] = useState<
    Record<ServerProviderId, { clientId: string; clientSecret: string; configId: string }>
  >({
    instagram: { clientId: '', clientSecret: '', configId: '' },
    tiktok: { clientId: '', clientSecret: '', configId: '' },
    youtube: { clientId: '', clientSecret: '', configId: '' },
  });
  const [serverError, setServerError] = useState<{ id: ServerProviderId; message: string } | null>(
    null
  );

  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const callbackUrl =
    serverCallbackUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : '/auth/callback');

  useEffect(() => {
    const unsubscribe = initFirebaseAuth(
      (user) => {
        setAuthUser(user);
        setCheckingAuth(false);
      },
      () => {
        setAuthUser(null);
        setCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshServerAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        redirectUri?: string;
        providers?: Partial<Record<ServerProviderId, ServerProviderStatus>>;
      };
      if (data.redirectUri) setServerCallbackUrl(data.redirectUri);
      if (data.providers) setServerStatuses(data.providers);
    } catch {
      // Static preview or offline mode
    }
  }, []);

  useEffect(() => {
    refreshServerAuthStatus();
  }, [refreshServerAuthStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as {
        type?: string;
        provider?: ServerProviderId;
        error?: string;
      } | null;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingServerId(null);
        setServerError(null);
        setOpenQuickSetupId(null);
        refreshServerAuthStatus();
        onNotify(
          isAr
            ? `تم تسجيل الدخول عبر ${data.provider ?? ''}.`
            : `Signed in with ${data.provider ?? 'provider'}.`,
          'success'
        );
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingServerId(null);
        if (data.provider) {
          setServerError({
            id: data.provider,
            message: data.error || (isAr ? 'فشل تسجيل الدخول.' : 'Sign-in failed.'),
          });
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [isAr, onNotify, refreshServerAuthStatus, stopPolling]);

  async function handleGoogleLogin() {
    setBusyProvider('google');
    setFirebaseError(null);
    try {
      const result = await signInWithGoogle();
      setAuthUser(result.user);
      onNotify(
        isAr ? `مرحباً ${result.user.displayName}` : `Signed in as ${result.user.displayName}.`,
        'success'
      );
    } catch (err) {
      console.error('Google Sign-In failed:', err);
      setFirebaseError(
        isAr
          ? 'تم إلغاء تسجيل الدخول أو حظر النافذة المنبثقة. اسمح بالنوافذ المنبثقة وحاول مجدداً.'
          : 'Google sign-in was cancelled or blocked. Allow popups and try again.'
      );
    } finally {
      setBusyProvider(null);
    }
  }

  async function handleFacebookLogin() {
    setBusyProvider('facebook');
    setFirebaseError(null);
    try {
      const result = await signInWithFacebook();
      setAuthUser(result.user);
      onNotify(
        isAr ? `مرحباً ${result.user.displayName}` : `Signed in with Facebook as ${result.user.displayName}.`,
        'success'
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/configuration-not-found' ||
        code === 'auth/unauthorized-domain'
      ) {
        setShowFbSetup(true);
        setFirebaseError(
          isAr
            ? 'فعّل مزوّد Facebook داخل وحدة تحكم Firebase أولاً باستخدام الرابط أدناه.'
            : 'Enable Facebook in Firebase Console Authentication first using the direct link below.'
        );
      } else {
        setFirebaseError(
          isAr
            ? 'تم إلغاء تسجيل دخول Facebook أو حظر النافذة المنبثقة.'
            : 'Facebook sign-in was cancelled or blocked. Allow popups and try again.'
        );
      }
    } finally {
      setBusyProvider(null);
    }
  }

  async function handleFirebaseLogout() {
    try {
      await firebaseSignOut();
      setAuthUser(null);
      setFirebaseError(null);
      onNotify(isAr ? 'تم تسجيل الخروج.' : 'Signed out of ClipFlow.', 'info');
    } catch {
      onNotify(isAr ? 'تعذر تسجيل الخروج.' : 'Could not sign out right now.', 'error');
    }
  }

  async function handleServerLogin(providerId: ServerProviderId, label: string) {
    setServerError(null);
    setConnectingServerId(providerId);
    try {
      const res = await fetch(`/api/auth/${providerId}/url`, { credentials: 'include' });
      if (!res.ok) {
        setConnectingServerId(null);
        setOpenQuickSetupId(providerId);
        return;
      }
      const data = (await res.json()) as { configured?: boolean; url?: string };
      if (!data.configured || !data.url) {
        setConnectingServerId(null);
        setOpenQuickSetupId(providerId);
        return;
      }
      const popup = window.open(data.url, 'oauth_popup', 'width=560,height=680');
      if (!popup) {
        setConnectingServerId(null);
        setServerError({
          id: providerId,
          message: isAr
            ? 'اسمح بالنوافذ المنبثقة لإتمام تسجيل الدخول.'
            : `Allow popups to sign in with ${label}.`,
        });
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingServerId(null);
        await refreshServerAuthStatus();
      }, 500);
    } catch {
      setConnectingServerId(null);
    }
  }

  async function handleQuickSave(providerId: ServerProviderId, autoLogin: boolean) {
    const meta = SERVER_OAUTH_PROVIDERS.find((p) => p.id === providerId)!;
    const draft = quickDrafts[providerId];
    const clientId = draft.clientId.trim();
    const clientSecret = draft.clientSecret.trim();
    const configId = draft.configId.trim();
    if (!clientId || !clientSecret) {
      setServerError({
        id: providerId,
        message: isAr
          ? `أدخل ${meta.idLabel} و Client Secret.`
          : `Enter both ${meta.idLabel} and Client Secret.`,
      });
      return;
    }

    setServerError(null);
    setSavingQuickId(providerId);
    try {
      const res = await fetch(`/api/auth/${providerId}/config`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          clientSecret,
          ...(configId ? { configId } : {}),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: ServerProviderStatus;
      };
      if (!res.ok || !payload.ok) {
        setServerError({
          id: providerId,
          message:
            payload.error ||
            (isAr
              ? 'تعذر حفظ المفاتيح على الخادم.'
              : 'Could not save credentials on the server.'),
        });
        return;
      }
      if (payload.status) {
        setServerStatuses((prev) => ({ ...prev, [providerId]: payload.status }));
      } else {
        await refreshServerAuthStatus();
      }
      setQuickDrafts((prev) => ({
        ...prev,
        [providerId]: { clientId: '', clientSecret: '', configId: '' },
      }));
      onNotify(
        isAr ? `تم حفظ إعداد ${meta.label} بأمان.` : `Saved ${meta.label} credentials server-side.`,
        'success'
      );
      if (autoLogin) {
        await handleServerLogin(providerId, meta.label);
      } else {
        setOpenQuickSetupId(null);
      }
    } catch {
      setServerError({
        id: providerId,
        message: isAr
          ? 'الخادم غير متاح في وضع المعاينة الساكنة.'
          : 'Backend server is unavailable in static preview. Add keys in AI Studio Settings > Secrets.',
      });
    } finally {
      setSavingQuickId(null);
    }
  }

  async function handleQuickClear(providerId: ServerProviderId, label: string) {
    setSavingQuickId(providerId);
    try {
      const res = await fetch(`/api/auth/${providerId}/config`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.ok) {
        await refreshServerAuthStatus();
        setOpenQuickSetupId(null);
        setServerError(null);
        onNotify(isAr ? `تم مسح إعداد ${label}.` : `Cleared ${label} quick config.`, 'info');
      }
    } catch {
      onNotify(isAr ? 'تعذر مسح الإعداد.' : `Could not clear ${label}.`, 'error');
    } finally {
      setSavingQuickId(null);
    }
  }

  async function handleServerLogout(providerId: ServerProviderId, label: string) {
    try {
      const res = await fetch(`/api/auth/${providerId}/disconnect`, {
        method: 'POST',
        credentials: 'include',
      });
      if (res.ok) {
        await refreshServerAuthStatus();
        onNotify(isAr ? `تم تسجيل الخروج من ${label}.` : `Signed out of ${label}.`, 'info');
      }
    } catch {
      onNotify(isAr ? 'تعذر تسجيل الخروج.' : `Could not sign out of ${label}.`, 'error');
    }
  }

  async function handleSelectInstagramPage(pageId: string) {
    try {
      const res = await fetch('/api/auth/instagram/select-page', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageId }),
      });
      if (!res.ok) {
        onNotify(isAr ? 'تعذر تغيير الصفحة.' : 'Could not switch connected Page.', 'error');
        return;
      }
      await refreshServerAuthStatus();
      onNotify(
        isAr ? 'تم تحديث صفحة وحساب Instagram.' : 'Switched connected Instagram account.',
        'success'
      );
    } catch {
      onNotify(isAr ? 'تعذر تغيير الصفحة.' : 'Could not switch connected Page.', 'error');
    }
  }

  function toggleReveal(key: string) {
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function copyText(id: string, text: string, toastMessage: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      window.setTimeout(() => setCopiedKey((prev) => (prev === id ? null : prev)), 1800);
      onNotify(toastMessage, 'success');
    } catch {
      onNotify(isAr ? 'تعذر النسخ إلى الحافظة.' : 'Could not copy to clipboard.', 'error');
    }
  }

  function updateApiKey(field: keyof LocalApiKeysConfig, value: string) {
    onUpdateSettings({
      ...settings,
      apiKeys: {
        ...apiKeys,
        [field]: value,
      },
    });
  }

  function updateMcp<K extends keyof McpConfig>(field: K, value: McpConfig[K]) {
    onUpdateSettings({
      ...settings,
      mcp: {
        ...mcp,
        [field]: value,
      },
    });
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
            {isAr ? 'تسجيل الدخول إلى ClipFlow' : 'Sign in to ClipFlow'}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            {isAr
              ? 'Google (يشمل YouTube و AI Studio) و Facebook يستخدمان Firebase Auth مباشرة.'
              : 'Google (covers YouTube & AI Studio) and Facebook use Firebase Auth directly inside ClipFlow.'}
          </p>
        </div>

        <div
          id="firebase-signin-card"
          className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10] p-4 space-y-3"
        >
          {checkingAuth ? (
            <div className="inline-flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              {isAr ? 'جاري التحقق من حالة الدخول...' : 'Checking sign-in status...'}
            </div>
          ) : authUser ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full border border-neutral-200 dark:border-neutral-700 object-cover shrink-0"
                  />
                ) : (
                  <UserCircle2 className="w-10 h-10 text-neutral-400 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                      {authUser.displayName}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {authUser.providerIds.includes('facebook.com') ? 'Facebook' : 'Google'}
                    </span>
                  </div>
                  {authUser.email && (
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                      {authUser.email}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                id="btn-firebase-signout"
                onClick={handleFirebaseLogout}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                {isAr ? 'تسجيل الخروج' : 'Sign out'}
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  {isAr ? 'دخول مباشر عبر Firebase Auth' : 'One-click Firebase Sign-In'}
                </div>
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  {isAr
                    ? 'Google جاهز فوراً. لتفعيل Facebook أضف App ID/Secret في Firebase Console.'
                    : 'Google works immediately. Facebook uses Firebase Auth once enabled in your Firebase Console.'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <GoogleSignInButton
                  onClick={handleGoogleLogin}
                  disabled={busyProvider !== null}
                  label={isAr ? 'الدخول عبر Google' : 'Sign in with Google'}
                />
                <FacebookSignInButton
                  onClick={handleFacebookLogin}
                  disabled={busyProvider !== null}
                  label={isAr ? 'الدخول عبر Facebook' : 'Continue with Facebook'}
                />
              </div>
            </div>
          )}

          <div className="pt-2.5 border-t border-neutral-200/80 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              id="btn-toggle-fb-setup"
              onClick={() => setShowFbSetup((v) => !v)}
              className="text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 font-medium underline underline-offset-2 cursor-pointer"
            >
              {isAr ? 'روابط تفعيل Facebook في Firebase' : 'Facebook Firebase setup links'}
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <a
                id="link-firebase-providers"
                href={FIREBASE_AUTH_PROVIDERS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#E8590C] hover:underline font-medium"
              >
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                Firebase Console
              </a>
              <a
                id="link-meta-developers"
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-neutral-700 dark:text-neutral-300 hover:underline font-medium"
              >
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                Meta Console
              </a>
            </div>
          </div>

          {showFbSetup && (
            <div
              id="fb-firebase-setup-box"
              className="rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]"
            >
              <div className="min-w-0">
                <div className="text-neutral-600 dark:text-neutral-400 mb-0.5">
                  {isAr
                    ? 'انسخ هذا الرابط إلى Valid OAuth Redirect URIs داخل تطبيق Meta ثم فعّل Facebook في Firebase:'
                    : 'Paste this into Meta Valid OAuth Redirect URIs, then paste your Meta App ID & Secret into Firebase Console → Authentication → Sign-in method → Facebook:'}
                </div>
                <code dir="ltr" className="font-mono text-[11px] text-neutral-900 dark:text-neutral-100 break-all">
                  {FIREBASE_OAUTH_HANDLER_URL}
                </code>
              </div>
              <button
                type="button"
                onClick={() =>
                  copyText(
                    'fb-handler',
                    FIREBASE_OAUTH_HANDLER_URL,
                    isAr ? 'تم نسخ رابط Firebase OAuth.' : 'Copied Firebase OAuth redirect URI.'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
              >
                {copiedKey === 'fb-handler' ? (
                  <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3" aria-hidden="true" />
                )}
                {isAr ? 'نسخ' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {firebaseError && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400">
            {firebaseError}
          </p>
        )}

        <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                {isAr ? 'Instagram و TikTok و YouTube (مفاتيح التطبيق)' : 'Instagram, TikTok & YouTube (OAuth Accounts)'}
              </div>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                {isAr
                  ? 'افتح أيقونة الإعدادات (الترس) أعلى واجهة AI Studio → تبويب Secrets، أو استخدم الإعداد السريع داخل البطاقة.'
                  : 'Add keys in AI Studio top toolbar → Settings (gear icon) → Secrets, or use Quick setup right here.'}
              </p>
            </div>
            <button
              type="button"
              id="btn-copy-env-template"
              onClick={() =>
                copyText(
                  'env-template',
                  ENV_TEMPLATE,
                  isAr ? 'تم نسخ قالب .env.' : 'Copied .env secret template.'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
            >
              {copiedKey === 'env-template' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {isAr ? 'نسخ قالب Secrets' : 'Copy .env template'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
            {SERVER_OAUTH_PROVIDERS.map((p) => {
              const st = serverStatuses[p.id];
              const isConnecting = connectingServerId === p.id;
              const isQuickOpen = openQuickSetupId === p.id;
              const isSaving = savingQuickId === p.id;
              const draft = quickDrafts[p.id];
              const err = serverError?.id === p.id ? serverError.message : null;
              const secretKey = `quick-secret-${p.id}`;
              const revealed = revealedKeys.has(secretKey);

              return (
                <div
                  key={p.id}
                  id={`sso-card-${p.id}`}
                  className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0D0E10] p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {isAr ? p.labelAr : p.label}
                    </span>
                    {st?.connected ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {st.account?.displayName || (isAr ? 'متصل' : 'Signed in')}
                      </span>
                    ) : st?.configured ? (
                      <span className="text-[11px] font-medium text-[#E8590C]">
                        {st.source === 'env'
                          ? st.hasConfigId
                            ? 'Ready · Unified Login'
                            : 'Ready · Secrets'
                          : st.hasConfigId
                            ? `Ready · Unified ${st.configIdHint ?? ''}`
                            : `Ready ${st.clientIdHint ?? ''}`}
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                        {isAr ? 'يحتاج مفاتيح' : 'Needs keys'}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {st?.connected ? (
                      <button
                        type="button"
                        onClick={() => handleServerLogout(p.id, p.label)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                        {isAr ? 'تسجيل الخروج' : 'Sign out'}
                      </button>
                    ) : st?.configured ? (
                      <>
                        <button
                          type="button"
                          id={`sso-login-${p.id}`}
                          disabled={isConnecting}
                          onClick={() => handleServerLogin(p.id, p.label)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                        >
                          {isConnecting && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          )}
                          {isAr ? `المتابعة عبر ${p.labelAr}` : `Continue with ${p.label}`}
                        </button>
                        <button
                          type="button"
                          id={`quick-edit-btn-${p.id}`}
                          onClick={() => setOpenQuickSetupId((prev) => (prev === p.id ? null : p.id))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Settings2 className="w-3 h-3" aria-hidden="true" />
                          {isAr ? 'تعديل المفاتيح' : 'Edit keys'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        id={`quick-setup-btn-${p.id}`}
                        onClick={() => setOpenQuickSetupId((prev) => (prev === p.id ? null : p.id))}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {isAr ? 'إعداد سريع' : 'Quick setup'}
                      </button>
                    )}

                    <a
                      id={`link-console-${p.id}`}
                      href={p.consoleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      {p.consoleLabel}
                    </a>

                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          `cb-${p.id}`,
                          callbackUrl,
                          isAr ? 'تم نسخ رابط Callback.' : 'Copied callback URL.'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      {copiedKey === `cb-${p.id}` ? (
                        <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                      {isAr ? 'Callback' : 'Callback'}
                    </button>
                  </div>

                  <div dir="ltr" className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 break-all">
                    Secrets: {p.envVars[0]} · {p.envVars[1]}
                  </div>

                  {p.id === 'instagram' && st?.connected && (
                    <div
                      id="ig-connected-details"
                      className="rounded-md border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 px-2.5 py-2 text-[11px] space-y-1.5"
                    >
                      {st.account?.pageName && (
                        <div className="flex flex-wrap items-center justify-between gap-1 text-neutral-700 dark:text-neutral-200">
                          <span>
                            {isAr ? 'الصفحة:' : 'Page:'} <strong>{st.account.pageName}</strong>
                          </span>
                          {st.account.instagramBusinessAccountId && (
                            <span dir="ltr" className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400">
                              IG ID: {st.account.instagramBusinessAccountId}
                            </span>
                          )}
                        </div>
                      )}
                      {st.account?.pages && st.account.pages.length > 1 && (
                        <label className="block space-y-1">
                          <span className="text-[10px] font-medium text-neutral-600 dark:text-neutral-400">
                            {isAr ? 'اختر الصفحة / حساب Instagram:' : 'Select connected Page / IG account:'}
                          </span>
                          <select
                            id="ig-page-selector"
                            value={st.account.pageId || ''}
                            onChange={(e) => handleSelectInstagramPage(e.target.value)}
                            className="w-full px-2 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                          >
                            {st.account.pages.map((pg) => (
                              <option key={pg.pageId} value={pg.pageId}>
                                {pg.instagramUsername
                                  ? `@${pg.instagramUsername} (${pg.pageName})`
                                  : pg.pageName}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {(!st.account?.pages || st.account.pages.length === 0) && (
                        <p className="text-[10px] text-amber-800 dark:text-amber-300">
                          {isAr
                            ? 'لم يتم العثور على صفحة Facebook مرتبطة بحساب Instagram احترافي بعد.'
                            : 'No Facebook Page with a linked Instagram Professional account was returned yet.'}
                        </p>
                      )}
                    </div>
                  )}

                  {isQuickOpen && (
                    <div
                      id={`quick-setup-panel-${p.id}`}
                      className="rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] p-3 space-y-2.5"
                    >
                      <div className="space-y-2">
                        {p.id === 'instagram' && (
                          <div
                            id="instagram-app-id-hint"
                            className="rounded border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-2.5 py-2 text-[10px] leading-relaxed text-amber-900 dark:text-amber-200 space-y-1"
                          >
                            <div className="font-semibold">
                              {isAr
                                ? 'إعداد Instagram API مع Unified Login:'
                                : 'Instagram API with Unified Login:'}
                            </div>
                            <ul className="list-disc ps-4 space-y-0.5">
                              <li>
                                {isAr
                                  ? 'في Instagram ← API setup with Unified login انسخ Config ID والصقه بالأسفل.'
                                  : 'From Instagram → API setup with Unified login, paste your Config ID below.'}
                              </li>
                              <li>
                                {isAr
                                  ? 'تحت Save a new redirect URL أضف رابط Callback النظيف (وليس رابط google.com/url?).'
                                  : 'Under Save a new redirect URL, paste the clean Callback URL (NOT a google.com/url? link).'}
                              </li>
                              <li>
                                {isAr
                                  ? 'أدخل Meta App ID و App Secret من App settings ← General.'
                                  : 'Enter your Meta App ID & App Secret from App settings → General.'}
                              </li>
                            </ul>
                          </div>
                        )}
                        {p.id === 'tiktok' && (
                          <div
                            id="tiktok-client-key-hint"
                            className="rounded border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-2.5 py-2 text-[10px] leading-relaxed text-amber-900 dark:text-amber-200 space-y-1"
                          >
                            <div className="font-semibold">
                              {isAr
                                ? 'إصلاح خطأ client_key في TikTok:'
                                : 'Fix TikTok "client_key" error:'}
                            </div>
                            <ul className="list-disc ps-4 space-y-0.5">
                              <li>
                                {isAr
                                  ? 'استعمل Client Key (أحرف وأرقام مثل aw… أو sbaw…) وليس App ID الرقمي.'
                                  : 'Use the alphanumeric Client Key (e.g. aw… or sbaw…), NOT the numeric App ID.'}
                              </li>
                              <li>
                                {isAr
                                  ? 'أضف Login Kit لمنصة Web وضع روابط Callback النظيفة تحت Redirect URI.'
                                  : 'Add Login Kit (Web) and paste the clean Callback URLs under Redirect URI (no google.com/url?).'}
                              </li>
                              <li>
                                {isAr
                                  ? 'قبل المراجعة، استعمل Sandbox وأضف حسابك في Target Users.'
                                  : 'Before Production review, use Sandbox mode (sbaw… key) and add your account under Target Users.'}
                              </li>
                            </ul>
                          </div>
                        )}
                        <input
                          id={`quick-id-${p.id}`}
                          type="text"
                          dir="ltr"
                          autoComplete="off"
                          value={draft.clientId}
                          onChange={(e) =>
                            setQuickDrafts((prev) => ({
                              ...prev,
                              [p.id]: { ...prev[p.id], clientId: e.target.value },
                            }))
                          }
                          placeholder={p.id === 'instagram' ? `${p.envVars[0]} (${p.idLabel})` : p.envVars[0]}
                          className="w-full px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                        />
                        <div className="flex items-center gap-1.5">
                          <input
                            id={`quick-secret-${p.id}`}
                            type={revealed ? 'text' : 'password'}
                            dir="ltr"
                            autoComplete="off"
                            value={draft.clientSecret}
                            onChange={(e) =>
                              setQuickDrafts((prev) => ({
                                ...prev,
                                [p.id]: { ...prev[p.id], clientSecret: e.target.value },
                              }))
                            }
                            placeholder={
                              p.id === 'instagram'
                                ? `${p.envVars[1]} (Meta App Secret)`
                                : p.envVars[1]
                            }
                            className="flex-1 px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                          />
                          <button
                            type="button"
                            onClick={() => toggleReveal(secretKey)}
                            aria-label={revealed ? `Hide ${p.label} secret` : `Show ${p.label} secret`}
                            className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                          >
                            {revealed ? (
                              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                        {p.id === 'instagram' && (
                          <input
                            id="quick-config-id-instagram"
                            type="text"
                            dir="ltr"
                            autoComplete="off"
                            value={draft.configId}
                            onChange={(e) =>
                              setQuickDrafts((prev) => ({
                                ...prev,
                                [p.id]: { ...prev[p.id], configId: e.target.value },
                              }))
                            }
                            placeholder="INSTAGRAM_CONFIG_ID (Unified Login Config ID)"
                            className="w-full px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                          />
                        )}
                      </div>
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400">
                        {isAr
                          ? 'تُحفظ على الخادم فقط — لا تُخزّن أبداً في المتصفح.'
                          : 'Saved server-side only — never stored in localStorage.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          id={`quick-save-login-${p.id}`}
                          disabled={isSaving}
                          onClick={() => handleQuickSave(p.id, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                        >
                          {isSaving && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                          {isAr ? 'حفظ ودخول' : 'Save & Sign in'}
                        </button>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleQuickSave(p.id, false)}
                          className="px-2.5 py-1.5 rounded-md border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          {isAr ? 'حفظ فقط' : 'Save only'}
                        </button>
                        {st?.source === 'settings' && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleQuickClear(p.id, p.label)}
                            className="ms-auto inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            {isAr ? 'مسح' : 'Clear'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {err && (
                    <p role="alert" className="text-[11px] text-red-700 dark:text-red-400">
                      {err}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
            ChatGPT, Claude, and Manus{' '}
            {isAr
              ? 'لا توفر خيار "تسجيل الدخول باستخدام..." عام للتطبيقات الخارجية.'
              : 'do not offer public "Sign in with…" SSO for third-party web apps.'}
          </p>
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50 inline-flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
            {isAr ? 'مفاتيح API و MCP (اختياري · محلي فقط)' : 'API Keys & MCP Configuration (Optional · Local Only)'}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            {isAr
              ? 'لن يطلب منك التطبيق أي مفاتيح أو MCP. يمكنك إضافتها هنا لاحقاً وتُحفظ محلياً في المتصفح فقط ولا تُرسل لأي خادم.'
              : 'ClipFlow never prompts for API keys or MCP. Configure them here whenever you are ready — stored locally in your browser only and never sent anywhere.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {API_KEY_FIELDS.map((field) => {
            const val = apiKeys[field.key] ?? '';
            const revealed = revealedKeys.has(field.key);
            return (
              <div key={field.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`apikey-${field.key}`}
                    className="text-xs font-medium text-neutral-700 dark:text-neutral-300"
                  >
                    {isAr ? field.labelAr : field.label}
                  </label>
                  <span
                    className={`text-[11px] font-medium ${
                      val.trim()
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-neutral-400 dark:text-neutral-500'
                    }`}
                  >
                    {val.trim() ? (isAr ? 'مضبوط محلياً' : 'Set locally') : isAr ? 'غير مضبوط' : 'Not set'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    id={`apikey-${field.key}`}
                    type={revealed ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="off"
                    value={val}
                    onChange={(e) => updateApiKey(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                  />
                  <button
                    type="button"
                    onClick={() => toggleReveal(field.key)}
                    aria-label={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
                    className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    {revealed ? (
                      <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              <Plug className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              {isAr ? 'خادم MCP' : 'MCP Server'}
            </div>

            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  id="mcp-enabled"
                  type="checkbox"
                  checked={mcp.enabled}
                  onChange={(e) => updateMcp('enabled', e.target.checked)}
                  className="w-4 h-4 accent-[#E8590C]"
                />
                {isAr ? 'تفعيل MCP' : 'Enable MCP'}
              </label>

              <button
                type="button"
                onClick={() =>
                  copyText(
                    'mcp-snippet',
                    buildMcpConfigSnippet(mcp),
                    isAr ? 'تم نسخ إعداد MCP بصيغة JSON.' : 'Copied MCP JSON config snippet.'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
              >
                {copiedKey === 'mcp-snippet' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {isAr ? 'نسخ MCP JSON' : 'Copy MCP JSON'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="mcp-label" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'اسم الخادم' : 'Server label'}
              </label>
              <input
                id="mcp-label"
                type="text"
                value={mcp.serverLabel}
                onChange={(e) => updateMcp('serverLabel', e.target.value)}
                placeholder="ClipFlow MCP Server"
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="mcp-url" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'رابط نقطة MCP' : 'Endpoint URL'}
              </label>
              <input
                id="mcp-url"
                type="url"
                dir="ltr"
                value={mcp.serverUrl}
                onChange={(e) => updateMcp('serverUrl', e.target.value)}
                placeholder="https://your-mcp-server.example.com/mcp"
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label htmlFor="mcp-token" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'رمز المصادقة (اختياري)' : 'Bearer token (optional)'}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="mcp-token"
                  type={revealedKeys.has('mcpToken') ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete="off"
                  value={mcp.authToken}
                  onChange={(e) => updateMcp('authToken', e.target.value)}
                  placeholder="mcp_token_..."
                  className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={() => toggleReveal('mcpToken')}
                  aria-label={revealedKeys.has('mcpToken') ? 'Hide MCP token' : 'Show MCP token'}
                  className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  {revealedKeys.has('mcpToken') ? (
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="mcp-notes" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                {isAr ? 'ملاحظات أو صلاحيات الأدوات' : 'Notes / tool scopes'}
              </label>
              <input
                id="mcp-notes"
                type="text"
                value={mcp.notes}
                onChange={(e) => updateMcp('notes', e.target.value)}
                placeholder="e.g. sources.read, clips.schedule"
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
