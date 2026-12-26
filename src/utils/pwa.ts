import type { AppScreen } from '../types/clipflow';

export interface LaunchActionResult {
  screen: AppScreen | null;
  openNewClip: boolean;
}

const VALID_SCREENS = new Set<AppScreen>(['dashboard', 'pipeline', 'sources', 'settings']);

/**
 * Parses URL search parameters from Android launcher app shortcuts
 * (e.g. `/?action=new-clip`, `/?screen=sources`).
 */
export function parseLaunchAction(search: string): LaunchActionResult {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawScreen = (params.get('screen') ?? '').trim().toLowerCase() as AppScreen;
  const action = (params.get('action') ?? '').trim().toLowerCase();

  return {
    screen: VALID_SCREENS.has(rawScreen) ? rawScreen : null,
    openNewClip: action === 'new-clip',
  };
}

export function isAndroidUserAgent(userAgent: string): boolean {
  return /android/i.test(userAgent || '');
}

export function isIOSUserAgent(userAgent: string): boolean {
  return /iphone|ipad|ipod/i.test(userAgent || '');
}

export function normalizeAppOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export interface AndroidPackageGuide {
  origin: string;
  manifestUrl: string;
  bubblewrapInitCmd: string;
  bubblewrapBuildCmd: string;
  pwaBuilderUrl: string;
}

/**
 * Builds Android TWA / APK packaging commands grounded in the current app origin.
 */
export function buildAndroidPackageCommands(rawUrl: string): AndroidPackageGuide {
  const origin = normalizeAppOrigin(rawUrl) || 'https://your-app-domain.com';
  const manifestUrl = `${origin}/manifest.webmanifest`;
  return {
    origin,
    manifestUrl,
    bubblewrapInitCmd: `npx @bubblewrap/cli init --manifest ${manifestUrl}`,
    bubblewrapBuildCmd: 'npx @bubblewrap/cli build',
    pwaBuilderUrl: `https://www.pwabuilder.com/?site=${encodeURIComponent(origin)}`,
  };
}
