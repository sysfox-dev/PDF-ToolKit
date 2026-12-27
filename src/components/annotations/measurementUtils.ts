import type { PdfPoint } from '@/types/pdf';

export type MeasurementUnit = 'pt' | 'mm' | 'cm' | 'in';
export type DisplayMeasurementUnit = MeasurementUnit | 'm';

export const PT_PER_INCH = 72;
export const PT_PER_CM = 72 / 2.54;
export const PT_PER_MM = 72 / 25.4;

export const SCALE_RATIO_PRESETS = [
  { label: '1 : 1', value: 1 },
  { label: '1 : 10', value: 10 },
  { label: '1 : 20', value: 20 },
  { label: '1 : 50', value: 50 },
  { label: '1 : 100', value: 100 },
  { label: '1 : 200', value: 200 },
  { label: '1 : 500', value: 500 },
];

/**
 * Converts PDF points (1 pt = 1/72 in) into the target unit multiplied by scaleRatio.
 * For example, scaleRatio = 100 means 1 mm on paper represents 100 mm real world.
 */
export function pointsToUnit(
  lengthPt: number,
  unit: DisplayMeasurementUnit,
  scaleRatio = 1,
): number {
  const safeScale = scaleRatio > 0 ? scaleRatio : 1;
  switch (unit) {
    case 'pt':
      return lengthPt * safeScale;
    case 'in':
      return (lengthPt / PT_PER_INCH) * safeScale;
    case 'cm':
      return (lengthPt / PT_PER_CM) * safeScale;
    case 'mm':
      return (lengthPt / PT_PER_MM) * safeScale;
    case 'm':
      return (lengthPt / (PT_PER_CM * 100)) * safeScale;
  }
}

/**
 * Converts PDF square points into the target squared unit multiplied by scaleRatio^2.
 */
export function sqPointsToUnit(
  areaPt2: number,
  unit: DisplayMeasurementUnit,
  scaleRatio = 1,
): number {
  const safeScale = scaleRatio > 0 ? scaleRatio : 1;
  let ptPerUnit = 1;
  switch (unit) {
    case 'pt':
      ptPerUnit = 1;
      break;
    case 'in':
      ptPerUnit = PT_PER_INCH;
      break;
    case 'cm':
      ptPerUnit = PT_PER_CM;
      break;
    case 'mm':
      ptPerUnit = PT_PER_MM;
      break;
    case 'm':
      ptPerUnit = PT_PER_CM * 100;
      break;
  }
  return (areaPt2 / (ptPerUnit * ptPerUnit)) * (safeScale * safeScale);
}

/**
 * Distance between two normalized 0..1 points in PDF points.
 */
export function computeDistancePt(
  a: PdfPoint,
  b: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number,
): number {
  const dx = (b.x - a.x) * pageWidthPt;
  const dy = (b.y - a.y) * pageHeightPt;
  return Math.hypot(dx, dy);
}

/**
 * Open or closed polyline length in PDF points.
 */
export function computePerimeterPt(
  points: PdfPoint[],
  pageWidthPt: number,
  pageHeightPt: number,
  closed = false,
): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += computeDistancePt(points[i - 1], points[i], pageWidthPt, pageHeightPt);
  }
  if (closed && points.length >= 3) {
    total += computeDistancePt(points[points.length - 1], points[0], pageWidthPt, pageHeightPt);
  }
  return total;
}

/**
 * Polygon area in PDF square points using the shoelace formula.
 */
export function computePolygonAreaPt2(
  points: PdfPoint[],
  pageWidthPt: number,
  pageHeightPt: number,
): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const cur = points[i];
    const next = points[(i + 1) % points.length];
    const x1 = cur.x * pageWidthPt;
    const y1 = cur.y * pageHeightPt;
    const x2 = next.x * pageWidthPt;
    const y2 = next.y * pageHeightPt;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export function computeCalibratedDistance(
  a: PdfPoint,
  b: PdfPoint,
  pageWidthPt: number,
  pageHeightPt: number,
  unit: DisplayMeasurementUnit,
  scaleRatio: number,
): number {
  return pointsToUnit(computeDistancePt(a, b, pageWidthPt, pageHeightPt), unit, scaleRatio);
}

export function computeCalibratedPerimeter(
  points: PdfPoint[],
  pageWidthPt: number,
  pageHeightPt: number,
  unit: DisplayMeasurementUnit,
  scaleRatio: number,
  closed = false,
): number {
  return pointsToUnit(computePerimeterPt(points, pageWidthPt, pageHeightPt, closed), unit, scaleRatio);
}

export function computeCalibratedArea(
  points: PdfPoint[],
  pageWidthPt: number,
  pageHeightPt: number,
  unit: DisplayMeasurementUnit,
  scaleRatio: number,
): number {
  return sqPointsToUnit(computePolygonAreaPt2(points, pageWidthPt, pageHeightPt), unit, scaleRatio);
}

export function formatMeasurement(
  value: number,
  unit: DisplayMeasurementUnit,
  isArea = false,
): string {
  const decimals = unit === 'm' ? 3 : unit === 'in' ? 2 : unit === 'pt' ? 1 : 2;
  return `${value.toFixed(decimals)} ${unit}${isArea ? '²' : ''}`;
}

/**
 * Converts a DisplayMeasurementUnit (which includes 'm') to the PDF schema unit
 * ('pt' | 'mm' | 'cm' | 'in') and scales the numeric value accordingly.
 */
export function normalizeMeasurementForStorage(
  value: number,
  displayUnit: DisplayMeasurementUnit,
  isArea = false,
): { unit: MeasurementUnit; value: number } {
  if (displayUnit === 'm') {
    return {
      unit: 'cm',
      value: isArea ? value * 10000 : value * 100,
    };
  }
  return { unit: displayUnit, value };
}

export interface SnapResult {
  point: PdfPoint;
  snappedTo: 'vertex' | 'horizontal' | 'vertical' | 'none';
}

/**
 * Snaps a normalized point to existing vertices or horizontal/vertical axes relative to anchor.
 */
export function snapMeasurementPoint(
  point: PdfPoint,
  existingVertices: PdfPoint[],
  anchor: PdfPoint | null,
  options: { enabled?: boolean; forceOrtho?: boolean; threshold?: number } = {},
): SnapResult {
  const { enabled = true, forceOrtho = false, threshold = 0.015 } = options;
  if (!enabled && !forceOrtho) {
    return { point, snappedTo: 'none' };
  }

  // 1. Vertex snap has highest priority
  if (enabled) {
    let best: PdfPoint | null = null;
    let bestDist = threshold;
    for (const v of existingVertices) {
      const d = Math.hypot(v.x - point.x, v.y - point.y);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    if (best) {
      return { point: { x: best.x, y: best.y }, snappedTo: 'vertex' };
    }
  }

  // 2. Orthogonal horizontal / vertical snap relative to previous vertex
  if (anchor) {
    const dx = Math.abs(point.x - anchor.x);
    const dy = Math.abs(point.y - anchor.y);
    if (forceOrtho) {
      return dx >= dy
        ? { point: { x: point.x, y: anchor.y }, snappedTo: 'horizontal' }
        : { point: { x: anchor.x, y: point.y }, snappedTo: 'vertical' };
    }
    if (enabled && dy < threshold * 0.85 && dx > threshold) {
      return { point: { x: point.x, y: anchor.y }, snappedTo: 'horizontal' };
    }
    if (enabled && dx < threshold * 0.85 && dy > threshold) {
      return { point: { x: anchor.x, y: point.y }, snappedTo: 'vertical' };
    }
  }

  return { point, snappedTo: 'none' };
}
