import type { CampaignReferenceMaterial, ReferenceMaterialKind } from '../types/clipflow';
import { validatePublicCampaignUrl } from './campaign';

const DOC_EXT_RE = /\.(?:pdf|docx?|pptx?|xlsx?|csv|txt|md|rtf|odt)(?:$|[?#])/i;
const VIDEO_EXT_RE = /\.(?:mp4|mov|webm|m4v|avi|mkv|ogv)(?:$|[?#])/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|svg)(?:$|[?#])/i;

const DOC_HOST_RE =
  /(?:^|\.)(?:docs\.google\.com|drive\.google\.com|notion\.so|notion\.site|dropbox\.com|airtable\.com|figma\.com|canva\.com|box\.com|onedrive\.live\.com|sharepoint\.com|scribd\.com|slideshare\.net)$/i;

const VIDEO_HOST_RE =
  /(?:^|\.)(?:youtube\.com|youtu\.be|vimeo\.com|loom\.com|frame\.io|wistia\.com|streamable\.com|tiktok\.com|dailymotion\.com)$/i;

const IMAGE_HOST_RE =
  /(?:^|\.)(?:imgur\.com|unsplash\.com|pexels\.com|giphy\.com|postimg\.cc|ibb\.co)$/i;

const NOISE_URL_RE =
  /(?:\/(?:login|signin|sign-in|signup|sign-up|register|logout|privacy|terms|cookies?|tos|legal|help|support|contact|about|careers|pricing|favicon|sprite|pixel|analytics|tracking|doubleclick|googletagmanager|facebook\.com\/tr)\b|fonts\.googleapis\.com|fonts\.gstatic\.com|gravatar\.com|w3\.org\/|schema\.org\/)/i;

const NOISE_IMG_RE =
  /(?:favicon|sprite|pixel|tracker|spacer|blank\.|1x1|badge|emoji|twemoji|avatar-default|placeholder|icon-\d+x\d+|apple-touch-icon)/i;

const DOC_TEXT_RE =
  /\b(?:doc|docs|document|pdf|brief|guide|guideline|guidelines|brand\s*kit|media\s*kit|press\s*kit|script|rules?|sheet|spreadsheet|deck|slides?|notion|drive\s*folder|google\s*doc|assets?\s*folder|dropbox|ملف|دليل|قواعد|مستند|وثيقة|سكريبت)\b/i;

const VIDEO_TEXT_RE =
  /\b(?:video|videos|footage|b-?roll|raw\s*clip|source\s*clip|clip\s*pack|mp4|mov|reel|episode|podcast\s*video|trailer|sample\s*video|recording|فيديو|مقطع|لقطات|حلقة)\b/i;

const IMAGE_TEXT_RE =
  /\b(?:image|images|photo|photos|logo|logos|thumbnail|banner|cover|overlay|watermark|poster|graphic|graphics|png|jpg|صورة|صور|شعار|غلاف|لوغو)\b/i;

const SOURCE_FOOTAGE_REQUIRED_EN_RE =
  /\b(?:source\s*footage|footage\s*required|required\s*footage|raw\s*footage|raw\s*clips?|source\s*videos?|source\s*clips?|clip\s*pack|provided\s*footage|official\s*footage|use\s*this\s*footage|must\s*use\b.*\b(?:footage|video|clips?)|assets?\s*folder|b-?roll\s*(?:pack|folder|required)?|media\s*folder)\b/i;

const SOURCE_FOOTAGE_REQUIRED_AR_RE =
  /(?:مقاطع\s*خام|لقطات\s*خام|فيديو\s*المصدر|المصدر\s*المطلوب|لقطات\s*مطلوبة|مقاطع\s*مطلوبة|مواد\s*مطلوبة)/;

const DOWNLOADABLE_EXT_RE =
  /\.(?:mp4|webm|m4v|mov|mkv|avi|png|jpe?g|webp|gif|avif|pdf|zip|docx?|pptx?|xlsx?|csv|txt)(?:$|[?#])/i;

/**
 * Returns true if a reference title/URL/context indicates required source footage or raw clips.
 */
export function isSourceFootageRequired(
  title = '',
  url = '',
  hintText = ''
): boolean {
  const combined = `${title} ${hintText} ${decodeURIComponentSafe(url)}`;
  return SOURCE_FOOTAGE_REQUIRED_EN_RE.test(combined) || SOURCE_FOOTAGE_REQUIRED_AR_RE.test(combined);
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Resolves a public reference link into a direct downloadable file URL when supported
 * (direct media/doc/zip links, Google Drive single files, and Dropbox share links).
 * Returns null for folders, login-gated pages, or streaming video pages (YouTube/Vimeo/Loom).
 */
export function resolveDirectDownloadUrl(rawUrl: string): string | null {
  const check = validatePublicCampaignUrl(rawUrl);
  if (!check.ok || !check.normalized) return null;

  let parsed: URL;
  try {
    parsed = new URL(check.normalized);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const pathAndSearch = `${parsed.pathname}${parsed.search}`;

  // Never treat SVG or streaming webpage platforms as direct binary downloads
  if (/\.svg(?:$|[?#])/i.test(pathAndSearch)) return null;
  if (VIDEO_HOST_RE.test(host)) return null;

  // Google Drive single file -> direct export download URL (folders cannot be zipped via URL)
  if (host === 'drive.google.com') {
    if (/\/folders\//i.test(parsed.pathname)) return null;
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
    if (fileMatch) {
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileMatch[1])}`;
    }
    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam) && /\/open|\/uc/i.test(parsed.pathname)) {
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(idParam)}`;
    }
    return null;
  }

  // Dropbox share links -> force dl=1 and drop raw=1 so Dropbox returns the file stream directly
  if (host === 'dropbox.com' || host === 'www.dropbox.com' || host === 'dl.dropbox.com') {
    if (/\/sh\//i.test(parsed.pathname) && !parsed.searchParams.get('preview')) {
      return null;
    }
    parsed.searchParams.delete('raw');
    parsed.searchParams.set('dl', '1');
    return parsed.toString();
  }

  // Dropbox direct content subdomains (e.g. dl.dropboxusercontent.com/scl/fi/...)
  if (host === 'dl.dropboxusercontent.com' || host.endsWith('.dropboxusercontent.com')) {
    return parsed.toString();
  }

  // Explicit direct media / document / archive extensions
  if (DOWNLOADABLE_EXT_RE.test(pathAndSearch)) {
    return parsed.toString();
  }

  return null;
}

/**
 * Returns true if the URL can be fetched as a direct downloadable file via the server endpoint.
 */
export function isDownloadableReferenceUrl(rawUrl: string): boolean {
  return resolveDirectDownloadUrl(rawUrl) !== null;
}

/**
 * Builds the safe server download URL for saving a reference asset to disk.
 */
export function buildReferenceDownloadUrl(rawUrl: string, title?: string): string {
  const params = new URLSearchParams({ url: rawUrl });
  if (title && title.trim()) {
    params.set('title', title.trim().slice(0, 80));
  }
  return `/api/download-reference-media?${params.toString()}`;
}

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/x-m4v': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'video/x-msvideo': '.avi',
  'video/mpeg': '.mpeg',
  'video/ogg': '.ogv',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'application/x-zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'text/plain': '.txt',
  'text/csv': '.csv',
};

/**
 * Produces a safe Content-Disposition download filename without path separators or control chars.
 */
export function sanitizeDownloadFilename(
  rawTitle: string,
  contentType = '',
  fallbackUrl = ''
): string {
  const cleanMime = contentType.split(';')[0].trim().toLowerCase();
  let ext = MIME_TO_EXT[cleanMime] ?? '';

  if (!ext && fallbackUrl) {
    try {
      const pathname = new URL(fallbackUrl).pathname;
      const extMatch = pathname.match(/\.(mp4|webm|m4v|mov|png|jpe?g|webp|gif|avif|pdf|zip|txt|csv)$/i);
      if (extMatch) {
        ext = `.${extMatch[1].toLowerCase().replace('jpeg', 'jpg')}`;
      }
    } catch {
      // ignore invalid URL
    }
  }
  if (!ext) ext = '.bin';

  const base = String(rawTitle || '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

  const safeBase = base || 'clipflow-reference';
  return `${safeBase}${ext}`;
}

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

function decodeBasicEntities(input: string): string {
  return input.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/gi, (match) => {
    return HTML_ENTITY_MAP[match.toLowerCase()] ?? match;
  });
}

function stripTags(html: string): string {
  return decodeBasicEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveCandidateUrl(raw: string, baseUrl?: string): string | null {
  const cleaned = decodeBasicEntities(raw.trim()).replace(/[),.;!?\]}>"']+$/, '');
  if (!cleaned) return null;
  if (/^(?:javascript|data|blob|file|mailto|tel|ftp):/i.test(cleaned)) return null;

  let resolved = cleaned;
  if (cleaned.startsWith('//')) {
    resolved = `https:${cleaned}`;
  } else if (!/^https?:\/\//i.test(cleaned)) {
    if (!baseUrl) return null;
    try {
      resolved = new URL(cleaned, baseUrl).toString();
    } catch {
      return null;
    }
  }

  const check = validatePublicCampaignUrl(resolved);
  if (!check.ok || !check.normalized) return null;
  return check.normalized;
}

function normalizeUrlForDedup(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    const trimmed = parsed.toString();
    return trimmed.endsWith('/') && parsed.pathname !== '/' ? trimmed.slice(0, -1) : trimmed;
  } catch {
    return url.trim();
  }
}

function deriveTitleFromUrl(url: string, kind: ReferenceMaterialKind): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const parts = parsed.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] ?? '';
    if (last && last.length >= 3 && !/^(?:edit|view|usp|sharing|open|watch|folders?)$/i.test(last)) {
      const pretty = decodeURIComponent(last)
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 64);
      if (pretty.length >= 3 && !/^[a-z0-9]{20,}$/i.test(pretty)) {
        return pretty;
      }
    }
    const kindLabel = kind === 'doc' ? 'Document' : kind === 'video' ? 'Video' : 'Image';
    return `${host} (${kindLabel})`;
  } catch {
    return kind === 'doc' ? 'Reference document' : kind === 'video' ? 'Reference video' : 'Reference image';
  }
}

function isBareHostTitle(title: string): boolean {
  const t = title.trim();
  return !t || /\((?:Document|Video|Image)\)$/i.test(t) || /^https?:\/\//i.test(t);
}

function extractHtmlAttribute(tagAttrs: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const m = tagAttrs.match(re);
  if (!m) return null;
  const val = m[1] ?? m[2] ?? m[3] ?? '';
  return decodeBasicEntities(val.trim()) || null;
}

/**
 * Classifies a public URL as a reference doc, video, or image — or null if unrelated.
 */
export function classifyReferenceMaterialUrl(
  rawUrl: string,
  hintText = '',
  tagHint: 'a' | 'img' | 'video' | 'meta' = 'a'
): ReferenceMaterialKind | null {
  const safe = resolveCandidateUrl(rawUrl);
  if (!safe) return null;

  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const pathAndSearch = `${parsed.pathname}${parsed.search}`.toLowerCase();
  if (NOISE_URL_RE.test(safe)) return null;

  // Explicit media extensions win immediately
  if (VIDEO_EXT_RE.test(pathAndSearch)) return 'video';
  if (IMAGE_EXT_RE.test(pathAndSearch)) {
    if (NOISE_IMG_RE.test(pathAndSearch) || NOISE_IMG_RE.test(hintText)) return null;
    return 'image';
  }
  if (DOC_EXT_RE.test(pathAndSearch)) return 'doc';

  // Tag hints
  if (tagHint === 'video') return 'video';
  if (tagHint === 'img') {
    if (NOISE_IMG_RE.test(safe) || NOISE_IMG_RE.test(hintText)) return null;
    return 'image';
  }

  // Known file-sharing / video / image hosts
  const isCloudFileHost =
    host === 'drive.google.com' ||
    host === 'dropbox.com' ||
    host === 'www.dropbox.com' ||
    host === 'dl.dropbox.com' ||
    host === 'dl.dropboxusercontent.com' ||
    host.endsWith('.dropboxusercontent.com');
  if (isCloudFileHost) {
    if (
      VIDEO_TEXT_RE.test(hintText) ||
      SOURCE_FOOTAGE_REQUIRED_EN_RE.test(hintText) ||
      SOURCE_FOOTAGE_REQUIRED_AR_RE.test(hintText)
    ) {
      return 'video';
    }
    if (IMAGE_TEXT_RE.test(hintText)) return 'image';
    return 'doc';
  }
  if (VIDEO_HOST_RE.test(host)) {
    // Skip bare homepages like https://youtube.com/
    if (parsed.pathname === '/' || parsed.pathname === '') return null;
    if (/youtube\.com$/i.test(host) && !/(?:\/watch|\/shorts\/|\/playlist|\/embed\/|\/live\/)/i.test(parsed.pathname)) {
      return null;
    }
    return 'video';
  }
  if (DOC_HOST_RE.test(host)) {
    if (parsed.pathname === '/' || parsed.pathname === '') return null;
    return 'doc';
  }
  if (IMAGE_HOST_RE.test(host)) {
    if (parsed.pathname === '/' || parsed.pathname === '') return null;
    return 'image';
  }

  // Fallback for regular anchor links whose visible text clearly describes a reference asset
  if (tagHint === 'a' && hintText.trim()) {
    if (VIDEO_TEXT_RE.test(hintText)) return 'video';
    if (IMAGE_TEXT_RE.test(hintText)) return 'image';
    if (DOC_TEXT_RE.test(hintText)) return 'doc';
  }

  return null;
}

/**
 * Normalizes, SSRF-filters, deduplicates, and caps a list of reference materials.
 */
export function sanitizeReferenceMaterials(
  items: unknown[],
  baseUrl?: string,
  maxPerKind = 8,
  maxTotal = 20
): CampaignReferenceMaterial[] {
  const byUrl = new Map<string, CampaignReferenceMaterial>();
  const baseNorm = baseUrl ? normalizeUrlForDedup(baseUrl) : '';

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const rawUrl = typeof obj.url === 'string' ? obj.url : '';
    const rawTitle = typeof obj.title === 'string' ? obj.title.replace(/\s+/g, ' ').trim().slice(0, 96) : '';
    const safeUrl = resolveCandidateUrl(rawUrl, baseUrl);
    if (!safeUrl) continue;

    const dedupKey = normalizeUrlForDedup(safeUrl);
    if (baseNorm && dedupKey === baseNorm) continue;
    if (NOISE_URL_RE.test(safeUrl)) continue;

    const rawKind = obj.kind;
    let kind: ReferenceMaterialKind | null =
      rawKind === 'doc' || rawKind === 'video' || rawKind === 'image' ? rawKind : null;
    if (!kind) {
      kind = classifyReferenceMaterialUrl(safeUrl, rawTitle, 'a');
    } else if (kind === 'doc') {
      const upgraded = classifyReferenceMaterialUrl(safeUrl, rawTitle, 'a');
      if (upgraded === 'video' || upgraded === 'image') {
        kind = upgraded;
      }
    }
    if (!kind) continue;

    if (kind === 'image' && (NOISE_IMG_RE.test(safeUrl) || NOISE_IMG_RE.test(rawTitle))) continue;

    const source =
      obj.source === 'page' || obj.source === 'rules' || obj.source === 'ai'
        ? obj.source
        : undefined;
    const title = rawTitle && rawTitle.length >= 2 ? rawTitle : deriveTitleFromUrl(safeUrl, kind);
    const flaggedSourceFootage =
      obj.isSourceFootage === true || isSourceFootageRequired(title, safeUrl);

    const existing = byUrl.get(dedupKey);
    if (!existing) {
      byUrl.set(dedupKey, {
        url: safeUrl,
        kind,
        title,
        ...(source ? { source } : {}),
        ...(flaggedSourceFootage ? { isSourceFootage: true } : {}),
      });
    } else {
      const nextKind: ReferenceMaterialKind =
        existing.kind === 'doc' && (kind === 'video' || kind === 'image')
          ? kind
          : existing.kind;
      const nextTitle = isBareHostTitle(existing.title) && !isBareHostTitle(title) ? title : existing.title;
      const nextFootage = Boolean(existing.isSourceFootage || flaggedSourceFootage);
      byUrl.set(dedupKey, {
        ...existing,
        kind: nextKind,
        title: nextTitle,
        ...(nextFootage ? { isSourceFootage: true } : {}),
      });
    }
  }

  const counts: Record<ReferenceMaterialKind, number> = { doc: 0, video: 0, image: 0 };
  const orderWeight: Record<ReferenceMaterialKind, number> = { doc: 0, video: 1, image: 2 };
  const result: CampaignReferenceMaterial[] = [];

  const sorted = Array.from(byUrl.values()).sort((a, b) => orderWeight[a.kind] - orderWeight[b.kind]);
  for (const item of sorted) {
    if (result.length >= maxTotal) break;
    if (counts[item.kind] >= maxPerKind) continue;
    counts[item.kind] += 1;
    result.push(item);
  }
  return result;
}

/**
 * Extracts reference docs, videos, and images from pasted campaign rules text.
 */
export function extractReferenceMaterialsFromText(
  text: string,
  baseUrl?: string
): CampaignReferenceMaterial[] {
  if (!text || !text.trim()) return [];

  const candidates: Array<{
    url: string;
    kind: ReferenceMaterialKind;
    title: string;
    source: 'rules';
    isSourceFootage?: boolean;
  }> = [];
  const lines = text.split(/\r?\n/);
  let pendingHeading = '';

  for (const line of lines) {
    const trimmedLine = line.trim();
    const matches = line.match(/https?:\/\/[^\s<>"'`]+/gi);
    if (!matches) {
      if (
        trimmedLine &&
        trimmedLine.length <= 80 &&
        (trimmedLine.endsWith(':') ||
          VIDEO_TEXT_RE.test(trimmedLine) ||
          IMAGE_TEXT_RE.test(trimmedLine) ||
          DOC_TEXT_RE.test(trimmedLine) ||
          SOURCE_FOOTAGE_REQUIRED_EN_RE.test(trimmedLine) ||
          SOURCE_FOOTAGE_REQUIRED_AR_RE.test(trimmedLine))
      ) {
        pendingHeading = trimmedLine.replace(/[:\-–|]+$/g, '').trim();
      } else if (!trimmedLine) {
        pendingHeading = '';
      }
      continue;
    }

    for (const rawMatch of matches) {
      const cleanedUrl = rawMatch.replace(/[),.;!?\]}>"']+$/, '');
      const labelPart = line
        .replace(rawMatch, '')
        .replace(/^[\s\-*•]+/, '')
        .replace(/[:\-–|]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 72);
      const contextHint = [labelPart, pendingHeading].filter(Boolean).join(' ');

      const kind = classifyReferenceMaterialUrl(cleanedUrl, contextHint, 'a');
      if (!kind) continue;

      const title =
        labelPart && labelPart.length >= 3
          ? labelPart
          : deriveTitleFromUrl(cleanedUrl, kind);
      const flagged = isSourceFootageRequired(title, cleanedUrl, `${line} ${pendingHeading}`);
      candidates.push({
        url: cleanedUrl,
        kind,
        title,
        source: 'rules',
        ...(flagged ? { isSourceFootage: true } : {}),
      });
    }
  }

  return sanitizeReferenceMaterials(candidates, baseUrl);
}

/**
 * Safely extracts reference docs, videos, and images from fetched campaign HTML
 * using attribute regex parsing (no DOM execution or unsafe HTML rendering).
 */
export function extractReferenceMaterialsFromHtml(
  html: string,
  baseUrl: string
): CampaignReferenceMaterial[] {
  if (!html || !baseUrl) return [];

  const slice = html.slice(0, 260_000);
  const candidates: Array<{
    url: string;
    kind: ReferenceMaterialKind;
    title: string;
    source: 'page';
    isSourceFootage?: boolean;
  }> = [];

  // 1. Open Graph & Twitter meta tags (og:video, og:image)
  const metaRe = /<meta\b([^>]+)>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(slice)) !== null) {
    const attrs = m[1];
    const prop = (extractHtmlAttribute(attrs, 'property') ?? extractHtmlAttribute(attrs, 'name') ?? '').toLowerCase();
    const content = extractHtmlAttribute(attrs, 'content');
    if (!content) continue;
    if (prop === 'og:video' || prop === 'og:video:url' || prop === 'og:video:secure_url') {
      candidates.push({ url: content, kind: 'video', title: 'Campaign preview video', source: 'page' });
    } else if (prop === 'og:image' || prop === 'twitter:image') {
      if (!NOISE_IMG_RE.test(content)) {
        candidates.push({ url: content, kind: 'image', title: 'Campaign cover image', source: 'page' });
      }
    }
  }

  // 2. Anchor tags (<a href="...">label</a>)
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  while ((m = anchorRe.exec(slice)) !== null) {
    const attrs = m[1];
    const href = extractHtmlAttribute(attrs, 'href');
    if (!href) continue;
    const ariaLabel = extractHtmlAttribute(attrs, 'aria-label') ?? extractHtmlAttribute(attrs, 'title') ?? '';
    const innerText = stripTags(m[2]).slice(0, 90);
    const label = innerText || ariaLabel;
    const nearbyStart = Math.max(0, m.index - 100);
    const nearbyText = stripTags(slice.slice(nearbyStart, m.index));
    const kind = classifyReferenceMaterialUrl(href, `${label} ${nearbyText}`, 'a');
    if (!kind) continue;
    const title = label && label.length >= 2 ? label : deriveTitleFromUrl(href, kind);
    const flagged = isSourceFootageRequired(title, href, nearbyText);
    candidates.push({
      url: href,
      kind,
      title,
      source: 'page',
      ...(flagged ? { isSourceFootage: true } : {}),
    });
  }

  // 3. Video & source tags
  const videoTagRe = /<(?:video|source)\b([^>]+)>/gi;
  while ((m = videoTagRe.exec(slice)) !== null) {
    const attrs = m[1];
    const src = extractHtmlAttribute(attrs, 'src');
    const typeAttr = (extractHtmlAttribute(attrs, 'type') ?? '').toLowerCase();
    if (!src) continue;
    if (typeAttr.startsWith('audio/')) continue;
    if (typeAttr.startsWith('image/')) continue;
    const title = extractHtmlAttribute(attrs, 'title') ?? deriveTitleFromUrl(src, 'video');
    candidates.push({ url: src, kind: 'video', title, source: 'page' });
  }

  // 4. Meaningful <img> tags (skip tiny icons, avatars, sprites, data URIs)
  const imgTagRe = /<img\b([^>]+)>/gi;
  while ((m = imgTagRe.exec(slice)) !== null) {
    const attrs = m[1];
    const src = extractHtmlAttribute(attrs, 'src') ?? extractHtmlAttribute(attrs, 'data-src');
    if (!src) continue;
    const width = Number(extractHtmlAttribute(attrs, 'width'));
    const height = Number(extractHtmlAttribute(attrs, 'height'));
    if ((Number.isFinite(width) && width > 0 && width <= 48) || (Number.isFinite(height) && height > 0 && height <= 48)) {
      continue;
    }
    const alt = (extractHtmlAttribute(attrs, 'alt') ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (NOISE_IMG_RE.test(src) || NOISE_IMG_RE.test(alt)) continue;
    const kind = classifyReferenceMaterialUrl(src, alt, 'img');
    if (kind !== 'image') continue;
    const title = alt && alt.length >= 2 ? alt : deriveTitleFromUrl(src, 'image');
    candidates.push({ url: src, kind: 'image', title, source: 'page' });
  }

  // 5. Plain/JSON-embedded Dropbox, Google Drive, or direct video links (common on SPA campaign pages)
  const unescaped = slice.replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
  const embeddedUrlRe =
    /https?:\/\/(?:(?:www\.|dl\.)?dropbox\.com\/[^\s"'<>\\)]+|(?:[a-z0-9-]+\.)?dropboxusercontent\.com\/[^\s"'<>\\)]+|drive\.google\.com\/(?:file\/d\/|open\?|uc\?)[^\s"'<>\\)]+|[^\s"'<>\\)]+\.(?:mp4|mov|webm|m4v)(?:\?[^\s"'<>\\)]*)?)/gi;
  while ((m = embeddedUrlRe.exec(unescaped)) !== null) {
    const rawUrl = m[0].replace(/[),.;!?\]}>"']+$/, '');
    const ctxStart = Math.max(0, m.index - 100);
    const ctxEnd = Math.min(unescaped.length, m.index + m[0].length + 60);
    const nearbyCtx = stripTags(unescaped.slice(ctxStart, ctxEnd));
    const kind = classifyReferenceMaterialUrl(rawUrl, nearbyCtx, 'a');
    if (!kind) continue;
    const title = deriveTitleFromUrl(rawUrl, kind);
    const flagged = isSourceFootageRequired(title, rawUrl, nearbyCtx);
    candidates.push({
      url: rawUrl,
      kind,
      title,
      source: 'page',
      ...(flagged ? { isSourceFootage: true } : {}),
    });
  }

  return sanitizeReferenceMaterials(candidates, baseUrl);
}

/**
 * Merges multiple reference material lists, deduplicating URLs and keeping the richest labels.
 */
export function mergeReferenceMaterials(
  ...lists: Array<CampaignReferenceMaterial[] | undefined>
): CampaignReferenceMaterial[] {
  const combined: CampaignReferenceMaterial[] = [];
  for (const list of lists) {
    if (Array.isArray(list)) {
      combined.push(...list);
    }
  }
  return sanitizeReferenceMaterials(combined);
}

const DIRECT_VIDEO_EXT_RE = /\.(?:mp4|webm|m4v|mov)(?:$|[?#])/i;
const DIRECT_RASTER_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)(?:$|[?#])/i;
const SVG_EXT_RE = /\.svg(?:$|[?#])/i;

/**
 * Returns true if the URL is a safe public image URL that can be safely proxied
 * and rendered onto an HTML5 canvas (excludes SVG and unsafe schemes/hosts).
 */
export function isDirectRenderableImageUrl(rawUrl: string): boolean {
  const check = validatePublicCampaignUrl(rawUrl);
  if (!check.ok || !check.normalized) return false;
  try {
    const parsed = new URL(check.normalized);
    const pathAndSearch = `${parsed.pathname}${parsed.search}`;
    if (SVG_EXT_RE.test(pathAndSearch)) return false;
    if (DIRECT_RASTER_IMAGE_EXT_RE.test(pathAndSearch)) return true;
    // Allow image-kind campaign assets without extension only when not obviously a webpage/doc/video
    if (DOC_EXT_RE.test(pathAndSearch) || VIDEO_EXT_RE.test(pathAndSearch)) return false;
    if (VIDEO_HOST_RE.test(parsed.hostname) || DOC_HOST_RE.test(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns true if the URL points to a direct browser-playable video file (.mp4/.webm/.m4v/.mov).
 */
export function isDirectRenderableVideoUrl(rawUrl: string): boolean {
  const resolved = resolveDirectDownloadUrl(rawUrl);
  const check = validatePublicCampaignUrl(rawUrl);
  if (!check.ok || !check.normalized) return false;
  try {
    const parsed = new URL(check.normalized);
    if (DIRECT_VIDEO_EXT_RE.test(`${parsed.pathname}${parsed.search}`)) return true;
    // Allow Drive/Dropbox single-file video links when explicitly typed as video
    if (
      resolved &&
      /drive\.google\.com\/uc\?export=download|dropbox\.com|dropboxusercontent\.com/i.test(resolved)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Resolves the effective display/media kind for a reference material item,
 * upgrading legacy saved Dropbox/Drive entries saved as 'doc' when their URL/title indicates video or image.
 */
export function resolveEffectiveReferenceKind(
  item: Pick<CampaignReferenceMaterial, 'url' | 'kind' | 'title' | 'isSourceFootage'>
): ReferenceMaterialKind {
  if (item.kind !== 'doc') return item.kind;
  const inferred = classifyReferenceMaterialUrl(
    item.url,
    `${item.title ?? ''} ${item.isSourceFootage ? 'source footage video' : ''}`,
    'a'
  );
  if (inferred === 'video' || inferred === 'image') return inferred;
  return item.kind;
}

export interface PartitionedReferenceMaterials {
  docs: CampaignReferenceMaterial[];
  videos: CampaignReferenceMaterial[];
  images: CampaignReferenceMaterial[];
  directVideos: CampaignReferenceMaterial[];
  directImages: CampaignReferenceMaterial[];
  requiredFootage: CampaignReferenceMaterial[];
  downloadable: CampaignReferenceMaterial[];
}

/**
 * Groups campaign reference materials by kind and identifies directly renderable/downloadable assets
 * plus any links marked as required source footage.
 */
export function partitionReferenceMaterials(
  items?: CampaignReferenceMaterial[]
): PartitionedReferenceMaterials {
  const docs: CampaignReferenceMaterial[] = [];
  const videos: CampaignReferenceMaterial[] = [];
  const images: CampaignReferenceMaterial[] = [];
  const directVideos: CampaignReferenceMaterial[] = [];
  const directImages: CampaignReferenceMaterial[] = [];
  const requiredFootage: CampaignReferenceMaterial[] = [];
  const downloadable: CampaignReferenceMaterial[] = [];

  if (!Array.isArray(items)) {
    return { docs, videos, images, directVideos, directImages, requiredFootage, downloadable };
  }

  for (const item of items) {
    if (!item || typeof item.url !== 'string') continue;
    if (!validatePublicCampaignUrl(item.url).ok) continue;

    const effectiveKind = resolveEffectiveReferenceKind(item);
    const normalizedItem: CampaignReferenceMaterial =
      effectiveKind === item.kind ? item : { ...item, kind: effectiveKind };

    if (normalizedItem.isSourceFootage || isSourceFootageRequired(normalizedItem.title, normalizedItem.url)) {
      requiredFootage.push(normalizedItem);
    }
    if (isDownloadableReferenceUrl(normalizedItem.url)) {
      downloadable.push(normalizedItem);
    }

    if (effectiveKind === 'doc') {
      docs.push(normalizedItem);
    } else if (effectiveKind === 'video') {
      videos.push(normalizedItem);
      if (isDirectRenderableVideoUrl(normalizedItem.url)) {
        directVideos.push(normalizedItem);
      }
    } else if (effectiveKind === 'image') {
      images.push(normalizedItem);
      if (isDirectRenderableImageUrl(normalizedItem.url)) {
        directImages.push(normalizedItem);
      }
    }
  }

  return { docs, videos, images, directVideos, directImages, requiredFootage, downloadable };
}

/**
 * Builds the same-origin proxy path so remote campaign images and videos
 * can be drawn onto HTML5 canvas without CORS taint errors.
 */
export function buildReferenceProxyUrl(rawUrl: string): string {
  return `/api/proxy-reference-media?url=${encodeURIComponent(rawUrl)}`;
}

