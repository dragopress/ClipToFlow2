import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  ClipFlowSettings,
  ClipFlowState,
  ClipItem,
  CustomTopic,
  SourceItem,
} from '../types/clipflow';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

let connectionChecked = false;

export async function testConnection(): Promise<void> {
  if (connectionChecked) return;
  connectionChecked = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function sanitizeFirestoreId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned || `item_${Date.now()}`;
}

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '').slice(0, maxLen);
}

function clampNumber(value: unknown, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

/**
 * Recursively strips `undefined` values (and non-finite numbers) from objects/arrays
 * because Firestore `setDoc()` rejects `undefined` anywhere inside nested maps.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val === undefined) continue;
      if (typeof val === 'number' && !Number.isFinite(val)) continue;
      cleaned[key] = stripUndefinedDeep(val);
    }
    return cleaned as T;
  }
  return value;
}

export function toFirestoreSettings(
  ownerId: string,
  settings: ClipFlowSettings,
  lastRunAt: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    ownerId,
    theme: settings.theme,
    autoTopicLock: Boolean(settings.autoTopicLock),
    topicWindowDays: Math.round(clampNumber(settings.topicWindowDays, 1, 30)),
    uiLanguage: settings.uiLanguage,
    colorMode: settings.colorMode,
    instagramUserId: clampString(settings.instagramUserId, 128),
    publishTimes: (settings.publishTimes ?? []).slice(0, 24).map((t) => clampString(t, 20)),
    bannedWords: (settings.bannedWords ?? []).slice(0, 400).map((w) => clampString(w, 80)),
    neutralReplacements: settings.neutralReplacements ?? {},
    lastRunAt: clampString(lastRunAt, 120),
    updatedAt: new Date().toISOString(),
  };
  if (settings.weeklyThemeSourceId) {
    out.weeklyThemeSourceId = clampString(settings.weeklyThemeSourceId, 128);
  }
  return stripUndefinedDeep(out);
}

export function toFirestoreClip(ownerId: string, clip: ClipItem): Record<string, unknown> {
  const safeId = sanitizeFirestoreId(clip.id);
  const out: Record<string, unknown> = {
    ownerId,
    id: safeId,
    sourceId: clampString(clip.sourceId, 128),
    sourceTitle: clampString(clip.sourceTitle, 240),
    topic: clip.topic,
    timeRange: clampString(clip.timeRange, 60),
    startSec: clampNumber(clip.startSec, 0, 86400),
    endSec: clampNumber(clip.endSec, 0, 86400),
    durationSec: clampNumber(clip.durationSec, 0, 3600),
    hook: clampString(clip.hook, 200),
    caption: clampString(clip.caption, 2200),
    transcriptSnippet: clampString(clip.transcriptSnippet, 6000),
    scheduleSlot: clampString(clip.scheduleSlot, 32),
    status: clip.status,
    views: clampNumber(clip.views, 0, 1000000000),
    comments: clampNumber(clip.comments, 0, 1000000000),
    likes: clampNumber(clip.likes, 0, 1000000000),
    hashtags: (clip.hashtags ?? []).slice(0, 30).map((h) => clampString(h, 64)),
    createdAt: clampString(clip.createdAt || new Date().toISOString(), 64),
    updatedAt: new Date().toISOString(),
  };
  if (clip.publishedAt) out.publishedAt = clampString(clip.publishedAt, 64);
  if (clip.permalink) out.permalink = clampString(clip.permalink, 1000);
  if (clip.campaignName) out.campaignName = clampString(clip.campaignName, 200);
  if (typeof clip.cpmUsd === 'number' && Number.isFinite(clip.cpmUsd)) {
    out.cpmUsd = clampNumber(clip.cpmUsd, 0, 10000);
  }
  if (clip.submissionDeadlineAt) {
    out.submissionDeadlineAt = clampString(clip.submissionDeadlineAt, 64);
  }
  if (clip.submissionStatus) out.submissionStatus = clip.submissionStatus;
  if (typeof clip.payoutAmountUsd === 'number' && Number.isFinite(clip.payoutAmountUsd)) {
    out.payoutAmountUsd = clampNumber(clip.payoutAmountUsd, 0, 10000000);
  }
  if (clip.customTopicId) out.customTopicId = clampString(clip.customTopicId, 128);
  if (clip.customTopicLabel) out.customTopicLabel = clampString(clip.customTopicLabel, 120);
  if (clip.customTopicTag) out.customTopicTag = clampString(clip.customTopicTag, 80);
  if (clip.autoTags && typeof clip.autoTags === 'object') {
    out.autoTags = {
      campaignTags: (clip.autoTags.campaignTags ?? [])
        .slice(0, 8)
        .map((t) => clampString(String(t ?? ''), 48)),
      platformCategories: (clip.autoTags.platformCategories ?? [])
        .slice(0, 5)
        .map((c) => ({
          platform: clampString(String(c.platform ?? ''), 32),
          category: clampString(String(c.category ?? ''), 48),
          fitScore: clampNumber(c.fitScore, 0, 100),
        })),
      complianceBadges: (clip.autoTags.complianceBadges ?? [])
        .slice(0, 6)
        .map((b) => ({
          id: clampString(String(b.id ?? ''), 40),
          label: clampString(String(b.label ?? ''), 48),
          tone: b.tone === 'emerald' || b.tone === 'red' ? b.tone : 'amber',
          reason: clampString(String(b.reason ?? ''), 180),
        })),
      summary: clampString(String(clip.autoTags.summary ?? ''), 260),
      analyzedAt: clampString(String(clip.autoTags.analyzedAt ?? ''), 64),
      model: clampString(String(clip.autoTags.model ?? 'gemini-helium'), 64),
    };
  }
  return stripUndefinedDeep(out);
}

export function toFirestoreSource(ownerId: string, source: SourceItem): Record<string, unknown> {
  const safeId = sanitizeFirestoreId(source.id);
  const out: Record<string, unknown> = {
    ownerId,
    id: safeId,
    title: clampString(source.title, 240),
    url: clampString(source.url, 1000),
    license: clampString(source.license, 300),
    permission: Boolean(source.permission),
    status: source.status,
    createdAt: clampString(source.createdAt || new Date().toISOString(), 64),
    updatedAt: new Date().toISOString(),
  };
  if (source.category === 'debate' || source.category === 'campaign') {
    out.category = source.category;
  }
  if (source.campaignRules && typeof source.campaignRules === 'object') {
    out.campaignRules = stripUndefinedDeep(source.campaignRules);
  }
  return stripUndefinedDeep(out);
}

export function toFirestoreCampaignTopic(
  ownerId: string,
  topic: CustomTopic
): Record<string, unknown> {
  const safeId = sanitizeFirestoreId(topic.id);
  const out: Record<string, unknown> = {
    ownerId,
    id: safeId,
    label: clampString(topic.label, 120),
    labelAr: clampString(topic.labelAr || topic.label, 120),
    tag: clampString(topic.tag, 80),
    createdAt: clampString(topic.createdAt || new Date().toISOString(), 64),
    updatedAt: new Date().toISOString(),
  };
  if (topic.sourceId) out.sourceId = clampString(topic.sourceId, 128);
  if (topic.campaignName) out.campaignName = clampString(topic.campaignName, 200);
  if (Array.isArray(topic.requiredHashtags)) {
    out.requiredHashtags = topic.requiredHashtags
      .slice(0, 20)
      .map((h) => clampString(h, 64));
  }
  return stripUndefinedDeep(out);
}

export async function pushSettingsToCloud(
  uid: string,
  settings: ClipFlowSettings,
  lastRunAt: string
): Promise<void> {
  const path = `users/${uid}/workspace/settings`;
  try {
    await setDoc(doc(db, 'users', uid, 'workspace', 'settings'), toFirestoreSettings(uid, settings, lastRunAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function pushClipToCloud(uid: string, clip: ClipItem): Promise<void> {
  const safeId = sanitizeFirestoreId(clip.id);
  const path = `users/${uid}/clips/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'clips', safeId), toFirestoreClip(uid, clip));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteClipFromCloud(uid: string, clipId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(clipId);
  const path = `users/${uid}/clips/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'clips', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function pushSourceToCloud(uid: string, source: SourceItem): Promise<void> {
  const safeId = sanitizeFirestoreId(source.id);
  const path = `users/${uid}/sources/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'sources', safeId), toFirestoreSource(uid, source));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSourceFromCloud(uid: string, sourceId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(sourceId);
  const path = `users/${uid}/sources/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'sources', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function pushCampaignTopicToCloud(uid: string, topic: CustomTopic): Promise<void> {
  const safeId = sanitizeFirestoreId(topic.id);
  const path = `users/${uid}/campaignTopics/${safeId}`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'campaignTopics', safeId),
      toFirestoreCampaignTopic(uid, topic)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCampaignTopicFromCloud(uid: string, topicId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(topicId);
  const path = `users/${uid}/campaignTopics/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'campaignTopics', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function hasCloudWorkspace(uid: string): Promise<boolean> {
  const path = `users/${uid}/workspace/settings`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'workspace', 'settings'));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function seedCloudWorkspaceOnce(uid: string, state: ClipFlowState): Promise<void> {
  const path = `users/${uid}/workspace`;
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'users', uid, 'workspace', 'settings'),
      toFirestoreSettings(uid, state.settings, state.lastRunAt ?? '')
    );
    for (const clip of state.clips.slice(0, 60)) {
      const safeId = sanitizeFirestoreId(clip.id);
      batch.set(doc(db, 'users', uid, 'clips', safeId), toFirestoreClip(uid, clip));
    }
    for (const source of state.sources.slice(0, 40)) {
      const safeId = sanitizeFirestoreId(source.id);
      batch.set(doc(db, 'users', uid, 'sources', safeId), toFirestoreSource(uid, source));
    }
    for (const topic of (state.campaignTopics ?? []).slice(0, 40)) {
      const safeId = sanitizeFirestoreId(topic.id);
      batch.set(
        doc(db, 'users', uid, 'campaignTopics', safeId),
        toFirestoreCampaignTopic(uid, topic)
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchCloudWorkspaceSnapshot(uid: string): Promise<{
  hasSettings: boolean;
  settings: Partial<ClipFlowSettings> | null;
  lastRunAt: string | null;
  clips: ClipItem[];
  sources: SourceItem[];
  campaignTopics: CustomTopic[];
}> {
  try {
    const settingsSnap = await getDoc(doc(db, 'users', uid, 'workspace', 'settings'));
    const clipsSnap = await getDocs(
      query(collection(db, 'users', uid, 'clips'), where('ownerId', '==', uid), limit(100))
    );
    const sourcesSnap = await getDocs(
      query(collection(db, 'users', uid, 'sources'), where('ownerId', '==', uid), limit(100))
    );
    const topicsSnap = await getDocs(
      query(collection(db, 'users', uid, 'campaignTopics'), where('ownerId', '==', uid), limit(100))
    );

    const rawSettings = settingsSnap.exists()
      ? (settingsSnap.data() as Record<string, unknown>)
      : null;

    return {
      hasSettings: settingsSnap.exists(),
      settings: rawSettings
        ? {
            theme: rawSettings.theme as ClipFlowSettings['theme'],
            autoTopicLock: Boolean(rawSettings.autoTopicLock),
            topicWindowDays:
              typeof rawSettings.topicWindowDays === 'number'
                ? rawSettings.topicWindowDays
                : undefined,
            weeklyThemeSourceId:
              typeof rawSettings.weeklyThemeSourceId === 'string'
                ? rawSettings.weeklyThemeSourceId
                : undefined,
            uiLanguage: rawSettings.uiLanguage as ClipFlowSettings['uiLanguage'],
            colorMode: rawSettings.colorMode as ClipFlowSettings['colorMode'],
            instagramUserId:
              typeof rawSettings.instagramUserId === 'string'
                ? rawSettings.instagramUserId
                : undefined,
            publishTimes: Array.isArray(rawSettings.publishTimes)
              ? (rawSettings.publishTimes as string[])
              : undefined,
            bannedWords: Array.isArray(rawSettings.bannedWords)
              ? (rawSettings.bannedWords as string[])
              : undefined,
            neutralReplacements:
              rawSettings.neutralReplacements &&
              typeof rawSettings.neutralReplacements === 'object'
                ? (rawSettings.neutralReplacements as Record<string, string>)
                : undefined,
          }
        : null,
      lastRunAt:
        rawSettings && typeof rawSettings.lastRunAt === 'string' ? rawSettings.lastRunAt : null,
      clips: clipsSnap.docs.map((d) => {
        const data = d.data() as ClipItem & { ownerId?: string; updatedAt?: string };
        const { ownerId: _o, updatedAt: _u, ...rest } = data;
        return rest as ClipItem;
      }),
      sources: sourcesSnap.docs.map((d) => {
        const data = d.data() as SourceItem & { ownerId?: string; updatedAt?: string };
        const { ownerId: _o, updatedAt: _u, ...rest } = data;
        return rest as SourceItem;
      }),
      campaignTopics: topicsSnap.docs.map((d) => {
        const data = d.data() as CustomTopic & { ownerId?: string; updatedAt?: string };
        const { ownerId: _o, updatedAt: _u, ...rest } = data;
        return rest as CustomTopic;
      }),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}`);
  }
}

export interface WorkspaceListenerCallbacks {
  onSettings: (settings: Partial<ClipFlowSettings>, lastRunAt: string | null) => void;
  onClips: (clips: ClipItem[]) => void;
  onSources: (sources: SourceItem[]) => void;
  onCampaignTopics: (topics: CustomTopic[]) => void;
  onError: (err: unknown) => void;
}

export function subscribeToUserWorkspace(
  uid: string,
  callbacks: WorkspaceListenerCallbacks
): () => void {
  const unsubs: Array<() => void> = [];

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'workspace', 'settings'),
      (snap) => {
        if (!snap.exists()) return;
        const raw = snap.data() as Record<string, unknown>;
        callbacks.onSettings(
          {
            theme: raw.theme as ClipFlowSettings['theme'],
            autoTopicLock:
              typeof raw.autoTopicLock === 'boolean' ? raw.autoTopicLock : undefined,
            topicWindowDays:
              typeof raw.topicWindowDays === 'number' ? raw.topicWindowDays : undefined,
            weeklyThemeSourceId:
              typeof raw.weeklyThemeSourceId === 'string'
                ? raw.weeklyThemeSourceId
                : undefined,
            uiLanguage: raw.uiLanguage as ClipFlowSettings['uiLanguage'],
            colorMode: raw.colorMode as ClipFlowSettings['colorMode'],
            instagramUserId:
              typeof raw.instagramUserId === 'string' ? raw.instagramUserId : undefined,
            publishTimes: Array.isArray(raw.publishTimes)
              ? (raw.publishTimes as string[])
              : undefined,
            bannedWords: Array.isArray(raw.bannedWords)
              ? (raw.bannedWords as string[])
              : undefined,
            neutralReplacements:
              raw.neutralReplacements && typeof raw.neutralReplacements === 'object'
                ? (raw.neutralReplacements as Record<string, string>)
                : undefined,
          },
          typeof raw.lastRunAt === 'string' ? raw.lastRunAt : null
        );
      },
      (error) => {
        callbacks.onError(error);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'clips'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        if (snap.empty) return;
        const items = snap.docs.map((d) => {
          const data = d.data() as ClipItem & { ownerId?: string; updatedAt?: string };
          const { ownerId: _o, updatedAt: _u, ...rest } = data;
          return rest as ClipItem;
        });
        items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        callbacks.onClips(items);
      },
      (error) => {
        callbacks.onError(error);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'sources'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        if (snap.empty) return;
        const items = snap.docs.map((d) => {
          const data = d.data() as SourceItem & { ownerId?: string; updatedAt?: string };
          const { ownerId: _o, updatedAt: _u, ...rest } = data;
          return rest as SourceItem;
        });
        callbacks.onSources(items);
      },
      (error) => {
        callbacks.onError(error);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'campaignTopics'),
        where('ownerId', '==', uid),
        limit(100)
      ),
      (snap) => {
        const items = snap.docs.map((d) => {
          const data = d.data() as CustomTopic & { ownerId?: string; updatedAt?: string };
          const { ownerId: _o, updatedAt: _u, ...rest } = data;
          return rest as CustomTopic;
        });
        callbacks.onCampaignTopics(items);
      },
      (error) => {
        callbacks.onError(error);
      }
    )
  );

  return () => {
    for (const unsub of unsubs) unsub();
  };
}
