import type { Annotation, AnnotationType, PdfPoint, PdfRect, StampPreset } from '@/types/pdf';

export const STAMP_PRESETS: Array<{
  preset: StampPreset;
  labelZh: string;
  labelEn: string;
  color: string;
}> = [
  { preset: 'APPROVED', labelZh: '已批准', labelEn: 'APPROVED', color: '#16A34A' },
  { preset: 'REVIEWED', labelZh: '已审阅', labelEn: 'REVIEWED', color: '#2563EB' },
  { preset: 'DRAFT', labelZh: '草稿', labelEn: 'DRAFT', color: '#D97706' },
  { preset: 'CONFIDENTIAL', labelZh: '机密', labelEn: 'CONFIDENTIAL', color: '#DC2626' },
  { preset: 'REJECTED', labelZh: '已驳回', labelEn: 'REJECTED', color: '#B91C1C' },
  { preset: 'FINAL', labelZh: '终稿', labelEn: 'FINAL', color: '#0F766E' },
  { preset: 'VOID', labelZh: '作废', labelEn: 'VOID', color: '#64748B' },
  { preset: 'CUSTOM', labelZh: '自定义', labelEn: 'CUSTOM', color: '#7C3AED' },
];

export const ANNOTATION_COLOR_SWATCHES = [
  '#FACC15', // Highlight yellow
  '#4ADE80', // Green
  '#60A5FA', // Blue
  '#F472B6', // Pink
  '#FB923C', // Orange
  '#EF4444', // Red
  '#A855F7', // Purple
  '#111827', // Ink black
];

export const ANNOTATION_TYPE_LABELS: Record<AnnotationType, { zh: string; en: string }> = {
  highlight: { zh: '高亮', en: 'Highlight' },
  underline: { zh: '下划线', en: 'Underline' },
  strikeout: { zh: '删除线', en: 'Strikeout' },
  squiggly: { zh: '波浪线', en: 'Squiggly' },
  ink: { zh: '手写画笔', en: 'Ink' },
  rect: { zh: '矩形', en: 'Rectangle' },
  ellipse: { zh: '椭圆', en: 'Ellipse' },
  line: { zh: '直线', en: 'Line' },
  arrow: { zh: '箭头', en: 'Arrow' },
  callout: { zh: '引线标注', en: 'Callout' },
  note: { zh: '便签批注', en: 'Sticky Note' },
  freetext: { zh: '文本框', en: 'Free Text' },
  stamp: { zh: '印章', en: 'Stamp' },
  signature: { zh: '签名', en: 'Signature' },
  measure_distance: { zh: '距离测量', en: 'Distance' },
  measure_perimeter: { zh: '周长测量', en: 'Perimeter' },
  measure_area: { zh: '面积测量', en: 'Area' },
};

export function createAnnotationId(prefix = 'annot'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function clampPoint(point: PdfPoint): PdfPoint {
  return { x: clamp01(point.x), y: clamp01(point.y) };
}

export function normalizeRect(a: PdfPoint, b: PdfPoint): PdfRect {
  const x1 = clamp01(Math.min(a.x, b.x));
  const y1 = clamp01(Math.min(a.y, b.y));
  const x2 = clamp01(Math.max(a.x, b.x));
  const y2 = clamp01(Math.max(a.y, b.y));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * Generates a smooth SVG quadratic Bezier path from normalized 0..1 points scaled to pixel dims.
 */
export function buildSmoothSvgPath(points: PdfPoint[], width: number, height: number): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const x = points[0].x * width;
    const y = points[0].y * height;
    return `M ${x.toFixed(2)} ${y.toFixed(2)} L ${(x + 0.1).toFixed(2)} ${y.toFixed(2)}`;
  }
  const scaled = points.map((p) => ({ x: p.x * width, y: p.y * height }));
  let d = `M ${scaled[0].x.toFixed(2)} ${scaled[0].y.toFixed(2)}`;
  if (scaled.length === 2) {
    d += ` L ${scaled[1].x.toFixed(2)} ${scaled[1].y.toFixed(2)}`;
    return d;
  }
  for (let i = 1; i < scaled.length - 1; i++) {
    const midX = (scaled[i].x + scaled[i + 1].x) / 2;
    const midY = (scaled[i].y + scaled[i + 1].y) / 2;
    d += ` Q ${scaled[i].x.toFixed(2)} ${scaled[i].y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }
  const last = scaled[scaled.length - 1];
  d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  return d;
}

/**
 * Generates a squiggly wave SVG path along the bottom edge of a rectangle.
 */
export function buildSquigglyPath(
  x: number,
  y: number,
  width: number,
  amplitude = 2.2,
  wavelength = 6,
): string {
  if (width <= 0) return '';
  const half = wavelength / 2;
  let d = `M ${x.toFixed(2)} ${y.toFixed(2)}`;
  let cx = x;
  let up = true;
  while (cx < x + width) {
    const nextX = Math.min(cx + half, x + width);
    const midX = (cx + nextX) / 2;
    const ctrlY = y + (up ? -amplitude : amplitude);
    d += ` Q ${midX.toFixed(2)} ${ctrlY.toFixed(2)} ${nextX.toFixed(2)} ${y.toFixed(2)}`;
    cx = nextX;
    up = !up;
  }
  return d;
}

/**
 * Computes normalized bounding box for any annotation (used for selection handles & hit testing).
 */
export function getAnnotationBounds(annotation: Annotation): PdfRect {
  switch (annotation.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      if (annotation.rects.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
      const minX = Math.min(...annotation.rects.map((r) => r.x));
      const minY = Math.min(...annotation.rects.map((r) => r.y));
      const maxX = Math.max(...annotation.rects.map((r) => r.x + r.width));
      const maxY = Math.max(...annotation.rects.map((r) => r.y + r.height));
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
    case 'ink': {
      const pts = annotation.paths.flat();
      if (pts.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
      const minX = Math.min(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      const maxX = Math.max(...pts.map((p) => p.x));
      const maxY = Math.max(...pts.map((p) => p.y));
      return {
        x: Math.max(0, minX - 0.008),
        y: Math.max(0, minY - 0.008),
        width: Math.min(1, maxX - minX + 0.016),
        height: Math.min(1, maxY - minY + 0.016),
      };
    }
    case 'rect':
    case 'ellipse':
    case 'freetext':
    case 'stamp':
    case 'signature':
      return annotation.rect;
    case 'line':
    case 'arrow':
    case 'measure_distance': {
      const minX = Math.min(annotation.start.x, annotation.end.x);
      const minY = Math.min(annotation.start.y, annotation.end.y);
      const maxX = Math.max(annotation.start.x, annotation.end.x);
      const maxY = Math.max(annotation.start.y, annotation.end.y);
      return {
        x: Math.max(0, minX - 0.01),
        y: Math.max(0, minY - 0.01),
        width: Math.max(0.02, maxX - minX + 0.02),
        height: Math.max(0.02, maxY - minY + 0.02),
      };
    }
    case 'callout': {
      const minX = Math.min(annotation.anchor.x, annotation.knee.x, annotation.rect.x);
      const minY = Math.min(annotation.anchor.y, annotation.knee.y, annotation.rect.y);
      const maxX = Math.max(
        annotation.anchor.x,
        annotation.knee.x,
        annotation.rect.x + annotation.rect.width,
      );
      const maxY = Math.max(
        annotation.anchor.y,
        annotation.knee.y,
        annotation.rect.y + annotation.rect.height,
      );
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
    case 'note':
      return {
        x: Math.max(0, annotation.position.x - 0.015),
        y: Math.max(0, annotation.position.y - 0.015),
        width: 0.036,
        height: 0.03,
      };
    case 'measure_perimeter':
    case 'measure_area': {
      if (annotation.points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
      const minX = Math.min(...annotation.points.map((p) => p.x));
      const minY = Math.min(...annotation.points.map((p) => p.y));
      const maxX = Math.max(...annotation.points.map((p) => p.x));
      const maxY = Math.max(...annotation.points.map((p) => p.y));
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
  }
}

/**
 * Translates an annotation by a normalized delta (dx, dy), clamping inside [0, 1].
 */
export function moveAnnotationBy(annotation: Annotation, dx: number, dy: number): Partial<Annotation> {
  const shiftPt = (p: PdfPoint): PdfPoint => ({
    x: clamp01(p.x + dx),
    y: clamp01(p.y + dy),
  });
  const shiftRect = (r: PdfRect): PdfRect => ({
    x: clamp01(Math.min(1 - r.width, r.x + dx)),
    y: clamp01(Math.min(1 - r.height, r.y + dy)),
    width: r.width,
    height: r.height,
  });

  switch (annotation.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly':
      return { rects: annotation.rects.map(shiftRect) };
    case 'ink':
      return { paths: annotation.paths.map((path) => path.map(shiftPt)) };
    case 'rect':
    case 'ellipse':
    case 'freetext':
    case 'stamp':
    case 'signature':
      return { rect: shiftRect(annotation.rect) };
    case 'line':
    case 'arrow':
    case 'measure_distance':
      return { start: shiftPt(annotation.start), end: shiftPt(annotation.end) };
    case 'callout':
      return {
        anchor: shiftPt(annotation.anchor),
        knee: shiftPt(annotation.knee),
        rect: shiftRect(annotation.rect),
      };
    case 'note':
      return { position: shiftPt(annotation.position) };
    case 'measure_perimeter':
    case 'measure_area':
      return { points: annotation.points.map(shiftPt) };
  }
}

/**
 * Extracts normalized selection rects from the current DOM Selection within a page container.
 */
export function getSelectionRectsInContainer(containerEl: HTMLElement): PdfRect[] {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return [];

  const containerRect = containerEl.getBoundingClientRect();
  if (containerRect.width <= 0 || containerRect.height <= 0) return [];

  const range = selection.getRangeAt(0);
  const clientRects = Array.from(range.getClientRects());
  const normalized: PdfRect[] = [];

  for (const r of clientRects) {
    if (r.width < 1 || r.height < 1) continue;
    const left = Math.max(containerRect.left, r.left);
    const top = Math.max(containerRect.top, r.top);
    const right = Math.min(containerRect.right, r.right);
    const bottom = Math.min(containerRect.bottom, r.bottom);
    if (right - left < 1 || bottom - top < 1) continue;
    normalized.push({
      x: (left - containerRect.left) / containerRect.width,
      y: (top - containerRect.top) / containerRect.height,
      width: (right - left) / containerRect.width,
      height: (bottom - top) / containerRect.height,
    });
  }

  return normalized;
}

/**
 * Tests whether a normalized point is near an ink path (for eraser tool).
 */
export function isPointNearAnnotation(
  point: PdfPoint,
  annotation: Annotation,
  tolerance = 0.015,
): boolean {
  if (annotation.type === 'ink') {
    const tolSq = tolerance * tolerance;
    for (const path of annotation.paths) {
      for (const p of path) {
        const dx = p.x - point.x;
        const dy = p.y - point.y;
        if (dx * dx + dy * dy <= tolSq) return true;
      }
    }
    return false;
  }
  const b = getAnnotationBounds(annotation);
  return (
    point.x >= b.x - tolerance &&
    point.x <= b.x + b.width + tolerance &&
    point.y >= b.y - tolerance &&
    point.y <= b.y + b.height + tolerance
  );
}

/**
 * Export annotations to formatted JSON string.
 */
export function exportAnnotationsToJson(annotations: Annotation[], documentName = 'document.pdf'): string {
  return JSON.stringify(
    {
      document: documentName,
      exportedAt: new Date().toISOString(),
      count: annotations.length,
      annotations,
    },
    null,
    2,
  );
}

/**
 * Export annotations to structured Markdown string.
 */
export function exportAnnotationsToMarkdown(
  annotations: Annotation[],
  documentName = 'document.pdf',
): string {
  const lines: string[] = [
    `# Annotations — ${documentName}`,
    '',
    `Exported: ${new Date().toISOString()}  |  Total: ${annotations.length}`,
    '',
  ];

  const byPage = new Map<number, Annotation[]>();
  for (const annot of annotations) {
    const list = byPage.get(annot.pageIndex) ?? [];
    list.push(annot);
    byPage.set(annot.pageIndex, list);
  }

  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  for (const pageIndex of sortedPages) {
    lines.push(`## Page ${pageIndex + 1}`);
    lines.push('');
    const list = byPage.get(pageIndex) ?? [];
    for (const annot of list) {
      const label = ANNOTATION_TYPE_LABELS[annot.type]?.en ?? annot.type;
      const body =
        annot.type === 'freetext' || annot.type === 'callout'
          ? annot.text
          : annot.type === 'stamp'
            ? `${annot.label}${annot.sublabel ? ` (${annot.sublabel})` : ''}`
            : annot.type === 'measure_distance' ||
                annot.type === 'measure_perimeter' ||
                annot.type === 'measure_area'
              ? `${annot.measuredValue.toFixed(2)} ${annot.unit}${annot.type === 'measure_area' ? '^2' : ''}`
              : annot.contents ?? '';
      const colorBadge = `\`${annot.color}\``;
      const textPart = body ? ` — ${body.replace(/\r?\n/g, ' ')}` : '';
      lines.push(`- **${label}** ${colorBadge}${textPart}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
