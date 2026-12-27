import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  LruBitmapCache,
  estimateBitmapBytes,
  releaseSurface,
  type CacheableSurface,
} from '@/engine/lruCache';
import {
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
