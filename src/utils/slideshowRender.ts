import JSZip from 'jszip';
import {
  SLIDESHOW_THEMES,
  type SlideshowDeck,
  type SlideshowSlide,
  type SlideshowTheme,
} from './slideshow';
import { downloadBlob } from './storage';

const ARABIC_CHAR_PATTERN = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function drawSlideToCanvas(
  ctx: CanvasRenderingContext2D,
  slide: SlideshowSlide,
  index: number,
  total: number,
  deckTitle: string,
  theme: SlideshowTheme,
  width: number,
  height: number,
  alpha = 1,
  bgImage?: HTMLImageElement | null,
  bgDim = 0.55
) {
  ctx.save();
  ctx.globalAlpha = alpha;

  const isRtl =
    ARABIC_CHAR_PATTERN.test(slide.headline) || ARABIC_CHAR_PATTERN.test(slide.body);
  const scale = width / 1080;
  const padX = 88 * scale;
  const contentW = width - padX * 2;
  const hasBgImage = Boolean(bgImage && bgImage.complete && bgImage.naturalWidth > 0 && bgImage.naturalHeight > 0);

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  grad.addColorStop(0, theme.bgTop);
  grad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Optional campaign reference image (full-bleed object-cover + contrast scrim)
  if (hasBgImage && bgImage) {
    const coverScale = Math.max(width / bgImage.naturalWidth, height / bgImage.naturalHeight);
    const drawW = bgImage.naturalWidth * coverScale;
    const drawH = bgImage.naturalHeight * coverScale;
    const drawX = (width - drawW) / 2;
    const drawY = (height - drawH) / 2;
    ctx.drawImage(bgImage, drawX, drawY, drawW, drawH);

    const clampedDim = Math.max(0.2, Math.min(0.85, bgDim));
    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, `rgba(10, 12, 16, ${(clampedDim * 0.9).toFixed(2)})`);
    scrim.addColorStop(0.5, `rgba(10, 12, 16, ${clampedDim.toFixed(2)})`);
    scrim.addColorStop(1, `rgba(10, 12, 16, ${(Math.min(0.92, clampedDim * 1.15)).toFixed(2)})`);
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  }

  // Subtle decorative glow orb tied to slide index for visual rhythm across carousel
  const orbX = index % 2 === 0 ? width * 0.85 : width * 0.15;
  const orbY = index % 2 === 0 ? height * 0.18 : height * 0.78;
  const orb = ctx.createRadialGradient(orbX, orbY, 20 * scale, orbX, orbY, 520 * scale);
  orb.addColorStop(0, `${theme.accent}33`);
  orb.addColorStop(1, `${theme.accent}00`);
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, width, height);

  // Subtle vertical editorial rule lines
  ctx.strokeStyle = hasBgImage ? 'rgba(255,255,255,0.22)' : theme.border;
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.strokeRect(42 * scale, 42 * scale, width - 84 * scale, height - 84 * scale);

  // Top progress segments
  const segGap = 12 * scale;
  const segCount = Math.max(1, total);
  const segW = (contentW - segGap * (segCount - 1)) / segCount;
  const segY = 96 * scale;
  const segH = 8 * scale;
  for (let i = 0; i < segCount; i += 1) {
    drawRoundedRect(ctx, padX + i * (segW + segGap), segY, segW, segH, 4 * scale);
    ctx.fillStyle = i <= index ? theme.accent : hasBgImage ? 'rgba(255,255,255,0.25)' : theme.border;
    ctx.fill();
  }

  // Slide counter & brand mark row
  ctx.direction = 'ltr';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(28 * scale)}px "Inter", system-ui, sans-serif`;
  ctx.fillStyle = hasBgImage ? 'rgba(255,255,255,0.82)' : theme.muted;
  ctx.textAlign = 'left';
  ctx.fillText(
    `${String(index + 1).padStart(2, '0')} / ${String(segCount).padStart(2, '0')}`,
    padX,
    158 * scale
  );
  ctx.textAlign = 'right';
  const shortTitle = deckTitle.length > 34 ? `${deckTitle.slice(0, 33)}…` : deckTitle;
  ctx.fillText(shortTitle, width - padX, 158 * scale);

  // Main editorial card backdrop
  const cardY = 260 * scale;
  const cardH = height - 520 * scale;
  drawRoundedRect(ctx, padX, cardY, contentW, cardH, 38 * scale);
  if (hasBgImage) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.88;
    ctx.fillStyle = theme.surface;
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = theme.surface;
    ctx.fill();
  }
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.stroke();

  const innerPadX = 64 * scale;
  const innerW = contentW - innerPadX * 2;
  ctx.direction = isRtl ? 'rtl' : 'ltr';
  const alignX = isRtl ? width - padX - innerPadX : padX + innerPadX;
  ctx.textAlign = isRtl ? 'right' : 'left';

  // Badge pill inside card
  const badgeFontSize = Math.round(26 * scale);
  ctx.font = `700 ${badgeFontSize}px "Inter", "IBM Plex Sans Arabic", system-ui, sans-serif`;
  const badgeMetrics = ctx.measureText(slide.badge);
  const badgePadX = 24 * scale;
  const badgeW = Math.min(innerW, badgeMetrics.width + badgePadX * 2);
  const badgeH = 54 * scale;
  const badgeX = isRtl ? width - padX - innerPadX - badgeW : padX + innerPadX;
  const badgeY = cardY + 78 * scale;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 12 * scale);
  ctx.fillStyle = theme.badgeBg;
  ctx.fill();
  ctx.fillStyle = theme.badgeText;
  ctx.fillText(
    slide.badge,
    isRtl ? badgeX + badgeW - badgePadX : badgeX + badgePadX,
    badgeY + badgeH / 2 + 1 * scale
  );

  // Accent bar
  const barW = 92 * scale;
  const barX = isRtl ? width - padX - innerPadX - barW : padX + innerPadX;
  drawRoundedRect(ctx, barX, badgeY + badgeH + 42 * scale, barW, 8 * scale, 4 * scale);
  ctx.fillStyle = theme.accent;
  ctx.fill();

  // Headline
  const headlineSize = slide.role === 'hook' ? Math.round(74 * scale) : Math.round(62 * scale);
  ctx.font = `800 ${headlineSize}px "Inter", "IBM Plex Sans Arabic", system-ui, sans-serif`;
  ctx.fillStyle = theme.text;
  ctx.textBaseline = 'top';
  const headlineLines = wrapTextLines(ctx, slide.headline, innerW).slice(0, 4);
  const headlineLineH = headlineSize * 1.24;
  let cursorY = badgeY + badgeH + 86 * scale;
  for (const line of headlineLines) {
    ctx.fillText(line, alignX, cursorY);
    cursorY += headlineLineH;
  }

  // Body text
  cursorY += 34 * scale;
  const bodySize = Math.round(38 * scale);
  ctx.font = `500 ${bodySize}px "Inter", "IBM Plex Sans Arabic", system-ui, sans-serif`;
  ctx.fillStyle = theme.muted;
  const bodyLines = wrapTextLines(ctx, slide.body, innerW).slice(0, 8);
  const bodyLineH = bodySize * 1.5;
  for (const line of bodyLines) {
    if (line === '') {
      cursorY += bodyLineH * 0.4;
      continue;
    }
    ctx.fillText(line, alignX, cursorY);
    cursorY += bodyLineH;
  }

  // Optional footer note at bottom of card
  if (slide.footerNote) {
    ctx.font = `600 ${Math.round(30 * scale)}px "Inter", "IBM Plex Sans Arabic", system-ui, sans-serif`;
    ctx.fillStyle = theme.accent;
    ctx.textBaseline = 'bottom';
    const noteLines = wrapTextLines(ctx, slide.footerNote, innerW).slice(0, 2);
    const baseY = cardY + cardH - 64 * scale;
    for (let i = 0; i < noteLines.length; i += 1) {
      const y = baseY - (noteLines.length - 1 - i) * (38 * scale);
      ctx.fillText(noteLines[i], alignX, y);
    }
  }

  // Bottom pagination dots & swipe label
  const dotY = height - 150 * scale;
  const dotRadius = 8 * scale;
  const dotSpacing = 32 * scale;
  const totalDotsW = (segCount - 1) * dotSpacing;
  const dotStartX = width / 2 - totalDotsW / 2;
  for (let i = 0; i < segCount; i += 1) {
    ctx.beginPath();
    ctx.arc(dotStartX + i * dotSpacing, dotY, i === index ? dotRadius * 1.35 : dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = i === index ? theme.accent : theme.border;
    ctx.fill();
  }

  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(24 * scale)}px "Inter", system-ui, sans-serif`;
  ctx.fillStyle = theme.muted;
  ctx.fillText('CLIPFLOW · 9:16 CAROUSEL', width / 2, height - 92 * scale);

  ctx.restore();
}

function resolveSlideBgImage(
  slide: SlideshowSlide,
  fallbackBg?: HTMLImageElement | null,
  bgImagesByUrl?: Record<string, HTMLImageElement | null>
): HTMLImageElement | null {
  if (slide.imageUrl && bgImagesByUrl && bgImagesByUrl[slide.imageUrl]) {
    return bgImagesByUrl[slide.imageUrl] ?? null;
  }
  return fallbackBg ?? null;
}

export async function renderSlideToPngBlob(
  slide: SlideshowSlide,
  index: number,
  total: number,
  deck: SlideshowDeck,
  bgImage?: HTMLImageElement | null,
  bgDim = 0.55,
  bgImagesByUrl?: Record<string, HTMLImageElement | null>
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const theme = SLIDESHOW_THEMES[deck.themeId] ?? SLIDESHOW_THEMES.midnight;
  const slideBg = resolveSlideBgImage(slide, bgImage, bgImagesByUrl);
  drawSlideToCanvas(ctx, slide, index, total, deck.title, theme, 1080, 1920, 1, slideBg, bgDim);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode PNG slide.'));
      },
      'image/png',
      1
    );
  });
}

function safeFileSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'slideshow'
  );
}

export async function exportSlideshowZip(
  deck: SlideshowDeck,
  bgImage?: HTMLImageElement | null,
  bgDim = 0.55,
  bgImagesByUrl?: Record<string, HTMLImageElement | null>
): Promise<string> {
  const zip = new JSZip();
  for (let i = 0; i < deck.slides.length; i += 1) {
    const png = await renderSlideToPngBlob(
      deck.slides[i],
      i,
      deck.slides.length,
      deck,
      bgImage,
      bgDim,
      bgImagesByUrl
    );
    zip.file(`slide-${String(i + 1).padStart(2, '0')}.png`, png);
  }
  zip.file(
    'caption.txt',
    `${deck.caption}\n\n${deck.hashtags.join(' ')}\n`
  );
  zip.file('slideshow.json', JSON.stringify(deck, null, 2));

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const filename = `clipflow-slideshow-${safeFileSlug(deck.title)}.zip`;
  downloadBlob(filename, zipBlob);
  return filename;
}

export async function renderSlideshowToWebmBlob(
  deck: SlideshowDeck,
  onProgress?: (pct: number) => void,
  bgImage?: HTMLImageElement | null,
  bgDim = 0.55,
  bgImagesByUrl?: Record<string, HTMLImageElement | null>
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('WebM recording is not supported in this browser.');
  }
  const width = 720;
  const height = 1280;
  const fps = 30;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const theme = SLIDESHOW_THEMES[deck.themeId] ?? SLIDESHOW_THEMES.midnight;
  const stream = canvas.captureStream(fps);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 3_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const timeline: Array<{ slide: SlideshowSlide; start: number; end: number; idx: number }> = [];
  let cursor = 0;
  deck.slides.forEach((slide, idx) => {
    const dur = Math.max(1.5, Number(slide.durationSec) || 3.5);
    timeline.push({ slide, start: cursor, end: cursor + dur, idx });
    cursor += dur;
  });
  const totalDur = Math.max(1.5, cursor);
  const fadeSec = 0.4;

  const donePromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
    recorder.onerror = () => reject(new Error('Slideshow WebM recording failed.'));
  });

  recorder.start();
  const startedAt = performance.now();

  await new Promise<void>((resolve) => {
    const step = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      const clamped = Math.min(totalDur, elapsed);
      const entry =
        timeline.find((t) => clamped >= t.start && clamped < t.end) ??
        timeline[timeline.length - 1];

      drawSlideToCanvas(
        ctx,
        entry.slide,
        entry.idx,
        deck.slides.length,
        deck.title,
        theme,
        width,
        height,
        1,
        resolveSlideBgImage(entry.slide, bgImage, bgImagesByUrl),
        bgDim
      );

      // Smooth crossfade into the next slide
      const timeLeft = entry.end - clamped;
      const nextEntry = timeline[entry.idx + 1];
      if (nextEntry && timeLeft <= fadeSec) {
        const progress = Math.max(0, Math.min(1, 1 - timeLeft / fadeSec));
        drawSlideToCanvas(
          ctx,
          nextEntry.slide,
          nextEntry.idx,
          deck.slides.length,
          deck.title,
          theme,
          width,
          height,
          progress,
          resolveSlideBgImage(nextEntry.slide, bgImage, bgImagesByUrl),
          bgDim
        );
      }

      onProgress?.(Math.min(100, Math.round((clamped / totalDur) * 100)));

      if (elapsed >= totalDur) {
        resolve();
        return;
      }
      window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  });

  recorder.stop();
  return donePromise;
}
