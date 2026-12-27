import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { Loader2, Minimize2, AlertCircle } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import {
  PdfRenderEngine,
  RENDER_PRIORITY,
  buildRenderCacheKey,
  clampDevicePixelRatio,
  openPdfjsProxy,
  sharedPdfRenderEngine,
} from '@/engine/pdfRenderer';
import type { PageGeometry, PageRotation, PdfDocumentTab } from '@/types/pdf';
import {
  DEFAULT_SPREAD_GAP,
  buildVirtualLayout,
  computeFitScale,
  findCenterPage,
  findVisibleRowRange,
  type VirtualPageSlot,
} from './virtualizer';

export interface PdfViewportProps {
  tab: PdfDocumentTab;
  engine?: PdfRenderEngine;
  /** Slot for annotations, edits, links, form fields, redactions, search highlights */
  renderPageOverlay?: (
    pageNumber: number,
    width: number,
    height: number,
    scale: number,
    rotation: PageRotation,
  ) => ReactNode;
  /** Optional slot for selectable PDF.js text layer */
  renderTextLayer?: (
    pageNumber: number,
    width: number,
    height: number,
    scale: number,
    rotation: PageRotation,
    pdfPage: PDFPageProxy | null,
  ) => ReactNode;
  /** Exposes loaded PDFDocumentProxy so search/outline/thumbnail panels reuse it */
  onPdfDocumentReady?: (doc: PDFDocumentProxy | null) => void;
  /** Reports active mounted DOM page count & cache hit rate for PerfHud */
  onViewportStats?: (stats: {
    activeDomPages: number;
    totalPages: number;
    cacheHitRate: number;
    cachedPages: number;
    memoryMb: number;
  }) => void;
  /** Optional fullscreen presentation mode flag */
  presentationMode?: boolean;
  onExitPresentation?: () => void;
  /** Overscan rows above and below the viewport (default 2) */
  overscanRows?: number;
  /** Optional password for encrypted PDFs */
  password?: string;
}

interface VirtualPageCanvasProps {
  doc: PDFDocumentProxy;
  docId: string;
  revision: number;
  slot: VirtualPageSlot;
  scale: number;
  priority: number;
  engine: PdfRenderEngine;
  onRenderMs: (ms: number) => void;
  renderTextLayer?: PdfViewportProps['renderTextLayer'];
  renderPageOverlay?: PdfViewportProps['renderPageOverlay'];
}

function VirtualPageCanvas({
  doc,
  docId,
  revision,
  slot,
  scale,
  priority,
  engine,
  onRenderMs,
  renderTextLayer,
  renderPageOverlay,
}: VirtualPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendering, setRendering] = useState(false);
  const [pdfPage, setPdfPage] = useState<PDFPageProxy | null>(null);
  const [renderedMeta, setRenderedMeta] = useState<{
    docKey: string;
    rotation: PageRotation;
    key: string;
  } | null>(null);
  const dpr = clampDevicePixelRatio();
  const docKey = `${docId}:${revision}:${slot.pageNumber}`;
  const hasMatchingRotation =
    renderedMeta !== null &&
    renderedMeta.docKey === docKey &&
    renderedMeta.rotation === slot.rotation;

  useEffect(() => {
    let cancelled = false;
    const key = buildRenderCacheKey({
      docId,
      revision,
      pageNumber: slot.pageNumber,
      scale,
      rotation: slot.rotation,
      dpr,
      kind: 'page',
    });

    const clearCanvas = () => {
      const target = canvasRef.current;
      if (!target) return;
      target.width = 1;
      target.height = 1;
      const ctx = target.getContext('2d', { alpha: false });
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 1, 1);
    };

    const paintFromSurface = (source: HTMLCanvasElement) => {
      const target = canvasRef.current;
      if (!target || source.width <= 0 || source.height <= 0) return;
      if (target.width !== source.width || target.height !== source.height) {
        target.width = source.width;
        target.height = source.height;
      }
      const ctx = target.getContext('2d', { alpha: false });
      if (!ctx) return;
      ctx.drawImage(source, 0, 0);
    };

    const cached = engine.getCached(key);
    if (cached) {
      paintFromSurface(cached);
      setRenderedMeta({ docKey, rotation: slot.rotation, key });
      setRendering(false);
    } else {
      // Immediately clear stale bitmap when rotating or switching document/page so
      // old portrait pixels never CSS-stretch inside swapped landscape dimensions.
      clearCanvas();
      setRenderedMeta((prev) =>
        prev && prev.docKey === docKey && prev.rotation === slot.rotation ? prev : null,
      );
      setRendering(true);
      engine
        .enqueue({
          key,
          doc,
          pageNumber: slot.pageNumber,
          scale,
          rotation: slot.rotation,
          dpr,
          priority,
          kind: 'page',
        })
        .then((res) => {
          if (cancelled) return;
          paintFromSurface(res.surface);
          setRenderedMeta({ docKey, rotation: slot.rotation, key });
          setRendering(false);
          if (!res.fromCache) {
            onRenderMs(res.renderMs);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setRendering(false);
        });
    }

    if (renderTextLayer) {
      setPdfPage(null);
      void doc
        .getPage(slot.pageNumber)
        .then((page) => {
          if (!cancelled) setPdfPage(page);
        })
        .catch(() => {
          if (!cancelled) setPdfPage(null);
        });
    } else {
      setPdfPage(null);
    }

    return () => {
      cancelled = true;
      engine.cancel(key);
    };
    // Intentionally include priority only on initial enqueue for this key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, docId, docKey, revision, slot.pageNumber, slot.rotation, scale, dpr, engine, Boolean(renderTextLayer)]);

  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-[2px]"
      style={{
        width: slot.width,
        height: slot.height,
        backgroundColor: 'var(--pdf-page-bg)',
        boxShadow: 'var(--shadow-page)',
      }}
      data-page-number={slot.pageNumber}
      data-testid={`pdf-page-${slot.pageNumber}`}
    >
      <canvas
        ref={canvasRef}
        className="pdf-page-filter block h-full w-full"
        style={{
          width: slot.width,
          height: slot.height,
          visibility: hasMatchingRotation ? 'visible' : 'hidden',
        }}
      />

      {rendering && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          style={{ backgroundColor: 'rgba(128, 128, 128, 0.04)' }}
        >
          <Loader2 size={18} className="animate-spin opacity-40" />
        </div>
      )}

      {renderTextLayer && (
        <div className="absolute inset-0 z-10">
          {renderTextLayer(
            slot.pageNumber,
            slot.width,
            slot.height,
            scale,
            slot.rotation,
            pdfPage,
          )}
        </div>
      )}

      {renderPageOverlay && (
        <div className="absolute inset-0 z-20">
          {renderPageOverlay(slot.pageNumber, slot.width, slot.height, scale, slot.rotation)}
        </div>
      )}
    </div>
  );
}

export function PdfViewport({
  tab,
  engine = sharedPdfRenderEngine,
  renderPageOverlay,
  renderTextLayer,
  onPdfDocumentReady,
  onViewportStats,
  presentationMode = false,
  onExitPresentation,
  overscanRows = 2,
  password,
}: PdfViewportProps) {
  const locale = useAppStore((s) => s.locale);
  const viewMode = useAppStore((s) => s.viewMode);
  const zoom = useAppStore((s) => s.zoom);
  const zoomPreset = useAppStore((s) => s.zoomPreset);
  const viewRotation = useAppStore((s) => s.viewRotation);
  const currentPage = useAppStore((s) => s.currentPage);
  const scrollTargetPage = useAppStore((s) => s.scrollTargetPage);
  const setZoom = useAppStore((s) => s.setZoom);
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const clearScrollTarget = useAppStore((s) => s.clearScrollTarget);
  const setTabGeometries = useAppStore((s) => s.setTabGeometries);
  const recordPageRender = useAppStore((s) => s.recordPageRender);
  const updatePerfMetrics = useAppStore((s) => s.updatePerfMetrics);

  const t = useT(locale);
  const containerRef = useRef<HTMLDivElement>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerSize, setContainerSize] = useState({ width: 900, height: 700 });
  const [previewZoomRatio, setPreviewZoomRatio] = useState(1);

  const zoomDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingZoomRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const fpsRef = useRef({ frames: 0, lastTs: performance.now() });
  const prevTabIdRef = useRef<string>(tab.id);
  const pendingScrollResetTabRef = useRef<string | null>(null);
  const prevLayoutModeRef = useRef<{
    tabId: string;
    viewMode: typeof viewMode;
    viewRotation: PageRotation;
  }>({ tabId: tab.id, viewMode, viewRotation });
  const programmaticScrollRef = useRef<{ targetTop: number; expiresAt: number } | null>(null);

  // Open PDF.js proxy cleanly using bytes.slice() via openPdfjsProxy
  useEffect(() => {
    let disposed = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoading(true);
    setLoadError(null);
    // Immediately drop previous tab/revision proxy so stale docs/pages never render
    setPdfDoc(null);
    onPdfDocumentReady?.(null);

    openPdfjsProxy(tab.bytes, password)
      .then(async (doc) => {
        if (disposed) {
          engine.cancelForDocument(doc);
          void doc.destroy();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        onPdfDocumentReady?.(doc);

        // Read accurate per-page MediaBox/rotation metadata for virtual layout
        const geometries: PageGeometry[] = new Array(doc.numPages);
        const batchSize = 24;
        // Fetch first page immediately for crisp initial layout
        const firstPage = await doc.getPage(1);
        if (disposed) return;
        const firstVp = firstPage.getViewport({ scale: 1, rotation: 0 });
        for (let i = 0; i < doc.numPages; i++) {
          const existing = tab.geometries[i];
          geometries[i] = existing ?? {
            pageIndex: i,
            width: firstVp.width,
            height: firstVp.height,
            rotation: 0,
          };
        }
        geometries[0] = {
          pageIndex: 0,
          width: firstVp.width,
          height: firstVp.height,
          rotation: ((firstPage.rotate % 360) as PageRotation) || 0,
        };
        setLoading(false);

        // Populate exact remaining page sizes in idle chunks for mixed-size PDFs (up to first 200 immediately)
        const limit = Math.min(doc.numPages, 200);
        for (let start = 1; start < limit; start += batchSize) {
          if (disposed) return;
          const end = Math.min(limit, start + batchSize);
          await Promise.all(
            Array.from({ length: end - start }, async (_, offset) => {
              const idx = start + offset;
              try {
                const p = await doc.getPage(idx + 1);
                const vp = p.getViewport({ scale: 1, rotation: 0 });
                geometries[idx] = {
                  pageIndex: idx,
                  width: vp.width,
                  height: vp.height,
                  rotation: ((p.rotate % 360) as PageRotation) || 0,
                };
              } catch {
                // Keep fallback size
              }
            }),
          );
        }
        if (!disposed) {
          setTabGeometries(tab.id, geometries);
        }
      })
      .catch((err) => {
        if (disposed) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
        onPdfDocumentReady?.(null);
      });

    return () => {
      disposed = true;
      engine.cancelByPrefix(`${tab.id}:r${tab.revision}:`);
      onPdfDocumentReady?.(null);
      if (loadedDoc) {
        engine.cancelForDocument(loadedDoc);
        void loadedDoc.destroy();
      }
    };
    // Re-load document proxy only when tab identity, revision, or password changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.revision, password]);

  // Reset scroll offset and transient zoom/scroll state whenever switching tabs
  useEffect(() => {
    if (prevTabIdRef.current === tab.id) return;
    prevTabIdRef.current = tab.id;
    pendingScrollResetTabRef.current = tab.id;
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    if (zoomDebounceRef.current) {
      clearTimeout(zoomDebounceRef.current);
      zoomDebounceRef.current = null;
    }
    pendingZoomRef.current = null;
    programmaticScrollRef.current = { targetTop: 0, expiresAt: performance.now() + 250 };
    setPreviewZoomRatio(1);
    setScrollTop(0);
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [tab.id]);

  // Ensure the newly mounted scroll container starts at 0 after tab switch finishes loading
  useEffect(() => {
    if (loading || !pdfDoc || pendingScrollResetTabRef.current !== tab.id) return;
    if (scrollTargetPage !== null) {
      pendingScrollResetTabRef.current = null;
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    programmaticScrollRef.current = { targetTop: 0, expiresAt: performance.now() + 200 };
    el.scrollTop = 0;
    setScrollTop(0);
    pendingScrollResetTabRef.current = null;
  }, [loading, pdfDoc, scrollTargetPage, tab.id]);

  // Measure viewport container with ResizeObserver (re-run once scroll container mounts after loading)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, pdfDoc]);

  // Sync Fit-Width / Fit-Page presets
  useEffect(() => {
    if (zoomPreset !== 'fit-width' && zoomPreset !== 'fit-page') return;
    const geo = tab.geometries[Math.max(0, currentPage - 1)] ?? tab.geometries[0];
    if (!geo || containerSize.width <= 0) return;
    const fit = computeFitScale({
      geometry: geo,
      containerWidth: containerSize.width,
      containerHeight: containerSize.height,
      mode: zoomPreset,
      viewMode,
      viewRotation,
    });
    if (Math.abs(fit - zoom) > 0.015) {
      useAppStore.setState({ zoom: fit });
    }
    // Only recompute on preset/container/mode/rotation changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomPreset, containerSize.width, containerSize.height, viewMode, viewRotation, tab.id]);

  // Virtual layout computation
  const effectiveGeometries = useMemo<PageGeometry[]>(() => {
    if (tab.geometries.length === tab.pageCount) return tab.geometries;
    return Array.from({ length: tab.pageCount }, (_, i) =>
      tab.geometries[i] ?? { pageIndex: i, width: 595.28, height: 841.89, rotation: 0 },
    );
  }, [tab.geometries, tab.pageCount]);

  const layout = useMemo(
    () =>
      buildVirtualLayout({
        geometries: effectiveGeometries,
        scale: zoom,
        viewMode,
        viewRotation,
        currentPage,
      }),
    [effectiveGeometries, zoom, viewMode, viewRotation, currentPage],
  );

  const visibleRange = useMemo(
    () => findVisibleRowRange(layout.rows, scrollTop, containerSize.height, overscanRows),
    [layout.rows, scrollTop, containerSize.height, overscanRows],
  );

  const visibleRows = useMemo(
    () =>
      visibleRange.endRow >= visibleRange.startRow
        ? layout.rows.slice(visibleRange.startRow, visibleRange.endRow + 1)
        : [],
    [layout.rows, visibleRange],
  );

  // Sync perf metrics to store & optional callback
  const handleRenderMs = useCallback(
    (ms: number) => {
      recordPageRender(ms);
      const stats = engine.getCacheStats();
      updatePerfMetrics({
        cachedPagesCount: stats.size,
        memoryEstimateMb: stats.memoryMb,
        activeWorkers: Math.max(1, engine.getActiveCount()),
      });
    },
    [engine, recordPageRender, updatePerfMetrics],
  );

  useEffect(() => {
    const stats = engine.getCacheStats();
    updatePerfMetrics({
      cachedPagesCount: stats.size,
      memoryEstimateMb: stats.memoryMb,
    });
    onViewportStats?.({
      activeDomPages: visibleRange.pageIndices.length,
      totalPages: tab.pageCount,
      cacheHitRate: stats.hitRate,
      cachedPages: stats.size,
      memoryMb: stats.memoryMb,
    });
  }, [engine, onViewportStats, tab.pageCount, updatePerfMetrics, visibleRange.pageIndices.length]);

  // Smooth FPS ticker when viewport is mounted
  useEffect(() => {
    let rafId = 0;
    const tick = (now: number) => {
      fpsRef.current.frames++;
      const elapsed = now - fpsRef.current.lastTs;
      if (elapsed >= 800) {
        const fps = Math.min(120, Math.round((fpsRef.current.frames * 1000) / elapsed));
        updatePerfMetrics({ fps });
        fpsRef.current.frames = 0;
        fpsRef.current.lastTs = now;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [updatePerfMetrics]);

  // Handle scroll events via rAF
  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = containerRef.current;
      if (!el) return;
      const top = el.scrollTop;
      setScrollTop(top);
      const guard = programmaticScrollRef.current;
      if (guard && performance.now() < guard.expiresAt && Math.abs(top - guard.targetTop) <= 4) {
        return;
      }
      if (guard && performance.now() >= guard.expiresAt) {
        programmaticScrollRef.current = null;
      }
      if (viewMode !== 'single') {
        const center = findCenterPage(layout.rows, top, el.clientHeight);
        if (center !== currentPage) {
          setCurrentPage(center);
        }
      }
    });
  }, [currentPage, layout.rows, setCurrentPage, viewMode]);

  // Cancel any pending scroll rAF on unmount
  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  // Resync scroll offset to currentPage when viewMode or viewRotation changes
  useEffect(() => {
    const prev = prevLayoutModeRef.current;
    const changed =
      prev.tabId === tab.id &&
      (prev.viewMode !== viewMode || prev.viewRotation !== viewRotation);
    prevLayoutModeRef.current = { tabId: tab.id, viewMode, viewRotation };
    if (!changed || loading || !pdfDoc) return;

    const el = containerRef.current;
    if (!el) return;

    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }

    if (viewMode === 'single') {
      programmaticScrollRef.current = { targetTop: 0, expiresAt: performance.now() + 200 };
      el.scrollTop = 0;
      setScrollTop(0);
      return;
    }

    const clampedIdx = Math.max(0, Math.min(tab.pageCount - 1, currentPage - 1));
    const rowIdx = layout.pageToRow[clampedIdx] ?? 0;
    const row = layout.rows[rowIdx];
    const targetTop = row ? Math.max(0, row.y - 16) : 0;
    programmaticScrollRef.current = { targetTop, expiresAt: performance.now() + 200 };
    el.scrollTop = targetTop;
    setScrollTop(el.scrollTop);
  }, [currentPage, layout.pageToRow, layout.rows, loading, pdfDoc, tab.id, tab.pageCount, viewMode, viewRotation]);

  // Respond to scrollTargetPage jumps once document and container are ready
  useEffect(() => {
    if (scrollTargetPage === null || loading || !pdfDoc) return;
    const el = containerRef.current;
    if (!el) return;
    const clampedIdx = Math.max(0, Math.min(tab.pageCount - 1, scrollTargetPage - 1));
    if (viewMode === 'single') {
      programmaticScrollRef.current = { targetTop: 0, expiresAt: performance.now() + 200 };
      el.scrollTop = 0;
      setScrollTop(0);
      clearScrollTarget();
      return;
    }
    const rowIdx = layout.pageToRow[clampedIdx] ?? 0;
    const row = layout.rows[rowIdx];
    const targetTop = row ? Math.max(0, row.y - 16) : 0;
    programmaticScrollRef.current = { targetTop, expiresAt: performance.now() + 200 };
    el.scrollTop = targetTop;
    setScrollTop(el.scrollTop);
    clearScrollTarget();
  }, [clearScrollTarget, layout.pageToRow, layout.rows, loading, pdfDoc, scrollTargetPage, tab.pageCount, viewMode]);

  // Instant CSS-transform Ctrl+Wheel / pinch zoom with debounced HiDPI re-raster
  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const base = pendingZoomRef.current ?? zoom;
      const nextZoom = Math.max(0.25, Math.min(4, Number((base * factor).toFixed(3))));
      pendingZoomRef.current = nextZoom;
      setPreviewZoomRatio(nextZoom / zoom);

      if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
      zoomDebounceRef.current = setTimeout(() => {
        const committed = pendingZoomRef.current;
        pendingZoomRef.current = null;
        setPreviewZoomRatio(1);
        if (committed !== null && Math.abs(committed - zoom) > 0.005) {
          setZoom(committed);
        }
      }, 150);
    },
    [setZoom, zoom],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
    };
  }, [handleWheel]);

  // Presentation mode keyboard navigation
  useEffect(() => {
    if (!presentationMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExitPresentation?.();
      else if (e.key === 'ArrowRight' || e.key === ' ') {
        setCurrentPage(Math.min(tab.pageCount, currentPage + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentPage(Math.max(1, currentPage - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentPage, onExitPresentation, presentationMode, setCurrentPage, tab.pageCount]);

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
        <Loader2 size={16} className="animate-spin" style={{ color: 'var(--accent)' }} />
        <span>Loading {tab.name}…</span>
      </div>
    );
  }

  if (loadError || !pdfDoc) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center">
        <AlertCircle size={24} style={{ color: 'var(--danger)' }} />
        <p className="text-sm font-medium">Failed to render document</p>
        <p className="max-w-md text-xs" style={{ color: 'var(--text-muted)' }}>
          {loadError ?? 'Unknown PDF.js error'}
        </p>
      </div>
    );
  }

  const stageClass = presentationMode
    ? 'fixed inset-0 z-50 h-screen w-screen overflow-auto'
    : 'relative h-full w-full overflow-auto';

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className={stageClass}
      style={{
        backgroundColor: presentationMode ? '#090a0d' : 'var(--bg-canvas)',
      }}
      data-testid="pdf-viewport"
      data-active-dom-pages={visibleRange.pageIndices.length}
    >
      {presentationMode && onExitPresentation && (
        <button
          type="button"
          onClick={onExitPresentation}
          className="fixed top-4 right-4 z-50 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-3 py-1.5 text-xs font-medium text-white backdrop-blur hover:bg-black/85"
        >
          <Minimize2 size={13} />
          {t.actions.exitPresentation}
        </button>
      )}

      {/* Virtual spacer preserving true scroll height */}
      <div
        className="relative mx-auto"
        style={{
          height: layout.totalHeight,
          minWidth: layout.maxRowWidth + 32,
          transform: previewZoomRatio !== 1 ? `scale(${previewZoomRatio})` : undefined,
          transformOrigin: 'top center',
          willChange: previewZoomRatio !== 1 ? 'transform' : undefined,
        }}
      >
        {visibleRows.map((row) => {
          const isCoreVisible = row.pages.some((p) => p.pageNumber === currentPage);
          const priority = isCoreVisible ? RENDER_PRIORITY.VISIBLE : RENDER_PRIORITY.ADJACENT;
          return (
            <div
              key={row.rowIndex}
              className="absolute left-0 right-0 flex justify-center"
              style={{
                top: row.y,
                height: row.height,
                gap: DEFAULT_SPREAD_GAP,
              }}
              data-row-index={row.rowIndex}
            >
              {row.pages.map((slot) => (
                <VirtualPageCanvas
                  key={`${tab.id}-${tab.revision}-${slot.pageNumber}`}
                  doc={pdfDoc}
                  docId={tab.id}
                  revision={tab.revision}
                  slot={slot}
                  scale={zoom}
                  priority={priority}
                  engine={engine}
                  onRenderMs={handleRenderMs}
                  renderTextLayer={renderTextLayer}
                  renderPageOverlay={renderPageOverlay}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
