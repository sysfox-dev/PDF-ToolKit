import { useEffect, useRef, useState } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import { pdfjsLib } from '@/lib/pdfjs';
import type { PageRotation, PdfRect } from '@/types/pdf';

export interface TextSelectionPayload {
  pageNumber: number; // 1-based
  pageIndex: number; // 0-based
  text: string;
  /** Normalized 0..1 bounding rects relative to rendered page dimensions */
  rects: PdfRect[];
}

export interface TextLayerSpan {
  id: string;
  text: string;
  left: number;
  top: number;
  fontSize: number;
  scaleX: number;
  angleDeg: number;
}

export interface TextLayerProps {
  pageNumber: number;
  width: number;
  height: number;
  scale: number;
  rotation: PageRotation;
  pdfPage: PDFPageProxy | null;
  /** Whether text selection & mouse events are enabled (turn off when drawing ink/shapes) */
  interactive?: boolean;
  /** Emits normalized selection rects for highlight/underline/strikeout/squiggly tools */
  onTextSelect?: (payload: TextSelectionPayload) => void;
}

/**
 * Pure helper converting DOMRect client rects into normalized 0..1 PdfRects
 * relative to a page container's bounding box.
 */
export function normalizeClientRects(
  clientRects: Array<{ left: number; top: number; width: number; height: number }>,
  containerRect: { left: number; top: number; width: number; height: number },
): PdfRect[] {
  const cw = Math.max(1, containerRect.width);
  const ch = Math.max(1, containerRect.height);
  const out: PdfRect[] = [];

  for (const r of clientRects) {
    if (r.width < 1 || r.height < 1) continue;
    const x = Math.max(0, Math.min(1, (r.left - containerRect.left) / cw));
    const y = Math.max(0, Math.min(1, (r.top - containerRect.top) / ch));
    const width = Math.max(0.002, Math.min(1 - x, r.width / cw));
    const height = Math.max(0.004, Math.min(1 - y, r.height / ch));
    out.push({ x, y, width, height });
  }
  return out;
}

/**
 * Lightweight selectable & copyable PDF.js text layer synchronized with zoom/rotation.
 * Emits normalized 0..1 selection rects for text markup annotations.
 */
export function TextLayer({
  pageNumber,
  width,
  height,
  scale,
  rotation,
  pdfPage,
  interactive = true,
  onTextSelect,
}: TextLayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [spans, setSpans] = useState<TextLayerSpan[]>([]);

  useEffect(() => {
    if (!pdfPage) {
      setSpans([]);
      return;
    }

    let cancelled = false;
    const viewport = pdfPage.getViewport({ scale, rotation });

    void pdfPage
      .getTextContent()
      .then((content) => {
        if (cancelled) return;
        const computed: TextLayerSpan[] = [];
        const items = content.items as Array<{
          str?: string;
          transform?: number[];
          width?: number;
        }>;

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (!item.str || !item.transform) continue;
          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]);
          const fontSize = Math.max(4, fontHeight);
          const angleDeg = (Math.atan2(tx[1], tx[0]) * 180) / Math.PI;
          const targetWidth = (item.width ?? 0) * scale;
          const estWidth = Math.max(1, item.str.length * fontSize * 0.55);
          const scaleX = targetWidth > 0 ? Math.max(0.4, Math.min(2.5, targetWidth / estWidth)) : 1;

          computed.push({
            id: `${pageNumber}-${i}`,
            text: item.str,
            left: tx[4],
            top: tx[5] - fontSize * 0.85,
            fontSize,
            scaleX,
            angleDeg,
          });
        }
        setSpans(computed);
      })
      .catch(() => {
        if (!cancelled) setSpans([]);
      });

    return () => {
      cancelled = true;
    };
  }, [pdfPage, pageNumber, scale, rotation]);

  const handleMouseUp = () => {
    if (!interactive || !onTextSelect) return;
    const container = containerRef.current;
    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) return;

    const text = selection.toString().trim();
    if (!text) return;

    const range = selection.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;

    const containerRect = container.getBoundingClientRect();
    const rawRects = Array.from(range.getClientRects());
    const rects = normalizeClientRects(rawRects, containerRect);
    if (rects.length === 0) return;

    onTextSelect({
      pageNumber,
      pageIndex: pageNumber - 1,
      text,
      rects,
    });
  };

  return (
    <div
      ref={containerRef}
      onMouseUp={handleMouseUp}
      className="selectable relative overflow-hidden"
      style={{
        width,
        height,
        pointerEvents: interactive ? 'auto' : 'none',
        userSelect: interactive ? 'text' : 'none',
        WebkitUserSelect: interactive ? 'text' : 'none',
      }}
      data-testid={`text-layer-p${pageNumber}`}
    >
      {spans.map((span) => (
        <span
          key={span.id}
          style={{
            position: 'absolute',
            left: span.left,
            top: span.top,
            fontSize: span.fontSize,
            lineHeight: 1,
            whiteSpace: 'pre',
            color: 'transparent',
            transformOrigin: '0% 0%',
            transform:
              Math.abs(span.angleDeg) > 0.5
                ? `rotate(${span.angleDeg}deg) scaleX(${span.scaleX})`
                : Math.abs(span.scaleX - 1) > 0.05
                  ? `scaleX(${span.scaleX})`
                  : undefined,
            cursor: 'text',
          }}
        >
          {span.text}
        </span>
      ))}
    </div>
  );
}
