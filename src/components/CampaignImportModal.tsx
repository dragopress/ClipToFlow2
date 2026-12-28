import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Film,
  Link2,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  CampaignInspection,
  CampaignReferenceMaterial,
  SourceItem,
} from '../types/clipflow';
import {
  buildOfflineCampaignInspection,
  deriveCampaignTopicsFromSource,
} from '../utils/campaignTopics';
import { isQuotaOrUnavailableError } from '../utils/offlineFallback';
import {
  mergeReferenceMaterials,
  partitionReferenceMaterials,
  sanitizeReferenceMaterials,
} from '../utils/referenceMaterials';
import { ReferenceMaterialsList } from './ReferenceMaterialsList';
import { SocialLoginButtons } from './SocialLoginButtons';

interface CampaignImportModalProps {
  initialSource?: SourceItem | null;
  onClose: () => void;
  onSaveSource: (source: SourceItem, isUpdate: boolean) => void;
  onOpenVideoGenerator?: (source: SourceItem) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function CampaignImportModal({
  initialSource = null,
  onClose,
  onSaveSource,
  onOpenVideoGenerator,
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

  async function handleInspect(e: React.FormEvent) {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      setError('Paste a Content Rewards, Whop, or podcast campaign URL first.');
      return;
    }

    setLoading(true);
    setError(null);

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

      setResult(inspection);
      setEditableTitle(inspection.title);
      setEditableLicense(inspection.license);
      setEditablePermission(inspection.permission);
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
    };

    return initialSource
      ? {
          ...initialSource,
          title: cleanTitle,
          url: result.url,
          license: cleanLicense,
          permission: editablePermission,
          category: initialSource.category ?? 'campaign',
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
    onSaveSource(source, Boolean(initialSource));
    onClose();
    onOpenVideoGenerator?.(source);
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

            <div className="flex items-center justify-end gap-2">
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
          </form>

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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
