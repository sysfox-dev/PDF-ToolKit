import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import type { PdfRect, SearchMatch } from '@/types/pdf';

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  maxMatchesPerPage?: number;
  maxTotalMatches?: number;
}

export interface TextRunBox {
  str: string;
  start: number;
  end: number;
  /** Normalized 0..1 rect in top-left origin page space */
  rect: PdfRect;
}

export interface IndexedPageText {
  pageIndex: number;
  text: string;
  runs: TextRunBox[];
}

export interface CompiledSearchPattern {
  regex: RegExp | null;
  error: string | null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles a search query into a safe global RegExp supporting case-sensitive,
 * whole-word, and regex modes.
 */
export function compileSearchPattern(
  query: string,
  options: SearchOptions = {},
): CompiledSearchPattern {
  if (!query) return { regex: null, error: null };

  const flags = options.caseSensitive ? 'g' : 'gi';
  try {
    let source = options.regex ? query : escapeRegExp(query);
    if (options.wholeWord) {
      source = `\\b(?:${source})\\b`;
    }
    return { regex: new RegExp(source, flags), error: null };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : 'Invalid regular expression',
    };
  }
}

/**
 * Builds a searchable page text representation with normalized 0..1 character run rects
 * from a PDF.js `getTextContent()` result.
 */
export function buildIndexedPageFromTextContent(
  pageIndex: number,
  items: Array<{ str?: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean }>,
  pageWidth: number,
  pageHeight: number,
): IndexedPageText {
  const safeW = Math.max(1, pageWidth);
  const safeH = Math.max(1, pageHeight);
  const runs: TextRunBox[] = [];
  let text = '';

  for (const item of items) {
    const str = item.str ?? '';
    if (!str) {
      if (item.hasEOL && text.length > 0 && !text.endsWith('\n')) {
        text += '\n';
      }
      continue;
    }

    const start = text.length;
    text += str;
    const end = text.length;

    const tx = item.transform ?? [1, 0, 0, 1, 0, 0];
    const xPt = tx[4] ?? 0;
    const yBottomPt = tx[5] ?? 0;
    const fontHeight = Math.max(Math.abs(tx[3] ?? 0), Math.abs(item.height ?? 0), 8);
    const widthPt = Math.max(item.width ?? str.length * fontHeight * 0.5, 2);

    const rect: PdfRect = {
      x: Math.max(0, Math.min(1, xPt / safeW)),
      y: Math.max(0, Math.min(1, (safeH - yBottomPt - fontHeight) / safeH)),
      width: Math.max(0.002, Math.min(1, widthPt / safeW)),
      height: Math.max(0.004, Math.min(1, fontHeight / safeH)),
    };

    runs.push({ str, start, end, rect });

    if (item.hasEOL) {
      text += '\n';
    } else if (!str.endsWith(' ')) {
      text += ' ';
    }
  }

  return { pageIndex, text, runs };
}

function buildSnippet(text: string, matchStart: number, matchEnd: number, radius = 28): string {
  const from = Math.max(0, matchStart - radius);
  const to = Math.min(text.length, matchEnd + radius);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return `${prefix}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${suffix}`;
}

function computeMatchRects(runs: TextRunBox[], matchStart: number, matchEnd: number): PdfRect[] {
  const rects: PdfRect[] = [];
  for (const run of runs) {
    if (run.end <= matchStart) continue;
    if (run.start >= matchEnd) break;

    const runLen = Math.max(1, run.end - run.start);
    const localStart = Math.max(0, matchStart - run.start);
    const localEnd = Math.min(runLen, matchEnd - run.start);
    const fracStart = localStart / runLen;
    const fracWidth = Math.max(0.05, (localEnd - localStart) / runLen);

    rects.push({
      x: run.rect.x + run.rect.width * fracStart,
      y: run.rect.y,
      width: run.rect.width * fracWidth,
      height: run.rect.height,
    });
  }
  return rects;
}

/**
 * Finds all matches inside a single indexed page with normalized highlight rects.
 */
export function findMatchesInPage(
  page: IndexedPageText,
  pattern: RegExp,
  options: SearchOptions = {},
): SearchMatch[] {
  const maxPerPage = options.maxMatchesPerPage ?? 200;
  const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  const matches: SearchMatch[] = [];

  let m: RegExpExecArray | null;
  let localIdx = 0;
  while ((m = regex.exec(page.text)) !== null) {
    if (m[0].length === 0) {
      // Guard against zero-length regex infinite loops
      regex.lastIndex++;
      continue;
    }
    const start = m.index;
    const end = start + m[0].length;
    matches.push({
      id: `p${page.pageIndex}-m${localIdx}`,
      pageIndex: page.pageIndex,
      matchIndex: localIdx,
      snippet: buildSnippet(page.text, start, end),
      rects: computeMatchRects(page.runs, start, end),
    });
    localIdx++;
    if (localIdx >= maxPerPage) break;
  }
  return matches;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => resolve(), { timeout: 16 });
    } else {
      setTimeout(resolve, 0);
    }
  });
}

export interface SearchProgressEvent {
  indexedPages: number;
  totalPages: number;
  matches: SearchMatch[];
  done: boolean;
  error?: string | null;
}

/**
 * Incremental background per-page PDF text index & search runner.
 * Caches extracted page text so subsequent keystrokes stay instant.
 */
export class SearchIndexEngine {
  private readonly cache = new Map<string, IndexedPageText>();

  clear(): void {
    this.cache.clear();
  }

  invalidateDoc(docId: string): void {
    const prefix = `${docId}:`;
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) this.cache.delete(key);
    }
  }

  async indexAndSearch(params: {
    docId: string;
    revision: number;
    pdfDoc: PDFDocumentProxy;
    query: string;
    options?: SearchOptions;
    signal?: AbortSignal;
    onProgress?: (event: SearchProgressEvent) => void;
  }): Promise<{ matches: SearchMatch[]; error: string | null }> {
    const { docId, revision, pdfDoc, query, options = {}, signal, onProgress } = params;
    const maxTotal = options.maxTotalMatches ?? 1000;

    if (!query.trim()) {
      onProgress?.({ indexedPages: 0, totalPages: pdfDoc.numPages, matches: [], done: true });
      return { matches: [], error: null };
    }

    const compiled = compileSearchPattern(query, options);
    if (compiled.error || !compiled.regex) {
      onProgress?.({
        indexedPages: 0,
        totalPages: pdfDoc.numPages,
        matches: [],
        done: true,
        error: compiled.error,
      });
      return { matches: [], error: compiled.error };
    }

    const allMatches: SearchMatch[] = [];
    const totalPages = pdfDoc.numPages;

    for (let i = 0; i < totalPages; i++) {
      if (signal?.aborted) {
        return { matches: allMatches, error: null };
      }

      const key = `${docId}:r${revision}:p${i}`;
      let indexed = this.cache.get(key);
      if (!indexed) {
        const page = await pdfDoc.getPage(i + 1);
        const vp = page.getViewport({ scale: 1, rotation: 0 });
        const content = await page.getTextContent();
        indexed = buildIndexedPageFromTextContent(
          i,
          content.items as Array<{
            str?: string;
            transform?: number[];
            width?: number;
            height?: number;
            hasEOL?: boolean;
          }>,
          vp.width,
          vp.height,
        );
        this.cache.set(key, indexed);
      }

      const pageMatches = findMatchesInPage(indexed, compiled.regex, options);
      if (pageMatches.length > 0) {
        const remaining = maxTotal - allMatches.length;
        if (remaining > 0) {
          allMatches.push(...pageMatches.slice(0, remaining));
        }
      }

      // Report progress incrementally (every page up to 20, then every 4 pages to minimize renders)
      const shouldEmit = i + 1 === totalPages || i < 20 || (i + 1) % 4 === 0;
      if (shouldEmit) {
        onProgress?.({
          indexedPages: i + 1,
          totalPages,
          matches: allMatches.slice(),
          done: i + 1 === totalPages || allMatches.length >= maxTotal,
        });
      }

      if (allMatches.length >= maxTotal) break;

      // Yield between pages so main thread never blocks
      if ((i + 1) % 2 === 0 && i + 1 < totalPages) {
        await yieldToMainThread();
      }
    }

    return { matches: allMatches, error: null };
  }
}

export const sharedSearchEngine = new SearchIndexEngine();
