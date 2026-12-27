import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { Copy, FileOutput, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import {
  PdfRenderEngine,
  RENDER_PRIORITY,
  RenderCancelledError,
  buildRenderCacheKey,
  getEffectiveRotation,
  sharedPdfRenderEngine,
} from '@/engine/pdfRenderer';
import type { PdfDocumentTab } from '@/types/pdf';

const THUMB_ITEM_HEIGHT = 178; // px slot including label & gap
const THUMB_TARGET_WIDTH = 136;

export interface ThumbnailSidebarProps {
  tab: PdfDocumentTab;
  pdfDoc: PDFDocumentProxy | null;
  engine?: PdfRenderEngine;
  overscan?: number;
  onRotatePage?: (pageIndex: number, delta: 90 | -90) => void;
  onDuplicatePage?: (pageIndex: number) => void;
  onDeletePage?: (pageIndex: number) => void;
  onExtractPage?: (pageIndex: number) => void;
}

interface ThumbnailItemProps {
  tab: PdfDocumentTab;
  pdfDoc: PDFDocumentProxy | null;
  pageIndex: number;
  active: boolean;
  engine: PdfRenderEngine;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent, pageIndex: number) => void;
}

function ThumbnailItem({
  tab,
  pdfDoc,
  pageIndex,
  active,
  engine,
  onClick,
  onContextMenu,
}: ThumbnailItemProps) {
  const viewRotation = useAppStore((s) => s.viewRotation);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const geo = tab.geometries[pageIndex] ?? {
    pageIndex,
    width: 595.28,
    height: 841.89,
    rotation: 0,
  };
  const rotation = getEffectiveRotation(geo.rotation, viewRotation);
  const swap = rotation === 90 || rotation === 270;
  const baseW = swap ? geo.height : geo.width;
  const baseH = swap ? geo.width : geo.height;
  const aspect = baseH / Math.max(1, baseW);
  const thumbW = Math.min(THUMB_TARGET_WIDTH, Math.round(136 / Math.max(0.65, aspect)));
  const thumbH = Math.min(144, Math.round(thumbW * aspect));
  const scale = thumbW / Math.max(1, baseW);

  useEffect(() => {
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

    if (!pdfDoc) {
      clearCanvas();
      return;
    }

    let cancelled = false;
    const key = buildRenderCacheKey({
      docId: tab.id,
      revision: tab.revision,
      pageNumber: pageIndex + 1,
      scale,
      rotation,
      dpr: 1,
      kind: 'thumbnail',
    });

    const paint = (source: HTMLCanvasElement) => {
      const target = canvasRef.current;
      if (!target || source.width <= 0 || source.height <= 0) return;
      target.width = source.width;
      target.height = source.height;
      const ctx = target.getContext('2d', { alpha: false });
      ctx?.drawImage(source, 0, 0);
    };

    const cached = engine.getCached(key);
    if (cached) {
      paint(cached);
      return;
    }

    // Clear previous pixels before rendering a new thumbnail
    clearCanvas();

    engine
      .enqueue({
        key,
        doc: pdfDoc,
        pageNumber: pageIndex + 1,
        scale,
        rotation,
        dpr: 1,
        priority: RENDER_PRIORITY.THUMBNAIL,
        kind: 'thumbnail',
      })
      .then((res) => {
        if (!cancelled) paint(res.surface);
      })
      .catch((err) => {
        if (!cancelled && !(err instanceof RenderCancelledError)) {
          // Leave placeholder blank on transient error
        }
      });

    return () => {
      cancelled = true;
      engine.cancel(key);
    };
  }, [engine, pageIndex, pdfDoc, rotation, scale, tab.id, tab.revision]);

  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={(e) => onContextMenu(e, pageIndex)}
      className="group flex w-full flex-col items-center justify-center gap-1.5 px-3 py-2 focus:outline-none"
      style={{ height: THUMB_ITEM_HEIGHT }}
      data-testid={`thumb-item-${pageIndex + 1}`}
      aria-current={active ? 'page' : undefined}
    >
      <div
        className="overflow-hidden rounded-[4px] border transition-all"
        style={{
          width: thumbW,
          height: thumbH,
          backgroundColor: 'var(--pdf-page-bg)',
          borderColor: active ? 'var(--accent)' : 'var(--border-default)',
          boxShadow: active
            ? '0 0 0 2px var(--accent-ring), var(--shadow-sm)'
            : 'var(--shadow-xs)',
        }}
      >
        <canvas
          ref={canvasRef}
          className="pdf-page-filter block h-full w-full"
          style={{ width: thumbW, height: thumbH }}
        />
      </div>
      <span
        className="rounded px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums"
        style={{
          backgroundColor: active ? 'var(--accent)' : 'transparent',
          color: active ? '#ffffff' : 'var(--text-muted)',
        }}
      >
        {pageIndex + 1}
      </span>
    </button>
  );
}

/**
 * Pure helper computing visible index range for fixed-height virtualized thumbnail list.
 */
export function getVisibleThumbnailRange(
  totalPages: number,
  scrollTop: number,
  viewportHeight: number,
  itemHeight = THUMB_ITEM_HEIGHT,
  overscan = 3,
): { start: number; end: number } {
  if (totalPages <= 0) return { start: 0, end: -1 };
  const first = Math.floor(Math.max(0, scrollTop) / itemHeight);
  const visibleCount = Math.ceil(Math.max(1, viewportHeight) / itemHeight);
  const start = Math.max(0, first - overscan);
  const end = Math.min(totalPages - 1, first + visibleCount + overscan);
  return { start, end };
}

export function ThumbnailSidebar({
  tab,
  pdfDoc,
  engine = sharedPdfRenderEngine,
  overscan = 3,
  onRotatePage,
  onDuplicatePage,
  onDeletePage,
  onExtractPage,
}: ThumbnailSidebarProps) {
  const locale = useAppStore((s) => s.locale);
  const currentPage = useAppStore((s) => s.currentPage);
  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const t = useT(locale);

  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    pageIndex: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 600);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Reset thumbnail scroll when switching documents
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    setScrollTop(0);
  }, [tab.id]);

  // Keep active page thumbnail visible when jumping
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const top = (currentPage - 1) * THUMB_ITEM_HEIGHT;
    const bottom = top + THUMB_ITEM_HEIGHT;
    if (top < el.scrollTop) {
      el.scrollTop = top;
      setScrollTop(top);
    } else if (bottom > el.scrollTop + el.clientHeight) {
      const next = Math.max(0, bottom - el.clientHeight);
      el.scrollTop = next;
      setScrollTop(next);
    }
  }, [currentPage]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const range = useMemo(
    () => getVisibleThumbnailRange(tab.pageCount, scrollTop, viewportHeight, THUMB_ITEM_HEIGHT, overscan),
    [overscan, scrollTop, tab.pageCount, viewportHeight],
  );

  const totalHeight = tab.pageCount * THUMB_ITEM_HEIGHT;
  const visibleIndices = useMemo(() => {
    const out: number[] = [];
    for (let i = range.start; i <= range.end; i++) out.push(i);
    return out;
  }, [range.end, range.start]);

  const handleContextMenu = (e: React.MouseEvent, pageIndex: number) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, pageIndex });
  };

  return (
    <div
      ref={containerRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="relative h-full w-full overflow-y-auto"
      data-testid="thumbnail-sidebar"
    >
      <div className="relative w-full" style={{ height: totalHeight }}>
        {visibleIndices.map((idx) => (
          <div
            key={`${tab.id}-${tab.revision}-${idx}`}
            className="absolute right-0 left-0"
            style={{ top: idx * THUMB_ITEM_HEIGHT }}
          >
            <ThumbnailItem
              tab={tab}
              pdfDoc={pdfDoc}
              pageIndex={idx}
              active={currentPage === idx + 1}
              engine={engine}
              onClick={() => jumpToPage(idx + 1)}
              onContextMenu={handleContextMenu}
            />
          </div>
        ))}
      </div>

      {contextMenu && (
        <div
          className="fixed z-50 w-44 overflow-hidden rounded-lg border py-1 text-xs"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            backgroundColor: 'var(--bg-surface-elevated)',
            borderColor: 'var(--border-default)',
            boxShadow: 'var(--shadow-popover)',
          }}
          onMouseDown={(e) => e.stopPropagation()}
          data-testid="thumbnail-context-menu"
        >
          <div
            className="border-b px-2.5 py-1 text-[10px] font-medium tabular-nums"
            style={{ color: 'var(--text-muted)', borderColor: 'var(--border-subtle)' }}
          >
            {t.status.page} {contextMenu.pageIndex + 1}
          </div>
          {onRotatePage && (
            <>
              <MenuBtn
                icon={<RotateCw size={12} />}
                label={t.actions.rotateRight}
                onClick={() => {
                  onRotatePage(contextMenu.pageIndex, 90);
                  setContextMenu(null);
                }}
              />
              <MenuBtn
                icon={<RotateCcw size={12} />}
                label={t.actions.rotateLeft}
                onClick={() => {
                  onRotatePage(contextMenu.pageIndex, -90);
                  setContextMenu(null);
                }}
              />
            </>
          )}
          {onDuplicatePage && (
            <MenuBtn
              icon={<Copy size={12} />}
              label={t.actions.duplicate}
              onClick={() => {
                onDuplicatePage(contextMenu.pageIndex);
                setContextMenu(null);
              }}
            />
          )}
          {onExtractPage && (
            <MenuBtn
              icon={<FileOutput size={12} />}
              label={t.actions.extract}
              onClick={() => {
                onExtractPage(contextMenu.pageIndex);
                setContextMenu(null);
              }}
            />
          )}
          {onDeletePage && tab.pageCount > 1 && (
            <MenuBtn
              icon={<Trash2 size={12} />}
              label={t.actions.delete}
              danger
              onClick={() => {
                onDeletePage(contextMenu.pageIndex);
                setContextMenu(null);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function MenuBtn({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
      style={{ color: danger ? 'var(--danger)' : 'var(--text-primary)' }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
