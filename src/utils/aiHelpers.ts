export type SupportedDocExtension = '.pdf' | '.docx' | '.xlsx' | '.pptx';

export const DOC_MIME_MAP: Record<SupportedDocExtension, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const ALLOWED_DOC_MIMES = new Set<string>(Object.values(DOC_MIME_MAP));
export const MAX_DOC_BYTES = 14 * 1024 * 1024; // 14 MB safe inline limit (under ~20 MB JSON body cap)

export const ALLOWED_QUERY_MEDIA_MIMES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/mp4',
  'audio/webm',
]);
export const MAX_QUERY_MEDIA_BYTES = 8 * 1024 * 1024;

export interface DocValidationResult {
  ok: boolean;
  mimeType: string;
  extension: SupportedDocExtension | null;
  error?: string;
}

export function resolveDocMimeType(filename: string, rawMimeType?: string): string {
  const lower = filename.trim().toLowerCase();
  const ext = (Object.keys(DOC_MIME_MAP) as SupportedDocExtension[]).find((e) =>
    lower.endsWith(e)
  );
  if (ext) return DOC_MIME_MAP[ext];
  const cleanMime = (rawMimeType ?? '').trim().toLowerCase();
  if (ALLOWED_DOC_MIMES.has(cleanMime)) return cleanMime;
  return '';
}

export function validateDocUpload(
  filename: string,
  rawMimeType: string | undefined,
  sizeBytes: number
): DocValidationResult {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, mimeType: '', extension: null, error: 'File appears to be empty.' };
  }
  if (sizeBytes > MAX_DOC_BYTES) {
    return {
      ok: false,
      mimeType: '',
      extension: null,
      error: `File exceeds the 14 MB limit (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }
  const lower = filename.trim().toLowerCase();
  const ext =
    (Object.keys(DOC_MIME_MAP) as SupportedDocExtension[]).find((e) => lower.endsWith(e)) ?? null;
  const mimeType = resolveDocMimeType(filename, rawMimeType);
  if (!mimeType || !ALLOWED_DOC_MIMES.has(mimeType)) {
    return {
      ok: false,
      mimeType: '',
      extension: null,
      error: 'Unsupported file type. Upload a .pdf, .docx, .xlsx, or .pptx document.',
    };
  }
  return { ok: true, mimeType, extension: ext };
}

export function normalizeMediaMimeType(rawMime: string, filename = ''): string {
  const lower = rawMime.trim().toLowerCase();
  if (lower === 'audio/mp3') return 'audio/mpeg';
  if (lower === 'audio/wave' || lower === 'audio/x-wav') return 'audio/wav';
  if (lower === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_QUERY_MEDIA_MIMES.has(lower)) return lower;
  const f = filename.trim().toLowerCase();
  if (f.endsWith('.png')) return 'image/png';
  if (f.endsWith('.jpg') || f.endsWith('.jpeg')) return 'image/jpeg';
  if (f.endsWith('.webp')) return 'image/webp';
  if (f.endsWith('.mp3')) return 'audio/mpeg';
  if (f.endsWith('.wav')) return 'audio/wav';
  if (f.endsWith('.ogg')) return 'audio/ogg';
  if (f.endsWith('.m4a') || f.endsWith('.mp4')) return 'audio/mp4';
  if (f.endsWith('.webm')) return 'audio/webm';
  return '';
}

export function validateMediaQueryFile(
  filename: string,
  rawMimeType: string | undefined,
  sizeBytes: number
): { ok: boolean; mimeType: string; modality: 'image' | 'audio' | null; error?: string } {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, mimeType: '', modality: null, error: 'Selected media file is empty.' };
  }
  if (sizeBytes > MAX_QUERY_MEDIA_BYTES) {
    return {
      ok: false,
      mimeType: '',
      modality: null,
      error: `Media file exceeds the 8 MB matching limit (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }
  const mimeType = normalizeMediaMimeType(rawMimeType ?? '', filename);
  if (!mimeType || !ALLOWED_QUERY_MEDIA_MIMES.has(mimeType)) {
    return {
      ok: false,
      mimeType: '',
      modality: null,
      error: 'Unsupported media format. Upload PNG/JPG/WebP or MP3/WAV/OGG/M4A.',
    };
  }
  const modality = mimeType.startsWith('image/') ? 'image' : 'audio';
  return { ok: true, mimeType, modality };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0;
    const y = Number(b[i]) || 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0 || !Number.isFinite(denom)) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

export interface RankedMatch {
  id: string;
  score: number;
  percent: number;
}

export function rankCandidatesByEmbedding(
  queryEmbedding: number[],
  candidates: Array<{ id: string; embedding: number[] }>,
  topK = 25
): RankedMatch[] {
  const scored = candidates
    .map((item) => {
      const score = cosineSimilarity(queryEmbedding, item.embedding);
      const percent = Math.max(0, Math.min(100, Math.round(score * 100)));
      return { id: item.id, score: Math.round(score * 10000) / 10000, percent };
    })
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, topK));
}

export function sanitizeCitationUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface AiDecisionVerdict {
  repostPermittedProb: number | null;
  repostConfidence: number | null;
  workflow: string | null;
  workflowConfidence: number | null;
  workflowLabel: string;
  hookScore: number | null; // 0..4
  hookConfidence: number | null;
  neutralityRiskScore: number | null; // 0..4 (0 = very neutral, 4 = strongly biased)
  neutralityConfidence: number | null;
  summaryBadge: string;
  tone: 'emerald' | 'amber' | 'red';
}

const WORKFLOW_LABELS: Record<string, string> = {
  use_source_footage: 'Use source footage',
  find_moments: 'Find debate moments',
  build_slideshow: 'Build slideshow',
  needs_review: 'Manual review',
};

export function formatDecisionVerdict(raw: {
  repost_permitted?: { type: string; noul?: number; confidence?: number };
  recommended_workflow?: { type: string; choice?: string; confidence?: number };
  hook_strength?: { type: string; score?: number; confidence?: number };
  neutrality_risk?: { type: string; score?: number; confidence?: number };
}): AiDecisionVerdict {
  const repostPermittedProb =
    raw.repost_permitted?.type === 'noul' && typeof raw.repost_permitted.noul === 'number'
      ? Math.round(raw.repost_permitted.noul * 100) / 100
      : null;
  const repostConfidence =
    raw.repost_permitted?.type === 'noul' && typeof raw.repost_permitted.confidence === 'number'
      ? Math.round(raw.repost_permitted.confidence * 100) / 100
      : null;

  const workflow =
    raw.recommended_workflow?.type === 'choice' && typeof raw.recommended_workflow.choice === 'string'
      ? raw.recommended_workflow.choice
      : null;
  const workflowConfidence =
    raw.recommended_workflow?.type === 'choice' && typeof raw.recommended_workflow.confidence === 'number'
      ? Math.round(raw.recommended_workflow.confidence * 100) / 100
      : null;

  const hookScore =
    raw.hook_strength?.type === 'score' && typeof raw.hook_strength.score === 'number'
      ? Math.round(raw.hook_strength.score * 10) / 10
      : null;
  const hookConfidence =
    raw.hook_strength?.type === 'score' && typeof raw.hook_strength.confidence === 'number'
      ? Math.round(raw.hook_strength.confidence * 100) / 100
      : null;

  const neutralityRiskScore =
    raw.neutrality_risk?.type === 'score' && typeof raw.neutrality_risk.score === 'number'
      ? Math.round(raw.neutrality_risk.score * 10) / 10
      : null;
  const neutralityConfidence =
    raw.neutrality_risk?.type === 'score' && typeof raw.neutrality_risk.confidence === 'number'
      ? Math.round(raw.neutrality_risk.confidence * 100) / 100
      : null;

  let tone: 'emerald' | 'amber' | 'red' = 'amber';
  if (
    (repostPermittedProb !== null && repostPermittedProb < 0.4) ||
    (neutralityRiskScore !== null && neutralityRiskScore >= 2.8)
  ) {
    tone = 'red';
  } else if (
    (repostPermittedProb === null || repostPermittedProb >= 0.7) &&
    (neutralityRiskScore === null || neutralityRiskScore <= 1.6) &&
    (hookScore === null || hookScore >= 2.0)
  ) {
    tone = 'emerald';
  }

  const workflowLabel = workflow ? WORKFLOW_LABELS[workflow] ?? workflow : 'Evaluated';
  const summaryBadge =
    tone === 'red'
      ? 'Flagged'
      : tone === 'emerald'
        ? 'Strong'
        : 'Review';

  return {
    repostPermittedProb,
    repostConfidence,
    workflow,
    workflowConfidence,
    workflowLabel,
    hookScore,
    hookConfidence,
    neutralityRiskScore,
    neutralityConfidence,
    summaryBadge,
    tone,
  };
}

export interface SearchCitation {
  url: string;
  title: string;
}

export interface SearchGroundingResult {
  answer: string;
  sources: SearchCitation[];
}

export interface DocAnalysisResult {
  summary: string;
  keyPoints: string[];
  answer?: string;
  extractedCampaign: {
    title?: string;
    cpmUsd?: number;
    submissionWindowMin?: number;
    requiredHashtags: string[];
    bannedContentRules: string[];
    permissionSignal?: boolean;
    licenseNote?: string;
    referenceUrls: string[];
  };
}

export function stripDataUrlPrefix(raw: string): string {
  const idx = raw.indexOf(',');
  if (raw.startsWith('data:') && idx !== -1) {
    return raw.slice(idx + 1).trim();
  }
  return raw.trim();
}
