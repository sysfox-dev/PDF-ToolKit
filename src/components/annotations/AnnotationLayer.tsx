import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import type {
  Annotation,
  CalloutAnnotation,
  FreeTextAnnotation,
  InkAnnotation,
  LineAnnotation,
  PdfPoint,
  PdfRect,
  ShapeAnnotation,
  StampAnnotation,
  StickyNoteAnnotation,
  TextMarkupAnnotation,
} from '@/types/pdf';
import {
  buildSmoothSvgPath,
  buildSquigglyPath,
  clamp01,
  clampPoint,
  createAnnotationId,
  getAnnotationBounds,
  getSelectionRectsInContainer,
  isPointNearAnnotation,
  moveAnnotationBy,
  normalizeRect,
  STAMP_PRESETS,
} from './annotationUtils';

export interface AnnotationLayerProps {
  docId: string;
  pageIndex: number;
  width: number;
  height: number;
  scale?: number;
  rotation?: number;
  author?: string;
  /** Optional external text selection rects (normalized 0..1) from TextLayer. */
  pendingSelectionRects?: PdfRect[] | null;
  onSelectionConsumed?: () => void;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

type DragState =
  | { kind: 'draw-ink'; points: PdfPoint[] }
  | { kind: 'draw-rect'; start: PdfPoint; current: PdfPoint }
  | { kind: 'draw-line'; start: PdfPoint; current: PdfPoint }
  | { kind: 'move'; annotationId: string; startPointer: PdfPoint; initialSnapshot: Annotation[]; origin: Annotation }
  | { kind: 'resize'; annotationId: string; handle: ResizeHandle; startPointer: PdfPoint; initialRect: PdfRect; initialSnapshot: Annotation[] }
  | { kind: 'erase'; erasedIds: Set<string> };

const ANNOTATION_TOOLS = new Set([
  'select',
  'highlight',
  'underline',
  'strikeout',
  'squiggly',
  'ink',
  'rect',
  'ellipse',
  'line',
  'arrow',
  'callout',
  'note',
  'freetext',
  'stamp',
]);

const TEXT_MARKUP_TOOLS = new Set(['highlight', 'underline', 'strikeout', 'squiggly']);
const RECT_DRAW_TOOLS = new Set(['rect', 'ellipse', 'freetext', 'callout', 'highlight', 'underline', 'strikeout', 'squiggly']);
const LINE_DRAW_TOOLS = new Set(['line', 'arrow']);

const RESIZE_HANDLES: Array<{ id: ResizeHandle; cursor: string; getPos: (r: PdfRect) => { left: number; top: number } }> = [
  { id: 'nw', cursor: 'nwse-resize', getPos: (r) => ({ left: r.x, top: r.y }) },
  { id: 'n', cursor: 'ns-resize', getPos: (r) => ({ left: r.x + r.width / 2, top: r.y }) },
  { id: 'ne', cursor: 'nesw-resize', getPos: (r) => ({ left: r.x + r.width, top: r.y }) },
  { id: 'e', cursor: 'ew-resize', getPos: (r) => ({ left: r.x + r.width, top: r.y + r.height / 2 }) },
  { id: 'se', cursor: 'nwse-resize', getPos: (r) => ({ left: r.x + r.width, top: r.y + r.height }) },
  { id: 's', cursor: 'ns-resize', getPos: (r) => ({ left: r.x + r.width / 2, top: r.y + r.height }) },
  { id: 'sw', cursor: 'nesw-resize', getPos: (r) => ({ left: r.x, top: r.y + r.height }) },
  { id: 'w', cursor: 'ew-resize', getPos: (r) => ({ left: r.x, top: r.y + r.height / 2 }) },
];

function applyResize(rect: PdfRect, handle: ResizeHandle, dx: number, dy: number): PdfRect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  const minSize = 0.025;

  if (handle.includes('w')) left = Math.min(right - minSize, clamp01(left + dx));
  if (handle.includes('e')) right = Math.max(left + minSize, clamp01(right + dx));
  if (handle.includes('n')) top = Math.min(bottom - minSize, clamp01(top + dy));
  if (handle.includes('s')) bottom = Math.max(top + minSize, clamp01(bottom + dy));

  return { x: left, y: top, width: right - left, height: bottom - top };
}

function canResize(annot: Annotation): annot is
  | ShapeAnnotation
  | FreeTextAnnotation
  | StampAnnotation
  | CalloutAnnotation {
  return (
    annot.type === 'rect' ||
    annot.type === 'ellipse' ||
    annot.type === 'freetext' ||
    annot.type === 'stamp' ||
    annot.type === 'callout' ||
    annot.type === 'signature'
  );
}

export const AnnotationLayer: React.FC<AnnotationLayerProps> = ({
  docId,
  pageIndex,
  width,
  height,
  scale = 1,
  author = 'User',
  pendingSelectionRects,
  onSelectionConsumed,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  const locale = useAppStore((s) => s.locale);
  const appMode = useAppStore((s) => s.appMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const toolStyle = useAppStore((s) => s.toolStyle);
  const allAnnotations = useAppStore((s) => s.annotationsByDoc[docId]);
  const selectedId = useAppStore((s) => s.selectedAnnotationId);
  const addAnnotation = useAppStore((s) => s.addAnnotation);
  const updateAnnotation = useAppStore((s) => s.updateAnnotation);
  const commitAnnotationSnapshot = useAppStore((s) => s.commitAnnotationSnapshot);
  const deleteAnnotation = useAppStore((s) => s.deleteAnnotation);
  const selectAnnotation = useAppStore((s) => s.selectAnnotation);

  const pageAnnotations = (allAnnotations ?? []).filter((a) => a.pageIndex === pageIndex);
  const isAnnotateInteractive = appMode === 'annotate' && ANNOTATION_TOOLS.has(activeTool);
  const isEraser = appMode === 'annotate' && activeTool === 'ink' && toolStyle.eraserMode;

  const toNormalizedPoint = useCallback((clientX: number, clientY: number): PdfPoint => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return clampPoint({
      x: (clientX - rect.left) / rect.width,
      y: (clientY - rect.top) / rect.height,
    });
  }, []);

  // Create text markup annotation from external pendingSelectionRects when provided
  useEffect(() => {
    if (
      !pendingSelectionRects ||
      pendingSelectionRects.length === 0 ||
      !TEXT_MARKUP_TOOLS.has(activeTool)
    ) {
      return;
    }
    const now = Date.now();
    const annot: TextMarkupAnnotation = {
      id: createAnnotationId(activeTool),
      type: activeTool as TextMarkupAnnotation['type'],
      pageIndex,
      author,
      color: toolStyle.color,
      opacity: activeTool === 'highlight' ? Math.min(toolStyle.opacity, 0.5) : 0.95,
      rects: pendingSelectionRects,
      createdAt: now,
      updatedAt: now,
    };
    addAnnotation(docId, annot);
    onSelectionConsumed?.();
  }, [
    pendingSelectionRects,
    activeTool,
    pageIndex,
    author,
    toolStyle.color,
    toolStyle.opacity,
    docId,
    addAnnotation,
    onSelectionConsumed,
  ]);

  // Delete selected annotation on Delete / Backspace (unless editing text)
  useEffect(() => {
    if (!selectedId || editingTextId || openNoteId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const belongsHere = pageAnnotations.some((a) => a.id === selectedId);
        if (belongsHere) {
          e.preventDefault();
          deleteAnnotation(docId, selectedId);
        }
      } else if (e.key === 'Escape') {
        selectAnnotation(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, editingTextId, openNoteId, pageAnnotations, docId, deleteAnnotation, selectAnnotation]);

  const handlePointerDownSurface = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isAnnotateInteractive || e.button !== 0) return;
    // Ignore clicks on child interactive popovers/textareas
    if ((e.target as HTMLElement).closest('[data-annot-ui="true"]')) return;

    const pt = toNormalizedPoint(e.clientX, e.clientY);

    if (isEraser) {
      e.currentTarget.setPointerCapture(e.pointerId);
      const hit = [...pageAnnotations].reverse().find((a) => isPointNearAnnotation(pt, a));
      const erasedIds = new Set<string>();
      if (hit) {
        deleteAnnotation(docId, hit.id);
        erasedIds.add(hit.id);
      }
      setDrag({ kind: 'erase', erasedIds });
      return;
    }

    // Text-snapping markup if DOM has an active text selection inside this page
    if (TEXT_MARKUP_TOOLS.has(activeTool) && containerRef.current) {
      const domRects = getSelectionRectsInContainer(containerRef.current);
      if (domRects.length > 0) {
        const now = Date.now();
        const annot: TextMarkupAnnotation = {
          id: createAnnotationId(activeTool),
          type: activeTool as TextMarkupAnnotation['type'],
          pageIndex,
          author,
          color: toolStyle.color,
          opacity: activeTool === 'highlight' ? Math.min(toolStyle.opacity, 0.5) : 0.95,
          rects: domRects,
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, annot);
        window.getSelection()?.removeAllRanges();
        return;
      }
    }

    if (activeTool === 'select') {
      selectAnnotation(null);
      setOpenNoteId(null);
      setEditingTextId(null);
      return;
    }

    if (activeTool === 'note') {
      const now = Date.now();
      const note: StickyNoteAnnotation = {
        id: createAnnotationId('note'),
        type: 'note',
        pageIndex,
        author,
        color: toolStyle.color === '#111827' ? '#FACC15' : toolStyle.color,
        opacity: 1,
        position: pt,
        icon: 'comment',
        contents: '',
        createdAt: now,
        updatedAt: now,
      };
      addAnnotation(docId, note);
      setOpenNoteId(note.id);
      return;
    }

    if (activeTool === 'stamp') {
      const presetInfo = STAMP_PRESETS.find((s) => s.preset === toolStyle.stampPreset) ?? STAMP_PRESETS[0];
      const w = 0.24;
      const h = 0.075;
      const label =
        toolStyle.stampPreset === 'CUSTOM'
          ? toolStyle.customStampLabel || (locale === 'zh-CN' ? '自定义' : 'CUSTOM')
          : locale === 'zh-CN'
            ? presetInfo.labelZh
            : presetInfo.labelEn;
      const now = Date.now();
      const stamp: StampAnnotation = {
        id: createAnnotationId('stamp'),
        type: 'stamp',
        pageIndex,
        author,
        color: toolStyle.stampPreset === 'CUSTOM' ? toolStyle.color : presetInfo.color,
        opacity: 0.92,
        preset: toolStyle.stampPreset,
        label,
        sublabel: toolStyle.customStampSublabel || new Date().toLocaleDateString(),
        rotation: -12,
        rect: {
          x: clamp01(Math.min(1 - w, pt.x - w / 2)),
          y: clamp01(Math.min(1 - h, pt.y - h / 2)),
          width: w,
          height: h,
        },
        createdAt: now,
        updatedAt: now,
      };
      addAnnotation(docId, stamp);
      return;
    }

    if (activeTool === 'ink') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'draw-ink', points: [pt] });
      return;
    }

    if (LINE_DRAW_TOOLS.has(activeTool)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'draw-line', start: pt, current: pt });
      return;
    }

    if (RECT_DRAW_TOOLS.has(activeTool)) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'draw-rect', start: pt, current: pt });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);

    if (drag.kind === 'draw-ink') {
      const last = drag.points[drag.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.002) {
        setDrag({ ...drag, points: [...drag.points, pt] });
      }
      return;
    }

    if (drag.kind === 'draw-rect' || drag.kind === 'draw-line') {
      setDrag({ ...drag, current: pt });
      return;
    }

    if (drag.kind === 'erase') {
      const hit = [...pageAnnotations]
        .reverse()
        .find((a) => !drag.erasedIds.has(a.id) && isPointNearAnnotation(pt, a));
      if (hit) {
        deleteAnnotation(docId, hit.id);
        drag.erasedIds.add(hit.id);
      }
      return;
    }

    if (drag.kind === 'move') {
      const dx = pt.x - drag.startPointer.x;
      const dy = pt.y - drag.startPointer.y;
      const patch = moveAnnotationBy(drag.origin, dx, dy);
      updateAnnotation(docId, drag.annotationId, patch, { skipHistory: true });
      return;
    }

    if (drag.kind === 'resize') {
      const dx = pt.x - drag.startPointer.x;
      const dy = pt.y - drag.startPointer.y;
      const nextRect = applyResize(drag.initialRect, drag.handle, dx, dy);
      updateAnnotation(docId, drag.annotationId, { rect: nextRect } as Partial<Annotation>, {
        skipHistory: true,
      });
    }
  };

  const handlePointerUp = () => {
    if (!drag) return;
    const now = Date.now();

    if (drag.kind === 'draw-ink' && drag.points.length > 0) {
      const ink: InkAnnotation = {
        id: createAnnotationId('ink'),
        type: 'ink',
        pageIndex,
        author,
        color: toolStyle.color,
        opacity: toolStyle.highlighterMode
          ? Math.max(0.2, Math.min(toolStyle.opacity, 0.5))
          : Math.max(0.25, toolStyle.opacity),
        strokeWidth: toolStyle.highlighterMode
          ? Math.max(10, toolStyle.strokeWidth * 4)
          : toolStyle.strokeWidth,
        paths: [drag.points],
        createdAt: now,
        updatedAt: now,
      };
      addAnnotation(docId, ink);
    } else if (drag.kind === 'draw-line') {
      if (Math.hypot(drag.current.x - drag.start.x, drag.current.y - drag.start.y) > 0.008) {
        const line: LineAnnotation = {
          id: createAnnotationId(activeTool),
          type: activeTool as 'line' | 'arrow',
          pageIndex,
          author,
          color: toolStyle.color,
          opacity: Math.max(0.3, toolStyle.opacity),
          start: drag.start,
          end: drag.current,
          strokeWidth: toolStyle.strokeWidth,
          borderStyle: toolStyle.borderStyle,
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, line);
      }
    } else if (drag.kind === 'draw-rect') {
      let rect = normalizeRect(drag.start, drag.current);
      if (rect.width < 0.01 && rect.height < 0.01) {
        if (activeTool === 'freetext' || activeTool === 'callout') {
          rect = {
            x: clamp01(Math.min(0.76, drag.start.x)),
            y: clamp01(Math.min(0.9, drag.start.y)),
            width: 0.24,
            height: 0.08,
          };
        } else {
          setDrag(null);
          return;
        }
      }

      if (TEXT_MARKUP_TOOLS.has(activeTool)) {
        const markup: TextMarkupAnnotation = {
          id: createAnnotationId(activeTool),
          type: activeTool as TextMarkupAnnotation['type'],
          pageIndex,
          author,
          color: toolStyle.color,
          opacity:
            activeTool === 'highlight'
              ? Math.max(0.2, Math.min(toolStyle.opacity, 0.5))
              : Math.max(0.25, toolStyle.opacity),
          rects: [rect],
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, markup);
      } else if (activeTool === 'rect' || activeTool === 'ellipse') {
        const shape: ShapeAnnotation = {
          id: createAnnotationId(activeTool),
          type: activeTool,
          pageIndex,
          author,
          color: toolStyle.color,
          opacity: Math.max(0.25, toolStyle.opacity),
          rect,
          strokeWidth: toolStyle.strokeWidth,
          fillColor: toolStyle.fillColor,
          borderStyle: toolStyle.borderStyle,
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, shape);
      } else if (activeTool === 'freetext') {
        const ft: FreeTextAnnotation = {
          id: createAnnotationId('freetext'),
          type: 'freetext',
          pageIndex,
          author,
          color: toolStyle.color === '#FACC15' ? '#111827' : toolStyle.color,
          opacity: 1,
          rect,
          text: '',
          fontSize: toolStyle.fontSize,
          fontFamily: toolStyle.fontFamily,
          fillColor: toolStyle.fillColor === 'transparent' ? 'rgba(255,255,255,0.88)' : toolStyle.fillColor,
          borderColor: 'var(--border-default)',
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, ft);
        setEditingTextId(ft.id);
      } else if (activeTool === 'callout') {
        const anchor = drag.start;
        const boxX = clamp01(Math.min(0.75, drag.current.x + 0.04));
        const boxY = clamp01(Math.min(0.88, drag.current.y - 0.03));
        const boxRect: PdfRect = {
          x: boxX,
          y: boxY,
          width: Math.max(0.2, rect.width),
          height: Math.max(0.08, rect.height),
        };
        const knee: PdfPoint = {
          x: (anchor.x + boxRect.x) / 2,
          y: boxRect.y + boxRect.height / 2,
        };
        const callout: CalloutAnnotation = {
          id: createAnnotationId('callout'),
          type: 'callout',
          pageIndex,
          author,
          color: toolStyle.color === '#FACC15' ? '#DC2626' : toolStyle.color,
          opacity: 1,
          anchor,
          knee,
          rect: boxRect,
          text: '',
          fontSize: Math.max(11, toolStyle.fontSize - 1),
          fillColor: '#FFFBEB',
          strokeWidth: Math.max(1.5, toolStyle.strokeWidth),
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, callout);
        setEditingTextId(callout.id);
      }
    } else if (drag.kind === 'move' || drag.kind === 'resize') {
      commitAnnotationSnapshot(docId, drag.initialSnapshot);
    }

    setDrag(null);
  };

  const startMove = (e: React.PointerEvent, annot: Annotation) => {
    if (e.button !== 0 || isEraser) return;
    if (appMode !== 'annotate' || activeTool !== 'select') return;
    e.stopPropagation();
    selectAnnotation(annot.id);
    if (annot.locked) return;
    containerRef.current?.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'move',
      annotationId: annot.id,
      startPointer: toNormalizedPoint(e.clientX, e.clientY),
      initialSnapshot: allAnnotations ?? [],
      origin: annot,
    });
  };

  const startResize = (e: React.PointerEvent, annot: Annotation, handle: ResizeHandle) => {
    if (e.button !== 0 || !canResize(annot) || annot.locked) return;
    e.stopPropagation();
    containerRef.current?.setPointerCapture(e.pointerId);
    setDrag({
      kind: 'resize',
      annotationId: annot.id,
      handle,
      startPointer: toNormalizedPoint(e.clientX, e.clientY),
      initialRect: { ...annot.rect },
      initialSnapshot: allAnnotations ?? [],
    });
  };

  const selectedAnnotation = pageAnnotations.find((a) => a.id === selectedId) ?? null;
  const arrowMarkerId = `annot-arrow-${pageIndex}`;

  const cursorStyle = !isAnnotateInteractive
    ? 'default'
    : isEraser
      ? 'cell'
      : activeTool === 'select'
        ? 'default'
        : TEXT_MARKUP_TOOLS.has(activeTool)
          ? 'text'
          : 'crosshair';

  return (
    <div
      ref={containerRef}
      data-testid={`annotation-layer-page-${pageIndex}`}
      onPointerDown={handlePointerDownSurface}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      style={{
        position: 'absolute',
        inset: 0,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: isAnnotateInteractive ? 'auto' : 'none',
        cursor: cursorStyle,
        userSelect: TEXT_MARKUP_TOOLS.has(activeTool) ? 'text' : 'none',
        touchAction: isAnnotateInteractive ? 'none' : 'auto',
        zIndex: 12,
      }}
    >
      {/* Vector SVG layer for shapes, markups, ink, callouts, arrows */}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}
      >
        <defs>
          {pageAnnotations
            .filter((a) => a.type === 'arrow' || a.type === 'callout')
            .map((a) => (
              <marker
                key={a.id}
                id={`${arrowMarkerId}-${a.id}`}
                markerWidth="10"
                markerHeight="10"
                refX="8"
                refY="3"
                orient="auto"
              >
                <path d="M0,0 L0,6 L9,3 z" fill={a.color} />
              </marker>
            ))}
          <marker
            id={`${arrowMarkerId}-preview`}
            markerWidth="10"
            markerHeight="10"
            refX="8"
            refY="3"
            orient="auto"
          >
            <path d="M0,0 L0,6 L9,3 z" fill={toolStyle.color} />
          </marker>
        </defs>

        {pageAnnotations.map((annot) => {
          const hitPointer = appMode === 'annotate' && (activeTool === 'select' || isEraser) ? 'auto' : 'none';
          switch (annot.type) {
            case 'highlight':
            case 'underline':
            case 'strikeout':
            case 'squiggly':
              return (
                <g
                  key={annot.id}
                  style={{ pointerEvents: hitPointer, cursor: isEraser ? 'cell' : 'move' }}
                  onPointerDown={(e) => startMove(e, annot)}
                >
                  {annot.rects.map((r, idx) => {
                    const rx = r.x * width;
                    const ry = r.y * height;
                    const rw = r.width * width;
                    const rh = r.height * height;
                    if (annot.type === 'highlight') {
                      return (
                        <rect
                          key={idx}
                          data-annot-type="highlight"
                          x={rx}
                          y={ry}
                          width={rw}
                          height={rh}
                          fill={annot.color}
                          fillOpacity={Math.max(0.2, Math.min(annot.opacity, 0.5))}
                          style={{ mixBlendMode: 'multiply' }}
                          rx={2}
                        />
                      );
                    }
                    if (annot.type === 'underline') {
                      return (
                        <line
                          key={idx}
                          x1={rx}
                          y1={ry + rh - 1}
                          x2={rx + rw}
                          y2={ry + rh - 1}
                          stroke={annot.color}
                          strokeWidth={Math.max(1.5, 2 * scale)}
                          strokeOpacity={annot.opacity}
                        />
                      );
                    }
                    if (annot.type === 'strikeout') {
                      return (
                        <line
                          key={idx}
                          x1={rx}
                          y1={ry + rh / 2}
                          x2={rx + rw}
                          y2={ry + rh / 2}
                          stroke={annot.color}
                          strokeWidth={Math.max(1.5, 2 * scale)}
                          strokeOpacity={annot.opacity}
                        />
                      );
                    }
                    return (
                      <path
                        key={idx}
                        d={buildSquigglyPath(rx, ry + rh - 2, rw, 2.2 * Math.max(0.8, scale), 7 * Math.max(0.8, scale))}
                        fill="none"
                        stroke={annot.color}
                        strokeWidth={Math.max(1.2, 1.5 * scale)}
                        strokeOpacity={annot.opacity}
                      />
                    );
                  })}
                </g>
              );

            case 'ink':
              return (
                <g
                  key={annot.id}
                  style={{ pointerEvents: hitPointer, cursor: isEraser ? 'cell' : 'move' }}
                  onPointerDown={(e) => startMove(e, annot)}
                >
                  {annot.paths.map((path, idx) => (
                    <path
                      key={idx}
                      d={buildSmoothSvgPath(path, width, height)}
                      fill="none"
                      stroke={annot.color}
                      strokeWidth={annot.strokeWidth * Math.max(0.8, scale)}
                      strokeOpacity={annot.opacity}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ mixBlendMode: annot.opacity < 0.6 ? 'multiply' : 'normal' }}
                    />
                  ))}
                </g>
              );

            case 'rect':
              return (
                <rect
                  key={annot.id}
                  x={annot.rect.x * width}
                  y={annot.rect.y * height}
                  width={annot.rect.width * width}
                  height={annot.rect.height * height}
                  fill={annot.fillColor && annot.fillColor !== 'transparent' ? annot.fillColor : 'transparent'}
                  fillOpacity={annot.fillColor && annot.fillColor !== 'transparent' ? 0.25 : 0}
                  stroke={annot.color}
                  strokeWidth={annot.strokeWidth * Math.max(0.8, scale)}
                  strokeOpacity={annot.opacity}
                  strokeDasharray={annot.borderStyle === 'dashed' ? '6 4' : undefined}
                  style={{ pointerEvents: hitPointer, cursor: isEraser ? 'cell' : 'move' }}
                  onPointerDown={(e) => startMove(e, annot)}
                />
              );

            case 'ellipse':
              return (
                <ellipse
                  key={annot.id}
                  cx={(annot.rect.x + annot.rect.width / 2) * width}
                  cy={(annot.rect.y + annot.rect.height / 2) * height}
                  rx={(annot.rect.width * width) / 2}
                  ry={(annot.rect.height * height) / 2}
                  fill={annot.fillColor && annot.fillColor !== 'transparent' ? annot.fillColor : 'transparent'}
                  fillOpacity={annot.fillColor && annot.fillColor !== 'transparent' ? 0.25 : 0}
                  stroke={annot.color}
                  strokeWidth={annot.strokeWidth * Math.max(0.8, scale)}
                  strokeOpacity={annot.opacity}
                  strokeDasharray={annot.borderStyle === 'dashed' ? '6 4' : undefined}
                  style={{ pointerEvents: hitPointer, cursor: isEraser ? 'cell' : 'move' }}
                  onPointerDown={(e) => startMove(e, annot)}
                />
              );

            case 'line':
            case 'arrow':
              return (
                <g
                  key={annot.id}
                  style={{ pointerEvents: hitPointer, cursor: isEraser ? 'cell' : 'move' }}
                  onPointerDown={(e) => startMove(e, annot)}
                >
                  {/* Transparent wider hit stroke */}
                  <line
                    x1={annot.start.x * width}
                    y1={annot.start.y * height}
                    x2={annot.end.x * width}
                    y2={annot.end.y * height}
                    stroke="transparent"
                    strokeWidth={12}
                  />
                  <line
                    x1={annot.start.x * width}
                    y1={annot.start.y * height}
                    x2={annot.end.x * width}
                    y2={annot.end.y * height}
                    stroke={annot.color}
                    strokeWidth={annot.strokeWidth * Math.max(0.8, scale)}
                    strokeOpacity={annot.opacity}
                    strokeDasharray={annot.borderStyle === 'dashed' ? '6 4' : undefined}
                    markerEnd={annot.type === 'arrow' ? `url(#${arrowMarkerId}-${annot.id})` : undefined}
                  />
                </g>
              );

            case 'callout': {
              const ax = annot.anchor.x * width;
              const ay = annot.anchor.y * height;
              const kx = annot.knee.x * width;
              const ky = annot.knee.y * height;
              const bx =
                (annot.knee.x < annot.rect.x + annot.rect.width / 2
                  ? annot.rect.x
                  : annot.rect.x + annot.rect.width) * width;
              const by = (annot.rect.y + annot.rect.height / 2) * height;
              return (
                <polyline
                  key={annot.id}
                  points={`${bx},${by} ${kx},${ky} ${ax},${ay}`}
                  fill="none"
                  stroke={annot.color}
                  strokeWidth={annot.strokeWidth * Math.max(0.8, scale)}
                  markerEnd={`url(#${arrowMarkerId}-${annot.id})`}
                />
              );
            }

            default:
              return null;
          }
        })}

        {/* Live drawing preview */}
        {drag?.kind === 'draw-ink' && (
          <path
            d={buildSmoothSvgPath(drag.points, width, height)}
            fill="none"
            stroke={toolStyle.color}
            strokeWidth={
              (toolStyle.highlighterMode ? Math.max(10, toolStyle.strokeWidth * 4) : toolStyle.strokeWidth) *
              Math.max(0.8, scale)
            }
            strokeOpacity={
              toolStyle.highlighterMode
                ? Math.max(0.2, Math.min(toolStyle.opacity, 0.5))
                : Math.max(0.25, toolStyle.opacity)
            }
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {drag?.kind === 'draw-line' && (
          <line
            x1={drag.start.x * width}
            y1={drag.start.y * height}
            x2={drag.current.x * width}
            y2={drag.current.y * height}
            stroke={toolStyle.color}
            strokeWidth={toolStyle.strokeWidth * Math.max(0.8, scale)}
            strokeOpacity={Math.max(0.3, toolStyle.opacity)}
            strokeDasharray="5 3"
            markerEnd={activeTool === 'arrow' ? `url(#${arrowMarkerId}-preview)` : undefined}
          />
        )}
        {drag?.kind === 'draw-rect' && (() => {
          const r = normalizeRect(drag.start, drag.current);
          if (activeTool === 'ellipse') {
            return (
              <ellipse
                cx={(r.x + r.width / 2) * width}
                cy={(r.y + r.height / 2) * height}
                rx={(r.width * width) / 2}
                ry={(r.height * height) / 2}
                fill="none"
                stroke={toolStyle.color}
                strokeWidth={toolStyle.strokeWidth * Math.max(0.8, scale)}
                strokeOpacity={Math.max(0.3, toolStyle.opacity)}
                strokeDasharray="5 3"
              />
            );
          }
          const isHighlightPreview = activeTool === 'highlight';
          return (
            <rect
              data-annot-preview={isHighlightPreview ? 'highlight' : activeTool}
              x={r.x * width}
              y={r.y * height}
              width={r.width * width}
              height={r.height * height}
              fill={TEXT_MARKUP_TOOLS.has(activeTool) ? toolStyle.color : 'none'}
              fillOpacity={
                isHighlightPreview
                  ? Math.max(0.3, Math.min(toolStyle.opacity, 0.5))
                  : TEXT_MARKUP_TOOLS.has(activeTool)
                    ? 0.12
                    : 0
              }
              stroke={toolStyle.color}
              strokeWidth={isHighlightPreview ? 1.5 : toolStyle.strokeWidth * Math.max(0.8, scale)}
              strokeOpacity={isHighlightPreview ? 0.9 : Math.max(0.3, toolStyle.opacity)}
              strokeDasharray="5 3"
              rx={isHighlightPreview ? 2 : 0}
              style={isHighlightPreview ? { mixBlendMode: 'multiply' } : undefined}
            />
          );
        })()}
      </svg>

      {/* HTML overlay items: Sticky Notes, FreeText, Callout boxes, Stamps, Signatures */}
      {pageAnnotations.map((annot) => {
        if (annot.type === 'note') {
          const isOpen = openNoteId === annot.id;
          return (
            <div
              key={annot.id}
              data-annot-ui="true"
              style={{
                position: 'absolute',
                left: `${annot.position.x * width - 12}px`,
                top: `${annot.position.y * height - 12}px`,
                pointerEvents: 'auto',
                zIndex: isOpen ? 30 : 15,
              }}
            >
              <button
                type="button"
                title={annot.contents || (locale === 'zh-CN' ? '打开便签' : 'Open note')}
                onPointerDown={(e) => {
                  startMove(e, annot);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  selectAnnotation(annot.id);
                  setOpenNoteId(isOpen ? null : annot.id);
                }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid rgba(0,0,0,0.2)',
                  background: annot.color,
                  color: '#1f2937',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: 'var(--shadow-popover)',
                  cursor: 'pointer',
                }}
              >
                <MessageSquare size={13} />
              </button>
              {isOpen && (
                <div
                  style={{
                    position: 'absolute',
                    left: 28,
                    top: 0,
                    width: 228,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-default)',
                    boxShadow: 'var(--shadow-popover)',
                    padding: 8,
                    zIndex: 40,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 6,
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span>{locale === 'zh-CN' ? '便签批注' : 'Sticky Note'}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        aria-label={locale === 'zh-CN' ? '删除批注' : 'Delete note'}
                        onClick={() => deleteAnnotation(docId, annot.id)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--danger)',
                          cursor: 'pointer',
                          padding: 2,
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label={locale === 'zh-CN' ? '关闭' : 'Close'}
                        onClick={() => setOpenNoteId(null)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          padding: 2,
                        }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                  <textarea
                    autoFocus
                    value={annot.contents ?? ''}
                    placeholder={locale === 'zh-CN' ? '输入批注内容…' : 'Write a comment…'}
                    onChange={(e) =>
                      updateAnnotation(docId, annot.id, { contents: e.target.value }, { skipHistory: true })
                    }
                    rows={3}
                    style={{
                      width: '100%',
                      resize: 'vertical',
                      fontSize: 12,
                      padding: 6,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-input)',
                      color: 'var(--text-primary)',
                      outline: 'none',
                    }}
                  />
                </div>
              )}
            </div>
          );
        }

        if (annot.type === 'freetext' || annot.type === 'callout') {
          const isEditing = editingTextId === annot.id;
          return (
            <div
              key={annot.id}
              data-annot-ui="true"
              onPointerDown={(e) => {
                if (!isEditing) startMove(e, annot);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                selectAnnotation(annot.id);
                setEditingTextId(annot.id);
              }}
              style={{
                position: 'absolute',
                left: `${annot.rect.x * width}px`,
                top: `${annot.rect.y * height}px`,
                width: `${annot.rect.width * width}px`,
                height: `${annot.rect.height * height}px`,
                background: annot.fillColor ?? 'rgba(255,255,255,0.88)',
                border:
                  annot.type === 'callout'
                    ? `1.5px solid ${annot.color}`
                    : annot.borderColor
                      ? `1px solid ${annot.borderColor}`
                      : '1px dashed transparent',
                borderRadius: 4,
                padding: 4,
                color: annot.type === 'callout' ? '#111827' : annot.color,
                fontSize: `${annot.fontSize * Math.max(0.7, scale)}px`,
                fontFamily: annot.type === 'freetext' ? annot.fontFamily : 'var(--font-sans)',
                fontWeight: annot.type === 'freetext' && annot.bold ? 700 : 400,
                fontStyle: annot.type === 'freetext' && annot.italic ? 'italic' : 'normal',
                pointerEvents: 'auto',
                cursor: isEditing ? 'text' : 'move',
                overflow: 'hidden',
              }}
            >
              {isEditing ? (
                <textarea
                  autoFocus
                  value={annot.text}
                  onChange={(e) =>
                    updateAnnotation(docId, annot.id, { text: e.target.value } as Partial<Annotation>, {
                      skipHistory: true,
                    })
                  }
                  onBlur={() => setEditingTextId(null)}
                  placeholder={locale === 'zh-CN' ? '输入文本…' : 'Type text…'}
                  style={{
                    width: '100%',
                    height: '100%',
                    border: 'none',
                    outline: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    resize: 'none',
                  }}
                />
              ) : (
                <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.25 }}>
                  {annot.text || (
                    <span style={{ opacity: 0.45 }}>
                      {locale === 'zh-CN' ? '双击编辑文本' : 'Double-click to edit'}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        }

        if (annot.type === 'stamp') {
          return (
            <div
              key={annot.id}
              data-annot-ui="true"
              onPointerDown={(e) => startMove(e, annot)}
              style={{
                position: 'absolute',
                left: `${annot.rect.x * width}px`,
                top: `${annot.rect.y * height}px`,
                width: `${annot.rect.width * width}px`,
                height: `${annot.rect.height * height}px`,
                transform: annot.rotation ? `rotate(${annot.rotation}deg)` : undefined,
                border: `2.5px solid ${annot.color}`,
                borderRadius: 6,
                background: `${annot.color}18`,
                color: annot.color,
                opacity: annot.opacity,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                letterSpacing: '0.08em',
                pointerEvents: appMode === 'annotate' ? 'auto' : 'none',
                cursor: isEraser ? 'cell' : 'move',
                userSelect: 'none',
                padding: '2px 6px',
              }}
            >
              <span
                style={{
                  fontSize: `${Math.max(10, Math.min(20, annot.rect.height * height * 0.42))}px`,
                  lineHeight: 1.05,
                }}
              >
                {annot.label}
              </span>
              {annot.sublabel && (
                <span
                  style={{
                    fontSize: `${Math.max(8, annot.rect.height * height * 0.2)}px`,
                    fontWeight: 500,
                    letterSpacing: '0.02em',
                    marginTop: 2,
                    opacity: 0.85,
                  }}
                >
                  {annot.sublabel}
                </span>
              )}
            </div>
          );
        }

        if (annot.type === 'signature') {
          return (
            <img
              key={annot.id}
              data-annot-ui="true"
              src={annot.dataUrl}
              alt="Signature"
              draggable={false}
              onPointerDown={(e) => startMove(e, annot)}
              style={{
                position: 'absolute',
                left: `${annot.rect.x * width}px`,
                top: `${annot.rect.y * height}px`,
                width: `${annot.rect.width * width}px`,
                height: `${annot.rect.height * height}px`,
                objectFit: 'contain',
                opacity: annot.opacity,
                pointerEvents: appMode === 'annotate' ? 'auto' : 'none',
                cursor: 'move',
              }}
            />
          );
        }

        return null;
      })}

      {/* Selection outline + 8-point resize handles + quick delete */}
      {selectedAnnotation && appMode === 'annotate' && (() => {
        const b = getAnnotationBounds(selectedAnnotation);
        return (
          <div
            data-annot-ui="true"
            style={{
              position: 'absolute',
              left: `${b.x * width - 2}px`,
              top: `${b.y * height - 2}px`,
              width: `${b.width * width + 4}px`,
              height: `${b.height * height + 4}px`,
              border: '1.5px solid var(--accent)',
              borderRadius: 3,
              pointerEvents: 'none',
              zIndex: 25,
            }}
          >
            {/* Quick delete pill */}
            <button
              type="button"
              title={locale === 'zh-CN' ? '删除 (Delete)' : 'Delete (Delete)'}
              onClick={(e) => {
                e.stopPropagation();
                deleteAnnotation(docId, selectedAnnotation.id);
              }}
              style={{
                position: 'absolute',
                right: -4,
                top: -26,
                height: 22,
                padding: '0 6px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface-elevated)',
                color: 'var(--danger)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                cursor: 'pointer',
                boxShadow: 'var(--shadow-popover)',
                pointerEvents: 'auto',
              }}
            >
              <Trash2 size={12} />
            </button>

            {canResize(selectedAnnotation) &&
              RESIZE_HANDLES.map((h) => {
                const pos = h.getPos({ x: 0, y: 0, width: 1, height: 1 });
                return (
                  <div
                    key={h.id}
                    onPointerDown={(e) => startResize(e, selectedAnnotation, h.id)}
                    style={{
                      position: 'absolute',
                      left: `calc(${pos.left * 100}% - 4px)`,
                      top: `calc(${pos.top * 100}% - 4px)`,
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: '#FFFFFF',
                      border: '1.5px solid var(--accent)',
                      cursor: h.cursor,
                      pointerEvents: 'auto',
                    }}
                  />
                );
              })}
          </div>
        );
      })()}
    </div>
  );
};
