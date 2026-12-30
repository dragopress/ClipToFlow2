import type { Express } from 'express';
import { validatePublicCampaignUrl } from '../src/utils/campaign.ts';
import {
  buildAutomationWebhookPayload,
  type AutomationWebhookEvent,
} from '../src/utils/automationHelpers.ts';
import { isAllowedRequestOrigin } from './oauthHelpers.ts';

const ALLOWED_EVENTS = new Set<AutomationWebhookEvent>([
  'pipeline_blocked',
  'publish_failed',
  'deadline_urgent',
  'clip_auto_scheduled',
  'test_ping',
]);

export function registerAutomationRoutes(app: Express): void {
  app.post('/api/automation/webhook', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    const body = (req.body ?? {}) as {
      webhookUrl?: string;
      event?: string;
      title?: string;
      message?: string;
      clipId?: string;
      platform?: 'instagram' | 'tiktok' | 'youtube';
      campaignName?: string;
    };

    const rawUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
    const check = validatePublicCampaignUrl(rawUrl);
    if (!check.ok || !check.normalized || !check.normalized.startsWith('https://')) {
      res.status(400).json({
        error: 'Provide a valid public https:// webhook URL (n8n, Windmill, Slack, or Discord).',
      });
      return;
    }

    const eventRaw = typeof body.event === 'string' ? body.event : 'test_ping';
    const event: AutomationWebhookEvent = ALLOWED_EVENTS.has(eventRaw as AutomationWebhookEvent)
      ? (eventRaw as AutomationWebhookEvent)
      : 'test_ping';

    const title = String(body.title ?? 'ClipFlow Automation Alert').trim();
    const message = String(body.message ?? 'Triggered from ClipFlow.').trim();
    const payload = buildAutomationWebhookPayload(event, {
      title,
      message,
      clipId: typeof body.clipId === 'string' ? body.clipId.slice(0, 100) : undefined,
      platform:
        body.platform === 'instagram' || body.platform === 'tiktok' || body.platform === 'youtube'
          ? body.platform
          : undefined,
      campaignName:
        typeof body.campaignName === 'string' ? body.campaignName.slice(0, 160) : undefined,
    });

    // Include Slack/Discord-friendly `text` / `content` fields alongside structured JSON.
    const outboundBody = {
      ...payload,
      text: `[ClipFlow · ${event}] ${title}: ${message}`,
      content: `**[ClipFlow · ${event}]** ${title} — ${message}`,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const apiRes = await fetch(check.normalized, {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(outboundBody),
      });

      if (apiRes.status >= 300 && apiRes.status < 400) {
        res.status(502).json({
          error: 'Webhook URL redirected — provide the direct destination https:// URL.',
        });
        return;
      }
      if (!apiRes.ok) {
        res.status(502).json({
          error: `Webhook returned HTTP ${apiRes.status}.`,
        });
        return;
      }
      res.json({ ok: true, status: apiRes.status, event });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to deliver webhook.',
      });
    } finally {
      clearTimeout(timer);
    }
  });
}
