import type {
  AiPlatformId,
  ClipItem,
  McpConfig,
  SocialPlatformId,
  ThemePreference,
} from '../types/clipflow';

export interface SocialPlatformMeta {
  id: SocialPlatformId;
  label: string;
  labelAr: string;
  defaultUrl: string;
  loginUrl: string;
  studioUrl: string;
  handleBase: string;
  placeholder: string;
}

export interface AiPlatformMeta {
  id: AiPlatformId;
  label: string;
  labelAr: string;
  defaultUrl: string;
  loginUrl: string;
  placeholder: string;
  hintEn: string;
  hintAr: string;
}

export const SOCIAL_PLATFORMS: SocialPlatformMeta[] = [
  {
    id: 'facebook',
    label: 'Facebook',
    labelAr: 'فيسبوك',
    defaultUrl: 'https://www.facebook.com/',
    loginUrl: 'https://www.facebook.com/login/',
    studioUrl: 'https://business.facebook.com/latest/reels_composer',
    handleBase: 'https://www.facebook.com/',
    placeholder: '@yourpage or https://facebook.com/...',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    labelAr: 'إنستغرام',
    defaultUrl: 'https://www.instagram.com/',
    loginUrl: 'https://www.instagram.com/accounts/login/',
    studioUrl: 'https://www.instagram.com/',
    handleBase: 'https://www.instagram.com/',
    placeholder: '@yourhandle or https://instagram.com/...',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    labelAr: 'تيك توك',
    defaultUrl: 'https://www.tiktok.com/',
    loginUrl: 'https://www.tiktok.com/login',
    studioUrl: 'https://www.tiktok.com/tiktokstudio/upload',
    handleBase: 'https://www.tiktok.com/@',
    placeholder: '@yourhandle or https://tiktok.com/@...',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    labelAr: 'يوتيوب',
    defaultUrl: 'https://www.youtube.com/',
    loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fstudio.youtube.com%2F',
    studioUrl: 'https://studio.youtube.com/',
    handleBase: 'https://www.youtube.com/@',
    placeholder: '@yourchannel or https://youtube.com/@...',
  },
];

export const AI_PLATFORMS: AiPlatformMeta[] = [
  {
    id: 'aistudio',
    label: 'AI Studio',
    labelAr: 'AI Studio',
    defaultUrl: 'https://aistudio.google.com/',
    loginUrl: 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Faistudio.google.com%2F',
    placeholder: 'Optional AI Studio prompt or app URL',
    hintEn: 'Build, test prompts, and tune debate hooks',
    hintAr: 'تجربة الأوامر وتطوير أفكار النقاش',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    labelAr: 'ChatGPT',
    defaultUrl: 'https://chatgpt.com/',
    loginUrl: 'https://chatgpt.com/auth/login',
    placeholder: 'Optional ChatGPT project / GPT URL',
    hintEn: 'Draft balanced Q&A briefs and captions',
    hintAr: 'صياغة ملخصات وتعليقات متوازنة',
  },
  {
    id: 'claude',
    label: 'Claude',
    labelAr: 'Claude',
    defaultUrl: 'https://claude.ai/',
    loginUrl: 'https://claude.ai/login',
    placeholder: 'Optional Claude Project URL',
    hintEn: 'Deep transcript analysis and neutrality review',
    hintAr: 'تحليل النصوص ومراجعة الحياد',
  },
  {
    id: 'manus',
    label: 'Manus',
    labelAr: 'Manus',
    defaultUrl: 'https://manus.im/',
    loginUrl: 'https://manus.im/login',
    placeholder: 'Optional Manus workspace URL',
    hintEn: 'Automate research and campaign checks',
    hintAr: 'أتمتة البحث والتحقق من الحملات',
  },
];

export function normalizeSafeExternalUrl(
  raw: string,
  socialId?: SocialPlatformId
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (socialId && /^@?[a-zA-Z0-9._-]{2,64}$/.test(trimmed) && !trimmed.includes('://')) {
    const cleanHandle = trimmed.replace(/^@/, '');
    const meta = SOCIAL_PLATFORMS.find((p) => p.id === socialId);
    if (meta) return `${meta.handleBase}${cleanHandle}`;
  }

  const candidate =
    !/^https?:\/\//i.test(trimmed) && /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildFastLinkHref(
  raw: string,
  fallbackUrl: string,
  socialId?: SocialPlatformId
): string {
  return normalizeSafeExternalUrl(raw, socialId) ?? fallbackUrl;
}

export function buildAiWorkspacePrompt(params: {
  platformLabel: string;
  theme: ThemePreference;
  sourceTitle?: string;
  sourceUrl?: string;
  latestHook?: string;
}): string {
  const lines = [
    `ClipFlow Neutral Debate Reels Brief (for ${params.platformLabel})`,
    `Weekly focus theme: ${params.theme}`,
    params.sourceTitle ? `Permitted source: ${params.sourceTitle}` : null,
    params.sourceUrl ? `Source link: ${params.sourceUrl}` : null,
    params.latestHook ? `Latest hook: "${params.latestHook}"` : null,
    '',
    'Rules:',
    '- Strictly neutral: never declare a winner, never mock either side, no clickbait.',
    '- Hook must start with a question, <= 80 characters (English or Moroccan Darija/Arabic).',
    '- Reel structure: 0-2s hook | 2-15s Side A | 15-30s Side B | open ending (9:16, 25-40s).',
    '- End caption with: "Do you agree? Comment below".',
  ].filter((line): line is string => line !== null);

  return lines.join('\n');
}

export function buildMcpConfigSnippet(mcp: McpConfig): string {
  const safeEndpoint = mcp.serverUrl.trim() || 'https://your-mcp-server.example.com/mcp';
  const snippet = {
    mcpServers: {
      clipflow: {
        name: mcp.serverLabel.trim() || 'ClipFlow MCP Server',
        url: safeEndpoint,
        enabled: mcp.enabled,
        headers: {
          Authorization: mcp.authToken.trim()
            ? 'Bearer <configured-in-clipflow-settings>'
            : 'Bearer YOUR_MCP_TOKEN',
        },
        ...(mcp.notes.trim() ? { description: mcp.notes.trim() } : {}),
      },
    },
  };
  return JSON.stringify(snippet, null, 2);
}

export type QuickSharePlatformId = 'tiktok' | 'instagram' | 'youtube';

export const QUICK_SHARE_PLATFORMS: Array<{
  id: QuickSharePlatformId;
  label: string;
  labelAr: string;
  uploadUrl: string;
  hintEn: string;
  hintAr: string;
}> = [
  {
    id: 'tiktok',
    label: 'TikTok',
    labelAr: 'تيك توك',
    uploadUrl: 'https://www.tiktok.com/tiktokstudio/upload',
    hintEn: 'Copies caption & opens TikTok Studio',
    hintAr: 'ينسخ الوصف ويفتح TikTok Studio',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    labelAr: 'إنستغرام',
    uploadUrl: 'https://www.instagram.com/',
    hintEn: 'Copies caption & opens Instagram Reels',
    hintAr: 'ينسخ الوصف ويفتح إنستغرام',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    labelAr: 'يوتيوب',
    uploadUrl: 'https://studio.youtube.com/',
    hintEn: 'Copies title + #Shorts & opens YouTube Studio',
    hintAr: 'ينسخ العنوان و #Shorts ويفتح YouTube Studio',
  },
];

export interface QuickSharePayload {
  platform: QuickSharePlatformId;
  label: string;
  labelAr: string;
  url: string;
  copyText: string;
  shareTitle: string;
  shareText: string;
}

export function buildQuickSharePayload(
  clip: Pick<ClipItem, 'hook' | 'caption' | 'hashtags' | 'permalink'>,
  platform: QuickSharePlatformId,
  customProfileUrl = ''
): QuickSharePayload {
  const meta = QUICK_SHARE_PLATFORMS.find((p) => p.id === platform) ?? QUICK_SHARE_PLATFORMS[0];
  const baseTags = Array.from(
    new Set(
      (clip.hashtags ?? [])
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`))
    )
  );
  if (platform === 'youtube' && !baseTags.some((t) => t.toLowerCase() === '#shorts')) {
    baseTags.push('#Shorts');
  }
  const tagLine = baseTags.join(' ');
  const hook = clip.hook.trim();
  const caption = clip.caption.trim();

  const copyParts =
    platform === 'youtube'
      ? [hook.slice(0, 100), caption, tagLine].filter(Boolean)
      : [hook, caption, tagLine].filter(Boolean);
  const copyText = copyParts.join('\n\n').slice(0, 2200);

  const safeCustom = normalizeSafeExternalUrl(customProfileUrl, platform);
  const url =
    platform === 'instagram' && safeCustom
      ? safeCustom
      : meta.uploadUrl;

  const safePermalink = clip.permalink ? normalizeSafeExternalUrl(clip.permalink) : null;
  const shareText = safePermalink ? `${copyText}\n\n${safePermalink}` : copyText;

  return {
    platform,
    label: meta.label,
    labelAr: meta.labelAr,
    url,
    copyText,
    shareTitle: hook || 'ClipFlow Reel',
    shareText,
  };
}
