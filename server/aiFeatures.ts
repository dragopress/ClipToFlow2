import express, { type Express } from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  ALLOWED_DOC_MIMES,
  ALLOWED_QUERY_MEDIA_MIMES,
  formatDecisionVerdict,
  MAX_DOC_BYTES,
  MAX_QUERY_MEDIA_BYTES,
  normalizeMediaMimeType,
  rankCandidatesByEmbedding,
  resolveDocMimeType,
  sanitizeCitationUrl,
  stripDataUrlPrefix,
  type DocAnalysisResult,
  type SearchCitation,
} from '../src/utils/aiHelpers.ts';

function getStandardAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getDecisionsAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function mapAiHttpStatus(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) return 429;
  if (msg.includes('401') || msg.includes('API_KEY_INVALID')) return 401;
  if (msg.includes('403')) return 403;
  if (msg.includes('400') || msg.includes('INVALID_ARGUMENT')) return 400;
  if (msg.includes('404')) return 404;
  if (msg.includes('503') || msg.includes('UNAVAILABLE')) return 503;
  return 500;
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```json\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1] : (raw.match(/\{[\s\S]*\}/)?.[0] ?? raw);
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function registerAiFeatureRoutes(app: Express): void {
  const largeJson = express.json({ limit: '22mb' });

  /**
   * 1. Sort, score & decide (gemini-decision-2 via Decisions API on v1beta)
   */
  app.post('/api/ai/decide', largeJson, async (req, res) => {
    const decisionsAi = getDecisionsAiClient();
    if (!decisionsAi) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      kind?: 'source' | 'clip' | 'campaign';
      title?: string;
      hook?: string;
      caption?: string;
      license?: string;
      rulesSummary?: string;
      url?: string;
      hasVideo?: boolean;
      hasImages?: boolean;
      permissionFlag?: boolean;
    };

    const payloadObj = {
      kind: body.kind ?? 'source',
      title: String(body.title ?? '').slice(0, 400),
      hook: String(body.hook ?? '').slice(0, 500),
      caption: String(body.caption ?? '').slice(0, 1200),
      license: String(body.license ?? '').slice(0, 400),
      rules_summary: String(body.rulesSummary ?? '').slice(0, 2000),
      url: String(body.url ?? '').slice(0, 500),
      has_video_media: Boolean(body.hasVideo),
      has_image_media: Boolean(body.hasImages),
      marked_permitted: Boolean(body.permissionFlag),
    };

    if (
      !payloadObj.title &&
      !payloadObj.hook &&
      !payloadObj.caption &&
      !payloadObj.rules_summary
    ) {
      res.status(400).json({ error: 'Provide a title, hook, caption, or rules text to score.' });
      return;
    }

    try {
      const result = await decisionsAi.decisions.create({
        model: 'gemini-decision-2',
        input: [{ type: 'text', text: JSON.stringify(payloadObj) }],
        questions: {
          repost_permitted: {
            type: 'noul',
            instructions:
              'Based on `license`, `rules_summary`, and `marked_permitted`, does this source explicitly allow clipping or reposting?',
            criteria: {
              true_description:
                'Clear repost/clipping permission, Content Rewards/Whop campaign, CC-BY license, or explicit creator permission.',
              false_description:
                'Missing license, copyright-only restriction, unclear ownership, or explicit ban on reposting.',
            },
          },
          recommended_workflow: {
            type: 'choice',
            instructions:
              'Which ClipFlow workflow best fits this item given `kind`, `has_video_media`, `has_image_media`, and `rules_summary`?',
            criteria: {
              use_source_footage:
                'Real video footage is already available or required by campaign rules; edit directly from source media.',
              find_moments:
                'Long-form debate, interview, or podcast source suited for finding balanced spoken moments.',
              build_slideshow:
                'Image/text/article-heavy campaign or no video available; best turned into a vertical slideshow.',
              needs_review:
                'Missing permission, risky rules, or incomplete information requiring manual verification first.',
            },
          },
          hook_strength: {
            type: 'score',
            instructions:
              'How strong, curiosity-driven, and scroll-stopping is the `hook` (or `title` if hook is empty) for short-form vertical video?',
            criteria: [
              'Generic or flat statement with little reason to keep watching.',
              'Clear topic mention, mildly engaging but predictable.',
              'Solid framing that introduces a clear question or contrast.',
              'Compelling open-ended question or intriguing debate tension.',
              'Exceptional, crisp, balanced curiosity hook under ~80 characters.',
            ],
          },
          neutrality_risk: {
            type: 'score',
            instructions:
              'How much bias, hostility, or taking-sides risk is present in `hook`, `caption`, and `rules_summary`? Higher score means higher risk.',
            criteria: [
              'Completely neutral, balanced, respectful framing.',
              'Mostly balanced with minor emphasis toward one angle.',
              'Noticeably leading phrasing that nudges viewers to one side.',
              'Strong one-sided framing, mockery, or inflammatory wording.',
              'Hostile, insulting, or unacceptable hate/harassment framing.',
            ],
          },
        },
      });

      const answers = (result.answers ?? {}) as Parameters<typeof formatDecisionVerdict>[0];
      const verdict = formatDecisionVerdict(answers);
      res.json({ verdict, model: 'gemini-decision-2' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Decision scoring failed.';
      res.status(mapAiHttpStatus(err)).json({ error: msg });
    }
  });

  /**
   * 2. Analyze docs & files (.pdf, .docx, .xlsx, .pptx) with gemini-helium
   */
  app.post('/api/ai/analyze-doc', largeJson, async (req, res) => {
    const ai = getStandardAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      filename?: string;
      mimeType?: string;
      dataBase64?: string;
      question?: string;
    };

    const filename = String(body.filename ?? '').trim().slice(0, 180);
    const mimeType = resolveDocMimeType(filename, body.mimeType);
    if (!filename || !mimeType || !ALLOWED_DOC_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Unsupported document format. Upload a .pdf, .docx, .xlsx, or .pptx file.',
      });
      return;
    }

    const cleanBase64 = stripDataUrlPrefix(String(body.dataBase64 ?? ''));
    if (!cleanBase64) {
      res.status(400).json({ error: 'Document content is empty.' });
      return;
    }
    const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (approxBytes > MAX_DOC_BYTES) {
      res.status(413).json({
        error: 'Document exceeds the 14 MB inline analysis limit.',
      });
      return;
    }

    const question = String(body.question ?? '').trim().slice(0, 600);
    const prompt = [
      `Analyze the attached document "${filename}" for a short-form video creator workflow (ClipFlow).`,
      'Extract concrete facts only from the document — do not invent missing values.',
      question ? `Also answer this specific question grounded in the document: "${question}"` : '',
      'Return valid JSON matching this exact shape:',
      '{',
      '  "summary": "concise 2-3 sentence summary",',
      '  "keyPoints": ["up to 6 concise bullet takeaways"],',
      question ? '  "answer": "direct grounded answer to the user question",' : '  "answer": "",',
      '  "extractedCampaign": {',
      '    "title": "campaign or document title if present",',
      '    "cpmUsd": 0,',
      '    "submissionWindowMin": 0,',
      '    "requiredHashtags": ["#tag"],',
      '    "bannedContentRules": ["rule"],',
      '    "permissionSignal": true,',
      '    "licenseNote": "explicit repost/license note if found",',
      '    "referenceUrls": ["https://..."]',
      '  }',
      '}',
      'Set cpmUsd or submissionWindowMin to null if not mentioned. Set permissionSignal to null if unclear.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'document',
            data: cleanBase64,
            mime_type: mimeType,
          } as { type: 'document'; data: string; mime_type: string },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
        store: false,
      });

      const rawText = interaction.output_text ?? '';
      const parsed = safeJsonParse(rawText);
      const extRaw =
        parsed?.extractedCampaign && typeof parsed.extractedCampaign === 'object'
          ? (parsed.extractedCampaign as Record<string, unknown>)
          : {};

      const refUrls = Array.isArray(extRaw.referenceUrls)
        ? extRaw.referenceUrls
            .map((u) => sanitizeCitationUrl(String(u)))
            .filter((u): u is string => Boolean(u))
            .slice(0, 15)
        : [];

      const output: DocAnalysisResult = {
        summary: String(parsed?.summary ?? rawText.slice(0, 600)).trim() || 'Document analyzed.',
        keyPoints: Array.isArray(parsed?.keyPoints)
          ? parsed.keyPoints.map((x) => String(x).trim()).filter(Boolean).slice(0, 8)
          : [],
        answer: typeof parsed?.answer === 'string' && parsed.answer.trim() ? parsed.answer.trim() : undefined,
        extractedCampaign: {
          title: typeof extRaw.title === 'string' && extRaw.title.trim() ? extRaw.title.trim() : undefined,
          cpmUsd: typeof extRaw.cpmUsd === 'number' && extRaw.cpmUsd > 0 ? extRaw.cpmUsd : undefined,
          submissionWindowMin:
            typeof extRaw.submissionWindowMin === 'number' && extRaw.submissionWindowMin > 0
              ? extRaw.submissionWindowMin
              : undefined,
          requiredHashtags: Array.isArray(extRaw.requiredHashtags)
            ? extRaw.requiredHashtags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12)
            : [],
          bannedContentRules: Array.isArray(extRaw.bannedContentRules)
            ? extRaw.bannedContentRules.map((r) => String(r).trim()).filter(Boolean).slice(0, 12)
            : [],
          permissionSignal:
            typeof extRaw.permissionSignal === 'boolean' ? extRaw.permissionSignal : undefined,
          licenseNote:
            typeof extRaw.licenseNote === 'string' && extRaw.licenseNote.trim()
              ? extRaw.licenseNote.trim()
              : undefined,
          referenceUrls: refUrls,
        },
      };

      res.json({ result: output, model: 'gemini-helium' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Document analysis failed.';
      res.status(mapAiHttpStatus(err)).json({ error: msg });
    }
  });

  /**
   * 3. Smart search & multimodal match (gemini-embedding-2 + cosine similarity)
   */
  app.post('/api/ai/semantic-match', largeJson, async (req, res) => {
    const ai = getStandardAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      queryText?: string;
      queryMediaBase64?: string;
      queryMediaMimeType?: string;
      queryMediaFilename?: string;
      candidates?: Array<{ id: string; text: string }>;
      topK?: number;
    };

    const queryText = String(body.queryText ?? '').trim().slice(0, 1000);
    const mediaBase64 = stripDataUrlPrefix(String(body.queryMediaBase64 ?? ''));
    const candidates = Array.isArray(body.candidates)
      ? body.candidates
          .filter((c) => c && typeof c.id === 'string' && typeof c.text === 'string' && c.text.trim())
          .slice(0, 50)
          .map((c) => ({ id: c.id, text: c.text.trim().slice(0, 1500) }))
      : [];

    if (candidates.length === 0) {
      res.status(400).json({ error: 'No candidate items provided to match against.' });
      return;
    }
    if (!queryText && !mediaBase64) {
      res.status(400).json({ error: 'Enter a search query or attach an image/audio file.' });
      return;
    }

    let queryContent: string | { inlineData: { data: string; mimeType: string } };
    if (mediaBase64) {
      const mimeType = normalizeMediaMimeType(
        String(body.queryMediaMimeType ?? ''),
        String(body.queryMediaFilename ?? '')
      );
      if (!mimeType || !ALLOWED_QUERY_MEDIA_MIMES.has(mimeType)) {
        res.status(400).json({
          error: 'Unsupported media query format. Use PNG, JPG, WebP, MP3, WAV, OGG, or M4A.',
        });
        return;
      }
      const approxBytes = Math.floor((mediaBase64.length * 3) / 4);
      if (approxBytes > MAX_QUERY_MEDIA_BYTES) {
        res.status(413).json({ error: 'Media query file exceeds the 8 MB limit.' });
        return;
      }
      queryContent = { inlineData: { data: mediaBase64, mimeType } };
    } else {
      queryContent = queryText;
    }

    try {
      const [queryRes, candRes] = await Promise.all([
        ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: [queryContent],
        }),
        ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: candidates.map((c) => c.text),
        }),
      ]);

      const queryVector = queryRes.embeddings?.[0]?.values ?? [];
      if (!Array.isArray(queryVector) || queryVector.length === 0) {
        throw new Error('Embedding service returned an empty query vector.');
      }

      const embeddedCandidates = candidates
        .map((c, idx) => ({
          id: c.id,
          embedding: candRes.embeddings?.[idx]?.values ?? [],
        }))
        .filter((c) => c.embedding.length === queryVector.length);

      const matches = rankCandidatesByEmbedding(
        queryVector,
        embeddedCandidates,
        Math.min(candidates.length, Number(body.topK) || candidates.length)
      );

      res.json({
        matches,
        modality: mediaBase64 ? 'media' : 'text',
        model: 'gemini-embedding-2',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Semantic matching failed.';
      res.status(mapAiHttpStatus(err)).json({ error: msg });
    }
  });

  /**
   * 4. Google Search grounding (gemini-helium + google_search tool with clickable url_citation links)
   */
  app.post('/api/ai/search-grounding', async (req, res) => {
    const ai = getStandardAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const body = (req.body ?? {}) as { query?: string; context?: string };
    const query = String(body.query ?? '').trim().slice(0, 600);
    const context = String(body.context ?? '').trim().slice(0, 800);
    if (!query) {
      res.status(400).json({ error: 'Enter a topic, claim, or campaign name to search.' });
      return;
    }

    const inputText = context
      ? `Using up-to-date Google Search results, answer concisely and neutrally (3-5 sentences or short bullets) for a video creator.\nQuery: ${query}\nContext: ${context}`
      : `Using up-to-date Google Search results, answer concisely and neutrally (3-5 sentences or short bullets) for a video creator.\nQuery: ${query}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: inputText,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const answer = (interaction.output_text ?? '').trim();
      const byUrl = new Map<string, SearchCitation>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  const safeUrl = sanitizeCitationUrl(ann.url);
                  if (safeUrl && !byUrl.has(safeUrl)) {
                    byUrl.set(safeUrl, {
                      url: safeUrl,
                      title: ann.title?.trim() || new URL(safeUrl).hostname,
                    });
                  }
                }
              }
            }
          }
        }
      }

      res.json({
        answer: answer || 'No search summary returned.',
        sources: Array.from(byUrl.values()).slice(0, 12),
        model: 'gemini-helium',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Search check failed.';
      res.status(mapAiHttpStatus(err)).json({ error: msg });
    }
  });
}
