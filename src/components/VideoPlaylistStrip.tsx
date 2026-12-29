import { ArrowDown, ArrowUp, Film, Lock, X } from 'lucide-react';
import { formatTimecode } from '../utils/videoEditor';
import type { PlaylistSegment } from '../utils/videoPlaylist';

interface VideoPlaylistStripProps {
  segments: PlaylistSegment[];
  totalDurationSec: number;
  lockedSourceLabel: string;
  activeItemId?: string | null;
  isAr: boolean;
  onSelect: (segment: PlaylistSegment) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}

export function VideoPlaylistStrip({
  segments,
  totalDurationSec,
  lockedSourceLabel,
  activeItemId,
  isAr,
  onSelect,
  onMove,
  onRemove,
  onClearAll,
}: VideoPlaylistStripProps) {
  if (segments.length === 0) return null;

  return (
    <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-800 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-neutral-800 dark:text-neutral-200">
          <Film className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
          <span>
            {isAr
              ? `قائمة المقاطع (${segments.length})`
              : `Video sequence (${segments.length})`}
          </span>
          <span
            dir="ltr"
            className="font-mono tabular-nums text-neutral-500 dark:text-neutral-400 font-normal"
          >
            · {formatTimecode(totalDurationSec)}
          </span>
        </span>

        <div className="inline-flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] text-neutral-600 dark:text-neutral-300 max-w-[190px]"
            title={
              isAr
                ? 'يجب أن تكون جميع المقاطع من نفس المصدر'
                : 'All videos in this sequence must come from the same source'
            }
          >
            <Lock className="w-2.5 h-2.5 shrink-0 text-[#E8590C]" aria-hidden="true" />
            <span dir="auto" className="truncate">
              {lockedSourceLabel}
            </span>
          </span>
          <button
            type="button"
            onClick={onClearAll}
            className="text-[11px] font-medium text-neutral-500 hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
          >
            {isAr ? 'مسح الكل' : 'Clear'}
          </button>
        </div>
      </div>

      <div className="space-y-1 max-h-40 overflow-y-auto pe-0.5">
        {segments.map((seg, idx) => {
          const isActive = activeItemId === seg.item.id;
          return (
            <div
              key={seg.item.id}
              className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                isActive
                  ? 'border-[#E8590C] bg-[#E8590C]/10 text-neutral-900 dark:text-neutral-100'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-300'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(seg)}
                className="flex items-center gap-2 min-w-0 flex-1 text-start cursor-pointer"
              >
                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 shrink-0">
                  #{idx + 1}
                </span>
                <span dir="auto" className="bidi-text truncate font-medium">
                  {seg.item.label}
                </span>
                <span dir="ltr" className="font-mono text-[10px] text-neutral-500 tabular-nums shrink-0">
                  {seg.durationSec.toFixed(1)}s
                </span>
              </button>

              <div className="inline-flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => onMove(idx, -1)}
                  aria-label={isAr ? 'تحريك للأعلى' : 'Move earlier'}
                  className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === segments.length - 1}
                  onClick={() => onMove(idx, 1)}
                  aria-label={isAr ? 'تحريك للأسفل' : 'Move later'}
                  className="p-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(seg.item.id)}
                  aria-label={isAr ? 'إزالة الفيديو' : 'Remove video'}
                  className="p-1 rounded text-neutral-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
