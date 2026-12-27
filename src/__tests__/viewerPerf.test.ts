import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  LruBitmapCache,
  estimateBitmapBytes,
  releaseSurface,
  type CacheableSurface,
} from '@/engine/lruCache';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import {
  PdfRenderEngine,
  RenderCancelledError,
  buildRenderCacheKey,
  clampDevicePixelRatio,
  getEffectiveRotation,
  getPageDisplayDimensions,
} from '@/engine/pdfRenderer';
import {
  buildVirtualLayout,
  computeFitScale,
  findCenterPage,
  findVisibleRowRange,
} from '@/components/viewer/virtualizer';
import { PerfHud } from '@/components/viewer/PerfHud';
import { useAppStore } from '@/store/useAppStore';
import type { PageGeometry } from '@/types/pdf';

function makeGeometries(count: number, width = 595.28, height = 841.89): PageGeometry[] {
  return Array.from({ length: count }, (_, i) => ({
    pageIndex: i,
    width,
    height,
    rotation: 0,
  }));
}

describe('LruBitmapCache', () => {
  it('evicts least-recently-used entries and calls close() on ImageBitmap-like surfaces', () => {
    const closeSpies = [vi.fn(), vi.fn(), vi.fn()];
    const cache = new LruBitmapCache<CacheableSurface>({ maxEntries: 2, maxBytes: 10 * 1024 * 1024 });

    const s1: CacheableSurface = { width: 100, height: 100, close: closeSpies[0] };
    const s2: CacheableSurface = { width: 100, height: 100, close: closeSpies[1] };
    const s3: CacheableSurface = { width: 100, height: 100, close: closeSpies[2] };

    cache.set('p1', s1);
    cache.set('p2', s2);
    // Touch p1 so p2 becomes least-recently-used
    expect(cache.get('p1')).toBe(s1);
    cache.set('p3', s3);

    expect(cache.has('p1')).toBe(true);
    expect(cache.has('p2')).toBe(false);
    expect(cache.has('p3')).toBe(true);
    expect(closeSpies[1]).toHaveBeenCalledTimes(1);
    expect(closeSpies[0]).not.toHaveBeenCalled();

    const stats = cache.getStats();
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(0);
    expect(stats.evictions).toBe(1);
    expect(stats.hitRate).toBe(100);
  });

  it('zeroes canvas width & height on eviction under byte budget', () => {
    const bytesPerSurface = estimateBitmapBytes(100, 100); // 40,000 bytes
    const cache = new LruBitmapCache<CacheableSurface>({
      maxEntries: 10,
      maxBytes: bytesPerSurface * 2,
    });

    const c1: CacheableSurface = { width: 100, height: 100 };
    const c2: CacheableSurface = { width: 100, height: 100 };
    const c3: CacheableSurface = { width: 100, height: 100 };

    cache.set('a', c1);
    cache.set('b', c2);
    cache.set('c', c3);

    // c1 evicted -> dimensions zeroed
    expect(c1.width).toBe(0);
    expect(c1.height).toBe(0);
    expect(cache.getStats().memoryBytes).toBe(bytesPerSurface * 2);

    // releaseSurface safely handles direct call
    releaseSurface(c2);
    expect(c2.width).toBe(0);
    expect(c2.height).toBe(0);
  });

  it('deletes entries by prefix and tracks hit/miss rate accurately', () => {
    const cache = new LruBitmapCache<CacheableSurface>({ maxEntries: 10, maxBytes: 1024 * 1024 });
    cache.set('docA:r1:p1', { width: 50, height: 50 });
    cache.set('docA:r1:p2', { width: 50, height: 50 });
    cache.set('docB:r1:p1', { width: 50, height: 50 });

    expect(cache.get('docA:r1:p1')).toBeDefined();
    expect(cache.get('missing')).toBeUndefined();
    expect(cache.getStats().hitRate).toBe(50);

    const removed = cache.deleteByPrefix('docA:');
    expect(removed).toBe(2);
    expect(cache.getStats().size).toBe(1);
    expect(cache.has('docB:r1:p1')).toBe(true);
  });
});

describe('pdfRenderer helpers', () => {
  it('builds deterministic cache keys and clamps DPR cleanly', () => {
    const key1 = buildRenderCacheKey({
      docId: 'd1',
      revision: 2,
      pageNumber: 5,
      scale: 1.254,
      rotation: 90,
      dpr: 2,
    });
    const key2 = buildRenderCacheKey({
      docId: 'd1',
      revision: 2,
      pageNumber: 5,
      scale: 1.251,
      rotation: 90,
      dpr: 2,
    });
    expect(key1).toBe(key2);
    expect(clampDevicePixelRatio(5)).toBe(2.5);
    expect(clampDevicePixelRatio(0.5)).toBe(1);
    expect(getEffectiveRotation(90, 270)).toBe(0);

    const dims = getPageDisplayDimensions(
      { pageIndex: 0, width: 600, height: 800, rotation: 0 },
      1,
      90,
    );
    expect(dims.width).toBe(800);
    expect(dims.height).toBe(600);
    expect(dims.rotation).toBe(90);
  });
});

describe('500-page virtualizer math', () => {
  it('keeps mounted page count strictly bounded on a 500-page continuous PDF', () => {
    const geos = makeGeometries(500);
    const layout = buildVirtualLayout({
      geometries: geos,
      scale: 1,
      viewMode: 'continuous',
      viewRotation: 0,
    });

    expect(layout.rows).toHaveLength(500);
    expect(layout.totalHeight).toBeGreaterThan(500 * 840);

    // Jump halfway down the 500-page document
    const midScroll = layout.rows[250].y;
    const range = findVisibleRowRange(layout.rows, midScroll, 800, 2);

    // At 800px viewport & 842px page height + ±2 overscan, only 5–7 pages should mount
    expect(range.pageIndices.length).toBeLessThanOrEqual(8);
    expect(range.pageIndices).toContain(250);
    expect(findCenterPage(layout.rows, midScroll, 800)).toBe(251);
  });

  it('supports two-page, two-page-cover, and single view modes', () => {
    const geos = makeGeometries(5);

    const twoPage = buildVirtualLayout({
      geometries: geos,
      scale: 1,
      viewMode: 'two-page',
      viewRotation: 0,
    });
    expect(twoPage.rows.map((r) => r.pages.length)).toEqual([2, 2, 1]);

    const cover = buildVirtualLayout({
      geometries: geos,
      scale: 1,
      viewMode: 'two-page-cover',
      viewRotation: 0,
    });
    expect(cover.rows.map((r) => r.pages.length)).toEqual([1, 2, 2]);

    const single = buildVirtualLayout({
      geometries: geos,
      scale: 1,
      viewMode: 'single',
      viewRotation: 0,
      currentPage: 3,
    });
    expect(single.rows).toHaveLength(1);
    expect(single.rows[0].pages[0].pageNumber).toBe(3);
  });

  it('computes fit-width and fit-page zoom scales accurately', () => {
    const geo: PageGeometry = { pageIndex: 0, width: 600, height: 800, rotation: 0 };
    const fitW = computeFitScale({
      geometry: geo,
      containerWidth: 948, // minus 48px padding = 900 -> 1.5x
      containerHeight: 700,
      mode: 'fit-width',
      viewMode: 'continuous',
      viewRotation: 0,
    });
    expect(fitW).toBeCloseTo(1.5, 2);

    const fitP = computeFitScale({
      geometry: geo,
      containerWidth: 948,
      containerHeight: 848, // minus 48px padding = 800 -> 1.0x
      mode: 'fit-page',
      viewMode: 'continuous',
      viewRotation: 0,
    });
    expect(fitP).toBeCloseTo(1.0, 2);
  });
});

describe('PerfHud', () => {
  beforeEach(() => {
    useAppStore.setState({
      perfHudVisible: true,
      perf: {
        lastOpenMs: 12.4,
        lastRenderMs: 18.2,
        avgRenderMs: 15.5,
        renderedPagesCount: 9,
        cachedPagesCount: 6,
        memoryEstimateMb: 24.5,
        fps: 60,
        activeWorkers: 1,
        sampleHistory: [12, 18, 22, 15],
      },
    });
  });

  it('renders performance telemetry and handles reset', () => {
    const onReset = vi.fn();
    render(
      createElement(PerfHud, {
        activeDomPages: 5,
        totalPages: 500,
        cacheHitRate: 83.3,
        onReset,
      }),
    );

    const hud = screen.getByTestId('perf-hud');
    expect(hud.className).toContain('bottom-10');
    expect(hud.className).not.toContain('top-14');
    expect(hud.textContent).toContain('60');
    expect(hud.textContent).toContain('5 / 500');
    expect(hud.textContent).toContain('24.5 MB');
    expect(hud.textContent).toContain('83.3%');

    fireEvent.click(screen.getByTestId('perf-hud-reset'));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().perf.renderedPagesCount).toBe(0);
  });

  it('stays hidden when perfHudVisible is false', () => {
    useAppStore.setState({ perfHudVisible: false });
    render(createElement(PerfHud));
    expect(screen.queryByTestId('perf-hud')).toBeNull();
  });
});

function makeMockCanvas(width = 200, height = 300) {
  return {
    width,
    height,
    getContext: () => ({
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    }),
  } as unknown as HTMLCanvasElement;
}

function makeMockDoc(
  getPageImpl: (pageNumber: number) => Promise<unknown>,
): PDFDocumentProxy {
  return {
    numPages: 10,
    getPage: vi.fn(getPageImpl),
  } as unknown as PDFDocumentProxy;
}

function makeMockPage(renderImpl?: () => { promise: Promise<void>; cancel: () => void }) {
  return {
    getViewport: ({ scale }: { scale: number }) => ({
      width: 200 * scale,
      height: 300 * scale,
    }),
    render: vi.fn(
      renderImpl ??
        (() => ({
          promise: Promise.resolve(),
          cancel: vi.fn(),
        })),
    ),
  };
}

describe('PdfRenderEngine slot lifecycle & cancellation', () => {
  it('releases concurrency slot when getPage rejects so subsequent tabs render', async () => {
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') return makeMockCanvas();
      return origCreateElement(tag);
    });

    try {
      const engine = new PdfRenderEngine({ maxConcurrent: 1 });
      const failingDoc = makeMockDoc(() => Promise.reject(new Error('Document destroyed')));
      const healthyDoc = makeMockDoc(() => Promise.resolve(makeMockPage()));

      await expect(
        engine.enqueue({
          key: 'tab1:r1:page:p1:s1:rot0:d1',
          doc: failingDoc,
          pageNumber: 1,
          scale: 1,
          rotation: 0,
          dpr: 1,
        }),
      ).rejects.toThrow('Document destroyed');

      expect(engine.getActiveCount()).toBe(0);

      const res = await engine.enqueue({
        key: 'tab2:r1:page:p1:s1:rot0:d1',
        doc: healthyDoc,
        pageNumber: 1,
        scale: 1,
        rotation: 0,
        dpr: 1,
      });

      expect(res.fromCache).toBe(false);
      expect(res.key).toBe('tab2:r1:page:p1:s1:rot0:d1');
      expect(engine.getActiveCount()).toBe(0);
    } finally {
      createSpy.mockRestore();
    }
  });

  it('releases slot immediately when cancelled while getPage hangs on a destroyed proxy', async () => {
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') return makeMockCanvas();
      return origCreateElement(tag);
    });

    try {
      const engine = new PdfRenderEngine({ maxConcurrent: 1 });
      // Simulates a destroyed PDFDocumentProxy whose getPage() promise never settles
      const hungDoc = makeMockDoc(() => new Promise(() => {}));
      const healthyDoc = makeMockDoc(() => Promise.resolve(makeMockPage()));

      const hungPromise = engine.enqueue({
        key: 'hung:r1:page:p1:s1:rot0:d1',
        doc: hungDoc,
        pageNumber: 1,
        scale: 1,
        rotation: 0,
        dpr: 1,
      });

      expect(engine.getActiveCount()).toBe(1);

      const nextPromise = engine.enqueue({
        key: 'next:r1:page:p1:s1:rot0:d1',
        doc: healthyDoc,
        pageNumber: 1,
        scale: 1,
        rotation: 0,
        dpr: 1,
      });

      expect(engine.getQueueDepth()).toBe(1);

      // Cancel via cancelForDocument (called before doc.destroy() on tab/mode switch)
      engine.cancelForDocument(hungDoc);

      await expect(hungPromise).rejects.toBeInstanceOf(RenderCancelledError);
      const nextResult = await nextPromise;
      expect(nextResult.key).toBe('next:r1:page:p1:s1:rot0:d1');
      expect(engine.getActiveCount()).toBe(0);

      // Subsequent enqueue against the destroyed proxy fails fast without leaking a slot
      await expect(
        engine.enqueue({
          key: 'hung:r1:page:p2:s1:rot0:d1',
          doc: hungDoc,
          pageNumber: 2,
          scale: 1,
          rotation: 0,
          dpr: 1,
        }),
      ).rejects.toBeInstanceOf(RenderCancelledError);
      expect(engine.getActiveCount()).toBe(0);
    } finally {
      createSpy.mockRestore();
    }
  });

  it('cancels in-flight renderTask cleanly via cancelByPrefix and drains queued jobs', async () => {
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') return makeMockCanvas();
      return origCreateElement(tag);
    });

    try {
      const engine = new PdfRenderEngine({ maxConcurrent: 1 });
      const cancelSpy = vi.fn();
      const stalledRenderDoc = makeMockDoc(() =>
        Promise.resolve(
          makeMockPage(() => ({
            promise: new Promise<void>(() => {}),
            cancel: cancelSpy,
          })),
        ),
      );
      const healthyDoc = makeMockDoc(() => Promise.resolve(makeMockPage()));

      const p1 = engine.enqueue({
        key: 'docA:r1:page:p1:s1:rot0:d1',
        doc: stalledRenderDoc,
        pageNumber: 1,
        scale: 1,
        rotation: 0,
        dpr: 1,
      });

      // Wait for getPage() to resolve and page.render() to register
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      const p2 = engine.enqueue({
        key: 'docB:r1:page:p1:s1:rot0:d1',
        doc: healthyDoc,
        pageNumber: 1,
        scale: 1,
        rotation: 0,
        dpr: 1,
      });

      engine.cancelByPrefix('docA:');

      await expect(p1).rejects.toBeInstanceOf(RenderCancelledError);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      const res2 = await p2;
      expect(res2.key).toBe('docB:r1:page:p1:s1:rot0:d1');
      expect(engine.getActiveCount()).toBe(0);
    } finally {
      createSpy.mockRestore();
    }
  });

  it('coalesces duplicate in-flight requests for the same key and doc', async () => {
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') return makeMockCanvas();
      return origCreateElement(tag);
    });

    try {
      const engine = new PdfRenderEngine({ maxConcurrent: 2 });
      const doc = makeMockDoc(() => Promise.resolve(makeMockPage()));
      const req = {
        key: 'same:r1:page:p1:s1:rot0:d1',
        doc,
        pageNumber: 1,
        scale: 1,
        rotation: 0 as const,
        dpr: 1,
      };
      const [r1, r2] = await Promise.all([engine.enqueue(req), engine.enqueue(req)]);
      expect(r1.key).toBe(req.key);
      expect(r2.key).toBe(req.key);
      expect(doc.getPage).toHaveBeenCalledTimes(1);
      expect(engine.getActiveCount()).toBe(0);
    } finally {
      createSpy.mockRestore();
    }
  });
});

describe('documentSlice updateTabBytes encrypted option', () => {
  beforeEach(() => {
    useAppStore.setState({
      tabs: [
        {
          id: 'tab-sec',
          name: 'secret.pdf',
          filePath: null,
          bytes: new Uint8Array([1, 2, 3]),
          fileSizeBytes: 3,
          pageCount: 1,
          geometries: [{ pageIndex: 0, width: 600, height: 800, rotation: 0 }],
          outlines: [],
          metadata: {},
          encrypted: false,
          dirty: false,
          lastModified: 1,
          revision: 1,
        },
      ],
      activeTabId: 'tab-sec',
      currentPage: 5,
      scrollTargetPage: 5,
    });
  });

  it('updates encrypted when specified and preserves it when omitted', () => {
    const store = useAppStore.getState();

    // Omitted preserves false
    store.updateTabBytes('tab-sec', new Uint8Array([4, 5]));
    expect(useAppStore.getState().tabs[0].encrypted).toBe(false);
    expect(useAppStore.getState().tabs[0].revision).toBe(2);

    // Explicit true updates encrypted
    store.updateTabBytes('tab-sec', new Uint8Array([6, 7]), { encrypted: true });
    expect(useAppStore.getState().tabs[0].encrypted).toBe(true);
    expect(useAppStore.getState().tabs[0].revision).toBe(3);

    // Omitted preserves true
    store.updateTabBytes('tab-sec', new Uint8Array([8, 9]), { dirty: false });
    expect(useAppStore.getState().tabs[0].encrypted).toBe(true);
    expect(useAppStore.getState().tabs[0].dirty).toBe(false);

    // Explicit false clears encrypted
    store.updateTabBytes('tab-sec', new Uint8Array([10]), { encrypted: false });
    expect(useAppStore.getState().tabs[0].encrypted).toBe(false);
  });

  it('resets currentPage and clears scrollTargetPage when switching to another tab', () => {
    const store = useAppStore.getState();
    store.openTab({
      id: 'tab-other',
      name: 'other.pdf',
      filePath: null,
      bytes: new Uint8Array([1]),
      fileSizeBytes: 1,
      pageCount: 2,
      geometries: [
        { pageIndex: 0, width: 600, height: 800, rotation: 0 },
        { pageIndex: 1, width: 600, height: 800, rotation: 0 },
      ],
      outlines: [],
      metadata: {},
      encrypted: false,
      dirty: false,
      lastModified: 2,
      revision: 1,
    });
    useAppStore.setState({ currentPage: 2, scrollTargetPage: 2 });

    useAppStore.getState().setActiveTab('tab-sec');
    expect(useAppStore.getState().activeTabId).toBe('tab-sec');
    expect(useAppStore.getState().currentPage).toBe(1);
    expect(useAppStore.getState().scrollTargetPage).toBeNull();
  });
});
