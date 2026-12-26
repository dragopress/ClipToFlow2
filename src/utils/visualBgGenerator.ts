import type {
  ReelScene,
  TopicId,
  VisualBackgroundPlan,
  VisualBgMotif,
  VisualBgSceneBeat,
} from '../types/clipflow';

export const VISUAL_MOTIF_LIST: VisualBgMotif[] = [
  'nebula_drift',
  'aurora_columns',
  'kinetic_grid',
  'harmonic_waves',
  'golden_particles',
  'prism_beams',
];

export const VISUAL_MOTIF_LABELS: Record<VisualBgMotif, { en: string; ar: string }> = {
  nebula_drift: { en: 'Nebula Drift', ar: 'سديم متحرك' },
  aurora_columns: { en: 'Aurora Silk', ar: 'شفق قطبي' },
  kinetic_grid: { en: 'Kinetic Grid', ar: 'شبكة حركية' },
  harmonic_waves: { en: 'Harmonic Waves', ar: 'موجات متناغمة' },
  golden_particles: { en: 'Warm Bokeh', ar: 'جزيئات دافئة' },
  prism_beams: { en: 'Prism Beams', ar: 'أشعة منشورية' },
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeHex(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (HEX_RE.test(trimmed)) return trimmed.toUpperCase();
  return fallback;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return (min + max) / 2;
  return Math.min(max, Math.max(min, val));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const safe = sanitizeHex(hex, '#E8590C').slice(1);
  return {
    r: parseInt(safe.slice(0, 2), 16),
    g: parseInt(safe.slice(2, 4), 16),
    b: parseInt(safe.slice(4, 6), 16),
  };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const k = clamp(t, 0, 1);
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(a.r + (b.r - a.r) * k);
  const g = Math.round(a.g + (b.g - a.g) * k);
  const bl = Math.round(a.b + (b.b - a.b) * k);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`.toUpperCase();
}

function pickPaletteAndMotifFromTranscript(
  transcript: string,
  topicId: TopicId,
  topicLabel?: string
): {
  title: string;
  mood: string;
  motif: VisualBgMotif;
  bgHex: string;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  speed: number;
  density: number;
} {
  const text = `${topicLabel ?? ''} ${transcript}`.toLowerCase();

  if (/(ai|safety|robot|tech|code|algorithm|data|future|digital|work|cyber|ذكاء|تقنية|خوارزمية)/.test(text)) {
    return {
      title: topicLabel ? `${topicLabel} Grid` : 'AI Horizon Grid',
      mood: 'Analytical & futuristic',
      motif: 'kinetic_grid',
      bgHex: '#070B14',
      primaryHex: '#38BDF8',
      secondaryHex: '#6366F1',
      accentHex: '#E8590C',
      speed: 1.05,
      density: 1.0,
    };
  }

  if (/(climate|nature|earth|ocean|forest|energy|green|planet|مناخ|طبيعة|أرض|طاقة)/.test(text)) {
    return {
      title: topicLabel ? `${topicLabel} Aurora` : 'Earth Aurora Drift',
      mood: 'Calm & expansive',
      motif: 'aurora_columns',
      bgHex: '#061210',
      primaryHex: '#10B981',
      secondaryHex: '#0EA5E9',
      accentHex: '#FACC15',
      speed: 0.85,
      density: 1.0,
    };
  }

  if (/(moral|ethic|justice|society|culture|human|value|law|rights|أخلاق|مجتمع|قيم|عدالة|إنسان)/.test(text)) {
    return {
      title: topicLabel ? `${topicLabel} Amber` : 'Editorial Warm Bokeh',
      mood: 'Thoughtful & human',
      motif: 'golden_particles',
      bgHex: '#120C08',
      primaryHex: '#E8590C',
      secondaryHex: '#F59E0B',
      accentHex: '#FACC15',
      speed: 0.78,
      density: 1.1,
    };
  }

  if (/(evolution|bio|dna|brain|mind|conscious|gene|species|cell|تطور|وعي|دماغ|وراثة)/.test(text)) {
    return {
      title: topicLabel ? `${topicLabel} Pulse` : 'Organic Harmonic Waves',
      mood: 'Curious & rhythmic',
      motif: 'harmonic_waves',
      bgHex: '#090D16',
      primaryHex: '#2DD4BF',
      secondaryHex: '#818CF8',
      accentHex: '#F59E0B',
      speed: 0.95,
      density: 1.15,
    };
  }

  if (/(miracle|history|faith|sacred|light|prophet|scripture|evidence|معجز|تاريخ|إيمان|دليل|نور)/.test(text)) {
    return {
      title: topicLabel ? `${topicLabel} Prism` : 'Sacred Prism Beams',
      mood: 'Reflective & balanced',
      motif: 'prism_beams',
      bgHex: '#0D0B14',
      primaryHex: '#F59E0B',
      secondaryHex: '#A78BFA',
      accentHex: '#38BDF8',
      speed: 0.72,
      density: 0.95,
    };
  }

  if (topicId === 'morality') {
    return {
      title: topicLabel ? `${topicLabel} Amber` : 'Reflective Warm Bokeh',
      mood: 'Thoughtful & balanced',
      motif: 'golden_particles',
      bgHex: '#120C08',
      primaryHex: '#E8590C',
      secondaryHex: '#F59E0B',
      accentHex: '#FACC15',
      speed: 0.8,
      density: 1.05,
    };
  }
  if (topicId === 'evolution') {
    return {
      title: topicLabel ? `${topicLabel} Waves` : 'Living Signal Waves',
      mood: 'Curious & rhythmic',
      motif: 'harmonic_waves',
      bgHex: '#081018',
      primaryHex: '#14B8A6',
      secondaryHex: '#6366F1',
      accentHex: '#FACC15',
      speed: 0.92,
      density: 1.1,
    };
  }
  if (topicId === 'miracles') {
    return {
      title: topicLabel ? `${topicLabel} Prism` : 'Balanced Prism Light',
      mood: 'Calm & contemplative',
      motif: 'prism_beams',
      bgHex: '#0E0A14',
      primaryHex: '#F59E0B',
      secondaryHex: '#C084FC',
      accentHex: '#38BDF8',
      speed: 0.75,
      density: 1.0,
    };
  }

  // Default: cosmos / deep inquiry
  return {
    title: topicLabel ? `${topicLabel} Nebula` : 'Deep Cosmos Drift',
    mood: 'Wondrous & contemplative',
    motif: 'nebula_drift',
    bgHex: '#070A16',
    primaryHex: '#E8590C',
    secondaryHex: '#4F46E5',
    accentHex: '#38BDF8',
    speed: 0.88,
    density: 1.1,
  };
}

function buildDefaultSceneBeats(
  scenes: ReelScene[],
  primaryHex: string,
  secondaryHex: string,
  accentHex: string
): VisualBgSceneBeat[] {
  const roles: Array<{ role: ReelScene['role']; label: string }> =
    scenes.length >= 4
      ? scenes.slice(0, 4).map((s) => ({ role: s.role, label: s.label }))
      : [
          { role: 'hook', label: 'HOOK' },
          { role: 'side_a', label: 'SIDE A' },
          { role: 'side_b', label: 'SIDE B' },
          { role: 'ending', label: 'YOUR VIEW' },
        ];

  return roles.map((item) => {
    if (item.role === 'hook') {
      return {
        role: 'hook',
        label: item.label || 'HOOK',
        colorHex: primaryHex,
        accentHex,
        intensity: 1.0,
        motionNote: 'Focused opening swell to frame the core question.',
      };
    }
    if (item.role === 'side_a') {
      return {
        role: 'side_a',
        label: item.label || 'SIDE A',
        colorHex: primaryHex,
        accentHex: '#FACC15',
        intensity: 0.78,
        motionNote: 'Warm steady drift supporting the first perspective.',
      };
    }
    if (item.role === 'side_b') {
      return {
        role: 'side_b',
        label: item.label || 'SIDE B',
        colorHex: secondaryHex,
        accentHex: '#38BDF8',
        intensity: 0.82,
        motionNote: 'Cool balanced shift contrasting the second perspective.',
      };
    }
    return {
      role: 'ending',
      label: item.label || 'YOUR VIEW',
      colorHex: lerpHex(primaryHex, secondaryHex, 0.5),
      accentHex: '#10B981',
      intensity: 0.65,
      motionNote: 'Calm open horizon inviting viewer comments.',
    };
  });
}

/**
 * Deterministic local planner producing a rich 9:16 motion background plan
 * directly from a source transcript/excerpt when AI quota hits 429/503 or offline.
 */
export function buildOfflineVisualBackgroundPlan(params: {
  transcript: string;
  topicId: TopicId;
  topicLabel?: string;
  scenes?: ReelScene[];
}): VisualBackgroundPlan {
  const picked = pickPaletteAndMotifFromTranscript(
    params.transcript,
    params.topicId,
    params.topicLabel
  );
  return {
    title: picked.title.slice(0, 48),
    mood: picked.mood,
    motif: picked.motif,
    bgHex: picked.bgHex,
    primaryHex: picked.primaryHex,
    secondaryHex: picked.secondaryHex,
    accentHex: picked.accentHex,
    speed: picked.speed,
    density: picked.density,
    source: 'offline',
    sceneBeats: buildDefaultSceneBeats(
      params.scenes ?? [],
      picked.primaryHex,
      picked.secondaryHex,
      picked.accentHex
    ),
  };
}

/**
 * Validates and normalizes an AI-returned VisualBackgroundPlan JSON payload.
 */
export function normalizeVisualBackgroundPlan(
  raw: unknown,
  fallback: VisualBackgroundPlan,
  scenes: ReelScene[] = []
): VisualBackgroundPlan {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const motif: VisualBgMotif =
    typeof obj.motif === 'string' && VISUAL_MOTIF_LIST.includes(obj.motif as VisualBgMotif)
      ? (obj.motif as VisualBgMotif)
      : fallback.motif;

  const bgHex = sanitizeHex(obj.bgHex, fallback.bgHex);
  const primaryHex = sanitizeHex(obj.primaryHex, fallback.primaryHex);
  const secondaryHex = sanitizeHex(obj.secondaryHex, fallback.secondaryHex);
  const accentHex = sanitizeHex(obj.accentHex, fallback.accentHex);

  const defaultBeats = buildDefaultSceneBeats(scenes, primaryHex, secondaryHex, accentHex);
  const rawBeats = Array.isArray(obj.sceneBeats) ? obj.sceneBeats : [];
  const sceneBeats: VisualBgSceneBeat[] = defaultBeats.map((def, idx) => {
    const item = rawBeats[idx] && typeof rawBeats[idx] === 'object'
      ? (rawBeats[idx] as Record<string, unknown>)
      : null;
    if (!item) return def;
    return {
      role: def.role,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 20) : def.label,
      colorHex: sanitizeHex(item.colorHex, def.colorHex),
      accentHex: sanitizeHex(item.accentHex, def.accentHex),
      intensity: clamp(Number(item.intensity ?? def.intensity), 0.35, 1.25),
      motionNote:
        typeof item.motionNote === 'string' && item.motionNote.trim()
          ? item.motionNote.trim().slice(0, 120)
          : def.motionNote,
    };
  });

  return {
    title:
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 48)
        : fallback.title,
    mood:
      typeof obj.mood === 'string' && obj.mood.trim()
        ? obj.mood.trim().slice(0, 48)
        : fallback.mood,
    motif,
    bgHex,
    primaryHex,
    secondaryHex,
    accentHex,
    speed: Number(clamp(Number(obj.speed ?? fallback.speed), 0.4, 1.8).toFixed(2)),
    density: Number(clamp(Number(obj.density ?? fallback.density), 0.4, 1.6).toFixed(2)),
    source: 'ai',
    sceneBeats,
  };
}

function getBeatColorState(
  plan: VisualBackgroundPlan,
  scenes: ReelScene[],
  timeSec: number
): { mainHex: string; accHex: string; intensity: number; beatIdx: number } {
  const beats = plan.sceneBeats;
  if (!beats.length) {
    return { mainHex: plan.primaryHex, accHex: plan.accentHex, intensity: 0.9, beatIdx: 0 };
  }
  let activeIdx = 0;
  for (let i = 0; i < scenes.length; i++) {
    if (timeSec >= scenes[i].startSec && timeSec < scenes[i].endSec) {
      activeIdx = Math.min(beats.length - 1, i);
      break;
    }
    if (i === scenes.length - 1 && timeSec >= scenes[i].endSec) {
      activeIdx = Math.min(beats.length - 1, i);
    }
  }
  const active = beats[activeIdx];
  const prev = beats[Math.max(0, activeIdx - 1)];
  const scene = scenes[activeIdx];
  const blend = scene ? clamp((timeSec - scene.startSec) / 1.2, 0, 1) : 1;
  return {
    mainHex: lerpHex(prev.colorHex, active.colorHex, blend),
    accHex: lerpHex(prev.accentHex, active.accentHex, blend),
    intensity: prev.intensity + (active.intensity - prev.intensity) * blend,
    beatIdx: activeIdx,
  };
}

function deterministicRand(seed: number): number {
  return ((Math.sin(seed * 12.9898 + 78.233) * 43758.5453) % 1 + 1) % 1;
}

/**
 * Renders a broadcast-grade animated 9:16 procedural motion background onto a 2D canvas,
 * driven directly by a VisualBackgroundPlan generated from the source transcript.
 */
export function drawProceduralBackgroundFrame(
  ctx: CanvasRenderingContext2D,
  plan: VisualBackgroundPlan,
  scenes: ReelScene[],
  timeSec: number,
  w: number,
  h: number,
  dimScrim = 0.28,
  waveformPeaks?: number[] | null
) {
  const t = timeSec * clamp(plan.speed, 0.35, 2.0);
  const density = clamp(plan.density, 0.4, 1.6);
  const beat = getBeatColorState(plan, scenes, timeSec);

  // Smooth audio energy boost when a real podcast waveform is synced
  let energy = 0.2;
  if (waveformPeaks && waveformPeaks.length > 0 && scenes.length > 0) {
    const totalDur = Math.max(1, scenes[scenes.length - 1].endSec || 16);
    const pIdx = Math.min(
      waveformPeaks.length - 1,
      Math.max(0, Math.floor((timeSec / totalDur) * waveformPeaks.length))
    );
    energy = waveformPeaks[pIdx] ?? 0.25;
  }
  const pulseBoost = 0.85 + 0.35 * energy;

  // Deep atmospheric base gradient
  const baseGrad = ctx.createLinearGradient(0, 0, w * 0.25, h);
  baseGrad.addColorStop(0, plan.bgHex);
  baseGrad.addColorStop(0.55, lerpHex(plan.bgHex, beat.mainHex, 0.18));
  baseGrad.addColorStop(1, '#04060A');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  if (plan.motif === 'aurora_columns') {
    const cols = Math.round(5 * density);
    for (let i = 0; i < cols; i++) {
      const x = w * ((i + 0.5) / cols + 0.08 * Math.sin(t * 0.4 + i * 1.4));
      const ribbonW = w * (0.28 + 0.08 * Math.cos(t * 0.3 + i));
      const colHex = i % 2 === 0 ? beat.mainHex : plan.secondaryHex;
      const g = ctx.createRadialGradient(x, h * (0.36 + 0.12 * Math.sin(t * 0.25 + i)), w * 0.02, x, h * 0.42, ribbonW * 1.6);
      g.addColorStop(0, rgba(colHex, 0.36 * beat.intensity * pulseBoost));
      g.addColorStop(0.5, rgba(beat.accHex, 0.14 * beat.intensity));
      g.addColorStop(1, rgba(colHex, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    // Delicate vertical light curtains
    ctx.save();
    for (let i = 0; i < 12; i++) {
      const lx = w * ((i / 12 + 0.04 * Math.sin(t * 0.35 + i)) % 1);
      const curtain = ctx.createLinearGradient(lx, h * 0.05, lx, h * 0.78);
      curtain.addColorStop(0, rgba(beat.accHex, 0));
      curtain.addColorStop(0.45, rgba(i % 2 === 0 ? beat.mainHex : beat.accHex, 0.11 * beat.intensity));
      curtain.addColorStop(1, rgba(beat.mainHex, 0));
      ctx.fillStyle = curtain;
      ctx.fillRect(lx, h * 0.05, w * 0.028, h * 0.73);
    }
    ctx.restore();
  } else if (plan.motif === 'kinetic_grid') {
    const horizonY = h * 0.46;
    // Glowing horizon halo
    const halo = ctx.createRadialGradient(w * 0.5, horizonY, w * 0.02, w * 0.5, horizonY, w * 0.72);
    halo.addColorStop(0, rgba(beat.mainHex, 0.38 * beat.intensity * pulseBoost));
    halo.addColorStop(0.45, rgba(plan.secondaryHex, 0.16));
    halo.addColorStop(1, rgba(plan.bgHex, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    // Perspective floor grid
    ctx.save();
    ctx.strokeStyle = rgba(beat.mainHex, 0.28 * beat.intensity);
    ctx.lineWidth = Math.max(1.2, w * 0.0022);
    const cols = 10;
    for (let i = -cols; i <= cols; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + i * w * 0.04, horizonY);
      ctx.lineTo(w * 0.5 + i * w * 0.28, h);
      ctx.stroke();
    }
    const rows = 14;
    const scroll = (t * 0.45) % 1;
    for (let r = 0; r < rows; r++) {
      const p = Math.pow((r + scroll) / rows, 2.1);
      const y = horizonY + p * (h - horizonY);
      ctx.strokeStyle = rgba(r % 2 === 0 ? beat.mainHex : beat.accHex, 0.08 + 0.32 * p);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Subtle floating data nodes in upper sky
    const nodeCount = Math.round(28 * density);
    for (let i = 0; i < nodeCount; i++) {
      const nx = deterministicRand(i * 3.1) * w;
      const ny = deterministicRand(i * 7.7) * horizonY * 0.92;
      const driftY = ny + Math.sin(t * 0.9 + i) * h * 0.012;
      const radius = (1.6 + (i % 4)) * (w / 720);
      ctx.fillStyle = rgba(i % 3 === 0 ? beat.accHex : beat.mainHex, 0.4 + 0.35 * Math.sin(t * 2 + i));
      ctx.beginPath();
      ctx.arc(nx, driftY, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (plan.motif === 'harmonic_waves') {
    const waveCount = Math.round(6 * density);
    for (let k = 0; k < waveCount; k++) {
      const color = k % 3 === 0 ? beat.mainHex : k % 3 === 1 ? plan.secondaryHex : beat.accHex;
      const baseY = h * (0.28 + k * 0.085);
      const amp = h * (0.032 + 0.015 * (k % 3)) * beat.intensity * pulseBoost;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += Math.max(8, w / 36)) {
        const y =
          baseY +
          Math.sin((x / w) * Math.PI * 2.4 + t * (0.7 + k * 0.12) + k) * amp +
          Math.cos((x / w) * Math.PI * 1.1 - t * 0.45 + k * 0.7) * (amp * 0.45);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = rgba(color, 0.1 + 0.035 * (waveCount - k));
      ctx.fill();
      ctx.strokeStyle = rgba(color, 0.42 * beat.intensity);
      ctx.lineWidth = Math.max(1.5, w * 0.0028);
      ctx.stroke();
    }
  } else if (plan.motif === 'golden_particles') {
    // Warm cinematic ambient orbs
    for (let i = 0; i < 3; i++) {
      const ox = w * (0.22 + i * 0.28 + 0.08 * Math.sin(t * 0.28 + i * 2));
      const oy = h * (0.28 + (i % 2) * 0.22 + 0.05 * Math.cos(t * 0.22 + i));
      const g = ctx.createRadialGradient(ox, oy, w * 0.02, ox, oy, w * 0.56);
      g.addColorStop(0, rgba(i === 1 ? beat.accHex : beat.mainHex, 0.28 * beat.intensity * pulseBoost));
      g.addColorStop(1, rgba(plan.bgHex, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    const bokehCount = Math.round(34 * density);
    for (let i = 0; i < bokehCount; i++) {
      const bx = deterministicRand(i * 5.3) * w + Math.sin(t * 0.4 + i) * w * 0.04;
      const by = ((deterministicRand(i * 9.7) * h) - t * (16 + (i % 5) * 6)) % h;
      const fy = by < 0 ? by + h : by;
      const rad = (6 + (i % 7) * 5) * (w / 720);
      const alpha = (0.08 + 0.18 * Math.abs(Math.sin(t * 0.9 + i))) * beat.intensity;
      ctx.fillStyle = rgba(i % 3 === 0 ? beat.accHex : i % 2 === 0 ? beat.mainHex : plan.secondaryHex, alpha);
      ctx.beginPath();
      ctx.arc(bx, fy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (plan.motif === 'prism_beams') {
    const beamCount = Math.round(5 * density);
    ctx.save();
    for (let i = 0; i < beamCount; i++) {
      const pivotX = w * (0.15 + (i / Math.max(1, beamCount - 1)) * 0.7);
      const sway = Math.sin(t * 0.38 + i * 1.1) * w * 0.24;
      const bw = w * (0.18 + (i % 2) * 0.08);
      const grad = ctx.createLinearGradient(pivotX, 0, pivotX + sway, h);
      const col = i % 3 === 0 ? beat.mainHex : i % 3 === 1 ? plan.secondaryHex : beat.accHex;
      grad.addColorStop(0, rgba(col, 0.34 * beat.intensity * pulseBoost));
      grad.addColorStop(0.6, rgba(col, 0.08));
      grad.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(pivotX - bw * 0.3, 0);
      ctx.lineTo(pivotX + bw * 0.3, 0);
      ctx.lineTo(pivotX + sway + bw, h);
      ctx.lineTo(pivotX + sway - bw, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // Subtle diamond prism ring in upper middle
    ctx.save();
    ctx.translate(w / 2, h * 0.34);
    ctx.rotate(t * 0.16);
    ctx.strokeStyle = rgba(beat.accHex, 0.22 * beat.intensity);
    ctx.lineWidth = Math.max(1.5, w * 0.0025);
    const sz = w * 0.2;
    ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = rgba(beat.mainHex, 0.18 * beat.intensity);
    ctx.strokeRect(-sz * 0.62, -sz * 0.62, sz * 1.24, sz * 1.24);
    ctx.restore();
  } else {
    // nebula_drift (default)
    for (let i = 0; i < 3; i++) {
      const gx = w * (0.5 + (i - 1) * 0.24 + 0.14 * Math.sin(t * (0.3 + i * 0.08) + i * 2));
      const gy = h * (0.32 + i * 0.14 + 0.05 * Math.cos(t * 0.22 + i));
      const col = i === 0 ? beat.mainHex : i === 1 ? plan.secondaryHex : beat.accHex;
      const neb = ctx.createRadialGradient(gx, gy, w * 0.02, gx, gy, w * 0.62);
      neb.addColorStop(0, rgba(col, 0.36 * beat.intensity * pulseBoost));
      neb.addColorStop(0.55, rgba(col, 0.11));
      neb.addColorStop(1, rgba(plan.bgHex, 0));
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, w, h);
    }

    const starCount = Math.round(74 * density);
    for (let i = 0; i < starCount; i++) {
      const sx = deterministicRand(i * 2.7) * w;
      const sy = ((deterministicRand(i * 6.3) * h) + t * (5 + (i % 5) * 3)) % h;
      const twinkle = 0.22 + 0.72 * Math.abs(Math.sin(t * 1.5 + i));
      const r = (i % 9 === 0 ? 2.6 : i % 4 === 0 ? 1.8 : 1.1) * (w / 720);
      ctx.fillStyle = i % 11 === 0 ? rgba(beat.accHex, twinkle) : `rgba(255,255,255,${twinkle.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Concentric orbital arcs
    ctx.save();
    ctx.translate(w / 2, h * 0.34);
    ctx.rotate(t * 0.12);
    ctx.strokeStyle = rgba('#FFFFFF', 0.14);
    ctx.lineWidth = Math.max(1.5, w * 0.0022);
    ctx.beginPath();
    ctx.ellipse(0, 0, w * 0.35, w * 0.115, 0.28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = rgba(beat.mainHex, 0.22 * beat.intensity);
    ctx.beginPath();
    ctx.ellipse(0, 0, w * 0.26, w * 0.085, -0.35, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Optional legibility scrim overlay so captions pop sharply
  if (dimScrim > 0) {
    ctx.fillStyle = `rgba(4, 6, 10, ${clamp(dimScrim, 0, 0.85)})`;
    ctx.fillRect(0, 0, w, h);
  }
}

/**
 * Exports a clean, caption-free 9:16 background video (.webm) directly from the
 * generated VisualBackgroundPlan so it can be reused in any editor or Reel.
 */
export async function renderBackgroundOnlyToWebm(
  plan: VisualBackgroundPlan,
  scenes: ReelScene[],
  options: {
    width: number;
    height: number;
    durationSec: number;
    fps?: number;
    dimScrim?: number;
    waveformPeaks?: number[] | null;
    signal?: AbortSignal;
    onProgress?: (ratio: number) => void;
  }
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder WebM video export.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = options.width;
  canvas.height = options.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D canvas context.');

  const fps = options.fps ?? 24;
  const stream = canvas.captureStream(fps);
  const candidateMimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const preferredMime =
    candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType: preferredMime,
    videoBitsPerSecond: options.width >= 1080 ? 4_000_000 : 2_200_000,
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Background video recording failed.'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: preferredMime }));
  });

  const safeDur = Math.max(2, Math.min(45, options.durationSec || 12));
  const durationMs = safeDur * 1000;
  const startMs = performance.now();

  drawProceduralBackgroundFrame(ctx, plan, scenes, 0, options.width, options.height, options.dimScrim ?? 0.15, options.waveformPeaks);
  recorder.start();

  await new Promise<void>((resolve, reject) => {
    let timerId = 0;
    const tick = () => {
      if (options.signal?.aborted) {
        window.clearTimeout(timerId);
        try {
          recorder.stop();
        } catch {
          // ignore
        }
        stream.getTracks().forEach((tr) => tr.stop());
        reject(new Error('Background render cancelled.'));
        return;
      }

      const elapsedMs = performance.now() - startMs;
      const elapsedSec = Math.min(safeDur, elapsedMs / 1000);
      drawProceduralBackgroundFrame(
        ctx,
        plan,
        scenes,
        elapsedSec,
        options.width,
        options.height,
        options.dimScrim ?? 0.15,
        options.waveformPeaks
      );
      options.onProgress?.(Math.min(1, elapsedMs / durationMs));
      if (elapsedMs >= durationMs) {
        window.clearTimeout(timerId);
        resolve();
        return;
      }
      timerId = window.setTimeout(tick, Math.round(1000 / fps));
    };
    tick();
  });

  recorder.stop();
  stream.getTracks().forEach((tr) => tr.stop());
  options.onProgress?.(1);
  return stopPromise;
}
