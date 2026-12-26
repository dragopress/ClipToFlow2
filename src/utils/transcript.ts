export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

function parseTimestamp(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 3) {
    return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2) {
    return Math.round(parts[0] * 60 + parts[1]);
  }
  return null;
}

function cleanCueText(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatCueTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const rem = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Parses SRT, WebVTT, timestamped TXT, or plain TXT transcripts into structured
 * segments with start/end seconds suitable for the AI Moment Finder.
 */
export function parseTranscript(raw: string): TranscriptSegment[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  // SRT / VTT cue blocks containing "-->"
  if (normalized.includes('-->')) {
    const blocks = normalized
      .replace(/^WEBVTT[^\n]*\n+/i, '')
      .split(/\n{2,}/);
    const segments: TranscriptSegment[] = [];

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;

      const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeLineIdx === -1) continue;

      const [rawStart, rawEndPart] = lines[timeLineIdx].split('-->');
      const rawEnd = rawEndPart?.trim().split(/\s+/)[0] ?? '';
      const startSec = parseTimestamp(rawStart ?? '');
      const endSec = parseTimestamp(rawEnd);
      const text = cleanCueText(lines.slice(timeLineIdx + 1).join(' '));

      if (startSec !== null && endSec !== null && text) {
        segments.push({
          startSec,
          endSec: Math.max(startSec + 1, endSec),
          text,
        });
      }
    }

    if (segments.length > 0) return segments;
  }

  // Line-by-line timestamped TXT: e.g. "[14:02] text" or "00:14:02 text"
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const timestamped: TranscriptSegment[] = [];
  const tsPattern = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–—:]?\s*(.+)$/;

  for (const line of lines) {
    const match = line.match(tsPattern);
    if (match) {
      const startSec = parseTimestamp(match[1]);
      const text = cleanCueText(match[2]);
      if (startSec !== null && text) {
        timestamped.push({ startSec, endSec: startSec + 6, text });
      }
    }
  }

  if (timestamped.length >= 2) {
    return timestamped.map((seg, idx) => {
      const next = timestamped[idx + 1];
      return {
        ...seg,
        endSec: next ? Math.max(seg.startSec + 1, Math.min(next.startSec, seg.startSec + 20)) : seg.startSec + 10,
      };
    });
  }

  // Plain text fallback: group ~18 words (~7 seconds speaking pace) per segment
  const words = cleanCueText(normalized).split(/\s+/).filter(Boolean);
  const chunkSize = 18;
  const plainSegments: TranscriptSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < words.length; i += chunkSize) {
    const slice = words.slice(i, i + chunkSize).join(' ');
    const dur = Math.max(3, Math.round((slice.split(/\s+/).length / 2.5)));
    plainSegments.push({
      startSec: cursor,
      endSec: cursor + dur,
      text: slice,
    });
    cursor += dur;
  }

  return plainSegments;
}

/**
 * Formats parsed segments into a compact timestamped transcript string
 * bounded by maxChars for sending to POST /api/find-moments.
 */
export function formatTranscriptForAi(segments: TranscriptSegment[], maxChars = 42000): string {
  const lines: string[] = [];
  let total = 0;

  for (const seg of segments) {
    const line = `[${formatCueTime(seg.startSec)}-${formatCueTime(seg.endSec)}] ${seg.text}`;
    if (total + line.length + 1 > maxChars) break;
    lines.push(line);
    total += line.length + 1;
  }

  return lines.join('\n');
}

export function getTranscriptDurationSec(segments: TranscriptSegment[]): number {
  if (segments.length === 0) return 0;
  return segments[segments.length - 1].endSec;
}
