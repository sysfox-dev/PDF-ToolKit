import { useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type { PdfRect } from '@/types/pdf';
import { normalizeDragRect } from './toolsUtils';

export interface RedactionOverlayProps {
  docId: string;
  pageIndex: number;
  width: number;
  height: number;
  /** When true, pointer drag draws new redaction marks directly on the page */
  active: boolean;
  defaultFillColor?: string;
  defaultOverlayText?: string;
}

export function RedactionOverlay({
  docId,
  pageIndex,
  width,
  height,
  active,
  defaultFillColor = '#000000',
  defaultOverlayText = 'REDACTED',
}: RedactionOverlayProps) {
  const redactionsByDoc = useAppStore((s) => s.redactionsByDoc);
  const addRedactionMark = useAppStore((s) => s.addRedactionMark);
  const removeRedactionMark = useAppStore((s) => s.removeRedactionMark);

  const layerRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [previewRect, setPreviewRect] = useState<PdfRect | null>(null);

  const pageMarks = useMemo(
    () => (redactionsByDoc[docId] ?? []).filter((m) => m.pageIndex === pageIndex && !m.applied),
    [redactionsByDoc, docId, pageIndex],
  );

  if (!active && pageMarks.length === 0) return null;

  const getLocalCoords = (e: React.PointerEvent) => {
    const bounds = layerRef.current?.getBoundingClientRect();
    if (!bounds) return { x: 0, y: 0 };
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!active || e.button !== 0) return;
    e.stopPropagation();
    const pos = getLocalCoords(e);
    setDragStart(pos);
    setPreviewRect(null);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!active || !dragStart) return;
    const pos = getLocalCoords(e);
    setPreviewRect(normalizeDragRect(dragStart.x, dragStart.y, pos.x, pos.y, width, height));
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!active || !dragStart) return;
    const pos = getLocalCoords(e);
    const finalRect = normalizeDragRect(dragStart.x, dragStart.y, pos.x, pos.y, width, height);
    if (finalRect) {
      addRedactionMark(docId, {
        id: `redact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pageIndex,
        rect: finalRect,
        fillColor: defaultFillColor,
        overlayText: defaultOverlayText,
        applied: false,
        createdAt: Date.now(),
      });
    }
    setDragStart(null);
    setPreviewRect(null);
  };

  return (
    <div
      ref={layerRef}
      data-testid={`redaction-overlay-${pageIndex}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="absolute inset-0 z-20"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        cursor: active ? 'crosshair' : 'default',
        pointerEvents: active ? 'auto' : 'none',
      }}
    >
      {pageMarks.map((mark) => (
        <div
          key={mark.id}
          className="group pointer-events-auto absolute flex items-center justify-center border-2"
          style={{
            left: `${mark.rect.x * 100}%`,
            top: `${mark.rect.y * 100}%`,
            width: `${mark.rect.width * 100}%`,
            height: `${mark.rect.height * 100}%`,
            borderColor: 'var(--danger)',
            backgroundColor: 'rgba(220, 38, 38, 0.22)',
          }}
        >
          {mark.overlayText && (
            <span
              className="truncate px-1 text-[9px] font-bold tracking-wider uppercase"
              style={{ color: '#ffffff', textShadow: '0 1px 2px rgba(0,0,0,0.65)' }}
            >
              {mark.overlayText}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              removeRedactionMark(docId, mark.id);
            }}
            aria-label="Remove redaction mark"
            className="absolute -top-2.5 -right-2.5 flex h-4 w-4 items-center justify-center rounded-full text-white opacity-0 transition-opacity group-hover:opacity-100"
            style={{ backgroundColor: 'var(--danger)' }}
          >
            <X size={10} />
          </button>
        </div>
      ))}

      {previewRect && (
        <div
          className="pointer-events-none absolute border-2 border-dashed"
          style={{
            left: `${previewRect.x * 100}%`,
            top: `${previewRect.y * 100}%`,
            width: `${previewRect.width * 100}%`,
            height: `${previewRect.height * 100}%`,
            borderColor: 'var(--danger)',
            backgroundColor: 'rgba(220, 38, 38, 0.16)',
          }}
        />
      )}
    </div>
  );
}
