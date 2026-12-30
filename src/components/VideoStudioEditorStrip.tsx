import { useState } from 'react';
import { Film, RotateCcw, Scissors, Subtitles } from 'lucide-react';
import type { ReelScene } from '../types/clipflow';
import {
  CAPTION_HIGHLIGHT_SWATCHES,
  CAPTION_PRESETS,
  type CaptionFontId,
  type CaptionPosition,
  type CaptionSizeId,
  type CaptionStyleConfig,
  type ExportContainerPreference,
  formatTimecode,
} from '../utils/videoEditor';

interface VideoStudioEditorStripProps {
  scenes: ReelScene[];
  sourceDurationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  captionStyle: CaptionStyleConfig;
  exportContainer: ExportContainerPreference;
  mp4Supported: boolean;
  skipStoryboardScenes: boolean;
  isAr: boolean;
  onChangeTrim: (nextStart: number, nextEnd: number) => void;
  onResetTrim: () => void;
  onUpdateSceneBoundary: (boundaryIdx: number, nextSec: number) => void;
  onChangeCaptionStyle: (patch: Partial<CaptionStyleConfig>) => void;
  onEnableCaptionsOnVideo: () => void;
  onChangeExportContainer: (container: ExportContainerPreference) => void;
  onSeekPreview?: (sec: number) => void;
}

const SCENE_COLORS: Record<ReelScene['role'], string> = {
  hook: 'bg-[#E8590C]',
  side_a: 'bg-indigo-600',
  side_b: 'bg-sky-600',
  ending: 'bg-emerald-600',
};

export function VideoStudioEditorStrip({
  scenes,
  sourceDurationSec,
  trimStartSec,
  trimEndSec,
  captionStyle,
  exportContainer,
  mp4Supported,
  skipStoryboardScenes,
  isAr,
  onChangeTrim,
  onResetTrim,
  onUpdateSceneBoundary,
  onChangeCaptionStyle,
  onEnableCaptionsOnVideo,
  onChangeExportContainer,
  onSeekPreview,
}: VideoStudioEditorStripProps) {
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);
  const safeMax = Math.max(2, sourceDurationSec);
  const trimmedDuration = Math.max(1, trimEndSec - trimStartSec);
  const isTrimmed = trimStartSec > 0.05 || trimEndSec < safeMax - 0.1;

  const activeIdx = Math.min(selectedSceneIdx, Math.max(0, scenes.length - 1));
  const selectedScene = scenes[activeIdx];
  const canAdjustSplit = activeIdx < scenes.length - 1 && Boolean(selectedScene);
  const totalSceneDur = Math.max(
    1,
    scenes[scenes.length - 1]?.endSec ?? trimmedDuration
  );

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 p-3 space-y-3">
      {/* Row 1: Visual Trim & Scene Timing */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            <Scissors className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
            <span>{isAr ? 'القص وتوقيت المشاهد' : 'Trim & Scene Timing'}</span>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-neutral-600 dark:text-neutral-400">
            <span dir="ltr">
              {formatTimecode(trimStartSec)} → {formatTimecode(trimEndSec)} ({trimmedDuration.toFixed(1)}s)
            </span>
            {isTrimmed && (
              <button
                type="button"
                onClick={onResetTrim}
                className="inline-flex items-center gap-1 text-[#E8590C] hover:underline font-sans font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                {isAr ? 'إعادة' : 'Reset'}
              </button>
            )}
          </div>
        </div>

        {/* Interactive scene bar */}
        <div className="relative h-8 rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-700 bg-neutral-900/90 flex">
          {scenes.map((scene, idx) => {
            const span = Math.max(0.4, scene.endSec - scene.startSec);
            const widthPct = (span / totalSceneDur) * 100;
            const isSelected = idx === activeIdx;
            return (
              <button
                key={`${scene.role}-${idx}`}
                type="button"
                onClick={() => {
                  setSelectedSceneIdx(idx);
                  onSeekPreview?.(scene.startSec);
                }}
                style={{ width: `${widthPct}%` }}
                title={`${scene.label} (${scene.startSec}s–${scene.endSec}s)`}
                className={`h-full relative flex items-center justify-center px-1 text-[10px] font-bold text-white truncate transition-opacity cursor-pointer border-e border-black/30 last:border-e-0 ${
                  SCENE_COLORS[scene.role]
                } ${isSelected ? 'opacity-100 ring-2 ring-inset ring-white/90' : 'opacity-70 hover:opacity-95'}`}
              >
                <span className="truncate">{scene.label}</span>
              </button>
            );
          })}
        </div>

        {/* Start / End trim sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-0.5 text-[11px] text-neutral-600 dark:text-neutral-400">
            <div className="flex items-center justify-between">
              <span>{isAr ? 'بداية القص' : 'Trim start'}</span>
              <span dir="ltr" className="font-mono tabular-nums text-neutral-800 dark:text-neutral-200">
                {formatTimecode(trimStartSec)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, safeMax - 1)}
              step={0.1}
              value={Math.min(trimStartSec, Math.max(0, safeMax - 1))}
              onChange={(e) => onChangeTrim(Number(e.target.value), trimEndSec)}
              className="w-full accent-[#E8590C] cursor-pointer"
            />
          </label>

          <label className="space-y-0.5 text-[11px] text-neutral-600 dark:text-neutral-400">
            <div className="flex items-center justify-between">
              <span>{isAr ? 'نهاية القص' : 'Trim end'}</span>
              <span dir="ltr" className="font-mono tabular-nums text-neutral-800 dark:text-neutral-200">
                {formatTimecode(trimEndSec)}
              </span>
            </div>
            <input
              type="range"
              min={Math.min(safeMax, trimStartSec + 1)}
              max={safeMax}
              step={0.1}
              value={Math.max(Math.min(safeMax, trimStartSec + 1), Math.min(safeMax, trimEndSec))}
              onChange={(e) => onChangeTrim(trimStartSec, Number(e.target.value))}
              className="w-full accent-[#E8590C] cursor-pointer"
            />
          </label>
        </div>

        {/* Selected scene split adjuster */}
        {canAdjustSplit && selectedScene && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
            <span className="text-neutral-600 dark:text-neutral-400">
              {isAr ? 'حد نهاية المشهد' : 'Split after'}{' '}
              <strong className="text-neutral-800 dark:text-neutral-200">{selectedScene.label}</strong>
              :{' '}
              <span dir="ltr" className="font-mono tabular-nums">
                {selectedScene.endSec.toFixed(1)}s
              </span>
            </span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => onUpdateSceneBoundary(activeIdx, selectedScene.endSec - 0.5)}
                className="px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-200 font-mono hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                -0.5s
              </button>
              <button
                type="button"
                onClick={() => onUpdateSceneBoundary(activeIdx, selectedScene.endSec + 0.5)}
                className="px-2 py-0.5 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-200 font-mono hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                +0.5s
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-neutral-200 dark:border-neutral-800 pt-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            <Subtitles className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
            <span>{isAr ? 'أنماط الترجمة' : 'Caption Style'}</span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] p-0.5 text-[11px]">
            <Film className="w-3 h-3 ms-1 text-neutral-500" aria-hidden="true" />
            <button
              type="button"
              onClick={() => onChangeExportContainer('mp4')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                exportContainer === 'mp4'
                  ? 'bg-[#E8590C] text-white'
                  : 'text-neutral-600 dark:text-neutral-300'
              }`}
              title={
                mp4Supported
                  ? 'Native hardware-accelerated MP4 (H.264)'
                  : 'Browser falls back to WebM automatically if MP4 recording is unsupported'
              }
            >
              MP4{mp4Supported ? '' : ' (auto)'}
            </button>
            <button
              type="button"
              onClick={() => onChangeExportContainer('webm')}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                exportContainer === 'webm'
                  ? 'bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900'
                  : 'text-neutral-600 dark:text-neutral-300'
              }`}
            >
              WebM
            </button>
          </div>
        </div>

        {skipStoryboardScenes && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
            <span>
              {isAr
                ? 'الترجمة مخفية لأن الفيديو يحتوي على صوت أصلي.'
                : 'Captions are hidden to keep your source video clean.'}
            </span>
            <button
              type="button"
              onClick={onEnableCaptionsOnVideo}
              className="font-semibold underline hover:no-underline cursor-pointer"
            >
              {isAr ? 'إظهار الترجمة' : 'Show captions on video'}
            </button>
          </div>
        )}

        {/* Preset pills */}
        <div className="flex flex-wrap gap-1.5">
          {CAPTION_PRESETS.map((preset) => {
            const active = captionStyle.preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onChangeCaptionStyle({
                    preset: preset.id,
                    wordsPerLine: preset.defaultWordsPerLine,
                    position: preset.defaultPosition,
                  })
                }
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
                  active
                    ? 'bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 border-neutral-900 dark:border-neutral-100'
                    : 'bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {isAr ? preset.labelAr : preset.labelEn}
              </button>
            );
          })}
        </div>

        {/* Font, Position, Size, Words, Highlight Color */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <select
            aria-label={isAr ? 'الخط' : 'Caption font'}
            value={captionStyle.fontFamily}
            onChange={(e) => onChangeCaptionStyle({ fontFamily: e.target.value as CaptionFontId })}
            className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-800 dark:text-neutral-100"
          >
            <option value="system">{isAr ? 'النظام' : 'Sans (EN/AR)'}</option>
            <option value="cairo">Cairo</option>
            <option value="serif">{isAr ? 'كلاسيكي' : 'Serif'}</option>
            <option value="mono">Mono</option>
          </select>

          <select
            aria-label={isAr ? 'الموضع' : 'Caption position'}
            value={captionStyle.position}
            onChange={(e) => onChangeCaptionStyle({ position: e.target.value as CaptionPosition })}
            className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-800 dark:text-neutral-100"
          >
            <option value="top">{isAr ? 'أعلى' : 'Top'}</option>
            <option value="center">{isAr ? 'وسط' : 'Center'}</option>
            <option value="bottom">{isAr ? 'أسفل' : 'Bottom'}</option>
          </select>

          <select
            aria-label={isAr ? 'الحجم' : 'Caption size'}
            value={captionStyle.size}
            onChange={(e) => onChangeCaptionStyle({ size: e.target.value as CaptionSizeId })}
            className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-800 dark:text-neutral-100"
          >
            <option value="sm">{isAr ? 'صغير' : 'Small'}</option>
            <option value="md">{isAr ? 'متوسط' : 'Medium'}</option>
            <option value="lg">{isAr ? 'كبير' : 'Large'}</option>
          </select>

          <select
            aria-label={isAr ? 'كلمات لكل سطر' : 'Words per line'}
            value={captionStyle.wordsPerLine}
            onChange={(e) =>
              onChangeCaptionStyle({ wordsPerLine: Number(e.target.value) as 2 | 3 | 5 })
            }
            className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-neutral-800 dark:text-neutral-100"
          >
            <option value={2}>{isAr ? 'كلمتان' : '2 words'}</option>
            <option value={3}>{isAr ? '3 كلمات' : '3 words'}</option>
            <option value={5}>{isAr ? '5 كلمات' : '5 words'}</option>
          </select>

          <label className="inline-flex items-center gap-1 text-neutral-700 dark:text-neutral-300 cursor-pointer">
            <input
              type="checkbox"
              checked={captionStyle.showActiveWordHighlight}
              onChange={(e) =>
                onChangeCaptionStyle({ showActiveWordHighlight: e.target.checked })
              }
              className="accent-[#E8590C]"
            />
            <span>{isAr ? 'تمييز الكلمة' : 'Word pop'}</span>
          </label>

          <div className="inline-flex items-center gap-1">
            {CAPTION_HIGHLIGHT_SWATCHES.map((sw) => (
              <button
                key={sw.hex}
                type="button"
                aria-label={sw.label}
                title={sw.label}
                onClick={() => onChangeCaptionStyle({ highlightColor: sw.hex })}
                style={{ backgroundColor: sw.hex }}
                className={`w-4 h-4 rounded-full cursor-pointer border ${
                  captionStyle.highlightColor === sw.hex
                    ? 'border-neutral-900 dark:border-white scale-110'
                    : 'border-black/20'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
