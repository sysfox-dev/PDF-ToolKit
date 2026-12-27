import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { ChevronDown, ChevronUp, Loader2, Search, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import { SearchIndexEngine, sharedSearchEngine } from '@/engine/searchEngine';
import type { SearchMatch } from '@/types/pdf';

export interface SearchBarProps {
  docId: string;
  revision: number;
  pdfDoc: PDFDocumentProxy | null;
  engine?: SearchIndexEngine;
  className?: string;
}

export function SearchBar({
  docId,
  revision,
  pdfDoc,
  engine = sharedSearchEngine,
  className = '',
}: SearchBarProps) {
  const locale = useAppStore((s) => s.locale);
  const searchOpen = useAppStore((s) => s.searchOpen);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const searchCaseSensitive = useAppStore((s) => s.searchCaseSensitive);
  const searchMatches = useAppStore((s) => s.searchMatches);
  const activeSearchIndex = useAppStore((s) => s.activeSearchIndex);

  const setSearchOpen = useAppStore((s) => s.setSearchOpen);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const setSearchCaseSensitive = useAppStore((s) => s.setSearchCaseSensitive);
  const setSearchMatches = useAppStore((s) => s.setSearchMatches);
  const nextSearchMatch = useAppStore((s) => s.nextSearchMatch);
  const prevSearchMatch = useAppStore((s) => s.prevSearchMatch);

  const t = useT(locale);
  const inputRef = useRef<HTMLInputElement>(null);

  const [wholeWord, setWholeWord] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [progress, setProgress] = useState<{ indexed: number; total: number } | null>(null);
  const [regexError, setRegexError] = useState<string | null>(null);

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [searchOpen]);

  // Run incremental search with abort cancellation whenever query/options change
  useEffect(() => {
    if (!searchOpen || !pdfDoc) return;
    if (!searchQuery.trim()) {
      setSearchMatches([]);
      setRegexError(null);
      setIndexing(false);
      setProgress(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIndexing(true);
      setRegexError(null);
      void engine
        .indexAndSearch({
          docId,
          revision,
          pdfDoc,
          query: searchQuery,
          options: {
            caseSensitive: searchCaseSensitive,
            wholeWord,
            regex: regexMode,
          },
          signal: controller.signal,
          onProgress: (ev) => {
            if (controller.signal.aborted) return;
            setSearchMatches(ev.matches);
            setProgress({ indexed: ev.indexedPages, total: ev.totalPages });
            if (ev.error) setRegexError(ev.error);
            if (ev.done) setIndexing(false);
          },
        })
        .catch(() => {
          if (!controller.signal.aborted) setIndexing(false);
        });
    }, 120);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    docId,
    engine,
    pdfDoc,
    regexMode,
    revision,
    searchCaseSensitive,
    searchOpen,
    searchQuery,
    setSearchMatches,
    wholeWord,
  ]);

  if (!searchOpen) return null;

  const handleClose = () => {
    setSearchOpen(false);
    setSearchMatches([]);
  };

  const counterText = !searchQuery.trim()
    ? ''
    : searchMatches.length > 0
      ? `${activeSearchIndex + 1} / ${searchMatches.length}`
      : indexing
        ? t.search.indexing
        : t.search.noResults;

  return (
    <div
      className={`absolute top-3 right-4 z-40 flex flex-col gap-1 rounded-xl border px-2.5 py-2 ${className}`}
      style={{
        backgroundColor: 'var(--bg-surface-elevated)',
        borderColor: 'var(--border-default)',
        boxShadow: 'var(--shadow-popover)',
      }}
      data-testid="search-bar"
    >
      <div className="flex items-center gap-1.5">
        <Search size={14} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (e.shiftKey) prevSearchMatch();
              else nextSearchMatch();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              handleClose();
            }
          }}
          placeholder={t.search.placeholder}
          className="h-6 w-44 bg-transparent text-xs outline-none sm:w-52"
          style={{ color: 'var(--text-primary)' }}
          data-testid="search-input"
        />

        {/* Match counter */}
        <span
          className="flex min-w-[54px] items-center justify-end gap-1 text-[10.5px] tabular-nums"
          style={{ color: 'var(--text-muted)' }}
          data-testid="search-counter"
        >
          {indexing && <Loader2 size={10} className="animate-spin" />}
          {counterText}
        </span>

        {/* Toggle chips: Aa, \b, .* */}
        <div
          className="flex items-center gap-0.5 border-l pl-1.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            className="shell-icon-btn h-6 px-1.5 font-mono text-[10.5px] font-medium"
            data-active={searchCaseSensitive}
            onClick={() => setSearchCaseSensitive(!searchCaseSensitive)}
            title={t.search.caseSensitive}
            aria-label={t.search.caseSensitive}
            data-testid="search-toggle-case"
          >
            Aa
          </button>
          <button
            type="button"
            className="shell-icon-btn h-6 px-1.5 font-mono text-[10.5px] font-medium"
            data-active={wholeWord}
            onClick={() => setWholeWord((v) => !v)}
            title={t.search.wholeWord}
            aria-label={t.search.wholeWord}
            data-testid="search-toggle-word"
          >
            \b
          </button>
          <button
            type="button"
            className="shell-icon-btn h-6 px-1.5 font-mono text-[10.5px] font-medium"
            data-active={regexMode}
            onClick={() => setRegexMode((v) => !v)}
            title={t.search.regex}
            aria-label={t.search.regex}
            data-testid="search-toggle-regex"
          >
            .*
          </button>
        </div>

        {/* Prev / Next / Close */}
        <div
          className="flex items-center gap-0.5 border-l pl-1"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            className="shell-icon-btn h-6 w-6"
            disabled={searchMatches.length === 0}
            onClick={prevSearchMatch}
            title={t.search.prev}
            aria-label={t.search.prev}
            data-testid="search-prev-btn"
          >
            <ChevronUp size={13} />
          </button>
          <button
            type="button"
            className="shell-icon-btn h-6 w-6"
            disabled={searchMatches.length === 0}
            onClick={nextSearchMatch}
            title={t.search.next}
            aria-label={t.search.next}
            data-testid="search-next-btn"
          >
            <ChevronDown size={13} />
          </button>
          <button
            type="button"
            className="shell-icon-btn h-6 w-6"
            onClick={handleClose}
            title={t.search.close}
            aria-label={t.search.close}
            data-testid="search-close-btn"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {regexError && (
        <div
          className="rounded px-2 py-0.5 text-[10.5px]"
          style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
          role="alert"
        >
          {regexError}
        </div>
      )}

      {indexing && progress && progress.total > 1 && (
        <div className="flex items-center gap-2">
          <div
            className="h-1 flex-1 overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--bg-input)' }}
          >
            <div
              className="h-full transition-all"
              style={{
                width: `${Math.round((progress.indexed / progress.total) * 100)}%`,
                backgroundColor: 'var(--accent)',
              }}
            />
          </div>
          <span className="text-[9.5px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {progress.indexed}/{progress.total}
          </span>
        </div>
      )}
    </div>
  );
}

export interface SearchHighlightOverlayProps {
  pageIndex: number;
  width: number;
  height: number;
  matches?: SearchMatch[];
  activeMatchIndex?: number;
}

/**
 * Renders translucent search match highlight rectangles over a single PDF page.
 */
export function SearchHighlightOverlay({
  pageIndex,
  width,
  height,
  matches: propMatches,
  activeMatchIndex: propActiveIndex,
}: SearchHighlightOverlayProps) {
  const storeMatches = useAppStore((s) => s.searchMatches);
  const storeActiveIndex = useAppStore((s) => s.activeSearchIndex);

  const matches = propMatches ?? storeMatches;
  const activeIndex = propActiveIndex ?? storeActiveIndex;
  const activeMatch = activeIndex >= 0 ? matches[activeIndex] : undefined;

  const pageMatches = matches.filter((m) => m.pageIndex === pageIndex && m.rects?.length);
  if (pageMatches.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ width, height }}
      data-testid={`search-highlights-p${pageIndex + 1}`}
    >
      {pageMatches.map((match) => {
        const isActive = activeMatch?.id === match.id;
        return match.rects!.map((rect, idx) => (
          <div
            key={`${match.id}-${idx}`}
            className="absolute rounded-[2px]"
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
              backgroundColor: isActive
                ? 'rgba(249, 115, 22, 0.45)'
                : 'rgba(250, 204, 21, 0.38)',
              boxShadow: isActive ? '0 0 0 1px rgba(234, 88, 12, 0.85)' : 'none',
            }}
            data-active={isActive ? 'true' : 'false'}
          />
        ));
      })}
    </div>
  );
}
