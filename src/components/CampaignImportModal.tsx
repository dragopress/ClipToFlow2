import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  FileUp,
  Film,
  Globe,
  Link2,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  CampaignInspection,
  CampaignKind,
  CampaignReferenceMaterial,
  SourceItem,
} from '../types/clipflow';
import {
  type AiDecisionVerdict,
  type DocAnalysisResult,
  stripDataUrlPrefix,
  validateDocUpload,
} from '../utils/aiHelpers';
import {
  buildOfflineCampaignInspection,
  deriveCampaignTopicsFromSource,
} from '../utils/campaignTopics';
import { isQuotaOrUnavailableError } from '../utils/offlineFallback';
import {
  classifyReferenceMaterialUrl,
  mergeReferenceMaterials,
  partitionReferenceMaterials,
  sanitizeReferenceMaterials,
} from '../utils/referenceMaterials';
import { classifyCampaignKind } from '../utils/sourceCategories';
import { AiDecisionBadge } from './AiDecisionBadge';
import { ReferenceMaterialsList } from './ReferenceMaterialsList';
import { SearchGroundingPanel } from './SearchGroundingPanel';
import { SocialLoginButtons } from './SocialLoginButtons';

interface CampaignImportModalProps {
  initialSource?: SourceItem | null;
  onClose: () => void;
  onSaveSource: (source: SourceItem, isUpdate: boolean) => void;
  onOpenVideoGenerator?: (source: SourceItem) => void;
  onSaveAndBuildFromMedia?: (source: SourceItem) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function CampaignImportModal({
  initialSource = null,
  onClose,
  onSaveSource,
  onOpenVideoGenerator,
  onSaveAndBuildFromMedia,
  onNotify,
}: CampaignImportModalProps) {
  const [url, setUrl] = useState(initialSource?.url ?? '');
  const [rulesText, setRulesText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CampaignInspection | null>(
    initialSource?.campaignRules ?? null
  );
  const [editableTitle, setEditableTitle] = useState(initialSource?.title ?? '');
  const [editableLicense, setEditableLicense] = useState(initialSource?.license ?? '');
  const [editablePermission, setEditablePermission] = useState(
    initialSource?.permission ?? false
  );
  const [editableCampaignKind, setEditableCampaignKind] = useState<CampaignKind>(() =>
    initialSource ? classifyCampaignKind(initialSource) : 'clipping'
  );
  const [docQuestion, setDocQuestion] = useState('');
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [docResult, setDocResult] = useState<DocAnalysisResult | null>(null);
  const [docName, setDocName] = useState<string | null>(null);
  const [decisionLoading, setDecisionLoading] = useState(false);
  const [decisionVerdict, setDecisionVerdict] = useState<AiDecisionVerdict | null>(null);
  const [showSearchCheck, setShowSearchCheck] = useState(false);
  const [crConnected, setCrConnected] = useState(false);
  const [crConnecting, setCrConnecting] = useState(false);
  const crPopupRef = useRef<Window | null>(null);
  const docInputRef = useRef<HTMLInputElement>(null);

  const refreshCrStatus = () => {
    fetch('/api/cr/status')
      .then(async (r) => {
        const ct = r.headers.get('content-type') ?? '';
        if (!r.ok || !ct.toLowerCase().includes('application/json')) return null;
        return (await r.json().catch(() => null)) as { signedIn?: boolean } | null;
      })
      .then((j) => {
        if (j) setCrConnected(Boolean(j.signedIn));
      })
      .catch(() => {
        /* server without the Content Rewards routes — Gemini flow still works */
      });
  };

  useEffect(() => {
    let cancelled = false;
    fetch('/api/cr/status')
      .then(async (r) => {
        const ct = r.headers.get('content-type') ?? '';
        if (!r.ok || !ct.toLowerCase().includes('application/json')) return null;
        return (await r.json().catch(() => null)) as { signedIn?: boolean } | null;
      })
      .then((j) => {
        if (!cancelled && j) setCrConnected(Boolean(j.signedIn));
      })
      .catch(() => {
        /* server without the Content Rewards routes — Gemini flow still works */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (crPopupRef.current && event.source !== crPopupRef.current) return;
      const payload = event.data as {
        type?: string;
        provider?: string;
        error?: string;
      } | null;
      if (!payload || payload.provider !== 'content_rewards') return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        setCrConnecting(false);
        crPopupRef.current = null;
        refreshCrStatus();
        onNotify('Content Rewards connected.', 'success');
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        setCrConnecting(false);
        crPopupRef.current = null;
        onNotify(payload.error || 'Could not connect Content Rewards.', 'error');
      }
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onNotify]);

  async function handleConnectCr() {
    if (crConnecting) return;
    setCrConnecting(true);
    try {
      const res = await fetch('/api/cr/auth-url', { credentials: 'include' });
      const ct = res.headers.get('content-type') ?? '';
      const data = ct.toLowerCase().includes('application/json')
        ? ((await res.json().catch(() => null)) as { url?: string; error?: string } | null)
        : null;
      if (!res.ok || !data?.url) {
        throw new Error(data?.error || 'Could not start Content Rewards sign-in.');
      }
      const popup = window.open(data.url, 'cr_oauth_popup', 'width=600,height=720');
      if (!popup) {
        setCrConnecting(false);
        onNotify('Popup was blocked. Please allow popups and try again.', 'error');
        return;
      }
      crPopupRef.current = popup;
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          crPopupRef.current = null;
          setCrConnecting(false);
          refreshCrStatus();
        }
      }, 600);
    } catch (err) {
      setCrConnecting(false);
      onNotify(
        err instanceof Error ? err.message : 'Could not start Content Rewards sign-in.',
        'error'
      );
    }
  }

  async function handleAnalyzeDocument(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validation = validateDocUpload(file.name, file.type, file.size);
    if (!validation.ok) {
      setDocError(validation.error || 'Unsupported file.');
      return;
    }

    setDocLoading(true);
    setDocError(null);
    setDocName(file.name);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Could not read the selected file.'));
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/ai/analyze-doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          mimeType: validation.mimeType,
          dataBase64: stripDataUrlPrefix(dataUrl),
          question: docQuestion.trim(),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        result?: DocAnalysisResult;
        error?: string;
      };
      if (!res.ok || !payload.result) {
        throw new Error(payload.error || `Document analysis failed (HTTP ${res.status}).`);
      }

      const analysis = payload.result;
      setDocResult(analysis);
      const ext = analysis.extractedCampaign;

      const docRefs: CampaignReferenceMaterial[] = ext.referenceUrls.map((refUrl) => ({
        url: refUrl,
        kind: classifyReferenceMaterialUrl(refUrl) ?? 'doc',
        title: refUrl.split('/').pop() || 'Document reference',
        source: 'ai' as const,
      }));

      setResult((prev) => {
        const mergedRefs = mergeReferenceMaterials(prev?.referenceMaterials, docRefs);
        const nextTitle = prev?.title || ext.title || file.name.replace(/\.[^.]+$/, '');
        const nextPerm =
          typeof ext.permissionSignal === 'boolean'
            ? ext.permissionSignal
            : prev?.permission ?? false;
        const nextLicense =
          ext.licenseNote || prev?.license || `Brief analyzed: ${file.name}`;
        const nextInspection: CampaignInspection = {
          title: nextTitle,
          url: prev?.url || url.trim() || `https://document.local/${encodeURIComponent(file.name)}`,
          license: nextLicense,
          permission: nextPerm,
          cpmUsd: ext.cpmUsd ?? prev?.cpmUsd,
          submissionWindowMin: ext.submissionWindowMin ?? prev?.submissionWindowMin,
          requiredHashtags: Array.from(
            new Set([...(prev?.requiredHashtags ?? []), ...ext.requiredHashtags])
          ),
          bannedContentRules: Array.from(
            new Set([...(prev?.bannedContentRules ?? []), ...ext.bannedContentRules])
          ),
          rulesSummary: analysis.summary || prev?.rulesSummary || '',
          urlAccessible: prev?.urlAccessible ?? true,
          checkedAt: new Date().toISOString(),
          checks: prev?.checks ?? [],
          suggestedTopics: prev?.suggestedTopics,
          ...(mergedRefs.length > 0 ? { referenceMaterials: mergedRefs } : {}),
        };
        setEditableTitle(nextInspection.title);
        setEditableLicense(nextInspection.license);
        setEditablePermission(nextInspection.permission);
        return nextInspection;
      });
      setRulesText((prev) =>
        [prev.trim(), analysis.summary, ...analysis.keyPoints].filter(Boolean).join('\n')
      );
      onNotify(`Analyzed "${file.name}" and extracted campaign details.`, 'success');
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Could not analyze document.');
    } finally {
      setDocLoading(false);
    }
  }

  async function handleRunDecisionScore() {
    if (!result) return;
    setDecisionLoading(true);
    try {
      const parts = partitionReferenceMaterials(result.referenceMaterials);
      const res = await fetch('/api/ai/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'campaign',
          title: editableTitle || result.title,
          license: editableLicense || result.license,
          rulesSummary: [result.rulesSummary, rulesText.trim()].filter(Boolean).join('\n'),
          url: result.url,
          hasVideo: parts.directVideos.length > 0,
          hasImages: parts.directImages.length > 0,
          permissionFlag: editablePermission,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        verdict?: AiDecisionVerdict;
        error?: string;
      };
      if (!res.ok || !payload.verdict) {
        throw new Error(payload.error || `Scoring failed (HTTP ${res.status}).`);
      }
      setDecisionVerdict(payload.verdict);
      onNotify(`Decision AI: ${payload.verdict.summaryBadge} — ${payload.verdict.workflowLabel}`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Decision AI scoring failed.', 'error');
    } finally {
      setDecisionLoading(false);
    }
  }

  async function handleInspect(e: React.FormEvent) {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      setError('Paste a Content Rewards, Whop, or podcast campaign URL first.');
      return;
    }

    setLoading(true);
    setError(null);

    // Live path first: if the creator is signed in to Content Rewards, read the
    // actual brief of the joined campaign — no AI guessing, real rules and CPM.
    if (crConnected) {
      try {
        const crResponse = await fetch('/api/cr/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: cleanUrl }),
        });
        if (crResponse.ok) {
          const payload = (await crResponse.json()) as Partial<CampaignInspection>;
          const inspection: CampaignInspection = {
            title: String(payload.title || 'Content Rewards campaign'),
            url: String(payload.url || cleanUrl),
            license: String(payload.license || 'Joined Content Rewards campaign'),
            permission: true,
            cpmUsd: typeof payload.cpmUsd === 'number' ? payload.cpmUsd : undefined,
            submissionWindowMin:
              typeof payload.submissionWindowMin === 'number'
                ? payload.submissionWindowMin
                : undefined,
            requiredHashtags: Array.isArray(payload.requiredHashtags)
              ? payload.requiredHashtags.map(String)
              : [],
            bannedContentRules: Array.isArray(payload.bannedContentRules)
              ? payload.bannedContentRules.map(String)
              : [],
            rulesSummary: String(payload.rulesSummary || ''),
            urlAccessible: true,
            checkedAt: String(payload.checkedAt || new Date().toISOString()),
            checks: Array.isArray(payload.checks) ? payload.checks : [],
            suggestedTopics: [],
            referenceMaterials: [],
          };
          setResult(inspection);
          setEditableTitle(inspection.title);
          setEditableLicense(inspection.license);
          setEditablePermission(true);
          setLoading(false);
          onNotify('Imported the live brief of your joined campaign from Content Rewards.', 'success');
          return;
        }
        // 401/404 → fall through to the Gemini inspection path
      } catch {
        /* fall through to the Gemini path */
      }
    }

    try {
      const response = await fetch('/api/inspect-campaign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cleanUrl,
          rulesText: rulesText.trim(),
        }),
      });

      let payload: Partial<CampaignInspection> & { error?: string } = {};
      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        const errMsg = payload.error || `Failed to inspect campaign (HTTP ${response.status}).`;
        if (isQuotaOrUnavailableError(response.status, errMsg)) {
          const offlineInspection = buildOfflineCampaignInspection(cleanUrl, rulesText);
          const serverRefs = Array.isArray(payload.referenceMaterials)
            ? sanitizeReferenceMaterials(payload.referenceMaterials, cleanUrl)
            : [];
          const mergedRefs = mergeReferenceMaterials(
            serverRefs,
            offlineInspection.referenceMaterials,
            initialSource?.campaignRules?.referenceMaterials
          );
          if (mergedRefs.length > 0) {
            offlineInspection.referenceMaterials = mergedRefs;
          }
          setResult(offlineInspection);
          setEditableTitle(offlineInspection.title);
          setEditableLicense(offlineInspection.license);
          setEditablePermission(offlineInspection.permission);
          onNotify(
            offlineInspection.permission
              ? 'AI quota reached — parsed campaign & topics offline (permission found).'
              : 'AI quota reached — parsed campaign & topics offline (verify permission first).',
            'info'
          );
          return;
        }
        throw new Error(errMsg);
      }

      const incomingRefs = Array.isArray(payload.referenceMaterials)
        ? sanitizeReferenceMaterials(payload.referenceMaterials, cleanUrl)
        : [];
      const mergedRefs = mergeReferenceMaterials(
        incomingRefs,
        initialSource?.campaignRules?.referenceMaterials
      );

      const inspection: CampaignInspection = {
        title: String(payload.title || 'Campaign source'),
        url: String(payload.url || cleanUrl),
        license: String(payload.license || 'Verify license before use'),
        permission: Boolean(payload.permission),
        cpmUsd: typeof payload.cpmUsd === 'number' ? payload.cpmUsd : undefined,
        submissionWindowMin:
          typeof payload.submissionWindowMin === 'number'
            ? payload.submissionWindowMin
            : undefined,
        requiredHashtags: Array.isArray(payload.requiredHashtags)
          ? payload.requiredHashtags.map(String)
          : [],
        bannedContentRules: Array.isArray(payload.bannedContentRules)
          ? payload.bannedContentRules.map(String)
          : [],
        rulesSummary: String(payload.rulesSummary || ''),
        urlAccessible: Boolean(payload.urlAccessible),
        checkedAt: String(payload.checkedAt || new Date().toISOString()),
        checks: Array.isArray(payload.checks) ? payload.checks : [],
        suggestedTopics: Array.isArray(payload.suggestedTopics)
          ? payload.suggestedTopics
              .filter((t): t is { label: string; labelAr?: string; tag?: string } => Boolean(t && typeof t.label === 'string'))
              .slice(0, 4)
          : undefined,
        ...(mergedRefs.length > 0 ? { referenceMaterials: mergedRefs } : {}),
      };

      const previewSource: SourceItem = {
        id: initialSource?.id ?? 'preview',
        title: inspection.title,
        url: inspection.url,
        license: inspection.license,
        permission: inspection.permission,
        status: 'new',
        createdAt: inspection.checkedAt,
        campaignRules: inspection,
      };
      const derivedPreview = deriveCampaignTopicsFromSource(previewSource, []);
      if ((!inspection.suggestedTopics || inspection.suggestedTopics.length === 0) && derivedPreview.length > 0) {
        inspection.suggestedTopics = derivedPreview.map((t) => ({
          label: t.label,
          labelAr: t.labelAr,
          tag: t.tag,
        }));
      }

      const detectedKind = classifyCampaignKind(previewSource);
      inspection.campaignKind = detectedKind;
      setResult(inspection);
      setEditableTitle(inspection.title);
      setEditableLicense(inspection.license);
      setEditablePermission(inspection.permission);
      setEditableCampaignKind(detectedKind);
      onNotify(
        inspection.permission
          ? 'Campaign imported & repost permission verified.'
          : 'Campaign imported as BLOCKED — verify rules before using.',
        inspection.permission ? 'success' : 'info'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not reach /api/inspect-campaign. Check your connection and try again.'
      );
    } finally {
      setLoading(false);
    }
  }

  function buildCommittedSource(): SourceItem | null {
    if (!result) return null;
    const cleanTitle = editableTitle.trim() || result.title;
    const cleanLicense = editableLicense.trim() || result.license;
    const updatedRules: CampaignInspection = {
      ...result,
      title: cleanTitle,
      license: cleanLicense,
      permission: editablePermission,
      campaignKind: editableCampaignKind,
    };

    return initialSource
      ? {
          ...initialSource,
          title: cleanTitle,
          url: result.url,
          license: cleanLicense,
          permission: editablePermission,
          category: initialSource.category ?? 'campaign',
          campaignKind: editableCampaignKind,
          campaignRules: updatedRules,
        }
      : {
          id: `cr-${Date.now().toString().slice(-6)}`,
          title: cleanTitle,
          url: result.url,
          license: cleanLicense,
          permission: editablePermission,
          status: editablePermission ? 'new' : 'review',
          category: 'campaign',
          campaignKind: editableCampaignKind,
          createdAt: new Date().toISOString(),
          campaignRules: updatedRules,
        };
  }

  function handleCommitSource() {
    const source = buildCommittedSource();
    if (!source) return;
    onSaveSource(source, Boolean(initialSource));
    onClose();
  }

  function handleAddReference(item: CampaignReferenceMaterial) {
    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        referenceMaterials: mergeReferenceMaterials(prev.referenceMaterials, [item]),
      };
    });
  }

  function handleRemoveReference(refUrl: string) {
    setResult((prev) => {
      if (!prev) return prev;
      const next = (prev.referenceMaterials ?? []).filter((r) => r.url !== refUrl);
      return {
        ...prev,
        referenceMaterials: next,
      };
    });
  }

  function handleCommitAndGenerateVideo() {
    const source = buildCommittedSource();
    if (!source) return;
    const parts = partitionReferenceMaterials(source.campaignRules?.referenceMaterials);
    const hasMedia = parts.directVideos.length > 0 || parts.directImages.length > 0;
    onSaveSource(source, Boolean(initialSource));
    onClose();
    if (hasMedia && onSaveAndBuildFromMedia) {
      onSaveAndBuildFromMedia(source);
    } else {
      onOpenVideoGenerator?.(source);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Content Rewards campaign link"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-xs overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-50 flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#E8590C]" aria-hidden="true" />
              {initialSource ? 'Check Campaign Rules' : 'Import Campaign Link'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Auto-fills title, license, CPM, hashtags, reference docs/videos/images & checks repost rules.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Campaign Importer modal"
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          <div
            className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${
              crConnected
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
            }`}
          >
            <span>
              {crConnected
                ? '✓ Content Rewards connected — pasting a joined campaign URL imports the live brief (real rules, CPM, submission window).'
                : 'Not connected to Content Rewards — campaign rules are AI-guessed from the page. Connect to import live briefs of campaigns you joined.'}
            </span>
            <button
              type="button"
              onClick={() => void handleConnectCr()}
              disabled={crConnecting}
              className="shrink-0 rounded-md bg-neutral-900 px-2.5 py-1 font-medium text-white hover:opacity-80 disabled:opacity-60 dark:bg-white dark:text-neutral-900 cursor-pointer"
            >
              {crConnecting ? 'Connecting...' : crConnected ? 'Reconnect' : 'Connect'}
            </button>
          </div>
          <form onSubmit={handleInspect} className="space-y-3">
            <div>
              <label
                htmlFor="campaign-url"
                className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1"
              >
                Content Rewards / Whop / Podcast campaign URL
              </label>
              <input
                id="campaign-url"
                type="url"
                dir="ltr"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setError(null);
                }}
                placeholder="https://contentrewards.com/campaigns/..."
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-left text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div>
              <label
                htmlFor="campaign-rules-text"
                className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1"
              >
                Campaign rules text (optional — recommended for login-protected Whop / Content Rewards pages)
              </label>
              <textarea
                id="campaign-rules-text"
                rows={3}
                dir="auto"
                value={rulesText}
                onChange={(e) => setRulesText(e.target.value)}
                placeholder="Paste payout CPM, repost permission, required hashtags, banned content, 30-min submission rule..."
                className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={docInputRef}
                  type="file"
                  accept=".pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  onChange={handleAnalyzeDocument}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => docInputRef.current?.click()}
                  disabled={docLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-60 text-xs font-semibold text-neutral-800 dark:text-neutral-100 cursor-pointer"
                >
                  {docLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E8590C]" aria-hidden="true" />
                  ) : (
                    <FileUp className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                  )}
                  {docLoading ? 'Analyzing file...' : 'Analyze Brief (.pdf/.docx/.xlsx/.pptx)'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSearchCheck((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-100 cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
                  Web Check
                </button>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                )}
                {loading ? 'Checking rules...' : 'Fetch & Check Rules'}
              </button>
            </div>
            <input
              type="text"
              dir="auto"
              value={docQuestion}
              onChange={(e) => setDocQuestion(e.target.value)}
              placeholder="Optional question for uploaded brief (e.g. What is the payout cap or watermark rule?)"
              className="bidi-text w-full px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/70 text-xs text-neutral-900 dark:text-neutral-100"
            />
          </form>

          {docError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300"
            >
              {docError}
            </div>
          )}

          {docResult && (
            <div className="rounded-xl border border-[#E8590C]/30 bg-[#E8590C]/[0.05] p-3.5 space-y-2 text-xs">
              <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                Document Insights{docName ? ` — ${docName}` : ''}
              </div>
              <p dir="auto" className="bidi-text text-neutral-700 dark:text-neutral-300 leading-relaxed">
                {docResult.summary}
              </p>
              {docResult.answer && (
                <div className="rounded-lg bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-800 px-3 py-2">
                  <span className="font-semibold text-[#C2410C] dark:text-[#FB923C]">Answer: </span>
                  <span dir="auto" className="bidi-text text-neutral-800 dark:text-neutral-200">
                    {docResult.answer}
                  </span>
                </div>
              )}
              {docResult.keyPoints.length > 0 && (
                <ul className="list-disc ps-5 space-y-0.5 text-neutral-700 dark:text-neutral-300">
                  {docResult.keyPoints.map((pt, i) => (
                    <li key={i} dir="auto" className="bidi-text">
                      {pt}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {showSearchCheck && (
            <SearchGroundingPanel
              initialQuery={editableTitle || result?.title || url.trim()}
              context={rulesText.trim() || result?.rulesSummary || ''}
              onClose={() => setShowSearchCheck(false)}
              placeholder="Verify campaign rules, creator news, or claims on Google..."
            />
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {result && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E10]/60 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  Extracted Source & Rules Summary
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunDecisionScore}
                    disabled={decisionLoading}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:border-[#E8590C]/60 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 disabled:opacity-60 cursor-pointer"
                  >
                    {decisionLoading ? (
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="w-3 h-3 text-[#E8590C]" aria-hidden="true" />
                    )}
                    Score Campaign
                  </button>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                      editablePermission
                        ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                        : 'bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-300'
                    }`}
                  >
                    {editablePermission ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        Permitted
                      </>
                    ) : (
                      <>
                        <Ban className="w-3 h-3" aria-hidden="true" />
                        BLOCKED - Verify first
                      </>
                    )}
                  </span>
                </div>
              </div>

              {decisionVerdict && <AiDecisionBadge verdict={decisionVerdict} />}

              {!result.urlAccessible && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                  <p>
                    This page could not be read directly (it may require login). Sign in with your account below or paste the campaign rules above and click <strong>Fetch &amp; Check Rules</strong> again to verify permission.
                  </p>
                  <SocialLoginButtons onNotify={onNotify} />
                </div>
              )}

              <p dir="auto" className="bidi-text text-xs text-neutral-600 dark:text-neutral-300">
                {result.rulesSummary}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                    Source title
                  </label>
                  <input
                    type="text"
                    dir="auto"
                    value={editableTitle}
                    onChange={(e) => setEditableTitle(e.target.value)}
                    className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                    Campaign type
                  </label>
                  <select
                    aria-label="Campaign type"
                    value={editableCampaignKind}
                    onChange={(e) => setEditableCampaignKind(e.target.value as CampaignKind)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="clipping">Clipping</option>
                    <option value="ugc">UGC (Creator Video)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                    License / permission proof
                  </label>
                  <input
                    type="text"
                    dir="auto"
                    value={editableLicense}
                    onChange={(e) => setEditableLicense(e.target.value)}
                    className="bidi-text w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              {(result.cpmUsd || result.submissionWindowMin || result.requiredHashtags.length > 0) && (
                <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                  {result.cpmUsd && (
                    <span className="px-2 py-1 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-emerald-700 dark:text-emerald-400">
                      ${result.cpmUsd.toFixed(2)} CPM
                    </span>
                  )}
                  {result.submissionWindowMin && (
                    <span className="px-2 py-1 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-amber-700 dark:text-amber-400">
                      Submit in {result.submissionWindowMin}m
                    </span>
                  )}
                  {result.requiredHashtags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-1 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {(result.suggestedTopics?.length ?? 0) > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wide">
                    New campaign topics (auto-added)
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {result.suggestedTopics!.map((t, i) => (
                      <span
                        key={`${t.tag ?? t.label}-${i}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] border border-[#E8590C]/25 font-medium"
                      >
                        <span>{t.label}</span>
                        {t.tag && <span dir="ltr" className="font-mono text-[10px] opacity-80">{t.tag}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {result.checks.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wide">
                    Campaign rule checks
                  </div>
                  <div className="divide-y divide-neutral-200/70 dark:divide-neutral-800 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A]">
                    {result.checks.map((chk, idx) => (
                      <div key={idx} className="px-3 py-2 flex items-start gap-2.5 text-xs">
                        {chk.status === 'pass' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                        ) : chk.status === 'fail' ? (
                          <Ban className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                            {chk.label}:
                          </span>{' '}
                          <span dir="auto" className="bidi-text text-neutral-600 dark:text-neutral-300">
                            {chk.detail}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <ReferenceMaterialsList
                items={result.referenceMaterials ?? []}
                onAdd={handleAddReference}
                onRemove={handleRemoveReference}
              />

              {result.bannedContentRules.length > 0 && (
                <div className="text-xs text-neutral-600 dark:text-neutral-400">
                  <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                    Avoid per campaign rules:{' '}
                  </span>
                  {result.bannedContentRules.join(' · ')}
                </div>
              )}

              <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editablePermission}
                    onChange={(e) => setEditablePermission(e.target.checked)}
                    className="w-4 h-4 accent-[#E8590C]"
                  />
                  Mark repost permission verified
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  {editablePermission && onOpenVideoGenerator && (() => {
                    const parts = partitionReferenceMaterials(result.referenceMaterials);
                    const hasMedia = parts.directVideos.length > 0 || parts.directImages.length > 0;
                    return (
                      <button
                        type="button"
                        onClick={handleCommitAndGenerateVideo}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer"
                      >
                        <Film className="w-3.5 h-3.5" aria-hidden="true" />
                        {hasMedia ? 'Save & Build from Media' : 'Save & Generate AI Video'}
                      </button>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={handleCommitSource}
                    className="px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {initialSource ? 'Update Source Rules' : 'Add Source to Queue'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
