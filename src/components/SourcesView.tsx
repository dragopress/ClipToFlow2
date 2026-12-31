import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  Film,
  GalleryHorizontalEnd,
  Gauge,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CampaignKind,
  ClipItem,
  CustomTopic,
  SourceItem,
  SourceStatus,
} from '../types/clipflow';
import {
  type AiDecisionVerdict,
  type RankedMatch,
  stripDataUrlPrefix,
  validateMediaQueryFile,
} from '../utils/aiHelpers';
import {
  type AutoSourceLinkResult,
  buildAutoSourceFromLink,
} from '../utils/campaignTopics';
import type { CopyBundle } from '../utils/i18n';
import {
  classifyCampaignKind,
  classifySourceCategory,
  resolveSourceWorkflowAction,
  sortSourcesByCategory,
  type SourceCategory,
} from '../utils/sourceCategories';
import { summarizeSourceSubject } from '../utils/slideshow';
import { downloadJson, readJsonFile } from '../utils/storage';
import { AiDecisionBadge } from './AiDecisionBadge';
import { CampaignImportModal } from './CampaignImportModal';
import { SearchGroundingPanel } from './SearchGroundingPanel';

interface SourcesViewProps {
  sources: SourceItem[];
  clips?: ClipItem[];
  campaignTopics?: CustomTopic[];
  copy: CopyBundle;
  onChangeSources: (sources: SourceItem[]) => void;
  onFindMomentsForSource: (sourceId: string) => void;
  onGenerateVideoForSource?: (source: SourceItem) => void;
  onSaveAndBuildFromMedia?: (source: SourceItem) => void;
  onOpenSlideshowForSource?: (source: SourceItem) => void;
  onNotify: (message: string, level?: 'info' | 'success' | 'error') => void;
}

export function SourcesView({
  sources,
  clips = [],
  campaignTopics = [],
  copy,
  onChangeSources,
  onFindMomentsForSource,
  onGenerateVideoForSource,
  onSaveAndBuildFromMedia,
  onOpenSlideshowForSource,
  onNotify,
}: SourcesViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<
    'all' | 'debate' | 'campaign_clipping' | 'campaign_ugc'
  >('all');
  const [statusFilter, setStatusFilter] = useState<'all' | SourceStatus | 'blocked'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [license, setLicense] = useState('Content Rewards campaign — Repost permitted');
  const [permission, setPermission] = useState(true);
  const [status, setStatus] = useState<SourceStatus>('new');
  const [category, setCategory] = useState<SourceCategory>('debate');
  const [campaignKind, setCampaignKind] = useState<CampaignKind>('clipping');
  const [formError, setFormError] = useState<string | null>(null);
  const [detectingLink, setDetectingLink] = useState(false);
  const [pendingAutoSource, setPendingAutoSource] = useState<AutoSourceLinkResult | null>(null);
  const [proofInput, setProofInput] = useState('');
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [inspectingSource, setInspectingSource] = useState<SourceItem | null>(null);
  const [showWebSearch, setShowWebSearch] = useState(false);
  const [smartMatchActive, setSmartMatchActive] = useState(false);
  const [smartMatching, setSmartMatching] = useState(false);
  const [smartMatchScores, setSmartMatchScores] = useState<Record<string, number> | null>(null);
  const [smartMatchLabel, setSmartMatchLabel] = useState<string | null>(null);
  const [decisionBySource, setDecisionBySource] = useState<Record<string, AiDecisionVerdict>>({});
  const [scoringSourceId, setScoringSourceId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const matchMediaInputRef = useRef<HTMLInputElement>(null);

  const clipCountBySource = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of clips) {
      map.set(c.sourceId, (map.get(c.sourceId) ?? 0) + 1);
    }
    return map;
  }, [clips]);

  const isAr = copy.allTab === 'الكل';

  const categoryCounts = useMemo(() => {
    let debates = 0;
    let clipping = 0;
    let ugc = 0;
    for (const s of sources) {
      if (classifySourceCategory(s) === 'campaign') {
        if (classifyCampaignKind(s) === 'ugc') ugc += 1;
        else clipping += 1;
      } else {
        debates += 1;
      }
    }
    return { debates, clipping, ugc };
  }, [sources]);

  const filteredSources = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = sources.filter((s) => {
      const cat = classifySourceCategory(s);
      const kind = cat === 'campaign' ? classifyCampaignKind(s) : null;
      if (categoryFilter === 'debate' && cat !== 'debate') return false;
      if (categoryFilter === 'campaign_clipping' && !(cat === 'campaign' && kind === 'clipping')) {
        return false;
      }
      if (categoryFilter === 'campaign_ugc' && !(cat === 'campaign' && kind === 'ugc')) {
        return false;
      }
      if (statusFilter === 'blocked' && s.permission) return false;
      if (statusFilter !== 'all' && statusFilter !== 'blocked' && s.status !== statusFilter) {
        return false;
      }
      if (smartMatchScores) return true;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.url.toLowerCase().includes(q) ||
        s.license.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        cat.includes(q) ||
        (kind ? kind.includes(q) : false)
      );
    });
    if (smartMatchScores) {
      return [...matched].sort(
        (a, b) => (smartMatchScores[b.id] ?? -1) - (smartMatchScores[a.id] ?? -1)
      );
    }
    return sortSourcesByCategory(matched, clipCountBySource);
  }, [sources, search, categoryFilter, statusFilter, clipCountBySource, smartMatchScores]);

  async function runSemanticMatch(options: {
    queryText?: string;
    queryMediaBase64?: string;
    queryMediaMimeType?: string;
    queryMediaFilename?: string;
    label: string;
  }) {
    if (sources.length === 0) {
      onNotify(isAr ? 'أضف مصدراً واحداً على الأقل أولاً.' : 'Add at least one source first.', 'info');
      return;
    }
    setSmartMatching(true);
    try {
      const candidates = sources.slice(0, 50).map((s) => ({
        id: s.id,
        text: [
          s.title,
          s.license,
          s.campaignRules?.rulesSummary ?? '',
          (s.campaignRules?.requiredHashtags ?? []).join(' '),
          classifySourceCategory(s),
        ]
          .filter(Boolean)
          .join(' — '),
      }));
      const res = await fetch('/api/ai/semantic-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queryText: options.queryText,
          queryMediaBase64: options.queryMediaBase64,
          queryMediaMimeType: options.queryMediaMimeType,
          queryMediaFilename: options.queryMediaFilename,
          candidates,
          topK: candidates.length,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        matches?: RankedMatch[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(payload.matches)) {
        throw new Error(payload.error || `Smart match failed (HTTP ${res.status}).`);
      }
      const nextMap: Record<string, number> = {};
      for (const m of payload.matches) nextMap[m.id] = m.percent;
      setSmartMatchScores(nextMap);
      setSmartMatchLabel(options.label);
      setSmartMatchActive(true);
      onNotify(
        isAr
          ? `تم ترتيب ${payload.matches.length} مصادر حسب التشابه الدلالي.`
          : `Ranked ${payload.matches.length} sources by semantic match.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Smart match failed.', 'error');
    } finally {
      setSmartMatching(false);
    }
  }

  async function handleMatchMediaFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const valid = validateMediaQueryFile(file.name, file.type, file.size);
    if (!valid.ok) {
      onNotify(valid.error || 'Unsupported file.', 'error');
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('Could not read file.'));
      reader.readAsDataURL(file);
    }).catch(() => '');
    if (!dataUrl) {
      onNotify('Could not read the selected file.', 'error');
      return;
    }
    await runSemanticMatch({
      queryMediaBase64: stripDataUrlPrefix(dataUrl),
      queryMediaMimeType: valid.mimeType,
      queryMediaFilename: file.name,
      label: file.name,
    });
  }

  async function handleScoreSource(item: SourceItem) {
    setScoringSourceId(item.id);
    try {
      const refs = item.campaignRules?.referenceMaterials ?? [];
      const res = await fetch('/api/ai/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: classifySourceCategory(item) === 'campaign' ? 'campaign' : 'source',
          title: item.title,
          license: item.license,
          rulesSummary: item.campaignRules?.rulesSummary ?? '',
          url: item.url,
          hasVideo: refs.some((r) => r.kind === 'video'),
          hasImages: refs.some((r) => r.kind === 'image'),
          permissionFlag: item.permission,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        verdict?: AiDecisionVerdict;
        error?: string;
      };
      if (!res.ok || !payload.verdict) {
        throw new Error(payload.error || `Scoring failed (HTTP ${res.status}).`);
      }
      setDecisionBySource((prev) => ({ ...prev, [item.id]: payload.verdict! }));
      onNotify(
        `Scored "${item.title}": ${payload.verdict.summaryBadge} — ${payload.verdict.workflowLabel}`,
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Decision AI scoring failed.', 'error');
    } finally {
      setScoringSourceId(null);
    }
  }

  function resetForm() {
    setEditingId(null);
    setTitle('');
    setUrl('');
    setLicense('Content Rewards campaign — Repost permitted');
    setPermission(true);
    setStatus('new');
    setCategory('debate');
    setCampaignKind('clipping');
    setFormError(null);
    setPendingAutoSource(null);
    setProofInput('');
    setDetectingLink(false);
  }

  function startEdit(item: SourceItem) {
    setEditingId(item.id);
    setTitle(item.title);
    setUrl(item.url);
    setLicense(item.license);
    setPermission(item.permission);
    setStatus(item.status);
    setCategory(classifySourceCategory(item));
    setCampaignKind(classifyCampaignKind(item));
    setFormError(null);
    setPendingAutoSource(null);
    setProofInput('');
    setShowForm(true);
  }

  function commitAutoSource(auto: AutoSourceLinkResult, overrideLicense?: string, skipProof = false) {
    const nextNum = sources.length + 1;
    const hasProof = Boolean(overrideLicense?.trim()) || (auto.licenseFound && auto.permission && !skipProof);
    const finalLicense = overrideLicense?.trim()
      ? overrideLicense.trim()
      : hasProof
        ? auto.license
        : 'Skipped — Verify license before use';
    const finalStatus: SourceStatus = hasProof ? 'new' : 'review';
    const detectedCampaignKind: CampaignKind | undefined =
      auto.kind === 'campaign'
        ? classifyCampaignKind({
            id: 'cr-detect',
            title: auto.title,
            url: auto.url,
            license: finalLicense,
            category: 'campaign',
            campaignRules: auto.campaignRules,
          })
        : undefined;
    const newSource: SourceItem = {
      id: `${auto.kind === 'campaign' ? 'cr' : 'ep'}${String(nextNum).padStart(3, '0')}-${Date.now().toString().slice(-3)}`,
      title: auto.title,
      url: auto.url,
      license: finalLicense,
      permission: hasProof,
      status: finalStatus,
      category: auto.kind === 'campaign' ? 'campaign' : 'debate',
      ...(detectedCampaignKind ? { campaignKind: detectedCampaignKind } : {}),
      createdAt: new Date().toISOString(),
      campaignRules: {
        ...auto.campaignRules,
        title: auto.title,
        license: finalLicense,
        permission: hasProof,
        ...(detectedCampaignKind ? { campaignKind: detectedCampaignKind } : {}),
      },
    };
    onChangeSources([newSource, ...sources]);
    onNotify(
      hasProof
        ? `Added "${auto.title}" (${auto.topicTag}) with verified permission.`
        : `Added "${auto.title}" (${auto.topicTag}) as BLOCKED until license proof is added.`,
      hasProof ? 'success' : 'info'
    );
    resetForm();
    setShowForm(false);
  }

  async function handleAutoAddFromLink(e: React.FormEvent) {
    e.preventDefault();
    const cleanUrl = url.trim();
    if (!/^https?:\/\/\S+$/i.test(cleanUrl)) {
      setFormError('Please enter a valid http:// or https:// video or campaign link.');
      return;
    }

    setDetectingLink(true);
    setFormError(null);
    setPendingAutoSource(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 8500);
    let resolved: AutoSourceLinkResult;
    try {
      const response = await fetch('/api/inspect-source-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ url: cleanUrl }),
      });
      if (response.ok) {
        const data = (await response.json()) as Partial<AutoSourceLinkResult>;
        resolved =
          data && typeof data.title === 'string' && data.campaignRules
            ? (data as AutoSourceLinkResult)
            : buildAutoSourceFromLink(cleanUrl);
      } else {
        resolved = buildAutoSourceFromLink(cleanUrl);
      }
    } catch {
      resolved = buildAutoSourceFromLink(cleanUrl);
    } finally {
      window.clearTimeout(timeoutId);
      setDetectingLink(false);
    }

    if (resolved.licenseFound && resolved.permission && resolved.license.trim()) {
      commitAutoSource(resolved);
    } else {
      setPendingAutoSource(resolved);
      setProofInput('');
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingId) {
      void handleAutoAddFromLink(e);
      return;
    }

    const cleanTitle = title.trim();
    const cleanUrl = url.trim();
    const cleanLicense = license.trim();

    if (!cleanTitle) {
      setFormError('Title is required.');
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(cleanUrl)) {
      setFormError('Please enter a valid http:// or https:// source URL.');
      return;
    }
    if (!cleanLicense) {
      setFormError('License or permission reference is required.');
      return;
    }

    onChangeSources(
      sources.map((s) =>
        s.id === editingId
          ? {
              ...s,
              title: cleanTitle,
              url: cleanUrl,
              license: cleanLicense,
              permission,
              status,
              category,
              campaignKind: category === 'campaign' ? campaignKind : undefined,
              ...(s.campaignRules
                ? {
                    campaignRules: {
                      ...s.campaignRules,
                      campaignKind: category === 'campaign' ? campaignKind : undefined,
                    },
                  }
                : {}),
            }
          : s
      )
    );
    onNotify(`Updated source "${cleanTitle}".`, 'success');
    resetForm();
    setShowForm(false);
  }

  function handleTogglePermission(id: string) {
    onChangeSources(
      sources.map((s) => (s.id === id ? { ...s, permission: !s.permission } : s))
    );
  }

  function handleStatusChange(id: string, nextStatus: SourceStatus) {
    onChangeSources(sources.map((s) => (s.id === id ? { ...s, status: nextStatus } : s)));
  }

  function handleDelete(item: SourceItem) {
    onChangeSources(sources.filter((s) => s.id !== item.id));
    onNotify(`Removed source "${item.title}".`, 'info');
  }

  function handleSaveCampaignSource(nextSource: SourceItem, isUpdate: boolean) {
    if (isUpdate) {
      onChangeSources(sources.map((s) => (s.id === nextSource.id ? nextSource : s)));
      onNotify(`Updated campaign rules for "${nextSource.title}".`, 'success');
    } else {
      onChangeSources([nextSource, ...sources]);
      onNotify(
        nextSource.permission
          ? `Added campaign "${nextSource.title}" to queue.`
          : `Added "${nextSource.title}" as BLOCKED pending rule verification.`,
        nextSource.permission ? 'success' : 'info'
      );
    }
  }

  function handleExportQueue() {
    const queue = sources.map(({ id, url: u, title: t, license: l, permission: p, status: st }) => ({
      id,
      url: u,
      title: t,
      license: l,
      permission: p,
      status: st,
    }));
    downloadJson('queue.json', queue);
    onNotify(`Exported ${queue.length} sources to queue.json.`, 'success');
  }

  async function handleImportQueue(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await readJsonFile(file);
      if (!Array.isArray(parsed)) {
        throw new Error('queue.json must be a JSON array.');
      }
      const imported: SourceItem[] = parsed
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .map((row, index) => ({
          id: String(row.id ?? `imp-${index + 1}`),
          title: String(row.title ?? row.url ?? `Imported source ${index + 1}`),
          url: String(row.url ?? ''),
          license: String(row.license ?? 'Verify license before use'),
          permission: Boolean(row.permission),
          status: (
            row.status === 'used' || row.status === 'review' ? row.status : 'new'
          ) as SourceStatus,
          createdAt: new Date().toISOString(),
        }))
        .filter((row) => /^https?:\/\//i.test(row.url));

      if (imported.length === 0) {
        throw new Error('No valid source rows with http/https URLs found.');
      }
      onChangeSources(imported);
      onNotify(`Imported ${imported.length} sources from ${file.name}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to import queue.json', 'error');
    } finally {
      e.target.value = '';
    }
  }

  const permittedNewCount = sources.filter((s) => s.permission && s.status === 'new').length;
  const blockedCount = sources.filter((s) => !s.permission).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
            {copy.sourcesTitle}
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {copy.sourcesSubtitle}{' '}
            <span dir="ltr" className="font-mono tabular-nums">
              ({permittedNewCount} new · {blockedCount} blocked)
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportQueue}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.importQueue}
          </button>
          <button
            type="button"
            onClick={handleExportQueue}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.exportQueue}
          </button>
          <button
            type="button"
            onClick={() => {
              setInspectingSource(null);
              setCampaignModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E8590C]/40 bg-[#E8590C]/8 hover:bg-[#E8590C]/15 text-xs font-semibold text-[#E8590C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            {copy.importCampaign}
          </button>
          <button
            type="button"
            onClick={() => {
              if (showForm && !editingId) {
                setShowForm(false);
              } else {
                resetForm();
                setShowForm(true);
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {copy.addSource}
          </button>
        </div>
      </div>

      {/* Add / Edit Source Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-50">
              {editingId ? copy.editSourceHeading : copy.addPermittedSourceHeading}
            </h2>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
            >
              {copy.cancel}
            </button>
          </div>

          {formError && (
            <div role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
              {formError}
            </div>
          )}

          {editingId ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="source-title" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {copy.sourceTitleLabel}
                  </label>
                  <input
                    id="source-title"
                    type="text"
                    dir="auto"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Debate ep. 4 — Science & Philosophy"
                    className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>

                <div>
                  <label htmlFor="source-url" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {copy.sourceUrlLabel}
                  </label>
                  <input
                    id="source-url"
                    type="url"
                    dir="ltr"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-left text-neutral-900 dark:text-neutral-100"
                  />
                </div>

                <div>
                  <label htmlFor="source-license" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {copy.sourceLicenseLabel}
                  </label>
                  <input
                    id="source-license"
                    type="text"
                    dir="auto"
                    value={license}
                    onChange={(e) => setLicense(e.target.value)}
                    placeholder="Content Rewards campaign / CC-BY"
                    className="bidi-text w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>

                <div>
                  <label htmlFor="source-status" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {copy.colStatus}
                  </label>
                  <select
                    id="source-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as SourceStatus)}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="new">new</option>
                    <option value="used">used</option>
                    <option value="review">review</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="source-category" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {isAr ? 'الفئة' : 'Category'}
                  </label>
                  <select
                    id="source-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SourceCategory)}
                    className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="debate">{isAr ? 'نقاش (Debate)' : 'Debate'}</option>
                    <option value="campaign">{isAr ? 'حملة (Campaign)' : 'Campaign'}</option>
                  </select>
                </div>

                {category === 'campaign' && (
                  <div>
                    <label htmlFor="source-campaign-kind" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      {isAr ? 'نوع الحملة' : 'Campaign type'}
                    </label>
                    <select
                      id="source-campaign-kind"
                      value={campaignKind}
                      onChange={(e) => setCampaignKind(e.target.value as CampaignKind)}
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                    >
                      <option value="clipping">{isAr ? 'قصّ (Clipping)' : 'Clipping'}</option>
                      <option value="ugc">{isAr ? 'محتوى مبدع (UGC)' : 'UGC'}</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
                <label className="inline-flex items-center gap-2.5 text-sm text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={permission}
                    onChange={(e) => setPermission(e.target.checked)}
                    className="w-4 h-4 accent-[#E8590C]"
                  />
                  {copy.permissionCheckbox}
                </label>

                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copy.saveChanges}
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {copy.linkOnlyHint}
              </p>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="source-url"
                  type="url"
                  dir="ltr"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setFormError(null);
                    if (pendingAutoSource) setPendingAutoSource(null);
                  }}
                  placeholder="https://www.youtube.com/watch?v=... or campaign link"
                  aria-label={copy.sourceUrlLabel}
                  className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-sm font-mono text-left text-neutral-900 dark:text-neutral-100"
                />
                <button
                  type="submit"
                  disabled={detectingLink}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {detectingLink ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  )}
                  {copy.autoAddFromLink}
                </button>
              </div>

              {pendingAutoSource && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        {copy.licenseMissingTitle}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
                        <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                          {pendingAutoSource.title}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] text-[10px] font-mono">
                          {pendingAutoSource.topicTag}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-[10px] font-mono">
                          status: {pendingAutoSource.status}
                        </span>
                        {(pendingAutoSource.campaignRules.referenceMaterials?.length ?? 0) > 0 && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-[#15171A] border border-neutral-200 dark:border-neutral-700 text-[10px] font-mono">
                            <Paperclip className="w-2.5 h-2.5" aria-hidden="true" />
                            {pendingAutoSource.campaignRules.referenceMaterials!.length} ref
                            {pendingAutoSource.campaignRules.referenceMaterials!.length === 1 ? '' : 's'}
                          </span>
                        )}
                        {pendingAutoSource.campaignRules.referenceMaterials?.some((r) => r.isSourceFootage) && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[10px] font-semibold">
                            Source footage req
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="source-proof-input"
                      className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300 mb-1"
                    >
                      {copy.sourceLicenseLabel}
                    </label>
                    <input
                      id="source-proof-input"
                      type="text"
                      dir="auto"
                      value={proofInput}
                      onChange={(e) => setProofInput(e.target.value)}
                      placeholder={copy.provideProofPlaceholder}
                      className="bidi-text w-full px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-[#0D0E10] text-sm text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => commitAutoSource(pendingAutoSource, undefined, true)}
                      className="px-3.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#15171A] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                    >
                      {copy.skipProof}
                    </button>
                    <button
                      type="button"
                      disabled={!proofInput.trim()}
                      onClick={() => commitAutoSource(pendingAutoSource, proofInput.trim(), false)}
                      className="px-4 py-2 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {copy.saveWithProof}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto flex-1">
            <div className="relative w-full sm:max-w-xs">
              <Search className="w-4 h-4 text-neutral-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (smartMatchScores && !e.target.value.trim()) {
                    setSmartMatchScores(null);
                    setSmartMatchLabel(null);
                    setSmartMatchActive(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.shiftKey && search.trim()) {
                    e.preventDefault();
                    void runSemanticMatch({ queryText: search.trim(), label: search.trim() });
                  }
                }}
                placeholder={copy.searchSourcesPlaceholder}
                aria-label={copy.searchSourcesPlaceholder}
                className="w-full ps-9 pe-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] text-sm text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <input
              ref={matchMediaInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,audio/ogg,audio/mp4,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.ogg"
              onChange={handleMatchMediaFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={smartMatching}
              onClick={() => {
                if (search.trim()) {
                  void runSemanticMatch({ queryText: search.trim(), label: search.trim() });
                } else {
                  onNotify(
                    isAr
                      ? 'اكتب وصفاً في خانة البحث أو ارفع صورة/صوت للمطابقة الذكية.'
                      : 'Type a phrase in Search or attach an image/audio file to match by meaning.',
                    'info'
                  );
                }
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                smartMatchActive
                  ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              {smartMatching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              )}
              {isAr ? 'مطابقة ذكية' : 'Smart Match'}
            </button>
            <button
              type="button"
              disabled={smartMatching}
              onClick={() => matchMediaInputRef.current?.click()}
              title={isAr ? 'مطابقة بصورة أو مقطع صوتي' : 'Match sources using an image or audio clip'}
              aria-label={isAr ? 'مطابقة بصورة أو صوت' : 'Match sources using image or audio'}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-60"
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              <span className="hidden md:inline">{isAr ? 'بملف' : 'Media'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowWebSearch((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-semibold whitespace-nowrap cursor-pointer ${
                showWebSearch
                  ? 'border-[#E8590C] bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C]'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
              {isAr ? 'بحث Google' : 'Web Check'}
            </button>
            {smartMatchScores && (
              <button
                type="button"
                onClick={() => {
                  setSmartMatchScores(null);
                  setSmartMatchLabel(null);
                  setSmartMatchActive(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-neutral-100 dark:bg-neutral-800 text-[11px] font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
                {isAr ? 'إلغاء الترتيب' : 'Clear match'}: {smartMatchLabel}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 overflow-x-auto">
            {([
              { id: 'all', label: `${copy.allTab} (${sources.length})` },
              {
                id: 'debate',
                label: isAr
                  ? `نقاشات (${categoryCounts.debates})`
                  : `Debates (${categoryCounts.debates})`,
              },
              {
                id: 'campaign_clipping',
                label: isAr
                  ? `قصّ (${categoryCounts.clipping})`
                  : `Clipping (${categoryCounts.clipping})`,
              },
              {
                id: 'campaign_ugc',
                label: isAr
                  ? `UGC (${categoryCounts.ugc})`
                  : `UGC (${categoryCounts.ugc})`,
              },
            ] as const).map((tab) => {
              const active = categoryFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`source-cat-tab-${tab.id}`}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#E8590C] text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 overflow-x-auto">
            {([
              { id: 'all', label: copy.allTab },
              { id: 'new', label: isAr ? 'جديد' : 'New' },
              { id: 'used', label: isAr ? 'مستخدم' : 'Used' },
              { id: 'review', label: copy.reviewTab },
              { id: 'blocked', label: copy.blockedLabel },
            ] as const).map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#1D2025] text-neutral-900 dark:text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
            {isAr
              ? 'مرتبة تلقائياً: النقاشات تستخدم الفيديو المتاح لإيجاد اللحظات · الحملات بدون فيديو تولّد فيديو بالذكاء الاصطناعي.'
              : 'Auto-sorted: Debates use available videos to find moments · Campaigns without video generate one with AI.'}
          </p>
        </div>
        {showWebSearch && (
          <SearchGroundingPanel
            initialQuery={search.trim()}
            isAr={isAr}
            onClose={() => setShowWebSearch(false)}
          />
        )}
      </div>

      {/* Sources Table */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#15171A] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
              <tr>
                <th className="px-4 py-3 text-start">{copy.colTitleUrl}</th>
                <th className="px-4 py-3 text-start">{copy.colLicense}</th>
                <th className="px-4 py-3 text-start">{copy.colPermission}</th>
                <th className="px-4 py-3 text-start">{copy.colStatus}</th>
                <th className="px-4 py-3 text-end">{copy.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/80 dark:divide-neutral-800/80">
              {filteredSources.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
                    {copy.noSourcesMatch}
                  </td>
                </tr>
              ) : (
                filteredSources.flatMap((item, idx) => {
                  const clipCount = clipCountBySource.get(item.id) ?? 0;
                  const workflow = resolveSourceWorkflowAction(item, clipCount);
                  const prevCat =
                    idx > 0 ? classifySourceCategory(filteredSources[idx - 1]) : null;
                  const showGroupHeader =
                    !smartMatchScores && categoryFilter === 'all' && workflow.category !== prevCat;
                  const groupCount = filteredSources.filter(
                    (s) => classifySourceCategory(s) === workflow.category
                  ).length;

                  const rows = [];
                  if (showGroupHeader) {
                    rows.push(
                      <tr
                        key={`group-${workflow.category}`}
                        id={`source-group-${workflow.category}`}
                        className="bg-neutral-100/80 dark:bg-neutral-900/80 border-y border-neutral-200 dark:border-neutral-800"
                      >
                        <td colSpan={5} className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300">
                          {workflow.category === 'debate'
                            ? isAr
                              ? `نقاشات (${groupCount}) — استخدام الفيديوهات المتاحة لاستخراج اللحظات`
                              : `Debates (${groupCount}) — Use available videos to find moments`
                            : isAr
                              ? `حملات (${groupCount}) — استخدام الوسائط المتاحة أو توليد فيديو عند عدم وجودها`
                              : `Campaigns (${groupCount}) — Use fetched media when available, or AI otherwise`}
                        </td>
                      </tr>
                    );
                  }

                  rows.push(
                    <tr
                      key={item.id}
                      data-source-category={workflow.category}
                      className={`transition-colors ${
                        !item.permission
                          ? 'bg-red-50/40 dark:bg-red-950/15'
                          : 'hover:bg-neutral-50/70 dark:hover:bg-neutral-900/30'
                      }`}
                    >
                      <td className="px-4 py-3.5 max-w-[300px]">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                              workflow.studioWorkflow === 'debate'
                                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900/60'
                                : workflow.studioWorkflow === 'campaign_ugc'
                                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-900/60'
                                  : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-900/60'
                            }`}
                          >
                            {workflow.studioWorkflow === 'debate'
                              ? isAr
                                ? 'نقاش'
                                : 'Debate'
                              : workflow.studioWorkflow === 'campaign_ugc'
                                ? 'UGC'
                                : isAr
                                  ? 'قصّ'
                                  : 'Clipping'}
                          </span>
                          <div dir="auto" className="bidi-text font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                            {item.title}
                          </div>
                        </div>
                        <div dir="ltr" className="text-xs font-mono text-neutral-500 dark:text-neutral-400 truncate mt-0.5 [text-align:inherit]">
                          {item.url}
                        </div>
                        {(() => {
                          const about = summarizeSourceSubject(
                            item,
                            campaignTopics,
                            isAr ? 'ar' : 'en'
                          );
                          return (
                            <p
                              dir="auto"
                              title={about.summary}
                              className="bidi-text text-[11px] text-neutral-600 dark:text-neutral-400 line-clamp-1 mt-0.5"
                            >
                              {isAr ? 'حول: ' : 'About: '}
                              {about.summary}
                            </p>
                          );
                        })()}
                        {item.permission && (
                          workflow.hasVideo ? (
                            <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                              <Film className="w-2.5 h-2.5" aria-hidden="true" />
                              {workflow.hasDirectVideoUrl
                                ? isAr
                                  ? 'فيديو متاح'
                                  : 'Video available'
                                : ''}
                              {workflow.hasDirectVideoUrl && clipCount > 0 ? ' · ' : ''}
                              {clipCount > 0 ? `${clipCount} ${clipCount === 1 ? 'clip' : 'clips'}` : ''}
                            </span>
                          ) : (
                            <span className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                              <Film className="w-2.5 h-2.5" aria-hidden="true" />
                              {copy.noVideoYet}
                            </span>
                          )
                        )}
                        {(smartMatchScores?.[item.id] !== undefined || decisionBySource[item.id]) && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {smartMatchScores?.[item.id] !== undefined && (
                              <span
                                dir="ltr"
                                className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#E8590C]/10 border border-[#E8590C]/30 text-[#C2410C] dark:text-[#FB923C] text-[10px] font-mono font-semibold"
                              >
                                {smartMatchScores[item.id]}% match
                              </span>
                            )}
                            {decisionBySource[item.id] && (
                              <AiDecisionBadge verdict={decisionBySource[item.id]} isAr={isAr} compact />
                            )}
                          </div>
                        )}
                      </td>

                    <td className="px-4 py-3.5 max-w-[240px]">
                      <div dir="auto" className="bidi-text text-xs text-neutral-700 dark:text-neutral-300 truncate">
                        {item.license}
                      </div>
                      {item.campaignRules && (
                        <button
                          type="button"
                          onClick={() => {
                            setInspectingSource(item);
                            setCampaignModalOpen(true);
                          }}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#E8590C] hover:underline cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                          {item.campaignRules.checks.length} checks
                          {item.campaignRules.cpmUsd ? ` · $${item.campaignRules.cpmUsd.toFixed(2)} CPM` : ''}
                          {(item.campaignRules.referenceMaterials?.length ?? 0) > 0
                            ? ` · ${item.campaignRules.referenceMaterials!.length} ref${item.campaignRules.referenceMaterials!.length === 1 ? '' : 's'}`
                            : ''}
                          {item.campaignRules.referenceMaterials?.some((r) => r.isSourceFootage)
                            ? ' · footage req'
                            : ''}
                        </button>
                      )}
                      {(() => {
                        const linked = campaignTopics.filter((t) => t.sourceId === item.id);
                        if (linked.length === 0) return null;
                        return (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {linked.map((t) => (
                              <span
                                key={t.id}
                                dir="ltr"
                                className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#E8590C]/10 text-[#C2410C] dark:text-[#FB923C] text-[10px] font-mono font-medium"
                              >
                                {t.tag}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleTogglePermission(item.id)}
                        aria-label={`Toggle permission for ${item.title}`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer ${
                          item.permission
                            ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                            : 'text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-950/80 hover:bg-red-200 dark:hover:bg-red-900/70'
                        }`}
                      >
                        {item.permission ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            {copy.permittedLabel}
                          </>
                        ) : (
                          <>
                            <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            {copy.blockedSourceLabel}
                          </>
                        )}
                      </button>
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <select
                        aria-label={`Status for ${item.title}`}
                        value={item.status}
                        onChange={(e) => handleStatusChange(item.id, e.target.value as SourceStatus)}
                        className="px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0D0E10] text-xs font-mono text-neutral-800 dark:text-neutral-200"
                      >
                        <option value="new">new</option>
                        <option value="used">used</option>
                        <option value="review">review</option>
                      </select>
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap text-end">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleScoreSource(item)}
                          disabled={scoringSourceId === item.id}
                          aria-label={`AI score ${item.title}`}
                          title={isAr ? 'تقييم المصدر بالذكاء الاصطناعي' : 'Score source with Decision AI'}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-[#E8590C] hover:bg-[#E8590C]/10 disabled:opacity-50 cursor-pointer"
                        >
                          {scoringSourceId === item.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Gauge className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInspectingSource(item);
                            setCampaignModalOpen(true);
                          }}
                          aria-label={`Check campaign rules for ${item.title}`}
                          title={copy.checkRules}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-[#E8590C] hover:bg-[#E8590C]/10 cursor-pointer"
                        >
                          <ShieldCheck className="w-4 h-4" />
                        </button>
                        {item.permission && onOpenSlideshowForSource && (
                          <button
                            type="button"
                            onClick={() => onOpenSlideshowForSource(item)}
                            aria-label={`Create slideshow for ${item.title}`}
                            title={
                              workflow.hasReferenceMedia
                                ? isAr
                                  ? 'بناء سلايدشو من صور الحملة (بدون AI)'
                                  : 'Build slideshow from campaign media (no AI)'
                                : isAr
                                  ? 'مولّد السلايدشو 9:16'
                                  : 'Generate 9:16 slideshow'
                            }
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-[#E8590C] hover:bg-[#E8590C]/10 cursor-pointer"
                          >
                            <GalleryHorizontalEnd className="w-4 h-4" />
                          </button>
                        )}
                        {item.permission && onGenerateVideoForSource && (
                          workflow.recommendedAction === 'generate_video' ? (
                            <button
                              type="button"
                              onClick={() => onGenerateVideoForSource(item)}
                              aria-label={
                                workflow.hasReferenceMedia
                                  ? `Build video from media for ${item.title}`
                                  : `Generate AI video for ${item.title}`
                              }
                              title={isAr ? workflow.reasonAr : workflow.reason}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                                workflow.hasReferenceMedia
                                  ? 'bg-emerald-700 hover:bg-emerald-800'
                                  : 'bg-[#E8590C] hover:bg-[#D04E09]'
                              }`}
                            >
                              <Film className="w-3 h-3" aria-hidden="true" />
                              {workflow.hasReferenceMedia
                                ? isAr
                                  ? 'من الوسائط'
                                  : 'Build from Media'
                                : copy.aiVideo}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onGenerateVideoForSource(item)}
                              aria-label={
                                workflow.hasReferenceMedia
                                  ? `Build video from media for ${item.title}`
                                  : `Generate AI video for ${item.title}`
                              }
                              title={
                                workflow.hasReferenceMedia
                                  ? isAr
                                    ? 'بناء فيديو من وسائط الحملة'
                                    : 'Build video from campaign media'
                                  : copy.generateAiVideo
                              }
                              className="p-1.5 rounded-lg text-neutral-500 hover:text-[#E8590C] hover:bg-[#E8590C]/10 cursor-pointer"
                            >
                              <Film className="w-4 h-4" />
                            </button>
                          )
                        )}
                        {item.permission && (
                          workflow.recommendedAction === 'find_moments' ? (
                            <button
                              type="button"
                              onClick={() => onFindMomentsForSource(item.id)}
                              aria-label={`Find moments in ${item.title}`}
                              title={isAr ? workflow.reasonAr : workflow.reason}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] text-white text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" aria-hidden="true" />
                              {copy.findMoments}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onFindMomentsForSource(item.id)}
                              aria-label={`Find moments in ${item.title}`}
                              title={copy.findMoments}
                              className="p-1.5 rounded-lg text-[#E8590C] hover:bg-[#E8590C]/10 cursor-pointer"
                            >
                              <Sparkles className="w-4 h-4" />
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          aria-label={`Edit ${item.title}`}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-800 cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          aria-label={`Delete ${item.title}`}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-red-700 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                  return rows;
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {campaignModalOpen && (
        <CampaignImportModal
          initialSource={inspectingSource}
          onClose={() => {
            setCampaignModalOpen(false);
            setInspectingSource(null);
          }}
          onSaveSource={handleSaveCampaignSource}
          onOpenVideoGenerator={onGenerateVideoForSource}
          onSaveAndBuildFromMedia={onSaveAndBuildFromMedia}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
