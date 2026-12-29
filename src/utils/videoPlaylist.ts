export interface VideoPlaylistItem {
  id: string;
  sourceId: string;
  label: string;
  origin: 'upload' | 'reference';
  url?: string;
  objectUrl?: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  blob?: Blob;
}

export interface PlaylistSegment {
  index: number;
  item: VideoPlaylistItem;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface SameSourceCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Strictly ensures every video added to a multi-video playlist belongs to the same source.
 */
export function canAddVideoToPlaylist(
  existing: Pick<VideoPlaylistItem, 'sourceId'>[],
  candidateSourceId: string
): SameSourceCheck {
  const cleanCandidate = candidateSourceId.trim();
  if (!cleanCandidate) {
    return {
      ok: false,
      reason: 'Select a source before adding videos to a playlist.',
    };
  }
  if (existing.length === 0) {
    return { ok: true };
  }
  const lockedSourceId = existing[0].sourceId.trim();
  if (lockedSourceId !== cleanCandidate) {
    return {
      ok: false,
      reason: 'All videos in a sequence must come from the same source.',
    };
  }
  return { ok: true };
}

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Computes contiguous sequential timeline segments for a list of videos.
 */
export function computePlaylistTimeline(
  items: VideoPlaylistItem[],
  fallbackClipSec = 8
): { segments: PlaylistSegment[]; totalDurationSec: number } {
  const safeFallback = Math.max(1, fallbackClipSec);
  const segments: PlaylistSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const dur =
      Number.isFinite(item.durationSec) && item.durationSec > 0.2
        ? roundTenth(Math.min(180, item.durationSec))
        : safeFallback;
    const startSec = roundTenth(cursor);
    const endSec = roundTenth(startSec + dur);
    segments.push({ index: i, item, startSec, endSec, durationSec: dur });
    cursor = endSec;
  }

  return {
    segments,
    totalDurationSec: roundTenth(Math.max(0, cursor)),
  };
}

/**
 * Resolves which playlist video and local offset should display at a given timeline timestamp.
 */
export function resolvePlaylistFrame(
  segments: PlaylistSegment[],
  timeSec: number
): { segment: PlaylistSegment; localTimeSec: number } | null {
  if (segments.length === 0) return null;
  const clamped = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (clamped < seg.endSec || i === segments.length - 1) {
      const localTimeSec = Math.min(
        Math.max(0, seg.durationSec - 0.04),
        Math.max(0, clamped - seg.startSec)
      );
      return { segment: seg, localTimeSec };
    }
  }
  const last = segments[segments.length - 1];
  return { segment: last, localTimeSec: 0 };
}

/**
 * Moves a playlist item up (-1) or down (+1) without mutating the original array.
 */
export function reorderPlaylistItem<T>(
  items: T[],
  index: number,
  direction: -1 | 1
): T[] {
  const target = index + direction;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return items;
  }
  const next = items.slice();
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}

export type VideoPlaybackAction =
  | { type: 'none' }
  | { type: 'play' }
  | { type: 'seek_and_play'; targetSec: number };

/**
 * Pure playback sync policy for smooth canvas video capture without seek thrashing.
 * Only triggers a seek when switching/wrapping, ended, genuinely stalled (>= 650ms),
 * or drifting beyond 1.2s — never on tiny 0.35s decode jitter that freezes Chromium.
 */
export function resolveVideoPlaybackAction(params: {
  currentTimeSec: number;
  targetTimeSec: number;
  durationSec: number;
  paused: boolean;
  ended: boolean;
  stalledMs: number;
  loopToStartSec?: number;
  driftThresholdSec?: number;
  stallThresholdMs?: number;
}): VideoPlaybackAction {
  const safeDur = Number.isFinite(params.durationSec) && params.durationSec > 0.2 ? params.durationSec : 0;
  const maxPlayableSec = safeDur > 0 ? Math.max(0, safeDur - 0.08) : Math.max(0, params.targetTimeSec);
  const clampedTarget = Math.min(Math.max(0, params.targetTimeSec), maxPlayableSec);

  if (params.ended) {
    if (params.loopToStartSec !== undefined) {
      const wrapTarget = Math.min(Math.max(0, params.loopToStartSec), maxPlayableSec);
      return { type: 'seek_and_play', targetSec: wrapTarget };
    }
    return { type: 'none' };
  }

  if (params.loopToStartSec !== undefined && safeDur > 0 && params.currentTimeSec >= maxPlayableSec) {
    const wrapTarget = Math.min(Math.max(0, params.loopToStartSec), maxPlayableSec);
    return { type: 'seek_and_play', targetSec: wrapTarget };
  }

  if (params.paused) {
    return { type: 'play' };
  }

  const driftThreshold = params.driftThresholdSec ?? 1.25;
  const stallThreshold = params.stallThresholdMs ?? 650;
  const drift = Math.abs(params.currentTimeSec - clampedTarget);

  if (safeDur > 0 && drift > driftThreshold) {
    return { type: 'seek_and_play', targetSec: clampedTarget };
  }

  if (safeDur > 0 && params.stalledMs >= stallThreshold && drift > 0.2) {
    return { type: 'seek_and_play', targetSec: clampedTarget };
  }

  return { type: 'none' };
}

/**
 * Computes drift-compensated timeout delay (ms) for steady frame capture pacing.
 * Always yields at least 12ms so slow frames never spin setTimeout(0) and starve decoding.
 */
export function computeNextFrameDelayMs(
  nextFrameIndex: number,
  frameIntervalMs: number,
  elapsedMs: number
): number {
  const safeInterval = Math.max(16, Number.isFinite(frameIntervalMs) ? frameIntervalMs : 33.333);
  const targetAtMs = nextFrameIndex * safeInterval;
  const remaining = targetAtMs - elapsedMs;
  if (remaining <= 12) return 12;
  return Math.min(Math.ceil(safeInterval * 1.5), Math.round(remaining));
}

