import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import type {
  MeasureAreaAnnotation,
  MeasureDistanceAnnotation,
  MeasurePerimeterAnnotation,
  PdfPoint,
} from '@/types/pdf';
import { clampPoint, createAnnotationId } from './annotationUtils';
import {
  computeCalibratedArea,
  computeCalibratedDistance,
  computeCalibratedPerimeter,
  formatMeasurement,
  normalizeMeasurementForStorage,
  snapMeasurementPoint,
  type DisplayMeasurementUnit,
} from './measurementUtils';

export interface MeasurementOverlayProps {
  docId: string;
  pageIndex: number;
  width: number;
  height: number;
  /** Unrotated PDF page width in points (default A4: 595.28) */
  pageWidthPt?: number;
  /** Unrotated PDF page height in points (default A4: 841.89) */
  pageHeightPt?: number;
  scaleRatio?: number;
  unit?: DisplayMeasurementUnit;
  snapEnabled?: boolean;
  author?: string;
}

const MEASURE_TOOLS = new Set(['measure_distance', 'measure_perimeter', 'measure_area']);

export const MeasurementOverlay: React.FC<MeasurementOverlayProps> = ({
  docId,
  pageIndex,
  width,
  height,
  pageWidthPt = 595.28,
  pageHeightPt = 841.89,
  scaleRatio = 1,
  unit = 'mm',
  snapEnabled = true,
  author = 'User',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [draftPoints, setDraftPoints] = useState<PdfPoint[]>([]);
  const [cursorPt, setCursorPt] = useState<PdfPoint | null>(null);
  const [snapKind, setSnapKind] = useState<'vertex' | 'horizontal' | 'vertical' | 'none'>('none');

  const appMode = useAppStore((s) => s.appMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const allAnnotations = useAppStore((s) => s.annotationsByDoc[docId]);
  const addAnnotation = useAppStore((s) => s.addAnnotation);
  const selectAnnotation = useAppStore((s) => s.selectAnnotation);

  const isMeasuring = appMode === 'annotate' && MEASURE_TOOLS.has(activeTool);

  const pageMeasurements = useMemo(
    () =>
      (allAnnotations ?? []).filter(
        (a): a is MeasureDistanceAnnotation | MeasurePerimeterAnnotation | MeasureAreaAnnotation =>
          a.pageIndex === pageIndex && MEASURE_TOOLS.has(a.type),
      ),
    [allAnnotations, pageIndex],
  );

  // Collect existing measurement vertices for snapping
  const existingVertices = useMemo(() => {
    const verts: PdfPoint[] = [];
    for (const m of pageMeasurements) {
      if (m.type === 'measure_distance') {
        verts.push(m.start, m.end);
      } else {
        verts.push(...m.points);
      }
    }
    verts.push(...draftPoints);
    return verts;
  }, [pageMeasurements, draftPoints]);

  const commitDraft = useCallback(
    (points: PdfPoint[]) => {
      const now = Date.now();
      if (activeTool === 'measure_distance' && points.length >= 2) {
        const start = points[0];
        const end = points[1];
        const raw = computeCalibratedDistance(start, end, pageWidthPt, pageHeightPt, unit, scaleRatio);
        const stored = normalizeMeasurementForStorage(raw, unit, false);
        const annot: MeasureDistanceAnnotation = {
          id: createAnnotationId('mdist'),
          type: 'measure_distance',
          pageIndex,
          author,
          color: '#2563EB',
          opacity: 1,
          start,
          end,
          strokeWidth: 1.8,
          unit: stored.unit,
          scaleRatio,
          measuredValue: stored.value,
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, annot);
      } else if (activeTool === 'measure_perimeter' && points.length >= 2) {
        const raw = computeCalibratedPerimeter(points, pageWidthPt, pageHeightPt, unit, scaleRatio, false);
        const stored = normalizeMeasurementForStorage(raw, unit, false);
        const annot: MeasurePerimeterAnnotation = {
          id: createAnnotationId('mperi'),
          type: 'measure_perimeter',
          pageIndex,
          author,
          color: '#0D9488',
          opacity: 1,
          points,
          strokeWidth: 1.8,
          unit: stored.unit,
          scaleRatio,
          measuredValue: stored.value,
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, annot);
      } else if (activeTool === 'measure_area' && points.length >= 3) {
        const raw = computeCalibratedArea(points, pageWidthPt, pageHeightPt, unit, scaleRatio);
        const stored = normalizeMeasurementForStorage(raw, unit, true);
        const annot: MeasureAreaAnnotation = {
          id: createAnnotationId('marea'),
          type: 'measure_area',
          pageIndex,
          author,
          color: '#7C3AED',
          fillColor: '#7C3AED',
          opacity: 1,
          points,
          strokeWidth: 1.8,
          unit: stored.unit,
          scaleRatio,
          measuredValue: stored.value,
          createdAt: now,
          updatedAt: now,
        };
        addAnnotation(docId, annot);
      }
      setDraftPoints([]);
      setCursorPt(null);
      setSnapKind('none');
    },
    [activeTool, pageWidthPt, pageHeightPt, unit, scaleRatio, pageIndex, author, docId, addAnnotation],
  );

  // Finish or cancel draft on keyboard Enter / Escape
  useEffect(() => {
    if (!isMeasuring || draftPoints.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraftPoints([]);
        setCursorPt(null);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        commitDraft(draftPoints);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMeasuring, draftPoints, commitDraft]);

  // Reset draft when switching tools
  useEffect(() => {
    setDraftPoints([]);
    setCursorPt(null);
  }, [activeTool]);

  const toSnappedPoint = (clientX: number, clientY: number, shiftKey: boolean) => {
    const el = containerRef.current;
    if (!el) return { point: { x: 0, y: 0 }, snappedTo: 'none' as const };
    const rect = el.getBoundingClientRect();
    const raw = clampPoint({
      x: (clientX - rect.left) / Math.max(1, rect.width),
      y: (clientY - rect.top) / Math.max(1, rect.height),
    });
    const anchor = draftPoints.length > 0 ? draftPoints[draftPoints.length - 1] : null;
    return snapMeasurementPoint(raw, existingVertices, anchor, {
      enabled: snapEnabled,
      forceOrtho: shiftKey,
    });
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isMeasuring || e.button !== 0) return;
    e.stopPropagation();
    const snapped = toSnappedPoint(e.clientX, e.clientY, e.shiftKey);

    if (activeTool === 'measure_distance') {
      if (draftPoints.length === 0) {
        setDraftPoints([snapped.point]);
      } else {
        commitDraft([draftPoints[0], snapped.point]);
      }
      return;
    }

    if (activeTool === 'measure_area' && draftPoints.length >= 3) {
      const start = draftPoints[0];
      if (Math.hypot(snapped.point.x - start.x, snapped.point.y - start.y) < 0.02) {
        commitDraft(draftPoints);
        return;
      }
    }

    setDraftPoints((prev) => [...prev, snapped.point]);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isMeasuring) return;
    e.stopPropagation();
    if (draftPoints.length >= 2) {
      commitDraft(draftPoints);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMeasuring) return;
    const snapped = toSnappedPoint(e.clientX, e.clientY, e.shiftKey);
    setCursorPt(snapped.point);
    setSnapKind(snapped.snappedTo);
  };

  const livePoints = cursorPt ? [...draftPoints, cursorPt] : draftPoints;
  const liveLabel = (() => {
    if (livePoints.length < 2) return '';
    if (activeTool === 'measure_distance') {
      return formatMeasurement(
        computeCalibratedDistance(livePoints[0], livePoints[1], pageWidthPt, pageHeightPt, unit, scaleRatio),
        unit,
        false,
      );
    }
    if (activeTool === 'measure_perimeter') {
      return formatMeasurement(
        computeCalibratedPerimeter(livePoints, pageWidthPt, pageHeightPt, unit, scaleRatio, false),
        unit,
        false,
      );
    }
    if (activeTool === 'measure_area' && livePoints.length >= 3) {
      return formatMeasurement(
        computeCalibratedArea(livePoints, pageWidthPt, pageHeightPt, unit, scaleRatio),
        unit,
        true,
      );
    }
    return '';
  })();

  const renderBadge = (x: number, y: number, text: string, color: string) => (
    <g transform={`translate(${x}, ${y})`}>
      <rect
        x={-Math.max(26, text.length * 3.8)}
        y={-11}
        width={Math.max(52, text.length * 7.6)}
        height={20}
        rx={4}
        fill={color}
      />
      <text
        x={0}
        y={2.5}
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize={10.5}
        fontWeight={600}
        fontFamily="var(--font-mono)"
      >
        {text}
      </text>
    </g>
  );

  return (
    <div
      ref={containerRef}
      data-testid={`measurement-overlay-page-${pageIndex}`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onPointerMove={handlePointerMove}
      onContextMenu={(e) => {
        if (isMeasuring && draftPoints.length >= 2) {
          e.preventDefault();
          commitDraft(draftPoints);
        }
      }}
      style={{
        position: 'absolute',
        inset: 0,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: isMeasuring ? 'auto' : 'none',
        cursor: isMeasuring ? 'crosshair' : 'default',
        zIndex: isMeasuring ? 20 : 11,
      }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}
      >
        {/* Existing measurements */}
        {pageMeasurements.map((m) => {
          if (m.type === 'measure_distance') {
            const x1 = m.start.x * width;
            const y1 = m.start.y * height;
            const x2 = m.end.x * width;
            const y2 = m.end.y * height;
            const label = formatMeasurement(m.measuredValue, m.unit, false);
            return (
              <g
                key={m.id}
                style={{ pointerEvents: appMode === 'annotate' ? 'auto' : 'none', cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  selectAnnotation(m.id);
                }}
              >
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={m.color} strokeWidth={2} />
                <circle cx={x1} cy={y1} r={4} fill="#FFFFFF" stroke={m.color} strokeWidth={2} />
                <circle cx={x2} cy={y2} r={4} fill="#FFFFFF" stroke={m.color} strokeWidth={2} />
                {renderBadge((x1 + x2) / 2, (y1 + y2) / 2 - 14, label, m.color)}
              </g>
            );
          }

          if (m.type === 'measure_perimeter') {
            const ptsStr = m.points.map((p) => `${p.x * width},${p.y * height}`).join(' ');
            const last = m.points[m.points.length - 1];
            const label = formatMeasurement(m.measuredValue, m.unit, false);
            return (
              <g
                key={m.id}
                style={{ pointerEvents: appMode === 'annotate' ? 'auto' : 'none', cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  selectAnnotation(m.id);
                }}
              >
                <polyline points={ptsStr} fill="none" stroke={m.color} strokeWidth={2} />
                {m.points.map((p, i) => (
                  <circle key={i} cx={p.x * width} cy={p.y * height} r={3.5} fill="#FFFFFF" stroke={m.color} strokeWidth={1.8} />
                ))}
                {last && renderBadge(last.x * width, last.y * height - 16, label, m.color)}
              </g>
            );
          }

          const ptsStr = m.points.map((p) => `${p.x * width},${p.y * height}`).join(' ');
          const cx = (m.points.reduce((a, p) => a + p.x, 0) / Math.max(1, m.points.length)) * width;
          const cy = (m.points.reduce((a, p) => a + p.y, 0) / Math.max(1, m.points.length)) * height;
          const label = formatMeasurement(m.measuredValue, m.unit, true);
          return (
            <g
              key={m.id}
              style={{ pointerEvents: appMode === 'annotate' ? 'auto' : 'none', cursor: 'pointer' }}
              onClick={(e) => {
                e.stopPropagation();
                selectAnnotation(m.id);
              }}
            >
              <polygon points={ptsStr} fill={m.color} fillOpacity={0.18} stroke={m.color} strokeWidth={2} />
              {m.points.map((p, i) => (
                <circle key={i} cx={p.x * width} cy={p.y * height} r={3.5} fill="#FFFFFF" stroke={m.color} strokeWidth={1.8} />
              ))}
              {renderBadge(cx, cy, label, m.color)}
            </g>
          );
        })}

        {/* Active draft preview */}
        {isMeasuring && livePoints.length >= 2 && (
          <g>
            {activeTool === 'measure_area' && livePoints.length >= 3 ? (
              <polygon
                points={livePoints.map((p) => `${p.x * width},${p.y * height}`).join(' ')}
                fill="#7C3AED"
                fillOpacity={0.14}
                stroke="#7C3AED"
                strokeWidth={1.8}
                strokeDasharray="5 3"
              />
            ) : (
              <polyline
                points={livePoints.map((p) => `${p.x * width},${p.y * height}`).join(' ')}
                fill="none"
                stroke={activeTool === 'measure_perimeter' ? '#0D9488' : '#2563EB'}
                strokeWidth={1.8}
                strokeDasharray="5 3"
              />
            )}
          </g>
        )}

        {isMeasuring &&
          draftPoints.map((p, i) => (
            <circle key={i} cx={p.x * width} cy={p.y * height} r={4} fill="#FFFFFF" stroke="var(--accent)" strokeWidth={2} />
          ))}

        {/* Snap cursor indicator */}
        {isMeasuring && cursorPt && (
          <g>
            <circle
              cx={cursorPt.x * width}
              cy={cursorPt.y * height}
              r={snapKind === 'vertex' ? 7 : 4}
              fill="none"
              stroke={snapKind !== 'none' ? '#16A34A' : 'var(--accent)'}
              strokeWidth={1.8}
            />
            {liveLabel && renderBadge(cursorPt.x * width, cursorPt.y * height - 20, liveLabel, '#111827')}
          </g>
        )}
      </svg>
    </div>
  );
};
