import type { ReelScene, ReelVideoScript, ReelVisualStyle, TopicId } from '../types/clipflow';

export interface SceneBoundarySet {
  hookEnd: number;
  split: number;
  endStart: number;
  durationSec: number;
}

/**
 * Automatically chooses the most fitting visual motif for a debate topic.
 */
export function pickBestStyleForTopic(topic: TopicId): ReelVisualStyle {
  if (topic === 'cosmos') return 'cosmos';
  if (topic === 'morality') return 'debate_split';
  if (topic === 'evolution') return 'soundwave';
  if (topic === 'miracles') return 'cosmos';
  return 'debate_split';
}

/**
 * Finds the quietest energy valley in normalized waveform peaks within [minRatio, maxRatio].
 * Returns the snapped timestamp in seconds (rounded to 0.1s).
 */
function findEnergyValleySec(
  peaks: number[],
  durationSec: number,
  minRatio: number,
  maxRatio: number,
  fallbackRatio: number
): number {
  const safeDur = Math.max(4, durationSec);
  if (!peaks || peaks.length < 8) {
    return Number((safeDur * fallbackRatio).toFixed(1));
  }

  const startIdx = Math.max(0, Math.floor(peaks.length * minRatio));
  const endIdx = Math.min(peaks.length - 1, Math.ceil(peaks.length * maxRatio));
  if (endIdx <= startIdx) {
    return Number((safeDur * fallbackRatio).toFixed(1));
  }

  let bestIdx = Math.round(peaks.length * fallbackRatio);
  let bestEnergy = Number.POSITIVE_INFINITY;

  for (let i = startIdx; i <= endIdx; i++) {
    // 3-sample smoothed energy avoids snapping to single-frame digital spikes
    const prev = peaks[Math.max(0, i - 1)] ?? peaks[i];
    const curr = peaks[i];
    const next = peaks[Math.min(peaks.length - 1, i + 1)] ?? peaks[i];
    const smoothed = (prev + curr * 2 + next) / 4;
    if (smoothed < bestEnergy) {
      bestEnergy = smoothed;
      bestIdx = i;
    }
  }

  const sec = (bestIdx / Math.max(1, peaks.length - 1)) * safeDur;
  return Number(Math.max(0.5, Math.min(safeDur - 0.5, sec)).toFixed(1));
}

/**
 * Analyzes uploaded or generated audio waveform peaks to align the 4 Reel scene
 * cuts (HOOK | SIDE A | SIDE B | YOUR VIEW) on natural speech pauses / dips.
 */
export function detectSceneBoundariesFromPeaks(
  peaks: number[],
  durationSec: number
): SceneBoundarySet {
  const safeDur = Math.max(8, Number(durationSec.toFixed(1)));
  const rawHook = findEnergyValleySec(peaks, safeDur, 0.12, 0.24, 0.17);
  const hookEnd = Number(Math.min(Math.max(1.8, rawHook), Math.min(4.2, safeDur * 0.25)).toFixed(1));

  const rawEnd = findEnergyValleySec(peaks, safeDur, 0.78, 0.92, 0.84);
  const endStart = Number(
    Math.max(hookEnd + 3.0, Math.min(safeDur - 1.8, rawEnd)).toFixed(1)
  );

  const midMinRatio = Math.max(0.32, (hookEnd + 1.5) / safeDur);
  const midMaxRatio = Math.min(0.7, (endStart - 1.5) / safeDur);
  const rawSplit =
    midMaxRatio > midMinRatio
      ? findEnergyValleySec(peaks, safeDur, midMinRatio, midMaxRatio, (hookEnd + endStart) / (2 * safeDur))
      : Number(((hookEnd + endStart) / 2).toFixed(1));
  const split = Number(
    Math.max(hookEnd + 1.2, Math.min(endStart - 1.2, rawSplit)).toFixed(1)
  );

  return {
    hookEnd,
    split,
    endStart,
    durationSec: safeDur,
  };
}

/**
 * Applies detected audio boundaries contiguously to the 4 storyboard scenes.
 */
export function applyBoundariesToScenes(
  scenes: ReelScene[],
  bounds: SceneBoundarySet
): ReelScene[] {
  if (scenes.length < 4) return scenes;
  return scenes.map((scene, idx) => {
    if (idx === 0) return { ...scene, startSec: 0, endSec: bounds.hookEnd };
    if (idx === 1) return { ...scene, startSec: bounds.hookEnd, endSec: bounds.split };
    if (idx === 2) return { ...scene, startSec: bounds.split, endSec: bounds.endStart };
    if (idx === 3) return { ...scene, startSec: bounds.endStart, endSec: bounds.durationSec };
    return scene;
  });
}

const TOPIC_CHORDS: Record<TopicId, number[]> = {
  cosmos: [110.0, 164.81, 220.0, 261.63], // Calm A minor / cosmic pad
  morality: [130.81, 164.81, 196.0, 246.94], // Warm Cmaj7 reflective bed
  evolution: [146.83, 174.61, 220.0, 261.63], // Grounded Dm7 analytical pulse
  miracles: [123.47, 185.0, 246.94, 293.66], // Serene Bm ethereal pad
  other: [130.81, 196.0, 246.94, 293.66], // Neutral studio pad
};

/**
 * Synthesizes a real playable, decodable AudioBuffer studio bed synced to the
 * exact 4 storyboard scene durations, complete with gentle transition chimes
 * and natural cadence modulation. Works 100% locally in-browser with zero API keys.
 */
export async function synthesizeStudioAudioBed(
  script: ReelVideoScript,
  topic: TopicId
): Promise<AudioBuffer> {
  const OfflineCtxCtor =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtxCtor) {
    throw new Error('This browser does not support OfflineAudioContext audio synthesis.');
  }

  const sampleRate = 44100;
  const durationSec = Math.max(8, Math.min(45, script.durationSec || 16));
  const length = Math.ceil(sampleRate * durationSec);
  const offline = new OfflineCtxCtor(1, length, sampleRate);

  const master = offline.createGain();
  master.gain.setValueAtTime(0.001, 0);
  master.gain.linearRampToValueAtTime(0.55, 0.35);
  master.gain.setValueAtTime(0.55, Math.max(0.4, durationSec - 0.5));
  master.gain.linearRampToValueAtTime(0.001, durationSec);
  master.connect(offline.destination);

  // Soft low-pass filter keeps the bed warm beneath spoken captions / voiceover
  const filter = offline.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(680, 0);
  filter.Q.setValueAtTime(0.7, 0);
  filter.connect(master);

  const chord = TOPIC_CHORDS[topic] ?? TOPIC_CHORDS.cosmos;
  chord.forEach((freq, idx) => {
    const osc = offline.createOscillator();
    osc.type = idx === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(freq, 0);
    // Subtle detune for gentle studio width
    osc.detune.setValueAtTime((idx - 1.5) * 4, 0);

    const oscGain = offline.createGain();
    const baseLevel = idx === 0 ? 0.24 : 0.085;
    oscGain.gain.setValueAtTime(baseLevel, 0);

    // Modulate amplitude gently per scene so the waveform visually breathes with dialogue
    for (const scene of script.scenes) {
      const words = Math.max(3, scene.caption.trim().split(/\s+/).filter(Boolean).length);
      const sceneDur = Math.max(0.8, scene.endSec - scene.startSec);
      const roleBoost =
        scene.role === 'side_a' || scene.role === 'side_b' ? 1.25 : 0.9;
      const stepDur = Math.max(0.28, Math.min(0.65, sceneDur / Math.min(words, 10)));
      for (let t = scene.startSec; t < scene.endSec - 0.1; t += stepDur) {
        const peak = baseLevel * roleBoost * (0.9 + 0.28 * Math.sin(t * 2.1 + idx));
        const dip = baseLevel * 0.52;
        oscGain.gain.linearRampToValueAtTime(peak, Math.min(durationSec, t + stepDur * 0.35));
        oscGain.gain.linearRampToValueAtTime(dip, Math.min(durationSec, t + stepDur * 0.92));
      }
    }

    osc.connect(oscGain);
    oscGain.connect(filter);
    osc.start(0);
    osc.stop(durationSec);
  });

  // Gentle harmonic chime marks each scene transition (HOOK / SIDE A / SIDE B / YOUR VIEW)
  const chimeFreqs = [523.25, 440.0, 493.88, 587.33];
  script.scenes.forEach((scene, idx) => {
    const startAt = Math.max(0.02, Math.min(durationSec - 0.3, scene.startSec));
    const chime = offline.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(chimeFreqs[idx % chimeFreqs.length], startAt);

    const chimeGain = offline.createGain();
    chimeGain.gain.setValueAtTime(0.0001, startAt);
    chimeGain.gain.linearRampToValueAtTime(idx === 0 ? 0.18 : 0.12, startAt + 0.03);
    chimeGain.gain.exponentialRampToValueAtTime(0.0001, Math.min(durationSec, startAt + 0.75));

    chime.connect(chimeGain);
    chimeGain.connect(master);
    chime.start(startAt);
    chime.stop(Math.min(durationSec, startAt + 0.8));
  });

  return offline.startRendering();
}

/**
 * Encodes an AudioBuffer into a downloadable 16-bit PCM WAV Blob.
 */
export function exportAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i] ?? 0));
      view.setInt16(pos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      pos += 2;
    }
  }

  return new Blob([out], { type: 'audio/wav' });
}
