import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssSubtitles, buildComposeClipPlan } from './serverVideoExport';

test('buildComposeClipPlan slices single and multi-clip timelines accurately', () => {
  const single = buildComposeClipPlan([{ durationSec: 20, hasAudio: true }], 3, 12.5);
  assert.deepEqual(single, [
    { clipIndex: 0, trimStartSec: 3, trimDurationSec: 9.5, hasAudio: true },
  ]);

  const multi = buildComposeClipPlan(
    [
      { durationSec: 8, hasAudio: true },
      { durationSec: 10, hasAudio: false },
      { durationSec: 6, hasAudio: true },
    ],
    5,
    20
  );
  assert.deepEqual(multi, [
    { clipIndex: 0, trimStartSec: 5, trimDurationSec: 3, hasAudio: true },
    { clipIndex: 1, trimStartSec: 0, trimDurationSec: 10, hasAudio: false },
    { clipIndex: 2, trimStartSec: 0, trimDurationSec: 2, hasAudio: true },
  ]);
});

test('buildComposeClipPlan handles empty input and full untrimmed playlist', () => {
  assert.deepEqual(buildComposeClipPlan([], 0, 10), []);
  const full = buildComposeClipPlan(
    [
      { durationSec: 5.5, hasAudio: true },
      { durationSec: 6.2, hasAudio: true },
    ],
    0
  );
  assert.equal(full.length, 2);
  assert.equal(full[0].trimDurationSec, 5.5);
  assert.equal(full[1].trimDurationSec, 6.2);
});

test('buildAssSubtitles emits karaoke tags and switches to Arabic font for RTL text', () => {
  const en = buildAssSubtitles({
    scenes: [
      {
        role: 'hook',
        startSec: 0,
        endSec: 4,
        label: 'HOOK',
        caption: 'One two three four',
        visualPrompt: '',
      },
    ],
    width: 720,
    height: 1280,
    hook: 'Quick question',
    captionStyle: {
      preset: 'karaoke_pop',
      fontFamily: 'system',
      position: 'bottom',
      size: 'md',
      highlightColor: '#FACC15',
      wordsPerLine: 3,
      showActiveWordHighlight: true,
    },
  });
  assert.match(en, /Style: Main,Liberation Sans,/);
  assert.match(en, /\\k100/);
  assert.match(en, /Quick question/);

  const ar = buildAssSubtitles({
    scenes: [
      {
        role: 'side_a',
        startSec: 0,
        endSec: 3,
        label: 'A',
        caption: 'هل يمكنك شرح هذا',
        visualPrompt: '',
      },
    ],
    width: 720,
    height: 1280,
  });
  assert.match(ar, /Noto Kufi Arabic/);
});
