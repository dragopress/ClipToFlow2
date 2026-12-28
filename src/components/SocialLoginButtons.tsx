import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Instagram,
  Loader2,
  Music2,
  Youtube,
} from 'lucide-react';

export type SocialLoginProviderId = 'tiktok' | 'instagram' | 'youtube';

interface SocialProviderStatus {
  configured: boolean;
  connected: boolean;
  envVars: [string, string];
  consoleUrl?: string;
  account?: {
    displayName?: string;
    accountId?: string;
  } | null;
}

const PROVIDERS: Array<{
  id: SocialLoginProviderId;
  label: string;
  labelAr: string;
  envVars: [string, string];
  consoleUrl: string;
  consoleLabel: string;
  accentClass: string;
}> = [
  {
    id: 'tiktok',
    label: 'TikTok',
    labelAr: 'تيك توك',
    envVars: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
    consoleUrl: 'https://developers.tiktok.com/apps/',
    consoleLabel: 'TikTok Console',
    accentClass:
      'bg-neutral-900 hover:bg-neutral-800 text-white dark:bg-white dark:hover:bg-neutral-200 dark:text-neutral-900',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    labelAr: 'إنستغرام',
    envVars: ['INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET'],
    consoleUrl: 'https://developers.facebook.com/apps/',
    consoleLabel: 'Meta Console',
    accentClass:
      'bg-[#C13584] hover:bg-[#A82C72] text-white',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    labelAr: 'يوتيوب',
    envVars: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
    consoleLabel: 'Google Cloud',
    accentClass:
      'bg-[#DC2626] hover:bg-[#B91C1C] text-white',
  },
];

function ProviderIcon({ id }: { id: SocialLoginProviderId }) {
  if (id === 'tiktok') return <Music2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  if (id === 'instagram') return <Instagram className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  return <Youtube className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

interface SocialLoginButtonsProps {
  uiLanguage?: 'en' | 'ar';
  onConnected?: (provider: SocialLoginProviderId) => void;
  onNotify?: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function SocialLoginButtons({
  uiLanguage = 'en',
  onConnected,
  onNotify,
}: SocialLoginButtonsProps) {
  const isAr = uiLanguage === 'ar';
  const [statuses, setStatuses] = useState<
    Partial<Record<SocialLoginProviderId, SocialProviderStatus>>
  >({});
  const [callbackUrl, setCallbackUrl] = useState<string>(
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback'
  );
  const [connectingId, setConnectingId] = useState<SocialLoginProviderId | null>(null);
  const [setupHintId, setSetupHintId] = useState<SocialLoginProviderId | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCb, setCopiedCb] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        redirectUri?: string;
        providers?: Partial<Record<SocialLoginProviderId, SocialProviderStatus>>;
      };
      if (data.redirectUri) setCallbackUrl(data.redirectUri);
      if (data.providers) setStatuses(data.providers);
    } catch {
      // Static preview or offline mode
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as {
        type?: string;
        provider?: SocialLoginProviderId;
        error?: string;
      } | null;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingId(null);
        setSetupHintId(null);
        setErrorMsg(null);
        void refreshStatus();
        if (data.provider) {
          onConnected?.(data.provider);
          onNotify?.(
            isAr
              ? `تم تسجيل الدخول عبر ${data.provider}.`
              : `Signed in with ${data.provider}.`,
            'success'
          );
        }
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingId(null);
        setErrorMsg(data.error || (isAr ? 'فشل تسجيل الدخول.' : 'Sign-in failed.'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [isAr, onConnected, onNotify, refreshStatus, stopPolling]);

  async function handleLogin(providerId: SocialLoginProviderId, label: string) {
    setErrorMsg(null);
    setSetupHintId(null);
    setConnectingId(providerId);
    try {
      const res = await fetch(`/api/auth/${providerId}/url`, { credentials: 'include' });
      if (!res.ok) {
        setConnectingId(null);
        setSetupHintId(providerId);
        return;
      }
      const data = (await res.json()) as {
        configured?: boolean;
        url?: string;
        redirectUri?: string;
      };
      if (data.redirectUri) setCallbackUrl(data.redirectUri);
      if (!data.configured || !data.url) {
        setConnectingId(null);
        setSetupHintId(providerId);
        return;
      }
      const popup = window.open(data.url, 'oauth_popup', 'width=560,height=680');
      if (!popup) {
        setConnectingId(null);
        setErrorMsg(
          isAr
            ? `اسمح بالنوافذ المنبثقة لتسجيل الدخول عبر ${label}.`
            : `Please allow popups to sign in with ${label}.`
        );
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingId(null);
        await refreshStatus();
      }, 500);
    } catch {
      setConnectingId(null);
      setSetupHintId(providerId);
    }
  }

  async function handleCopyCallback() {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedCb(true);
      window.setTimeout(() => setCopiedCb(false), 1800);
      onNotify?.(isAr ? 'تم نسخ رابط Callback.' : 'Copied callback URL.', 'success');
    } catch {
      onNotify?.(callbackUrl, 'info');
    }
  }

  const setupProvider = setupHintId ? PROVIDERS.find((p) => p.id === setupHintId) ?? null : null;

  return (
    <div className="space-y-2 pt-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {PROVIDERS.map((p) => {
          const st = statuses[p.id];
          const isBusy = connectingId === p.id;
          const isConnected = Boolean(st?.connected);

          return (
            <button
              key={p.id}
              type="button"
              id={`import-login-${p.id}`}
              disabled={isBusy}
              onClick={() => void handleLogin(p.id, p.label)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                isConnected
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                  : p.accentClass
              }`}
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              ) : isConnected ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ProviderIcon id={p.id} />
              )}
              <span>
                {isConnected
                  ? `${isAr ? p.labelAr : p.label}${st?.account?.displayName ? ` · ${st.account.displayName}` : ' ✓'}`
                  : isAr
                    ? `تسجيل الدخول عبر ${p.labelAr}`
                    : `Sign in with ${p.label}`}
              </span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <p role="alert" className="text-[11px] font-medium text-red-700 dark:text-red-400">
          {errorMsg}
        </p>
      )}

      {setupProvider && (
        <div className="rounded-md border border-amber-300/80 dark:border-amber-800/70 bg-white/80 dark:bg-[#15171A] px-2.5 py-2 text-[11px] text-neutral-700 dark:text-neutral-300 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {isAr
                ? `لإكمال ربط ${setupProvider.labelAr}، أضف المفاتيح في Settings > Secrets:`
                : `To enable ${setupProvider.label} login, add these keys in Settings → Secrets:`}
            </span>
            <a
              href={setupProvider.consoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-[#C2410C] dark:text-[#FB923C] hover:underline shrink-0"
            >
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
              {setupProvider.consoleLabel}
            </a>
          </div>
          <div dir="ltr" className="font-mono text-[10px] text-neutral-600 dark:text-neutral-400">
            {setupProvider.envVars[0]} · {setupProvider.envVars[1]}
          </div>
          <div className="flex items-center gap-1.5">
            <span dir="ltr" className="font-mono text-[10px] text-neutral-500 truncate flex-1">
              Callback: {callbackUrl}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyCallback()}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 text-[10px] font-medium hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
            >
              {copiedCb ? (
                <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3 h-3" aria-hidden="true" />
              )}
              {isAr ? 'نسخ' : 'Copy'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
