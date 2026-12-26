import { createDefaultNodes, createInitialState, DEFAULT_SETTINGS } from '../data/defaults';
import type { ClipFlowState } from '../types/clipflow';
import { migrateNodesWithTopicFinder } from './clipflow';

const STORAGE_KEY = 'clipflow_workspace_v1';

export function loadState(): ClipFlowState {
  if (typeof window === 'undefined') {
    return createInitialState();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as Partial<ClipFlowState>;
    const fallback = createInitialState();

    return {
      sources: Array.isArray(parsed.sources) ? parsed.sources : fallback.sources,
      clips: Array.isArray(parsed.clips) ? parsed.clips : fallback.clips,
      nodes:
        Array.isArray(parsed.nodes) && parsed.nodes.length > 0
          ? migrateNodesWithTopicFinder(parsed.nodes)
          : createDefaultNodes(),
      settings: {
        theme: parsed.settings?.theme ?? DEFAULT_SETTINGS.theme,
        autoTopicLock:
          typeof parsed.settings?.autoTopicLock === 'boolean'
            ? parsed.settings.autoTopicLock
            : DEFAULT_SETTINGS.autoTopicLock,
        topicWindowDays:
          typeof parsed.settings?.topicWindowDays === 'number' &&
          Number.isFinite(parsed.settings.topicWindowDays) &&
          parsed.settings.topicWindowDays >= 1 &&
          parsed.settings.topicWindowDays <= 30
            ? Math.round(parsed.settings.topicWindowDays)
            : DEFAULT_SETTINGS.topicWindowDays,
        weeklyThemeSourceId:
          typeof parsed.settings?.weeklyThemeSourceId === 'string' &&
          parsed.settings.weeklyThemeSourceId.trim()
            ? parsed.settings.weeklyThemeSourceId.trim()
            : undefined,
        uiLanguage:
          parsed.settings?.uiLanguage === 'en' ||
          parsed.settings?.uiLanguage === 'ar' ||
          parsed.settings?.uiLanguage === 'bilingual'
            ? parsed.settings.uiLanguage
            : DEFAULT_SETTINGS.uiLanguage,
        bannedWords:
          Array.isArray(parsed.settings?.bannedWords) && parsed.settings.bannedWords.length > 0
            ? parsed.settings.bannedWords
            : [...DEFAULT_SETTINGS.bannedWords],
        neutralReplacements:
          parsed.settings?.neutralReplacements &&
          typeof parsed.settings.neutralReplacements === 'object' &&
          !Array.isArray(parsed.settings.neutralReplacements)
            ? parsed.settings.neutralReplacements
            : { ...DEFAULT_SETTINGS.neutralReplacements },
        instagramUserId:
          typeof parsed.settings?.instagramUserId === 'string'
            ? parsed.settings.instagramUserId
            : DEFAULT_SETTINGS.instagramUserId,
        publishTimes:
          Array.isArray(parsed.settings?.publishTimes) && parsed.settings.publishTimes.length > 0
            ? parsed.settings.publishTimes
            : [...DEFAULT_SETTINGS.publishTimes],
        colorMode:
          parsed.settings?.colorMode === 'dark' || parsed.settings?.colorMode === 'light'
            ? parsed.settings.colorMode
            : DEFAULT_SETTINGS.colorMode,
        apiKeys: {
          ...DEFAULT_SETTINGS.apiKeys!,
          ...(parsed.settings?.apiKeys && typeof parsed.settings.apiKeys === 'object'
            ? parsed.settings.apiKeys
            : {}),
        },
        mcp: {
          ...DEFAULT_SETTINGS.mcp!,
          ...(parsed.settings?.mcp && typeof parsed.settings.mcp === 'object'
            ? parsed.settings.mcp
            : {}),
        },
        socialLinks: {
          ...DEFAULT_SETTINGS.socialLinks!,
          ...(parsed.settings?.socialLinks && typeof parsed.settings.socialLinks === 'object'
            ? parsed.settings.socialLinks
            : {}),
        },
        aiLinks: {
          ...DEFAULT_SETTINGS.aiLinks!,
          ...(parsed.settings?.aiLinks && typeof parsed.settings.aiLinks === 'object'
            ? parsed.settings.aiLinks
            : {}),
        },
      },
      logs: Array.isArray(parsed.logs) ? parsed.logs : fallback.logs,
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : fallback.lastRunAt,
      campaignTopics: Array.isArray(parsed.campaignTopics) ? parsed.campaignTopics : [],
    };
  } catch {
    return createInitialState();
  }
}

export function saveState(state: ClipFlowState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota/storage errors in restricted browsing contexts
  }
}

export function clearState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadJson(filename: string, data: unknown): void {
  downloadTextFile(filename, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
}

export function readJsonFile(file: File): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(JSON.parse(String(reader.result ?? '')));
      } catch {
        reject(new Error('Invalid JSON file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsText(file, 'utf-8');
  });
}
