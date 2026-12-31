/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { FindMomentsModal } from './components/FindMomentsModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { NewClipModal } from './components/NewClipModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PipelineView } from './components/PipelineView';
import { SettingsView } from './components/SettingsView';
import { SourcesView } from './components/SourcesView';
import { TopBar, type CloudSyncStatus } from './components/TopBar';
import { TopicAutomationModal } from './components/TopicAutomationModal';
import { VideoGeneratorModal } from './components/VideoGeneratorModal';
import { createInitialState } from './data/defaults';
import type {
  AppScreen,
  CampaignPublishPayload,
  ClipAutoTagResult,
  ClipFlowSettings,
  ClipFlowState,
  ClipItem,
  ClipStatus,
  CustomTopic,
  FlowLogEntry,
  PipelineNode,
  PlannedTopicItem,
  PlatformPublishRecord,
  PublishPlatform,
  ReelVideoScript,
  SourceItem,
  SubmissionStatus,
  TopicId,
} from './types/clipflow';
import {
  deriveCampaignTopicsFromSource,
  mergeCampaignTopics,
} from './utils/campaignTopics';
import type { CrClipSyncUpdate } from './utils/rewardsHelpers';
import type { WhopClipSyncUpdate } from './utils/whopHelpers';
import { initFirebaseAuth, type AuthUserSummary } from './utils/firebaseAuth';
import {
  deleteCampaignTopicFromCloud,
  deleteClipFromCloud,
  deleteSourceFromCloud,
  fetchCloudWorkspaceSnapshot,
  hasCloudWorkspace,
  pushCampaignTopicToCloud,
  pushClipToCloud,
  pushSettingsToCloud,
  pushSourceToCloud,
  seedCloudWorkspaceOnce,
  subscribeToUserWorkspace,
  testConnection,
} from './utils/firestoreSync';
import { getCopy } from './utils/i18n';
import { buildClipFromCampaignSource } from './utils/postPack';
import { resolveAutomationConfig } from './utils/automationHelpers';
import { mergeAutoTagsIntoHashtags } from './utils/autoTagHelpers';
import { parseLaunchAction } from './utils/pwa';
import { findBestSourceForTheme } from './utils/sourceCategories';
import { clearState, loadState, saveState } from './utils/storage';
import {
  buildScriptFromPlannedTopic,
  buildWeeklyAutoQueue,
  computeWinningTopicForWindow,
} from './utils/topicAutomation';

function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function App() {
  const [state, setState] = useState<ClipFlowState>(() => loadState());
  const [activeScreen, setActiveScreen] = useState<AppScreen>('dashboard');
  const [newClipOpen, setNewClipOpen] = useState(false);
  const [editingClip, setEditingClip] = useState<ClipItem | null>(null);
  const [momentFinderOpen, setMomentFinderOpen] = useState(false);
  const [momentFinderSourceId, setMomentFinderSourceId] = useState<string | null>(null);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoModalClip, setVideoModalClip] = useState<ClipItem | null>(null);
  const [videoModalSource, setVideoModalSource] = useState<SourceItem | null>(null);
  const [videoModalScript, setVideoModalScript] = useState<ReelVideoScript | null>(null);
  const [videoModalTopic, setVideoModalTopic] = useState<TopicId | null>(null);

  useEffect(() => {
    const launch = parseLaunchAction(window.location.search);
    if (launch.screen) {
      setActiveScreen(launch.screen);
    }
    if (launch.openNewClip) {
      setEditingClip(null);
      setNewClipOpen(true);
    }
    if (launch.screen || launch.openNewClip) {
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);
  const [videoModalMode, setVideoModalMode] = useState<'video' | 'slideshow'>('video');
  const [videoAutoAudioOnOpen, setVideoAutoAudioOnOpen] = useState(false);
  const [videoAutoBgOnOpen, setVideoAutoBgOnOpen] = useState(false);
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [autoRunSignal, setAutoRunSignal] = useState(0);
  const [toast, setToast] = useState<{ text: string; level: 'info' | 'success' | 'error' } | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('idle');

  const stateRef = useRef(state);
  stateRef.current = state;
  const cloudReadyRef = useRef(false);
  const skipCloudPushRef = useRef(false);
  const lastPushedSettingsRef = useRef('');
  const lastPushedClipsRef = useRef<Map<string, string>>(new Map());
  const lastPushedSourcesRef = useRef<Map<string, string>>(new Map());
  const lastPushedTopicsRef = useRef<Map<string, string>>(new Map());

  const copy = useMemo(() => getCopy(state.settings.uiLanguage), [state.settings.uiLanguage]);

  function serializeCloudSettings(settings: ClipFlowSettings, lastRunAt: string | null): string {
    return JSON.stringify({
      theme: settings.theme,
      autoTopicLock: settings.autoTopicLock,
      topicWindowDays: settings.topicWindowDays,
      weeklyThemeSourceId: settings.weeklyThemeSourceId ?? '',
      uiLanguage: settings.uiLanguage,
      colorMode: settings.colorMode,
      instagramUserId: settings.instagramUserId,
      publishTimes: settings.publishTimes,
      bannedWords: settings.bannedWords,
      neutralReplacements: settings.neutralReplacements,
      lastRunAt: lastRunAt ?? '',
    });
  }

  function snapshotSyncedRefs(s: ClipFlowState) {
    lastPushedSettingsRef.current = serializeCloudSettings(s.settings, s.lastRunAt);
    lastPushedClipsRef.current = new Map(s.clips.map((c) => [c.id, JSON.stringify(c)]));
    lastPushedSourcesRef.current = new Map(s.sources.map((src) => [src.id, JSON.stringify(src)]));
    lastPushedTopicsRef.current = new Map(
      (s.campaignTopics ?? []).map((t) => [t.id, JSON.stringify(t)])
    );
  }

  useEffect(() => {
    void testConnection();
    const unsub = initFirebaseAuth(
      (user) => {
        setAuthUser(user);
        setAuthReady(true);
      },
      () => {
        setAuthUser(null);
        setAuthReady(true);
        cloudReadyRef.current = false;
        setSyncStatus('idle');
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !authUser?.uid) return;
    const uid = authUser.uid;
    let cancelled = false;
    let unsubWorkspace: (() => void) | null = null;

    async function bootstrapCloud() {
      setSyncStatus('syncing');
      try {
        const exists = await hasCloudWorkspace(uid);
        if (cancelled) return;
        if (!exists) {
          await seedCloudWorkspaceOnce(uid, stateRef.current);
          if (cancelled) return;
          snapshotSyncedRefs(stateRef.current);
        } else {
          const snap = await fetchCloudWorkspaceSnapshot(uid);
          if (cancelled) return;
          skipCloudPushRef.current = true;
          setState((prev) => {
            const mergedSettings: ClipFlowSettings = {
              ...prev.settings,
              ...(snap.settings ?? {}),
              apiKeys: prev.settings.apiKeys,
              mcp: prev.settings.mcp,
              socialLinks: prev.settings.socialLinks,
              aiLinks: prev.settings.aiLinks,
            };
            const nextState: ClipFlowState = {
              ...prev,
              settings: mergedSettings,
              lastRunAt: snap.lastRunAt ?? prev.lastRunAt,
              clips: snap.clips.length > 0 ? snap.clips.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)) : prev.clips,
              sources: snap.sources.length > 0 ? snap.sources : prev.sources,
              campaignTopics: snap.campaignTopics.length > 0 ? snap.campaignTopics : prev.campaignTopics,
            };
            snapshotSyncedRefs(nextState);
            return nextState;
          });
        }
        cloudReadyRef.current = true;
        setSyncStatus('synced');

        unsubWorkspace = subscribeToUserWorkspace(uid, {
          onSettings: (remoteSettings, remoteLastRunAt) => {
            if (cancelled) return;
            skipCloudPushRef.current = true;
            setState((prev) => {
              const mergedSettings: ClipFlowSettings = {
                ...prev.settings,
                ...remoteSettings,
                apiKeys: prev.settings.apiKeys,
                mcp: prev.settings.mcp,
                socialLinks: prev.settings.socialLinks,
                aiLinks: prev.settings.aiLinks,
              };
              const nextLastRun = remoteLastRunAt ?? prev.lastRunAt;
              lastPushedSettingsRef.current = serializeCloudSettings(mergedSettings, nextLastRun);
              return { ...prev, settings: mergedSettings, lastRunAt: nextLastRun };
            });
            setSyncStatus('synced');
          },
          onClips: (remoteClips) => {
            if (cancelled) return;
            skipCloudPushRef.current = true;
            lastPushedClipsRef.current = new Map(remoteClips.map((c) => [c.id, JSON.stringify(c)]));
            setState((prev) => ({ ...prev, clips: remoteClips }));
            setSyncStatus('synced');
          },
          onSources: (remoteSources) => {
            if (cancelled) return;
            skipCloudPushRef.current = true;
            lastPushedSourcesRef.current = new Map(
              remoteSources.map((src) => [src.id, JSON.stringify(src)])
            );
            setState((prev) => ({ ...prev, sources: remoteSources }));
            setSyncStatus('synced');
          },
          onCampaignTopics: (remoteTopics) => {
            if (cancelled) return;
            skipCloudPushRef.current = true;
            lastPushedTopicsRef.current = new Map(
              remoteTopics.map((t) => [t.id, JSON.stringify(t)])
            );
            setState((prev) => ({ ...prev, campaignTopics: remoteTopics }));
            setSyncStatus('synced');
          },
          onError: () => {
            if (!cancelled) setSyncStatus('offline');
          },
        });
      } catch {
        if (!cancelled) {
          cloudReadyRef.current = false;
          setSyncStatus('offline');
        }
      }
    }

    void bootstrapCloud();
    return () => {
      cancelled = true;
      cloudReadyRef.current = false;
      if (unsubWorkspace) unsubWorkspace();
    };
  }, [authReady, authUser?.uid]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.settings.colorMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.settings.colorMode]);

  useEffect(() => {
    const root = document.documentElement;
    root.dir = state.settings.uiLanguage === 'ar' ? 'rtl' : 'ltr';
    root.lang = state.settings.uiLanguage === 'ar' ? 'ar' : 'en';
  }, [state.settings.uiLanguage]);

  useEffect(() => {
    saveState(state);
  }, [state]);

  // Debounced differential sync to Firestore when signed in
  useEffect(() => {
    if (!authReady || !authUser?.uid || !cloudReadyRef.current) return;
    if (skipCloudPushRef.current) {
      skipCloudPushRef.current = false;
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncStatus('offline');
      return;
    }

    const uid = authUser.uid;
    const timer = window.setTimeout(async () => {
      const current = stateRef.current;
      const tasks: Promise<void>[] = [];

      const nextSettingsSig = serializeCloudSettings(current.settings, current.lastRunAt);
      if (nextSettingsSig !== lastPushedSettingsRef.current) {
        lastPushedSettingsRef.current = nextSettingsSig;
        tasks.push(pushSettingsToCloud(uid, current.settings, current.lastRunAt ?? ''));
      }

      const nextClipsMap = new Map<string, string>();
      for (const clip of current.clips) {
        const sig = JSON.stringify(clip);
        nextClipsMap.set(clip.id, sig);
        if (lastPushedClipsRef.current.get(clip.id) !== sig) {
          tasks.push(pushClipToCloud(uid, clip));
        }
      }
      for (const prevId of lastPushedClipsRef.current.keys()) {
        if (!nextClipsMap.has(prevId)) {
          tasks.push(deleteClipFromCloud(uid, prevId));
        }
      }
      lastPushedClipsRef.current = nextClipsMap;

      const nextSourcesMap = new Map<string, string>();
      for (const src of current.sources) {
        const sig = JSON.stringify(src);
        nextSourcesMap.set(src.id, sig);
        if (lastPushedSourcesRef.current.get(src.id) !== sig) {
          tasks.push(pushSourceToCloud(uid, src));
        }
      }
      for (const prevId of lastPushedSourcesRef.current.keys()) {
        if (!nextSourcesMap.has(prevId)) {
          tasks.push(deleteSourceFromCloud(uid, prevId));
        }
      }
      lastPushedSourcesRef.current = nextSourcesMap;

      const nextTopicsMap = new Map<string, string>();
      for (const topic of current.campaignTopics ?? []) {
        const sig = JSON.stringify(topic);
        nextTopicsMap.set(topic.id, sig);
        if (lastPushedTopicsRef.current.get(topic.id) !== sig) {
          tasks.push(pushCampaignTopicToCloud(uid, topic));
        }
      }
      for (const prevId of lastPushedTopicsRef.current.keys()) {
        if (!nextTopicsMap.has(prevId)) {
          tasks.push(deleteCampaignTopicFromCloud(uid, prevId));
        }
      }
      lastPushedTopicsRef.current = nextTopicsMap;

      if (tasks.length === 0) return;
      setSyncStatus('syncing');
      try {
        await Promise.all(tasks);
        setSyncStatus('synced');
      } catch {
        setSyncStatus('offline');
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    authUser?.uid,
    state.settings,
    state.lastRunAt,
    state.clips,
    state.sources,
    state.campaignTopics,
  ]);

  const winner = useMemo(
    () => computeWinningTopicForWindow(state.clips, state.settings.topicWindowDays),
    [state.clips, state.settings.topicWindowDays]
  );

  // Automatically keep settings.theme and linked Debate/Campaign locked to the highest-commented topic
  useEffect(() => {
    if (!state.settings.autoTopicLock) return;
    if (winner.theme === 'any') return;
    const matchedSource = findBestSourceForTheme(
      state.sources,
      winner.theme,
      state.campaignTopics ?? []
    );
    const needsThemeUpdate = state.settings.theme !== winner.theme;
    const needsSourceLink = !state.settings.weeklyThemeSourceId && Boolean(matchedSource);
    if (!needsThemeUpdate && !needsSourceLink) return;
    setState((prev) => {
      if (!prev.settings.autoTopicLock) return prev;
      const nextSourceId =
        needsThemeUpdate
          ? matchedSource?.id ?? prev.settings.weeklyThemeSourceId
          : prev.settings.weeklyThemeSourceId ?? matchedSource?.id;
      if (
        prev.settings.theme === winner.theme &&
        prev.settings.weeklyThemeSourceId === nextSourceId
      ) {
        return prev;
      }
      return {
        ...prev,
        settings: {
          ...prev.settings,
          theme: winner.theme,
          weeklyThemeSourceId: nextSourceId,
        },
        logs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowHHMM(),
            nodeTitle: 'Topic Automation',
            level: 'info' as const,
            message: `Auto-locked weekly theme to "${winner.theme}"${matchedSource ? ` → ${matchedSource.title}` : ''} (${winner.comments} comments, ${prev.settings.topicWindowDays}d window).`,
          },
          ...prev.logs,
        ].slice(0, 60),
      };
    });
  }, [
    state.settings.autoTopicLock,
    state.settings.theme,
    state.settings.weeklyThemeSourceId,
    state.sources,
    state.campaignTopics,
    winner.theme,
    winner.comments,
  ]);

  function notify(text: string, level: 'info' | 'success' | 'error' = 'info') {
    setToast({ text, level });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }

  function appendLog(entry: Omit<FlowLogEntry, 'id' | 'timestamp'>) {
    const full: FlowLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowHHMM(),
      ...entry,
    };
    setState((prev) => ({
      ...prev,
      logs: [full, ...prev.logs].slice(0, 60),
    }));
  }

  function handleUpdateNodes(nodes: PipelineNode[]) {
    setState((prev) => ({ ...prev, nodes }));
  }

  function handleChangeSources(sources: SourceItem[]) {
    const prevIds = new Set(state.sources.map((s) => s.id));
    const changedOrNew = sources.filter((s) => {
      if (!prevIds.has(s.id)) return true;
      const old = state.sources.find((ps) => ps.id === s.id);
      return (
        old?.title !== s.title ||
        old?.campaignRules?.checkedAt !== s.campaignRules?.checkedAt
      );
    });

    let currentTopics = state.campaignTopics ?? [];
    const newlyAddedAll: CustomTopic[] = [];
    for (const src of changedOrNew) {
      const derived = deriveCampaignTopicsFromSource(src, currentTopics);
      if (derived.length > 0) {
        const merged = mergeCampaignTopics(currentTopics, derived);
        currentTopics = merged.nextTopics;
        newlyAddedAll.push(...merged.addedTopics);
      }
    }

    setState((prev) => ({
      ...prev,
      sources,
      campaignTopics:
        newlyAddedAll.length > 0
          ? mergeCampaignTopics(prev.campaignTopics ?? [], newlyAddedAll).nextTopics
          : prev.campaignTopics ?? [],
      logs:
        newlyAddedAll.length > 0
          ? [
              {
                id: `log-ct-${Date.now()}`,
                timestamp: nowHHMM(),
                nodeTitle: 'Campaign Topics',
                level: 'success' as const,
                message: `Auto-added ${newlyAddedAll.length} campaign topic(s): ${newlyAddedAll.map((t) => t.tag).join(', ')}`,
              },
              ...prev.logs,
            ].slice(0, 60)
          : prev.logs,
    }));

    if (newlyAddedAll.length > 0) {
      const tagsPreview = newlyAddedAll.slice(0, 3).map((t) => t.tag).join(', ');
      notify(
        state.settings.uiLanguage === 'ar'
          ? `تمت إضافة ${newlyAddedAll.length} مواضيع جديدة من الحملة تلقائياً.`
          : `Auto-added ${newlyAddedAll.length} new campaign topic${newlyAddedAll.length === 1 ? '' : 's'}: ${tagsPreview}`,
        'success'
      );
    }
  }

  function handleAddCampaignTopics(incoming: CustomTopic[]) {
    if (incoming.length === 0) return;
    setState((prev) => {
      const { nextTopics, addedTopics } = mergeCampaignTopics(
        prev.campaignTopics ?? [],
        incoming
      );
      if (addedTopics.length === 0) return prev;
      return {
        ...prev,
        campaignTopics: nextTopics,
        logs: [
          {
            id: `log-ct-${Date.now()}`,
            timestamp: nowHHMM(),
            nodeTitle: 'Campaign Topics',
            level: 'success' as const,
            message: `Saved ${addedTopics.length} new topic(s): ${addedTopics.map((t) => t.tag).join(', ')}`,
          },
          ...prev.logs,
        ].slice(0, 60),
      };
    });
  }

  function handleRemoveCampaignTopic(topicId: string) {
    setState((prev) => {
      const next = (prev.campaignTopics ?? []).filter((t) => t.id !== topicId);
      if (next.length === (prev.campaignTopics ?? []).length) return prev;
      return {
        ...prev,
        campaignTopics: next,
      };
    });
    notify(
      state.settings.uiLanguage === 'ar'
        ? 'تم حذف موضوع الحملة.'
        : 'Removed campaign topic.',
      'info'
    );
  }

  function handleUpdateSettings(settings: ClipFlowSettings) {
    setState((prev) => ({ ...prev, settings }));
  }

  function openNewClipModal() {
    setEditingClip(null);
    setNewClipOpen(true);
  }

  function openEditClipModal(clip: ClipItem) {
    setEditingClip(clip);
    setNewClipOpen(true);
  }

  function closeClipModal() {
    setNewClipOpen(false);
    setEditingClip(null);
  }

  function openMomentFinder(sourceId?: string) {
    setMomentFinderSourceId(sourceId ?? null);
    setMomentFinderOpen(true);
  }

  function openVideoGenerator(
    clip?: ClipItem,
    script?: ReelVideoScript,
    autoAudio = false,
    autoVisualBg = false
  ) {
    setVideoModalClip(clip ?? null);
    setVideoModalSource(null);
    setVideoModalScript(script ?? null);
    setVideoModalTopic(clip?.topic ?? null);
    setVideoModalMode('video');
    setVideoAutoAudioOnOpen(autoAudio);
    setVideoAutoBgOnOpen(autoVisualBg);
    setVideoModalOpen(true);
  }

  function openVideoGeneratorForSource(source: SourceItem) {
    setVideoModalClip(null);
    setVideoModalSource(source);
    setVideoModalScript(null);
    setVideoModalTopic(null);
    setVideoModalMode('video');
    setVideoAutoAudioOnOpen(true);
    setVideoAutoBgOnOpen(true);
    setVideoModalOpen(true);
  }

  function handleSaveAndBuildFromMedia(source: SourceItem) {
    const newClip = buildClipFromCampaignSource({
      source,
      publishTimes: state.settings.publishTimes,
      existingClips: state.clips,
      uiLanguage: state.settings.uiLanguage,
      campaignTopics: state.campaignTopics ?? [],
    });

    setState((prev) => ({
      ...prev,
      clips: [newClip, ...prev.clips],
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: 'Check Campaign Rules',
          level: 'success' as const,
          message: `Created & saved clip from campaign media: "${newClip.hook}" (${newClip.scheduleSlot} · Review).`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));

    notify(
      state.settings.uiLanguage === 'ar'
        ? `تم إنشاء وحفظ مقطع جديد من وسائط "${source.title}" في قائمة المراجعة.`
        : `Created & saved clip from "${source.title}" media (Review queue · ${newClip.scheduleSlot}).`,
      'success'
    );

    setVideoModalClip(newClip);
    setVideoModalSource(source);
    setVideoModalScript(null);
    setVideoModalTopic(newClip.topic);
    setVideoModalMode('video');
    setVideoAutoAudioOnOpen(true);
    setVideoAutoBgOnOpen(true);
    setVideoModalOpen(true);
  }

  function openSlideshowForSource(source: SourceItem) {
    setVideoModalClip(null);
    setVideoModalSource(source);
    setVideoModalScript(null);
    setVideoModalTopic(null);
    setVideoModalMode('slideshow');
    setVideoAutoAudioOnOpen(false);
    setVideoAutoBgOnOpen(false);
    setVideoModalOpen(true);
  }

  function openPlannedTopicInVideo(item: PlannedTopicItem) {
    setTopicModalOpen(false);
    setVideoModalClip(null);
    setVideoModalSource(null);
    setVideoModalScript(buildScriptFromPlannedTopic(item, 16));
    setVideoModalTopic(item.topic);
    setVideoModalMode('video');
    setVideoAutoAudioOnOpen(true);
    setVideoAutoBgOnOpen(true);
    setVideoModalOpen(true);
  }

  function handleSaveClip(clip: ClipItem, isEdit: boolean) {
    setState((prev) => ({
      ...prev,
      clips: isEdit
        ? prev.clips.map((c) => (c.id === clip.id ? clip : c))
        : [clip, ...prev.clips],
      nodes: prev.nodes.map((n) =>
        n.kind === 'hook'
          ? { ...n, config: { ...n.config, sample_hook: clip.hook } }
          : n.kind === 'neutrality'
            ? { ...n, config: { ...n.config, sample_caption: clip.caption } }
            : n
      ),
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: isEdit ? 'Edit Clip Studio' : 'Schedule Instagram',
          level: 'success' as const,
          message: isEdit
            ? `Updated clip (${clip.status}): "${clip.hook}"`
            : `Scheduled clip for ${clip.scheduleSlot} Morocco time: "${clip.hook}"`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));
    notify(
      isEdit ? 'Saved changes to clip.' : `Scheduled clip for ${clip.scheduleSlot}.`,
      'success'
    );
  }

  function handleAddClipsToReview(newClips: ClipItem[]) {
    if (newClips.length === 0) return;
    setState((prev) => ({
      ...prev,
      clips: [...newClips, ...prev.clips],
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: 'Find strongest moment',
          level: 'success' as const,
          message: `Added ${newClips.length} AI-selected moment${newClips.length === 1 ? '' : 's'} to Review queue.`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));
  }

  function handleUpdateClipStatus(
    clipId: string,
    status: ClipStatus,
    campaignPatch?: CampaignPublishPayload
  ) {
    const nowIso = new Date().toISOString();
    const deadlineIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== clipId) return c;
        const shouldStartTimer =
          status === 'published' &&
          campaignPatch?.startTimer &&
          (campaignPatch.campaignName || campaignPatch.cpmUsd || c.campaignName || c.cpmUsd);

        return {
          ...c,
          status,
          publishedAt: status === 'published' ? c.publishedAt ?? nowIso : c.publishedAt,
          permalink: campaignPatch?.permalink !== undefined ? campaignPatch.permalink : c.permalink,
          campaignName:
            campaignPatch?.campaignName !== undefined
              ? campaignPatch.campaignName
              : c.campaignName,
          cpmUsd: campaignPatch?.cpmUsd !== undefined ? campaignPatch.cpmUsd : c.cpmUsd,
          submissionDeadlineAt: shouldStartTimer
            ? c.submissionDeadlineAt ?? deadlineIso
            : c.submissionDeadlineAt,
          submissionStatus:
            status === 'published'
              ? c.submissionStatus ?? 'not_submitted'
              : c.submissionStatus,
        };
      }),
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: 'Clip Review',
          level: status === 'rejected' ? ('warn' as const) : ('success' as const),
          message:
            status === 'published' && campaignPatch?.permalink
              ? `Marked clip published with permalink: ${campaignPatch.permalink}`
              : `Moved clip status to "${status}".`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));
    notify(
      status === 'published'
        ? 'Clip marked published.'
        : status === 'scheduled'
          ? 'Clip approved and scheduled.'
          : status === 'rejected'
            ? 'Clip rejected.'
            : `Clip status updated to ${status}.`,
      status === 'rejected' ? 'info' : 'success'
    );
  }

  function handleUpdateSubmissionStatus(clipId: string, submissionStatus: SubmissionStatus) {
    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === clipId ? { ...c, submissionStatus } : c
      ),
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: 'Campaign payouts',
          level: submissionStatus === 'rejected' ? ('warn' as const) : ('success' as const),
          message: `Updated Content Rewards submission status to "${submissionStatus}".`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));
    notify(`Submission marked "${submissionStatus}".`, 'success');
  }

  function handleUpdateClipPublishStatus(
    clipId: string,
    patch: Partial<Record<PublishPlatform, PlatformPublishRecord>>
  ) {
    const targetClip = state.clips.find((c) => c.id === clipId);
    const autoCfg = resolveAutomationConfig(state.settings);
    if (
      autoCfg.webhookEnabled &&
      autoCfg.alertOnPublishFailure &&
      autoCfg.webhookUrl.startsWith('https://')
    ) {
      (Object.entries(patch) as Array<[PublishPlatform, PlatformPublishRecord]>).forEach(
        ([platform, rec]) => {
          if (rec?.state === 'error') {
            fetch('/api/automation/webhook', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                webhookUrl: autoCfg.webhookUrl,
                event: 'publish_failed',
                title: `Publish failed on ${platform}`,
                message: rec.message || `Clip "${targetClip?.hook ?? clipId}" failed to publish.`,
                clipId,
                platform,
                campaignName: targetClip?.campaignName,
              }),
            }).catch(() => {});
          }
        }
      );
    }

    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === clipId
          ? {
              ...c,
              publishStatus: {
                ...(c.publishStatus ?? {}),
                ...patch,
              },
            }
          : c
      ),
    }));
  }

  function handleUpdateClipAutoTags(clipId: string, autoTags: ClipAutoTagResult) {
    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === clipId
          ? {
              ...c,
              autoTags,
              hashtags: mergeAutoTagsIntoHashtags(c.hashtags, autoTags.campaignTags, 12),
            }
          : c
      ),
    }));
  }

  function handleApplyWhopClipUpdates(updates: WhopClipSyncUpdate[]) {
    if (updates.length === 0) return;
    const byId = new Map(updates.map((u) => [u.clipId, u]));
    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        const update = byId.get(c.id);
        if (!update) return c;
        // Avoid downgrading an already-paid clip back to approved/rejected
        const nextStatus =
          c.submissionStatus === 'paid' && update.submissionStatus !== 'paid'
            ? 'paid'
            : update.submissionStatus;
        return {
          ...c,
          submissionStatus: nextStatus,
          payoutAmountUsd:
            update.submissionStatus === 'rejected' && nextStatus === 'rejected'
              ? 0
              : update.payoutAmountUsd > 0
                ? update.payoutAmountUsd
                : c.payoutAmountUsd,
        };
      }),
    }));
  }

  function handleApplyCrClipUpdates(updates: CrClipSyncUpdate[]) {
    if (updates.length === 0) return;
    const rank = (s: SubmissionStatus | undefined) =>
      s === 'paid' ? 4 : s === 'approved' ? 3 : s === 'submitted' ? 2 : s === 'rejected' ? 1 : 0;
    const byId = new Map(updates.map((u) => [u.clipId, u]));
    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        const update = byId.get(c.id);
        if (!update) return c;
        const nextStatus =
          rank(c.submissionStatus) > rank(update.submissionStatus)
            ? c.submissionStatus
            : update.submissionStatus;
        return {
          ...c,
          submissionStatus: nextStatus,
          payoutAmountUsd:
            update.payoutAmountUsd > 0 ? update.payoutAmountUsd : c.payoutAmountUsd,
        };
      }),
    }));
  }

  function handleDeleteClip(clipId: string) {
    setState((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.id !== clipId),
    }));
    notify('Deleted clip from queue.', 'info');
  }

  function handleBulkUpdateClipStatus(clipIds: string[], status: ClipStatus) {
    const idSet = new Set(clipIds);
    const nowIso = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        idSet.has(c.id)
          ? {
              ...c,
              status,
              publishedAt: status === 'published' ? c.publishedAt ?? nowIso : c.publishedAt,
            }
          : c
      ),
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: 'Bulk Queue Review',
          level: status === 'rejected' ? ('warn' as const) : ('success' as const),
          message: `Moved ${clipIds.length} selected clip${clipIds.length === 1 ? '' : 's'} to "${status}".`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));
    notify(
      state.settings.uiLanguage === 'ar'
        ? `تم تحديث حالة ${clipIds.length} مقاطع إلى ${status}.`
        : `Updated ${clipIds.length} clips to "${status}".`,
      status === 'rejected' ? 'info' : 'success'
    );
  }

  function handleBulkDeleteClips(clipIds: string[]) {
    const idSet = new Set(clipIds);
    setState((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => !idSet.has(c.id)),
    }));
    notify(
      state.settings.uiLanguage === 'ar'
        ? `تم حذف ${clipIds.length} مقاطع.`
        : `Deleted ${clipIds.length} clips from queue.`,
      'info'
    );
  }

  function handleRunFlowFromDashboard() {
    setActiveScreen('pipeline');
    setAutoRunSignal((n) => n + 1);
  }

  function handleGenerateWeekQueue() {
    const batch = buildWeeklyAutoQueue({
      sources: state.sources,
      campaignTopics: state.campaignTopics ?? [],
      winningTheme: winner.theme,
      publishTimes: state.settings.publishTimes,
      uiLanguage: state.settings.uiLanguage,
      count: 5,
      mode: 'double_down',
      existingClips: state.clips,
    });
    if (batch.length === 0) return;
    setState((prev) => ({
      ...prev,
      clips: [...batch, ...prev.clips],
      logs: [
        {
          id: `log-wk-${Date.now()}`,
          timestamp: nowHHMM(),
          nodeTitle: 'Weekly Auto Queue',
          level: 'success' as const,
          message: `Generated ${batch.length} balanced neutral Review clips across winning theme "${winner.theme}".`,
        },
        ...prev.logs,
      ].slice(0, 60),
    }));
    notify(
      state.settings.uiLanguage === 'ar'
        ? `تم توليد ${batch.length} مقاطع محايدة لهاد الأسبوع فـ المراجعة.`
        : state.settings.uiLanguage === 'bilingual'
          ? `Added ${batch.length} weekly clips · تم توليد ${batch.length} مقاطع للأسبوع.`
          : `Added ${batch.length} balanced weekly clips to Review.`,
      'success'
    );
  }

  function handleToggleColorMode() {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        colorMode: prev.settings.colorMode === 'dark' ? 'light' : 'dark',
      },
    }));
  }

  function handleResetAllDemoData() {
    clearState();
    const fresh = createInitialState();
    setState(fresh);
    notify('Demo workspace restored.', 'info');
  }

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar
        activeScreen={activeScreen}
        copy={copy}
        isAr={state.settings.uiLanguage === 'ar'}
        syncStatus={syncStatus}
        onNavigate={setActiveScreen}
        onNewClip={openNewClipModal}
        onNotify={notify}
      />

      <OfflineIndicator isAr={state.settings.uiLanguage === 'ar'} />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 md:bottom-4 right-4 z-50 max-w-sm rounded-lg border px-4 py-2.5 text-xs font-semibold shadow-lg transition-all ${
            toast.level === 'error'
              ? 'bg-red-700 border-red-600 text-white'
              : toast.level === 'success'
                ? 'bg-neutral-900 dark:bg-white border-neutral-800 dark:border-neutral-200 text-white dark:text-neutral-900'
                : 'bg-white dark:bg-[#1D2025] border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100'
          }`}
        >
          {toast.text}
        </div>
      )}

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24 md:pb-8">
        {activeScreen === 'dashboard' && (
          <DashboardView
            clips={state.clips}
            sources={state.sources}
            campaignTopics={state.campaignTopics ?? []}
            activeTheme={state.settings.theme}
            weeklyThemeSourceId={state.settings.weeklyThemeSourceId}
            autoTopicLock={state.settings.autoTopicLock}
            topicWindowDays={state.settings.topicWindowDays}
            publishTimes={state.settings.publishTimes}
            winner={winner}
            logs={state.logs}
            colorMode={state.settings.colorMode}
            uiLanguage={state.settings.uiLanguage}
            copy={copy}
            lastRunAt={state.lastRunAt}
            bannedWords={state.settings.bannedWords}
            neutralReplacements={state.settings.neutralReplacements}
            socialLinks={state.settings.socialLinks}
            onToggleColorMode={handleToggleColorMode}
            onRunFlow={handleRunFlowFromDashboard}
            onNewClip={openNewClipModal}
            onGenerateWeekQueue={handleGenerateWeekQueue}
            onOpenMomentFinder={() => openMomentFinder()}
            onOpenVideoGenerator={() => openVideoGenerator()}
            onOpenTopicAutomation={() => setTopicModalOpen(true)}
            onEditClip={openEditClipModal}
            onUpdateClipStatus={handleUpdateClipStatus}
            onBulkUpdateClipStatus={handleBulkUpdateClipStatus}
            onBulkDeleteClips={handleBulkDeleteClips}
            onUpdateSubmissionStatus={handleUpdateSubmissionStatus}
            onUpdateClipPublishStatus={handleUpdateClipPublishStatus}
            onUpdateClipAutoTags={handleUpdateClipAutoTags}
            onApplyWhopUpdates={handleApplyWhopClipUpdates}
            onApplyCrUpdates={handleApplyCrClipUpdates}
            onDeleteClip={handleDeleteClip}
            onNavigate={setActiveScreen}
            onNotify={notify}
          />
        )}

        {activeScreen === 'pipeline' && (
          <PipelineView
            nodes={state.nodes}
            sources={state.sources}
            clips={state.clips}
            campaignTopics={state.campaignTopics ?? []}
            settings={state.settings}
            logs={state.logs}
            copy={copy}
            autoRunSignal={autoRunSignal}
            onUpdateNodes={handleUpdateNodes}
            onAppendLog={appendLog}
            onAddCampaignTopics={handleAddCampaignTopics}
            onApplyWinningTheme={(theme) =>
              setState((prev) => ({
                ...prev,
                settings: { ...prev.settings, theme },
              }))
            }
            onCreateClipFromRun={(clip) => {
              setState((prev) => ({
                ...prev,
                clips: [clip, ...prev.clips],
              }));
              notify(
                state.settings.uiLanguage === 'ar'
                  ? clip.status === 'scheduled'
                    ? `تم جدولة المقطع تلقائياً (${clip.scheduleSlot}).`
                    : `تم إنشاء مقطع جديد للمراجعة (${clip.scheduleSlot}).`
                  : clip.status === 'scheduled'
                    ? `Auto-scheduled clip from "${clip.sourceTitle}" (${clip.scheduleSlot}).`
                    : `Created new Review clip from "${clip.sourceTitle}" (${clip.scheduleSlot}).`,
                'success'
              );
            }}
            onUpdateClipAutoTags={handleUpdateClipAutoTags}
            onOpenDashboard={() => setActiveScreen('dashboard')}
            onOpenTopicAutomation={() => setTopicModalOpen(true)}
            onUpdateSettings={handleUpdateSettings}
            onOpenSettings={() => setActiveScreen('settings')}
            onMarkRunComplete={() =>
              setState((prev) => ({ ...prev, lastRunAt: `Today, ${nowHHMM()}` }))
            }
          />
        )}

        {activeScreen === 'sources' && (
          <SourcesView
            sources={state.sources}
            clips={state.clips}
            campaignTopics={state.campaignTopics ?? []}
            copy={copy}
            onChangeSources={handleChangeSources}
            onFindMomentsForSource={(id) => openMomentFinder(id)}
            onGenerateVideoForSource={openVideoGeneratorForSource}
            onSaveAndBuildFromMedia={handleSaveAndBuildFromMedia}
            onOpenSlideshowForSource={openSlideshowForSource}
            onNotify={notify}
          />
        )}

        {activeScreen === 'settings' && (
          <SettingsView
            settings={state.settings}
            sources={state.sources}
            clips={state.clips}
            campaignTopics={state.campaignTopics ?? []}
            winner={winner}
            copy={copy}
            onUpdateSettings={handleUpdateSettings}
            onAddCampaignTopics={handleAddCampaignTopics}
            onRemoveCampaignTopic={handleRemoveCampaignTopic}
            onResetAllDemoData={handleResetAllDemoData}
            onNotify={notify}
          />
        )}
      </main>

      {newClipOpen && (
        <NewClipModal
          sources={state.sources}
          campaignTopics={state.campaignTopics ?? []}
          bannedWords={state.settings.bannedWords}
          neutralReplacements={state.settings.neutralReplacements}
          publishTimes={state.settings.publishTimes}
          winningTheme={winner.theme}
          uiLanguage={state.settings.uiLanguage}
          editingClip={editingClip}
          onClose={closeClipModal}
          onSaveClip={handleSaveClip}
          onOpenVideoGenerator={(clip, script) => {
            closeClipModal();
            openVideoGenerator(clip, script, true);
          }}
          onNotify={notify}
        />
      )}

      {momentFinderOpen && (
        <FindMomentsModal
          sources={state.sources}
          campaignTopics={state.campaignTopics ?? []}
          initialSourceId={momentFinderSourceId}
          activeTheme={state.settings.theme}
          bannedWords={state.settings.bannedWords}
          neutralReplacements={state.settings.neutralReplacements}
          publishTimes={state.settings.publishTimes}
          uiLanguage={state.settings.uiLanguage}
          onClose={() => setMomentFinderOpen(false)}
          onAddClipsToReview={handleAddClipsToReview}
          onOpenInVideo={(clip, script) => {
            setMomentFinderOpen(false);
            openVideoGenerator(clip, script, true, true);
          }}
          onNotify={notify}
        />
      )}

      {topicModalOpen && (
        <TopicAutomationModal
          winner={winner}
          settings={state.settings}
          clips={state.clips}
          sources={state.sources}
          campaignTopics={state.campaignTopics ?? []}
          onAddCampaignTopics={handleAddCampaignTopics}
          onClose={() => setTopicModalOpen(false)}
          onUpdateSettings={handleUpdateSettings}
          onAddClipsToReview={handleAddClipsToReview}
          onOpenPlannedInVideo={openPlannedTopicInVideo}
          onNotify={notify}
        />
      )}

      {videoModalOpen && (
        <VideoGeneratorModal
          initialClip={videoModalClip}
          initialSource={videoModalSource}
          initialScript={videoModalScript}
          initialTopic={videoModalTopic}
          initialMode={videoModalMode}
          winningTheme={winner.theme}
          sources={state.sources}
          campaignTopics={state.campaignTopics ?? []}
          autoGenerateAudioOnOpen={videoAutoAudioOnOpen}
          autoGenerateVisualBgOnOpen={videoAutoBgOnOpen}
          uiLanguage={state.settings.uiLanguage}
          bannedWords={state.settings.bannedWords}
          neutralReplacements={state.settings.neutralReplacements}
          onClose={() => {
            setVideoModalOpen(false);
            setVideoModalClip(null);
            setVideoModalSource(null);
            setVideoModalScript(null);
            setVideoModalTopic(null);
            setVideoModalMode('video');
            setVideoAutoAudioOnOpen(false);
            setVideoAutoBgOnOpen(false);
          }}
          onSaveClipToQueue={(clip, isEdit) => {
            setState((prev) => ({
              ...prev,
              clips: isEdit
                ? prev.clips.map((c) => (c.id === clip.id ? clip : c))
                : [clip, ...prev.clips],
              logs: [
                {
                  id: `log-${Date.now()}`,
                  timestamp: nowHHMM(),
                  nodeTitle: 'Video Studio',
                  level: 'success' as const,
                  message: isEdit
                    ? `Updated studio clip in queue: "${clip.hook}"`
                    : `Saved studio clip to Review queue: "${clip.hook}"`,
                },
                ...prev.logs,
              ].slice(0, 60),
            }));
            notify(
              state.settings.uiLanguage === 'ar'
                ? isEdit
                  ? 'تم تحديث المقطع في قائمة الانتظار.'
                  : 'تم حفظ المقطع في قائمة الانتظار للمراجعة.'
                : isEdit
                  ? 'Updated clip in Dashboard queue.'
                  : 'Saved clip to Dashboard queue (Review).',
              'success'
            );
          }}
          onNotify={notify}
        />
      )}

      <MobileBottomNav
        activeScreen={activeScreen}
        copy={copy}
        onNavigate={setActiveScreen}
      />
    </div>
  );
}
