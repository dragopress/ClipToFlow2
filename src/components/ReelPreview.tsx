import { useEffect, useMemo, useState } from 'react';
import { Mic, Pause, Play, VolumeX } from 'lucide-react';
import { REEL_COVER_IMAGE } from '../data/defaults';
import { chunkCaptions } from '../utils/clipflow';

interface ReelPreviewProps {
  hook: string;
  transcript: string;
  durationSec: number;
  topicTag: string;
  cta?: string;
  compact?: boolean;
}

export function ReelPreview({
  hook,
  transcript,
  durationSec,
  topicTag,
  cta = 'Do you agree? Comment below',
  compact = false,
}: ReelPreviewProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [wordIndex, setWordIndex] = useState(1);

  const lines = useMemo(() => chunkCaptions(transcript, 3), [transcript]);
  const allWords = useMemo(() => lines.flat(), [lines]);
  const safeWordIndex = allWords.length > 0 ? wordIndex % allWords.length : 0;

  const activeLineIndex = Math.floor(safeWordIndex / 3);
  const activeLine = lines[activeLineIndex] ?? ['Add', 'transcript', 'snippet'];
  const activePosInLine = safeWordIndex % 3;

  // Approximate playback time to demonstrate 0-2.5s hook overlay vs body captions
  const progressRatio = allWords.length > 1 ? safeWordIndex / (allWords.length - 1) : 0;
  const currentSec = Math.round(progressRatio * Math.max(15, durationSec));
  const showHookOverlay = !playing || currentSec <= 3;

  useEffect(() => {
    if (!playing || allWords.length === 0) return;
    const timer = window.setInterval(() => {
      setWordIndex((prev) => (prev + 1) % allWords.length);
    }, 420);
    return () => window.clearInterval(timer);
  }, [playing, allWords.length]);

  const segments = [
    { label: '0–2s Hook', width: '10%' },
    { label: '2–15s Side A', width: '36%' },
    { label: '15–30s Side B', width: '36%' },
    { label: 'Open end', width: '18%' },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div
        className={`relative w-full aspect-[9/16] rounded-xl overflow-hidden bg-neutral-900 select-none ${
          compact ? 'max-w-[260px] mx-auto' : 'max-w-[300px] mx-auto'
        }`}
      >
        {!imgFailed ? (
          <img
            src={REEL_COVER_IMAGE}
            alt="Calm studio podcast debate backdrop"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-b from-neutral-800 via-neutral-900 to-black flex items-center justify-center">
            <Mic className="w-12 h-12 text-neutral-600" aria-hidden="true" />
          </div>
        )}

        {/* Measured scrim for WCAG text legibility over photography */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/20 to-black/85"
        />

        {/* Safe-area top indicator + quiet meta */}
        <div className="relative z-10 h-full flex flex-col justify-between p-4">
          <div className="space-y-3 pt-1">
            <div dir="ltr" className="flex items-center justify-between text-[11px] font-mono text-white/80 tabular-nums">
              <span>9:16 · 1080×1920</span>
              <span className="inline-flex items-center gap-1">
                <VolumeX className="w-3 h-3" aria-hidden="true" />
                {currentSec}s / {durationSec}s
              </span>
            </div>

            {showHookOverlay && (
              <div
                dir="auto"
                className="bidi-text bg-black/70 backdrop-blur-sm rounded-lg px-3 py-2 text-center text-sm font-bold leading-snug text-white border border-white/15"
              >
                {hook || 'Hook appears here for the first 2.5s'}
              </div>
            )}
          </div>

          {/* Center-low safe area for big white captions with current word yellow */}
          <div className="pb-6 space-y-3 text-center">
            <div
              dir="auto"
              className="bidi-text px-2 text-xl font-extrabold tracking-tight leading-tight drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]"
            >
              {activeLine.map((word, idx) => (
                <span
                  key={`${activeLineIndex}-${idx}`}
                  className={idx === activePosInLine ? 'text-yellow-400' : 'text-white'}
                >
                  {word}
                  {idx < activeLine.length - 1 ? ' ' : ''}
                </span>
              ))}
            </div>

            <div className="text-[11px] text-white/80 space-y-0.5">
              <div dir="ltr" className="font-mono">{topicTag}</div>
              <div dir="auto" className="bidi-text truncate px-2">{cta}</div>
            </div>
          </div>
        </div>

        {/* Play/Pause caption preview overlay button */}
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? 'Pause caption preview' : 'Play caption preview'}
          className="absolute bottom-3 right-3 z-20 inline-flex items-center justify-center w-9 h-9 rounded-full bg-black/65 hover:bg-[#E8590C] text-white transition-colors cursor-pointer"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>
      </div>

      {/* Clip structure timeline */}
      <div dir="ltr" className="space-y-1.5">
        <div className="flex h-2 rounded-full overflow-hidden gap-0.5">
          {segments.map((seg, i) => (
            <div
              key={seg.label}
              style={{ width: seg.width }}
              className={
                i === 0
                  ? 'bg-[#E8590C]'
                  : i === 1
                    ? 'bg-neutral-700 dark:bg-neutral-300'
                    : i === 2
                      ? 'bg-neutral-400 dark:bg-neutral-500'
                      : 'bg-emerald-600'
              }
            />
          ))}
        </div>
        <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400 font-mono">
          <span>0–2s hook</span>
          <span>2–15s A</span>
          <span>15–30s B</span>
          <span>open end</span>
        </div>
      </div>
    </div>
  );
}
