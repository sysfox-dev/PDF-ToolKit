import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Check, Crop, RotateCw, Sparkles } from 'lucide-react';
import type { PageRotation } from '@/types/pdf';

export interface OrganizerDraftPage {
  id: string;
  source: 'doc' | 'blank' | 'external';
  /** 0-based page index inside the source PDF */
  sourceIndex: number;
  /** Present when source === 'external' */
  externalBytesKey?: string;
  externalLabel?: string;
  width: number;
  height: number;
  rotation: PageRotation;
  hasCrop?: boolean;
  /** Original 1-based page number badge text when from active doc */
  originLabel: string;
}

interface PageThumbnailCardProps {
  draft: OrganizerDraftPage;
  displayIndex: number;
  selected: boolean;
  thumbWidth: number;
  docProxy: PDFDocumentProxy | null;
  dropSide: 'left' | 'right' | null;
  dragging: boolean;
  onSelect: (index: number, e: React.MouseEvent) => void;
  onDragStart: (index: number, e: React.DragEvent) => void;
  onDragOver: (index: number, e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (index: number, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onRotateOne?: (index: number) => void;
}

export function PageThumbnailCard({
  draft,
  displayIndex,
  selected,
  thumbWidth,
  docProxy,
  dropSide,
  dragging,
  onSelect,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onRotateOne,
}: PageThumbnailCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || draft.source === 'blank' || !docProxy) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    const renderThumb = async () => {
      try {
        const pageNum = draft.sourceIndex + 1;
        if (pageNum < 1 || pageNum > docProxy.numPages) return;
        const page = await docProxy.getPage(pageNum);
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;

        const baseViewport = page.getViewport({ scale: 1, rotation: draft.rotation });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetCssWidth = Math.max(110, thumbWidth - 20);
        const scale = (targetCssWidth / baseViewport.width) * dpr;
        const viewport = page.getViewport({ scale, rotation: draft.rotation });

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        task = page.render({ canvasContext: ctx, viewport });
        await task.promise;
        if (!cancelled) setRendered(true);
      } catch {
        // Render cancelled or unavailable in headless test environment
      }
    };

    void renderThumb();
    return () => {
      cancelled = true;
      if (task) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [visible, docProxy, draft.source, draft.sourceIndex, draft.rotation, thumbWidth]);

  const isRotatedSideways = draft.rotation === 90 || draft.rotation === 270;
  const effW = isRotatedSideways ? draft.height : draft.width;
  const effH = isRotatedSideways ? draft.width : draft.height;
  const aspectRatio = effH > 0 ? effW / effH : 0.707;
  const previewW = thumbWidth - 20;
  const previewH = Math.min(thumbWidth * 1.45, Math.max(72, previewW / aspectRatio));

  return (
    <div
      ref={cardRef}
      draggable
      onClick={(e) => onSelect(displayIndex, e)}
      onDragStart={(e) => onDragStart(displayIndex, e)}
      onDragOver={(e) => onDragOver(displayIndex, e)}
      onDragLeave={onDragLeave}
      onDrop={(e) => onDrop(displayIndex, e)}
      onDragEnd={onDragEnd}
      role="option"
      aria-selected={selected}
      data-page-index={displayIndex}
      className="group relative flex cursor-pointer flex-col items-center rounded-xl border p-2.5 transition-all select-none"
      style={{
        width: `${thumbWidth}px`,
        backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-surface)',
        borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
        opacity: dragging ? 0.45 : 1,
        boxShadow: selected ? '0 0 0 1px var(--accent)' : 'var(--shadow-page)',
      }}
    >
      {/* Insertion Indicator */}
      {dropSide === 'left' && (
        <div
          className="pointer-events-none absolute top-1 bottom-1 -left-2 w-1 rounded-full"
          style={{ backgroundColor: 'var(--accent)' }}
        />
      )}
      {dropSide === 'right' && (
        <div
          className="pointer-events-none absolute top-1 bottom-1 -right-2 w-1 rounded-full"
          style={{ backgroundColor: 'var(--accent)' }}
        />
      )}

      {/* Selection Checkbox */}
      <div
        className="absolute top-2 left-2 z-10 flex h-5 w-5 items-center justify-center rounded-md border text-white transition-opacity"
        style={{
          backgroundColor: selected ? 'var(--accent)' : 'var(--bg-surface)',
          borderColor: selected ? 'var(--accent)' : 'var(--border-default)',
          opacity: selected ? 1 : 0.75,
        }}
      >
        {selected && <Check size={12} strokeWidth={3} />}
      </div>

      {/* Quick Rotate Hover Button */}
      {onRotateOne && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRotateOne(displayIndex);
          }}
          title="Rotate 90°"
          className="absolute top-2 right-2 z-10 flex h-6 w-6 items-center justify-center rounded-md border opacity-0 transition-opacity group-hover:opacity-100"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <RotateCw size={12} />
        </button>
      )}

      {/* Thumbnail Stage */}
      <div
        className="relative flex w-full items-center justify-center overflow-hidden rounded-md border"
        style={{
          height: `${Math.round(previewH)}px`,
          backgroundColor: draft.source === 'blank' ? '#ffffff' : 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {draft.source === 'blank' ? (
          <div className="flex flex-col items-center gap-1 text-[10px]" style={{ color: '#9ca3af' }}>
            <Sparkles size={14} />
            <span>Blank</span>
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              className="max-h-full max-w-full object-contain shadow-xs transition-opacity"
              style={{ opacity: rendered ? 1 : 0 }}
            />
            {!rendered && (
              <div
                className="absolute inset-0 flex items-center justify-center text-[11px] font-medium tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                {draft.originLabel}
              </div>
            )}
          </>
        )}

        {/* Badges */}
        <div className="pointer-events-none absolute right-1 bottom-1 flex items-center gap-1">
          {draft.hasCrop && (
            <span
              className="flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-semibold"
              style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              <Crop size={9} />
            </span>
          )}
          {draft.rotation !== 0 && (
            <span
              className="rounded px-1 py-0.5 text-[9px] font-semibold tabular-nums"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              {draft.rotation}°
            </span>
          )}
        </div>
      </div>

      {/* Footer Label */}
      <div className="mt-2 flex w-full items-center justify-between gap-1 px-0.5">
        <span className="text-xs font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
          {displayIndex + 1}
        </span>
        <span
          className="truncate text-[10px] tabular-nums"
          style={{ color: 'var(--text-muted)' }}
          title={draft.externalLabel ?? `${Math.round(effW)} × ${Math.round(effH)} pt`}
        >
          {draft.source === 'external'
            ? `+${draft.originLabel}`
            : draft.source === 'blank'
              ? `${Math.round(effW)}×${Math.round(effH)}`
              : draft.originLabel !== String(displayIndex + 1)
                ? `(${draft.originLabel})`
                : `${Math.round(effW)}×${Math.round(effH)}`}
        </span>
      </div>
    </div>
  );
}
