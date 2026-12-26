import { FolderOpen, GitBranch, LayoutDashboard, Settings } from 'lucide-react';
import type { AppScreen } from '../types/clipflow';
import type { CopyBundle } from '../utils/i18n';

interface MobileBottomNavProps {
  activeScreen: AppScreen;
  copy: CopyBundle;
  onNavigate: (screen: AppScreen) => void;
}

export function MobileBottomNav({ activeScreen, copy, onNavigate }: MobileBottomNavProps) {
  const items: Array<{ id: AppScreen; label: string; Icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: copy.navDashboard, Icon: LayoutDashboard },
    { id: 'pipeline', label: copy.navPipeline, Icon: GitBranch },
    { id: 'sources', label: copy.navSources, Icon: FolderOpen },
    { id: 'settings', label: copy.navSettings, Icon: Settings },
  ];

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-neutral-200/90 dark:border-neutral-800/90 bg-white/95 dark:bg-[#111214]/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-4 h-16 max-w-lg mx-auto px-1">
        {items.map(({ id, label, Icon }) => {
          const active = activeScreen === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 rounded-lg transition-colors cursor-pointer touch-manipulation ${
                active
                  ? 'text-[#E8590C] dark:text-[#FB923C]'
                  : 'text-neutral-500 dark:text-neutral-400 active:bg-neutral-100 dark:active:bg-neutral-800/60'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 inset-x-4 h-[2.5px] rounded-b-full bg-[#E8590C]"
                />
              )}
              <Icon className="w-5 h-5 shrink-0" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
              <span className="text-[11px] font-medium leading-none truncate max-w-[78px]">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
