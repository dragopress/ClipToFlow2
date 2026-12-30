import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAddVideoToPlaylist,
  computeNextFrameDelayMs,
  computePlaylistTimeline,
  reorderPlaylistItem,
  resolvePlaylistFrame,
  resolveVideoPlaybackAction,
  type VideoPlaylistItem,
} from './videoPlaylist';

function makeItem(id: string, sourceId: string, durationSec: number): VideoPlaylistItem {
  return {
    id,
    sourceId,
    label: `Video ${id}`,
    origin: 'reference',
    durationSec,
    width: 1280,
    height: 720,
    hasAudio: true,
  };
}

test('canAddVideoToPlaylist enforces the same source for every clip', () => {
  assert.equal(canAddVideoToPlaylist([], '').ok, false);
  assert.equal(canAddVideoToPlaylist([], 'src-a').ok, true);

  const existing = [makeItem('1', 'src-a', 10)];
  assert.equal(canAddVideoToPlaylist(existing, 'src-a').ok, true);

  const crossSource = canAddVideoToPlaylist(existing, 'src-b');
  assert.equal(crossSource.ok, false);
  assert.match(crossSource.reason ?? '', /same source/i);
});

test('computePlaylistTimeline creates contiguous segments and total duration', () => {
  const { segments, totalDurationSec } = computePlaylistTimeline([
    makeItem('1', 'src-a', 6.4),
    makeItem('2', 'src-a', 8.6),
    makeItem('3', 'src-a', 0),
  ], 5);

  assert.equal(segments.length, 3);
  assert.equal(segments[0].startSec, 0);
  assert.equal(segments[0].endSec, 6.4);
  assert.equal(segments[1].startSec, 6.4);
  assert.equal(segments[1].endSec, 15);
  assert.equal(segments[2].startSec, 15);
  assert.equal(segments[2].endSec, 20);
  assert.equal(totalDurationSec, 20);
});

test('resolvePlaylistFrame maps timestamps to the right clip and local offset', () => {
  const { segments } = computePlaylistTimeline([
    makeItem('1', 'src-a', 5),
    makeItem('2', 'src-a', 7),
  ]);

  const first = resolvePlaylistFrame(segments, 2.5);
  assert.equal(first?.segment.item.id, '1');
  assert.equal(first?.localTimeSec, 2.5);

  const second = resolvePlaylistFrame(segments, 7.2);
  assert.equal(second?.segment.item.id, '2');
  assert.ok(Math.abs((second?.localTimeSec ?? 0) - 2.2) < 0.01);

  const pastEnd = resolvePlaylistFrame(segments, 99);
  assert.equal(pastEnd?.segment.item.id, '2');
});

test('reorderPlaylistItem moves items safely without mutating input', () => {
  const list = [makeItem('1', 'src-a', 4), makeItem('2', 'src-a', 5), makeItem('3', 'src-a', 6)];
  const movedUp = reorderPlaylistItem(list, 2, -1);
  assert.deepEqual(movedUp.map((x) => x.id), ['1', '3', '2']);
  assert.deepEqual(list.map((x) => x.id), ['1', '2', '3']);
  assert.deepEqual(reorderPlaylistItem(list, 0, -1).map((x) => x.id), ['1', '2', '3']);
});

test('resolveVideoPlaybackAction avoids seek thrashing on minor decode jitter and handles end/stall', () => {
  // Small decode jitter (0.45s) must NOT trigger a disruptive seek
  assert.deepEqual(
    resolveVideoPlaybackAction({
      currentTimeSec: 2.0,
      targetTimeSec: 2.45,
      durationSec: 10,
      paused: false,
      ended: false,
      stalledMs: 120,
    }),
    { type: 'none' }
  );

  // Genuine stall >= 650ms recovers cleanly
  assert.deepEqual(
    resolveVideoPlaybackAction({
      currentTimeSec: 5.0,
      targetTimeSec: 5.8,
      durationSec: 10,
      paused: false,
      ended: false,
      stalledMs: 700,
    }),
    { type: 'seek_and_play', targetSec: 5.8 }
  );

  // Large drift > 1.25s resyncs clamped inside clip duration
  assert.deepEqual(
    resolveVideoPlaybackAction({
      currentTimeSec: 2.0,
      targetTimeSec: 12.0,
      durationSec: 10,
      paused: false,
      ended: false,
      stalledMs: 0,
    }),
    { type: 'seek_and_play', targetSec: 9.92 }
  );

  // Ended single video loops back to trim start; ended playlist clip stays put
  assert.deepEqual(
    resolveVideoPlaybackAction({
      currentTimeSec: 9.95,
      targetTimeSec: 10.2,
      durationSec: 10,
      paused: true,
      ended: true,
      stalledMs: 0,
      loopToStartSec: 1.5,
    }),
    { type: 'seek_and_play', targetSec: 1.5 }
  );
  assert.deepEqual(
    resolveVideoPlaybackAction({
      currentTimeSec: 5.0,
      targetTimeSec: 5.4,
      durationSec: 5.0,
      paused: true,
      ended: true,
      stalledMs: 0,
    }),
    { type: 'none' }
  );

  // Paused non-ended clip simply resumes
  assert.deepEqual(
    resolveVideoPlaybackAction({
      currentTimeSec: 2.1,
      targetTimeSec: 2.2,
      durationSec: 10,
      paused: true,
      ended: false,
      stalledMs: 0,
    }),
    { type: 'play' }
  );
});

test('computeNextFrameDelayMs compensates drift without spinning or runaway waits', () => {
  const step = 1000 / 30;
  assert.equal(computeNextFrameDelayMs(1, step, 0), 33);
  assert.equal(computeNextFrameDelayMs(2, step, 40), 27);
  assert.equal(computeNextFrameDelayMs(3, step, 140), 12);
  assert.equal(computeNextFrameDelayMs(10, step, 0), 50);
});
