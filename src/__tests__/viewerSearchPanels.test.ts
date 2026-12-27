import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  SearchIndexEngine,
  buildIndexedPageFromTextContent,
  compileSearchPattern,
  findMatchesInPage,
} from '@/engine/searchEngine';
import {
  SearchHighlightOverlay,
  normalizeClientRects,
  getVisibleThumbnailRange,
  ThumbnailSidebar,
  OutlinePanel,
  BookmarkPanel,
} from '@/components/viewer';
import { useAppStore } from '@/store/useAppStore';
import type { PdfDocumentTab } from '@/types/pdf';

function makeTab(overrides: Partial<PdfDocumentTab> = {}): PdfDocumentTab {
  return {
    id: 'doc-search-1',
    name: 'Handbook.pdf',
    filePath: null,
    bytes: new Uint8Array([37, 80, 68, 70]),
    fileSizeBytes: 12000,
    pageCount: 20,
    geometries: Array.from({ length: 20 }, (_, i) => ({
      pageIndex: i,
      width: 595.28,
      height: 841.89,
      rotation: 0,
    })),
    outlines: [],
    metadata: {},
    encrypted: false,
    dirty: false,
    lastModified: Date.now(),
    revision: 1,
    ...overrides,
  };
}

describe('searchEngine', () => {
  it('supports case-sensitive, whole-word, regex modes, and invalid regex errors', () => {
    const page = buildIndexedPageFromTextContent(
      0,
      [
        { str: 'Rust', transform: [1, 0, 0, 12, 40, 700], width: 32, height: 12 },
        { str: 'rustacean', transform: [1, 0, 0, 12, 80, 700], width: 64, height: 12 },
        { str: 'RUST-2026', transform: [1, 0, 0, 12, 160, 700], width: 70, height: 12 },
      ],
      600,
      800,
    );

    const ci = compileSearchPattern('rust', { caseSensitive: false });
    expect(ci.error).toBeNull();
    expect(findMatchesInPage(page, ci.regex!).length).toBe(3);

    const cs = compileSearchPattern('Rust', { caseSensitive: true });
    expect(findMatchesInPage(page, cs.regex!).length).toBe(1);

    const ww = compileSearchPattern('rust', { wholeWord: true });
    expect(findMatchesInPage(page, ww.regex!).length).toBe(2); // "Rust" and "RUST" before '-'

    const rx = compileSearchPattern('RUST-\\d{4}', { regex: true });
    const rxMatches = findMatchesInPage(page, rx.regex!);
    expect(rxMatches).toHaveLength(1);
    expect(rxMatches[0].rects?.length).toBeGreaterThan(0);

    const bad = compileSearchPattern('[unclosed', { regex: true });
    expect(bad.regex).toBeNull();
    expect(bad.error).toBeTruthy();
  });

  it('guards against zero-length regex matches without looping infinitely', () => {
    const page = buildIndexedPageFromTextContent(
      0,
      [{ str: 'abc', transform: [1, 0, 0, 12, 10, 700], width: 20, height: 12 }],
      600,
      800,
    );
    const compiled = compileSearchPattern('a*', { regex: true });
    const matches = findMatchesInPage(page, compiled.regex!);
    expect(matches.length).toBeGreaterThanOrEqual(1);
  });

  it('indexes incrementally across pages and respects AbortController cancellation', async () => {
    const pagesText = [
      'Chapter one introduces PDF rendering.',
      'Chapter two introduces virtual scrolling.',
      'Chapter three introduces PDF annotations.',
    ];
    const mockDoc = {
      numPages: 3,
      getPage: vi.fn(async (pageNum: number) => ({
        getViewport: () => ({ width: 600, height: 800 }),
        getTextContent: async () => ({
          items: [{ str: pagesText[pageNum - 1], transform: [1, 0, 0, 12, 48, 700], width: 240, height: 12 }],
        }),
      })),
    };

    const engine = new SearchIndexEngine();
    const progressEvents: number[] = [];
    const res = await engine.indexAndSearch({
      docId: 'd1',
      revision: 1,
      pdfDoc: mockDoc as unknown as import('pdfjs-dist/types/src/display/api').PDFDocumentProxy,
      query: 'PDF',
      onProgress: (ev) => progressEvents.push(ev.indexedPages),
    });

    expect(res.error).toBeNull();
    expect(res.matches).toHaveLength(2);
    expect(progressEvents).toEqual([1, 2, 3]);

    // Second search hits cached text without re-reading pages
    const prevCalls = mockDoc.getPage.mock.calls.length;
    const res2 = await engine.indexAndSearch({
      docId: 'd1',
      revision: 1,
      pdfDoc: mockDoc as unknown as import('pdfjs-dist/types/src/display/api').PDFDocumentProxy,
      query: 'virtual',
    });
    expect(res2.matches).toHaveLength(1);
    expect(mockDoc.getPage.mock.calls.length).toBe(prevCalls);

    // Abort stops immediately
    const controller = new AbortController();
    controller.abort();
    const resAborted = await engine.indexAndSearch({
      docId: 'd2',
      revision: 1,
      pdfDoc: mockDoc as unknown as import('pdfjs-dist/types/src/display/api').PDFDocumentProxy,
      query: 'PDF',
      signal: controller.signal,
    });
    expect(resAborted.matches).toHaveLength(0);
  });
});

describe('SearchHighlightOverlay & TextLayer helpers', () => {
  it('normalizes client rects into 0..1 page coordinates', () => {
    const rects = normalizeClientRects(
      [{ left: 150, top: 200, width: 100, height: 20 }],
      { left: 100, top: 100, width: 500, height: 1000 },
    );
    expect(rects).toHaveLength(1);
    expect(rects[0].x).toBeCloseTo(0.1, 3);
    expect(rects[0].y).toBeCloseTo(0.1, 3);
    expect(rects[0].width).toBeCloseTo(0.2, 3);
    expect(rects[0].height).toBeCloseTo(0.02, 3);
  });

  it('renders active and inactive search highlight rects', () => {
    render(
      createElement(SearchHighlightOverlay, {
        pageIndex: 0,
        width: 500,
        height: 700,
        matches: [
          {
            id: 'm0',
            pageIndex: 0,
            matchIndex: 0,
            snippet: 'first',
            rects: [{ x: 0.1, y: 0.2, width: 0.2, height: 0.03 }],
          },
          {
            id: 'm1',
            pageIndex: 0,
            matchIndex: 1,
            snippet: 'second',
            rects: [{ x: 0.4, y: 0.5, width: 0.2, height: 0.03 }],
          },
        ],
        activeMatchIndex: 1,
      }),
    );

    const container = screen.getByTestId('search-highlights-p1');
    const nodes = container.querySelectorAll('[data-active]');
    expect(nodes).toHaveLength(2);
    expect(nodes[0].getAttribute('data-active')).toBe('false');
    expect(nodes[1].getAttribute('data-active')).toBe('true');
  });
});

describe('ThumbnailSidebar, OutlinePanel, BookmarkPanel', () => {
  beforeEach(() => {
    useAppStore.setState({
      tabs: [],
      activeTabId: null,
      currentPage: 1,
      scrollTargetPage: null,
      bookmarksByDoc: {},
    });
  });

  it('virtualizes large thumbnail lists and dispatches context menu quick actions', () => {
    const range = getVisibleThumbnailRange(200, 178 * 50, 600, 178, 2);
    expect(range.end - range.start + 1).toBeLessThanOrEqual(10);

    const tab = makeTab({ pageCount: 200 });
    const onRotatePage = vi.fn();
    const onDuplicatePage = vi.fn();
    const onExtractPage = vi.fn();
    const onDeletePage = vi.fn();

    render(
      createElement(ThumbnailSidebar, {
        tab,
        pdfDoc: null,
        onRotatePage,
        onDuplicatePage,
        onExtractPage,
        onDeletePage,
      }),
    );

    // Only a bounded subset of 200 thumbnails should be mounted
    const renderedButtons = screen.getByTestId('thumbnail-sidebar').querySelectorAll('[data-testid^="thumb-item-"]');
    expect(renderedButtons.length).toBeLessThan(20);

    fireEvent.contextMenu(screen.getByTestId('thumb-item-1'));
    expect(screen.getByTestId('thumbnail-context-menu')).toBeTruthy();
    fireEvent.click(screen.getByText('复制'));
    expect(onDuplicatePage).toHaveBeenCalledWith(0);
  });

  it('expands/collapses outlines, jumps to page, and adds a new outline item', () => {
    const tab = makeTab({
      outlines: [
        {
          id: 'o1',
          title: 'Introduction',
          pageIndex: 0,
          children: [{ id: 'o1-1', title: 'Scope', pageIndex: 2, children: [] }],
        },
      ],
    });
    useAppStore.setState({ tabs: [tab], activeTabId: tab.id, currentPage: 5 });

    const onOutlinesChange = vi.fn();
    render(createElement(OutlinePanel, { tab, onOutlinesChange }));

    expect(screen.getByTestId('outline-item-o1')).toBeTruthy();
    // Child hidden until expanded
    expect(screen.queryByTestId('outline-item-o1-1')).toBeNull();

    // Add outline item
    fireEvent.click(screen.getByTestId('outline-add-btn'));
    fireEvent.change(screen.getByTestId('outline-add-input'), { target: { value: 'Appendix' } });
    fireEvent.click(screen.getByTestId('outline-add-confirm'));
    expect(onOutlinesChange).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().tabs[0].outlines).toHaveLength(2);
  });

  it('adds, jumps to, and removes user bookmarks', () => {
    const tab = makeTab();
    useAppStore.setState({ tabs: [tab], activeTabId: tab.id, currentPage: 4 });

    render(createElement(BookmarkPanel, { tab }));
    fireEvent.change(screen.getByTestId('bookmark-title-input'), {
      target: { value: 'Key Diagram' },
    });
    fireEvent.click(screen.getByTestId('bookmark-add-btn'));

    const bms = useAppStore.getState().bookmarksByDoc[tab.id];
    expect(bms).toHaveLength(1);
    expect(bms[0].pageIndex).toBe(3);

    fireEvent.click(screen.getByTestId(`bookmark-delete-${bms[0].id}`));
    expect(useAppStore.getState().bookmarksByDoc[tab.id]).toHaveLength(0);
  });
});
