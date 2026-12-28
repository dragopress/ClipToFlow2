import { useState } from 'react';
import { ExternalLink, Globe, Loader2, Search, X } from 'lucide-react';
import type { SearchGroundingResult } from '../utils/aiHelpers';

interface SearchGroundingPanelProps {
  initialQuery?: string;
  context?: string;
  isAr?: boolean;
  onClose?: () => void;
  placeholder?: string;
}

export function SearchGroundingPanel({
  initialQuery = '',
  context = '',
  isAr = false,
  onClose,
  placeholder,
}: SearchGroundingPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SearchGroundingResult | null>(null);

  async function runSearch(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = query.trim();
    if (!clean) {
      setError(
        isAr ? 'اكتب سؤالاً أو اسم حملة للبحث.' : 'Enter a topic, claim, or campaign name to check.'
      );
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/search-grounding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: clean, context }),
      });
      const payload = (await res.json().catch(() => ({}))) as Partial<SearchGroundingResult> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || `Search check failed (HTTP ${res.status}).`);
      }
      setData({
        answer: String(payload.answer ?? ''),
        sources: Array.isArray(payload.sources) ? payload.sources : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Search check failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/75 dark:bg-[#0D0E10]/70 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
          <Globe className="w-3.5 h-3.5 text-[#E8590C]" aria-hidden="true" />
          {isAr ? 'التحقق عبر بحث Google المباشر' : 'Live Google Search Check'}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق البحث' : 'Close search check'}
            className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <form onSubmit={runSearch} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          dir="auto"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setError(null);
          }}
          placeholder={
            placeholder ??
            (isAr
              ? 'مثال: هل هذه المعلومة أو الحملة موثقة؟'
              : 'e.g. Latest updates on this topic or campaign rules...')
          }
          className="bidi-text flex-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-xs text-neutral-900 dark:text-neutral-100"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E8590C] hover:bg-[#D04E09] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {isAr ? 'تحقق الآن' : 'Search Web'}
        </button>
      </form>

      {error && (
        <p role="alert" className="text-[11px] text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      {data && (
        <div className="space-y-2 pt-1">
          <p
            dir="auto"
            className="bidi-text text-xs text-neutral-700 dark:text-neutral-200 whitespace-pre-line leading-relaxed"
          >
            {data.answer}
          </p>
          {data.sources.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-neutral-200/70 dark:border-neutral-800">
              {data.sources.map((src) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#15171A] text-[10px] font-medium text-neutral-700 dark:text-neutral-300 hover:border-[#E8590C]/60 hover:text-[#E8590C] max-w-[220px]"
                >
                  <span className="truncate">{src.title}</span>
                  <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
