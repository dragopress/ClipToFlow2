import { Cloud, CloudOff, Loader2, Plus } from 'lucide-react';
import type { AppScreen } from '../types/clipflow';
import type { CopyBundle } from '../utils/i18n';
import { PWAInstallButton } from './PWAInstallButton';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline';

interface TopBarProps {
  activeScreen: AppScreen;
  copy: CopyBundle;
  isAr?: boolean;
  syncStatus?: CloudSyncStatus;
  onNavigate: (screen: AppScreen) => void;
  onNewClip: () => void;
  onNotify?: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function TopBar({
  activeScreen,
  copy,
  isAr = false,
  syncStatus = 'idle',
  onNavigate,
  onNewClip,
  onNotify,
}: TopBarProps) {
  const navItems: Array<{ id: AppScreen; label: string }> = [
    { id: 'dashboard', label: copy.navDashboard },
    { id: 'pipeline', label: copy.navPipeline },
    { id: 'sources', label: copy.navSources },
    { id: 'settings', label: copy.navSettings },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-neutral-200/80 dark:border-neutral-800/80 bg-white/95 dark:bg-[#111214]/95 backdrop-blur">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sm:gap-8">
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            ClipFlow
          </button>

          {syncStatus !== 'idle' && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              title={
                syncStatus === 'synced'
                  ? copy.syncSynced
                  : syncStatus === 'syncing'
                    ? copy.syncSyncing
                    : copy.syncOffline
              }
              aria-label={
                syncStatus === 'synced'
                  ? copy.syncSynced
                  : syncStatus === 'syncing'
                    ? copy.syncSyncing
                    : copy.syncOffline
              }
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                syncStatus === 'synced'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : syncStatus === 'syncing'
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
              }`}
            >
              {syncStatus === 'synced' ? (
                <Cloud className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : syncStatus === 'syncing' ? (
                <Loader2 className="w-3 h-3 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <CloudOff className="w-3 h-3 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {syncStatus === 'synced'
                  ? copy.syncSynced
                  : syncStatus === 'syncing'
                    ? copy.syncSyncing
                    : copy.syncOffline}
              </span>
            </button>
          )}
        </div>

        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((item) => {
            const active = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-neutral-900 dark:text-white font-semibold'
                    : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[17px] h-[2px] bg-[#E8590C] rounded-full"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton variant="topbar" isAr={isAr} onNotify={onNotify} />
          <button
            type="button"
            onClick={onNewClip}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            {copy.newClip}
          </button>
        </div>
      </div>
    </header>
  );
}
