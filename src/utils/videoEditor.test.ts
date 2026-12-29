import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReelScene } from '../types/clipflow';
import {
  clampTrimWindow,
  formatTimecode,
  pickBestRecorderFormat,
  rescaleScenesToDuration,
  resolveCaptionCenterY,
  resolveCaptionFontStack,
  updateSceneBoundary,
} from './videoEditor';

const SAMPLE_SCENES: ReelScene[] = [
  { role: 'hook', startSec: 0, endSec: 4, label: 'HOOK', caption: 'Hook line', visualPrompt: '' },
  { role: 'side_a', startSec: 4, endSec: 12, label: 'SIDE A', caption: 'Point A', visualPrompt: '' },
  { role: 'side_b', startSec: 12, endSec: 20, label: 'SIDE B', caption: 'Point B', visualPrompt: '' },
  { role: 'ending', startSec: 20, endSec: 24, label: 'YOUR VIEW', caption: 'Ending', visualPrompt: '' },
];

test('pickBestRecorderFormat prefers MP4 with H.264/AAC when supported', () => {
  const choice = pickBestRecorderFormat({
    hasAudio: true,
    preferMp4: true,
    isTypeSupported: (mime) =>
      mime === 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' || mime === 'video/webm;codecs=vp9,opus',
  });
  assert.equal(choice.isMp4, true);
  assert.equal(choice.extension, '.mp4');
  assert.equal(choice.mimeType, 'video/mp4;codecs=avc1.42E01E,mp4a.40.2');
});

test('pickBestRecorderFormat falls back cleanly to WebM when MP4 is unsupported', () => {
  const choice = pickBestRecorderFormat({
    hasAudio: false,
    preferMp4: true,
    isTypeSupported: (mime) => mime === 'video/webm;codecs=vp9',
  });
  assert.equal(choice.isMp4, false);
  assert.equal(choice.extension, '.webm');
  assert.equal(choice.mimeType, 'video/webm;codecs=vp9');
});

test('clampTrimWindow keeps start/end inside bounds with minimum clip length', () => {
  const clipped = clampTrimWindow(18, 18.2, 20, 2);
  assert.equal(clipped.startSec, 18);
  assert.equal(clipped.endSec, 20);
  assert.equal(clipped.durationSec, 2);

  const clamped = clampTrimWindow(-5, 99, 30, 1);
  assert.equal(clamped.startSec, 0);
  assert.equal(clamped.endSec, 30);
  assert.equal(clamped.durationSec, 30);
});

test('rescaleScenesToDuration scales scenes cleanly to target duration without gaps', () => {
  const rescaled = rescaleScenesToDuration(SAMPLE_SCENES, 12);
  assert.equal(rescaled.length, 4);
  assert.equal(rescaled[0].startSec, 0);
  assert.equal(rescaled[rescaled.length - 1].endSec, 12);
  for (let i = 1; i < rescaled.length; i++) {
    assert.equal(rescaled[i].startSec, rescaled[i - 1].endSec);
    assert.ok(rescaled[i].endSec > rescaled[i].startSec);
  }
});

test('updateSceneBoundary moves split cleanly while enforcing min scene length', () => {
  const updated = updateSceneBoundary(SAMPLE_SCENES, 1, 14.5, 1);
  assert.equal(updated[1].endSec, 14.5);
  assert.equal(updated[2].startSec, 14.5);

  const clamped = updateSceneBoundary(SAMPLE_SCENES, 1, 99, 1);
  assert.equal(clamped[1].endSec, 19);
  assert.equal(clamped[2].startSec, 19);
});

test('caption helpers resolve bilingual font stack, positions, and timecode', () => {
  assert.match(resolveCaptionFontStack('cairo'), /Noto Sans Arabic/);
  assert.ok(resolveCaptionCenterY('top', 1000) < resolveCaptionCenterY('center', 1000));
  assert.ok(resolveCaptionCenterY('center', 1000) < resolveCaptionCenterY('bottom', 1000));
  assert.equal(formatTimecode(65.49), '1:05.4');
});
