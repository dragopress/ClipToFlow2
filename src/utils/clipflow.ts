import { NEUTRAL_REPLACEMENTS, TOPIC_META } from '../data/defaults';
import type {
  ClipFlowSettings,
  ClipItem,
  HookValidation,
  NeutralityMatch,
  NeutralityResult,
  PayoutSummary,
  PipelineNode,
  SourceItem,
  TopicId,
  WinningTopicResult,
} from '../types/clipflow';

const ARABIC_BOUNDARY = '(?:^|[\\s.,!?؟،؛:"\'()\\[\\]{}\\-–—/\\\\|])';
const ARABIC_END_BOUNDARY = '(?:$|[\\s.,!?؟،؛:"\'()\\[\\]{}\\-–—/\\\\|])';

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiWord(term: string): boolean {
  return /^[\x20-\x7E]+$/.test(term);
}

export function isSafeHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

/**
 * Checks if a banned term appears in text (case-insensitive for English,
 * boundary-aware for both English and Arabic so substrings like "owned" inside
 * "renowned" do not cause false positives).
 */
export function containsBannedTerm(text: string, term: string): boolean {
  const cleaned = term.trim();
  if (!cleaned || !text) return false;

  const escaped = escapeRegExp(cleaned);
  if (isAsciiWord(cleaned)) {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i');
    return pattern.test(text);
  }

  const pattern = new RegExp(`${ARABIC_BOUNDARY}${escaped}${ARABIC_END_BOUNDARY}`, 'i');
  return pattern.test(text);
}

export function checkNeutrality(
  hook: string,
  caption: string,
  bannedWords: string[],
  customReplacements?: Record<string, string>
): NeutralityResult {
  const dict = customReplacements ?? NEUTRAL_REPLACEMENTS;
  const matches: NeutralityMatch[] = [];
  const seenWords = new Set<string>();

  for (const rawWord of bannedWords) {
    const word = rawWord.trim();
    if (!word) continue;
    const key = word.toLowerCase();
    const suggestion = dict[word] ?? dict[key];

    if (containsBannedTerm(hook, word)) {
      matches.push({ word, suggestion, source: 'hook' });
      seenWords.add(word);
    }
    if (containsBannedTerm(caption, word)) {
      matches.push({ word, suggestion, source: 'caption' });
      seenWords.add(word);
    }
  }

  const matchedWords = Array.from(seenWords);
  if (matchedWords.length === 0) {
    return {
      ok: true,
      matches: [],
      matchedWords: [],
      logMessage: 'Neutrality check passed. No provocative words detected.',
    };
  }

  return {
    ok: false,
    matches,
    matchedWords,
    logMessage: `Blocked, provocative words: ${matchedWords.join(', ')}`,
  };
}

export function applyNeutralReplacements(
  text: string,
  matches: NeutralityMatch[]
): string {
  let updated = text;
  const unique = new Map<string, string>();
  for (const m of matches) {
    if (m.suggestion) {
      unique.set(m.word, m.suggestion);
    }
  }
  for (const [word, replacement] of unique.entries()) {
    const escaped = escapeRegExp(word);
    const flags = isAsciiWord(word) ? 'gi' : 'g';
    if (isAsciiWord(word)) {
      updated = updated.replace(
        new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, flags),
        replacement
      );
    } else {
      updated = updated.replace(new RegExp(escaped, flags), replacement);
    }
  }
  return updated;
}

const QUESTION_OPENERS = [
  'can ',
  'could ',
  'does ',
  'do ',
  'did ',
  'is ',
  'are ',
  'was ',
  'were ',
  'will ',
  'would ',
  'should ',
  'what ',
  'why ',
  'how ',
  'where ',
  'when ',
  'who ',
  'which ',
  'واش ',
  'علاش ',
  'كيفاش ',
  'منين ',
  'شنو ',
  'هل ',
  'لماذا ',
  'كيف ',
  'أين ',
  'متى ',
  'ما ',
];

export function validateHook(
  hook: string,
  bannedWords: string[],
  maxLength = 80,
  customReplacements?: Record<string, string>
): HookValidation {
  const trimmed = hook.trim();
  const length = trimmed.length;
  const lengthOk = length > 0 && length <= maxLength;

  const lower = trimmed.toLowerCase();
  const hasQuestionMark = trimmed.includes('?') || trimmed.includes('؟');
  const startsWithOpener = QUESTION_OPENERS.some((prefix) => lower.startsWith(prefix));
  const startsWithQuestion = hasQuestionMark || startsWithOpener;

  const neutrality = checkNeutrality(trimmed, '', bannedWords, customReplacements);
  const issues: string[] = [];

  if (length === 0) {
    issues.push('Hook cannot be empty.');
  } else if (length > maxLength) {
    issues.push(`Hook exceeds ${maxLength} characters (${length}/${maxLength}).`);
  }
  if (length > 0 && !startsWithQuestion) {
    issues.push('Hook must be question-first (include ? or ؟ or open with a question word).');
  }
  if (!neutrality.ok) {
    issues.push(neutrality.logMessage);
  }

  return {
    length,
    maxLength,
    lengthOk,
    startsWithQuestion,
    neutralityOk: neutrality.ok,
    valid: lengthOk && startsWithQuestion && neutrality.ok,
    issues,
  };
}

/**
 * Splits transcript text into clean vertical Reel caption lines of N words (default 3).
 */
export function chunkCaptions(text: string, wordsPerLine = 3): string[][] {
  const words = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return [];
  const size = Math.max(1, wordsPerLine);
  const lines: string[][] = [];
  for (let i = 0; i < words.length; i += size) {
    lines.push(words.slice(i, i + size));
  }
  return lines;
}

/**
 * Strictly selects the first permitted source with status "new".
 */
export function pickNextPermittedSource(sources: SourceItem[]): SourceItem | null {
  return sources.find((s) => s.permission === true && s.status === 'new') ?? null;
}

export function extractTopicFromClip(clip: ClipItem): TopicId {
  if (clip.topic && clip.topic !== 'other') {
    return clip.topic;
  }
  const tagSource = `${clip.caption} ${clip.hashtags.join(' ')}`;
  const match = tagSource.match(/#topic_(cosmos|evolution|morality|miracles)/i);
  if (match) {
    return match[1].toLowerCase() as TopicId;
  }
  return 'other';
}

export function computeWinningTopic(clips: ClipItem[]): WinningTopicResult {
  const totals: Record<Exclude<TopicId, 'other'>, number> = {
    cosmos: 0,
    evolution: 0,
    morality: 0,
    miracles: 0,
  };

  for (const clip of clips) {
    if (clip.status === 'rejected') continue;
    const topic = extractTopicFromClip(clip);
    if (topic === 'other') continue;
    totals[topic] += Math.max(0, Number(clip.comments) || 0);
  }

  const ranked = (Object.entries(totals) as Array<[Exclude<TopicId, 'other'>, number]>).sort(
    (a, b) => b[1] - a[1]
  );

  const [winner, winnerComments] = ranked[0];
  if (winnerComments <= 0) {
    return {
      theme: 'any',
      label: 'No comment data yet',
      comments: 0,
      totals,
      updated: new Date().toISOString(),
    };
  }

  return {
    theme: winner,
    label: TOPIC_META[winner].label,
    comments: winnerComments,
    totals,
    updated: new Date().toISOString(),
  };
}

export function formatSecondsAsTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatTimeRange(startSec: number, endSec: number): string {
  return `${formatSecondsAsTimestamp(startSec)}-${formatSecondsAsTimestamp(endSec)}`;
}

function formatSrtTime(totalSeconds: number): string {
  const msTotal = Math.max(0, Math.round(totalSeconds * 1000));
  const hrs = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatAssTime(totalSeconds: number): string {
  const csTotal = Math.max(0, Math.round(totalSeconds * 100));
  const hrs = Math.floor(csTotal / 360000);
  const mins = Math.floor((csTotal % 360000) / 6000);
  const secs = Math.floor((csTotal % 6000) / 100);
  const cs = csTotal % 100;
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Generates an SRT subtitle file grouped into 3 words per line across durationSec.
 */
export function generateSrt(transcript: string, durationSec: number, wordsPerLine = 3): string {
  const lines = chunkCaptions(transcript, wordsPerLine);
  if (lines.length === 0) return '';
  const safeDur = Math.max(1, durationSec);
  const slice = safeDur / lines.length;

  return lines
    .map((words, idx) => {
      const start = idx * slice;
      const end = Math.min(safeDur, (idx + 1) * slice);
      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${words.join(' ')}`;
    })
    .join('\n\n') + '\n';
}

/**
 * Generates a vertical 1080x1920 ASS subtitle file with a 2.5s top hook
 * and large white captions with active-word yellow highlight for make_clip.sh / FFmpeg.
 */
export function generateAss(
  hook: string,
  transcript: string,
  durationSec: number,
  wordsPerLine = 3
): string {
  const safeDur = Math.max(3, durationSec);
  const lines = chunkCaptions(transcript, wordsPerLine);
  const hookEnd = Math.min(2.5, safeDur);

  const header = `[Script Info]
Title: ClipFlow Vertical Reel
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Hook,DejaVu Sans,62,&H00FFFFFF,&H00FFFFFF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,3,6,0,8,80,80,180,1
Style: Caption,DejaVu Sans,76,&H00FFFFFF,&H0015CCFA,&H00000000,&HAA000000,-1,0,0,0,100,100,0,0,1,6,2,2,80,80,320,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const cleanHook = hook.replace(/\r?\n/g, ' ').trim();
  const events: string[] = [
    `Dialogue: 1,${formatAssTime(0)},${formatAssTime(hookEnd)},Hook,,0,0,0,,${cleanHook}`,
  ];

  if (lines.length > 0) {
    const slice = safeDur / lines.length;
    lines.forEach((words, lineIdx) => {
      const lineStart = lineIdx * slice;
      const wordSlice = slice / Math.max(1, words.length);
      words.forEach((_, activeIdx) => {
        const wStart = lineStart + activeIdx * wordSlice;
        const wEnd = Math.min(safeDur, wStart + wordSlice);
        const styledLine = words
          .map((w, i) =>
            i === activeIdx ? `{\\c&H0015CCFA&}${w}{\\c&H00FFFFFF&}` : w
          )
          .join(' ');
        events.push(
          `Dialogue: 0,${formatAssTime(wStart)},${formatAssTime(wEnd)},Caption,,0,0,0,,${styledLine}`
        );
      });
    });
  }

  return header + events.join('\n') + '\n';
}

/**
 * Generates job.json compatible with /data/scripts/make_clip.sh.
 */
export function generateMakeClipJobJson(params: {
  id: string;
  startSec: number;
  endSec: number;
  hook: string;
  topic: TopicId;
  caption: string;
  scheduleSlot: string;
}) {
  return {
    id: params.id.replace(/[^a-zA-Z0-9_-]/g, ''),
    start: Math.max(0, Math.round(params.startSec)),
    end: Math.max(1, Math.round(params.endSec)),
    duration: Math.max(1, Math.round(params.endSec - params.startSec)),
    hook: params.hook.trim(),
    topic: params.topic,
    caption: params.caption.trim(),
    resolution: '1080x1920',
    aspect: '9:16',
    schedule_slot: params.scheduleSlot,
  };
}

/**
 * Exports an n8n-compatible workflow JSON matching the visual pipeline nodes and order.
 */
export function exportN8nWorkflow(nodes: PipelineNode[], settings: ClipFlowSettings) {
  const ordered = [...nodes].sort((a, b) => a.order - b.order);

  const n8nTypeFor = (kind: PipelineNode['kind']): string => {
    switch (kind) {
      case 'schedule':
        return 'n8n-nodes-base.scheduleTrigger';
      case 'sources':
      case 'topic_finder':
      case 'moment':
      case 'hook':
      case 'neutrality':
      case 'doubledown':
        return 'n8n-nodes-base.code';
      case 'transcribe':
      case 'cut':
      case 'captions':
        return 'n8n-nodes-base.executeCommand';
      case 'publish':
      case 'comments':
        return 'n8n-nodes-base.httpRequest';
      default:
        return 'n8n-nodes-base.noOp';
    }
  };

  const exportedNodes = ordered.map((node) => ({
    id: node.id,
    name: `${node.order}. ${node.title}`,
    type: n8nTypeFor(node.kind),
    typeVersion: 1,
    position: [Math.round(node.x), Math.round(node.y)],
    parameters: {
      description: node.description,
      arabicLabel: node.titleAr,
      ...node.config,
      ...(node.kind === 'topic_finder'
        ? {
            autoTopicLock: settings.autoTopicLock,
            activeTheme: settings.theme,
            topicWindowDays: settings.topicWindowDays,
          }
        : {}),
      ...(node.kind === 'neutrality'
        ? {
            bannedWordsCount: settings.bannedWords.length,
            bannedWords: settings.bannedWords,
            neutralReplacements: settings.neutralReplacements,
          }
        : {}),
      ...(node.kind === 'publish'
        ? { instagramUserId: settings.instagramUserId, publishTimes: settings.publishTimes }
        : {}),
      ...(node.kind === 'doubledown'
        ? { activeTheme: settings.theme }
        : {}),
    },
  }));

  const connections: Record<string, { main: Array<Array<{ node: string; type: string; index: number }>> }> = {};
  for (let i = 0; i < exportedNodes.length - 1; i++) {
    const currentName = exportedNodes[i].name;
    const nextName = exportedNodes[i + 1].name;
    connections[currentName] = {
      main: [[{ node: nextName, type: 'main', index: 0 }]],
    };
  }

  return {
    name: 'ClipFlow — Permitted Debate Reels Pipeline',
    active: false,
    nodes: exportedNodes,
    connections,
    settings: {
      executionOrder: 'v1',
      timezone: 'Africa/Casablanca',
      preferredTheme: settings.theme,
      publishTimes: settings.publishTimes,
    },
    meta: {
      exportedFrom: 'ClipFlow',
      exportedAt: new Date().toISOString(),
    },
  };
}

/**
 * Exports a Windmill OpenFlow JSON matching f/clipflow/produce with
 * concurrency limit 1, manual human_approval suspend step, and banned word guardrails.
 */
export function exportWindmillFlow(nodes: PipelineNode[], settings: ClipFlowSettings) {
  const ordered = [...nodes].sort((a, b) => a.order - b.order);

  const scriptForKind = (node: PipelineNode): { language: string; content: string } => {
    if (node.kind === 'cut') {
      return {
        language: 'bash',
        content: '#!/usr/bin/env bash\nset -euo pipefail\n/data/scripts/make_clip.sh "$1"\n',
      };
    }
    if (node.kind === 'sources') {
      return {
        language: 'python3',
        content: `import json\n\ndef main():\n    with open('/data/queue.json', encoding='utf-8') as f:\n        q = json.load(f)\n    src = next((x for x in q if x.get('permission') is True and x.get('status') == 'new'), None)\n    return {'skip': src is None, 'source': src}\n`,
      };
    }
    if (node.kind === 'topic_finder') {
      return {
        language: 'python3',
        content: `def main(transcript: str = '', campaign_hashtags=None, active_theme: str = ${JSON.stringify(settings.theme)}):\n    text = f"{transcript} {' '.join(campaign_hashtags or [])}".lower()\n    mapping = {'cosmos': ['universe', 'cosmos', 'physics', 'كون'], 'evolution': ['evolution', 'dna', 'biology', 'تطور'], 'morality': ['moral', 'ethics', 'values', 'أخلاق'], 'miracles': ['miracle', 'history', 'prophecy', 'معجزة']}\n    scores = {k: sum(1 for kw in kws if kw in text) for k, kws in mapping.items()}\n    best = max(scores, key=scores.get)\n    topic = best if scores[best] > 0 else active_theme\n    return {'topic': topic, 'scores': scores, 'campaign_tags': list(campaign_hashtags or [])[:4]}\n`,
      };
    }
    if (node.kind === 'neutrality') {
      return {
        language: 'python3',
        content: `BANNED = ${JSON.stringify(settings.bannedWords)}\nREPLACEMENTS = ${JSON.stringify(settings.neutralReplacements)}\n\ndef main(hook: str, caption: str):\n    low = f"{hook} {caption}".lower()\n    hits = [w for w in BANNED if w.lower() in low]\n    if hits:\n        return {'ok': False, 'message': f"Blocked, provocative words: {', '.join(hits)}"}\n    return {'ok': True, 'message': 'Neutrality check passed.'}\n`,
      };
    }
    return {
      language: 'python3',
      content: `def main(**kwargs):\n    # ${node.title} (${node.titleAr})\n    return {'step': ${JSON.stringify(node.title)}, 'config': ${JSON.stringify(node.config)}, 'inputs': kwargs}\n`,
    };
  };

  const modules = ordered.map((node) => {
    const raw = scriptForKind(node);
    const mod: Record<string, unknown> = {
      id: node.id.replace(/[^a-zA-Z0-9_]/g, '_'),
      summary: `${node.order}. ${node.title}`,
      value: {
        type: 'rawscript',
        language: raw.language,
        content: raw.content,
        input_transforms: {},
      },
    };
    if (node.kind === 'publish') {
      mod.suspend = {
        required_events: 1,
        timeout: 86400,
      };
    }
    return mod;
  });

  return {
    path: 'f/clipflow/produce',
    summary: 'ClipFlow — Windmill Produce Flow',
    description: 'Manual Content Rewards workflow with permission gate, neutrality guardrail, make_clip.sh render, and human approval suspend step.',
    value: {
      modules,
      concurrency_time_window_s: 3600,
      concurrent_limit: 1,
    },
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        theme: { type: 'string', default: settings.theme },
        publish_times: { type: 'array', default: settings.publishTimes },
      },
    },
    meta: {
      exportedFrom: 'ClipFlow',
      target: 'windmill',
      exportedAt: new Date().toISOString(),
    },
  };
}

/**
 * Estimates campaign payout in USD from views and CPM ($ per 1,000 views).
 */
export function estimateClipPayoutUsd(views: number, cpmUsd?: number): number {
  if (!cpmUsd || !Number.isFinite(cpmUsd) || cpmUsd <= 0) return 0;
  const safeViews = Math.max(0, Number(views) || 0);
  return Math.round(((safeViews / 1000) * cpmUsd) * 100) / 100;
}

/**
 * Formats remaining time for the 30-minute Content Rewards live-link submission window.
 */
export function getSubmissionCountdown(
  deadlineIso: string | undefined,
  nowMs = Date.now()
): { active: boolean; expired: boolean; label: string; secondsLeft: number } {
  if (!deadlineIso) {
    return { active: false, expired: false, label: '', secondsLeft: 0 };
  }
  const targetMs = Date.parse(deadlineIso);
  if (Number.isNaN(targetMs)) {
    return { active: false, expired: false, label: '', secondsLeft: 0 };
  }
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return { active: true, expired: true, label: '00:00', secondsLeft: 0 };
  }
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    active: true,
    expired: false,
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    secondsLeft: diffSec,
  };
}

/**
 * Aggregates campaign submission counts and estimated/paid USD across clips.
 */
export function computePayoutSummary(clips: ClipItem[]): PayoutSummary {
  let submittedCount = 0;
  let pendingDeadlineCount = 0;
  let estimatedUsd = 0;
  let paidUsd = 0;

  for (const clip of clips) {
    if (clip.status !== 'published') continue;
    const status = clip.submissionStatus ?? 'not_submitted';
    const est = clip.payoutAmountUsd ?? estimateClipPayoutUsd(clip.views, clip.cpmUsd);

    if (status === 'submitted' || status === 'approved' || status === 'paid') {
      submittedCount += 1;
    } else if (clip.submissionDeadlineAt) {
      pendingDeadlineCount += 1;
    }

    if (status === 'paid') {
      paidUsd += est;
    } else if (status !== 'rejected') {
      estimatedUsd += est;
    }
  }

  return {
    submittedCount,
    pendingDeadlineCount,
    estimatedUsd: Math.round(estimatedUsd * 100) / 100,
    paidUsd: Math.round(paidUsd * 100) / 100,
  };
}

/**
 * Computes clean serpentine coordinates for pipeline nodes so all nodes sit evenly without overlap.
 */
export function computeAutoLayoutNodes(
  nodes: PipelineNode[],
  columns = 4,
  startX = 24,
  startY = 32,
  gapX = 40,
  gapY = 56,
  nodeWidth = 264,
  nodeHeight = 104
): PipelineNode[] {
  const safeCols = Math.max(1, Math.min(6, Math.round(columns)));
  const ordered = [...nodes].sort((a, b) => a.order - b.order);
  const posById = new Map<string, { x: number; y: number }>();

  ordered.forEach((node, idx) => {
    const row = Math.floor(idx / safeCols);
    const colInRow = idx % safeCols;
    const col = row % 2 === 0 ? colInRow : safeCols - 1 - colInRow;
    posById.set(node.id, {
      x: startX + col * (nodeWidth + gapX),
      y: startY + row * (nodeHeight + gapY),
    });
  });

  return nodes.map((n) => {
    const pos = posById.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });
}

/**
 * Migrates a saved 11-node (or older) pipeline to include the Auto topic finder node
 * right after Transcribe without discarding user-edited configs on existing nodes.
 */
export function migrateNodesWithTopicFinder(nodes: PipelineNode[]): PipelineNode[] {
  if (nodes.some((n) => n.kind === 'topic_finder')) return nodes;
  const ordered = [...nodes].sort((a, b) => a.order - b.order);
  const transcribeIdx = ordered.findIndex((n) => n.kind === 'transcribe');
  const insertAt = transcribeIdx >= 0 ? transcribeIdx + 1 : Math.min(3, ordered.length);

  const topicFinderNode: PipelineNode = {
    id: 'node-topic-finder',
    order: insertAt + 1,
    kind: 'topic_finder',
    title: 'Auto topic finder',
    titleAr: 'مكتشف المواضيع',
    subtitle: 'Detect & add campaign topics',
    description:
      'Automatically detects core debate themes and new campaign-specific topics from the source transcript, campaign rules, and comment winners.',
    config: {
      auto_add_campaign_topics: true,
      prefer_winning_theme: true,
      window_days: 3,
      max_new_topics: 3,
    },
    x: 936,
    y: 36,
    status: 'idle',
  };

  const merged = [...ordered.slice(0, insertAt), topicFinderNode, ...ordered.slice(insertAt)].map(
    (node, idx) => ({ ...node, order: idx + 1 })
  );

  return computeAutoLayoutNodes(merged, 4);
}

/**
 * Builds a clean, neutral debate brief from a campaign/source so VideoGeneratorModal
 * can immediately generate a 9:16 video for campaigns that do not yet have a clip.
 */
export function buildCampaignVideoBrief(source: SourceItem, isAr = false): string {
  const summary = source.campaignRules?.rulesSummary?.trim();
  const tags = source.campaignRules?.requiredHashtags?.slice(0, 3).join(' ') ?? '';
  if (summary) {
    const clipped = summary.slice(0, 260);
    return isAr
      ? `حملة "${source.title}": ${clipped}${tags ? ` (${tags})` : ''}`
      : `${source.title}: ${clipped}${tags ? ` (${tags})` : ''}`;
  }
  return isAr
    ? `مقطع نقاش متوازن من "${source.title}". اعرض السؤال الرئيسي، ثم وجهتي نظر باحترام وهدوء، واختم بسؤال مفتوح للجمهور.`
    : `Balanced debate Reel from "${source.title}". Present the core question, share two respectful perspectives clearly, and end with an open question for viewers.`;
}

