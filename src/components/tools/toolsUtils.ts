import type { BatesConfig, HeaderFooterConfig, PdfRect, WatermarkPosition } from '@/types/pdf';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function parsePageRange(rangeStr: string | undefined, pageCount: number): number[] {
  if (pageCount <= 0) return [];
  if (!rangeStr || !rangeStr.trim()) {
    return Array.from({ length: pageCount }, (_, i) => i);
  }
  const set = new Set<number>();
  for (const part of rangeStr.split(/[,，;；]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const dashMatch = trimmed.match(/^(\d+)\s*[-–~]\s*(\d+)$/);
    if (dashMatch) {
      const a = Number.parseInt(dashMatch[1], 10);
      const b = Number.parseInt(dashMatch[2], 10);
      const start = Math.max(1, Math.min(a, b));
      const end = Math.min(pageCount, Math.max(a, b));
      for (let i = start; i <= end; i++) set.add(i - 1);
      continue;
    }
    if (/^\d+$/.test(trimmed)) {
      const n = Number.parseInt(trimmed, 10);
      if (n >= 1 && n <= pageCount) set.add(n - 1);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function resolveHeaderFooterTokens(
  template: string,
  pageNumber: number,
  totalPages: number,
  dateStr?: string,
): string {
  const isoDate = dateStr ?? new Date().toISOString().slice(0, 10);
  return template
    .replaceAll('{page}', String(pageNumber))
    .replaceAll('{total}', String(totalPages))
    .replaceAll('{date}', isoDate);
}

export function formatBatesNumber(
  config: Pick<BatesConfig, 'prefix' | 'suffix' | 'startNumber' | 'digits'>,
  sequenceOffset: number,
): string {
  const value = Math.max(0, config.startNumber + sequenceOffset);
  const padded = String(value).padStart(Math.max(1, config.digits), '0');
  return `${config.prefix}${padded}${config.suffix}`;
}

export function resolveHeaderFooterPreview(
  config: HeaderFooterConfig,
  pageIndex: number,
  totalPages: number,
  dateStr?: string,
) {
  const pageNum = pageIndex + (config.startNumber ?? 1);
  return {
    headerLeft: resolveHeaderFooterTokens(config.headerLeft, pageNum, totalPages, dateStr),
    headerCenter: resolveHeaderFooterTokens(config.headerCenter, pageNum, totalPages, dateStr),
    headerRight: resolveHeaderFooterTokens(config.headerRight, pageNum, totalPages, dateStr),
    footerLeft: resolveHeaderFooterTokens(config.footerLeft, pageNum, totalPages, dateStr),
    footerCenter: resolveHeaderFooterTokens(config.footerCenter, pageNum, totalPages, dateStr),
    footerRight: resolveHeaderFooterTokens(config.footerRight, pageNum, totalPages, dateStr),
  };
}

export function computeWatermarkPositionStyle(position: WatermarkPosition): React.CSSProperties {
  switch (position) {
    case 'top-left':
      return { top: '12%', left: '10%' };
    case 'top-right':
      return { top: '12%', right: '10%' };
    case 'bottom-left':
      return { bottom: '12%', left: '10%' };
    case 'bottom-right':
      return { bottom: '12%', right: '10%' };
    case 'center':
    case 'tile':
    default:
      return { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
  }
}

export interface TextSearchRedactionHit {
  id: string;
  pageIndex: number;
  snippet: string;
  rect: PdfRect;
}

/**
 * Searches PDF.js text content items across all pages for keyword matches
 * and computes normalized (0..1) top-left bounding rectangles suitable for RedactionMark.
 */
export async function searchKeywordMatchesForRedaction(
  bytes: Uint8Array,
  query: string,
  caseSensitive = false,
): Promise<TextSearchRedactionHit[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const { loadPdfDocument } = await import('@/lib/pdfjs');
  const loadingTask = loadPdfDocument(bytes);
  const doc = await loadingTask.promise;
  const hits: TextSearchRedactionHit[] = [];
  const needle = caseSensitive ? trimmed : trimmed.toLowerCase();

  try {
    for (let pageIndex = 0; pageIndex < doc.numPages; pageIndex++) {
      const page = await doc.getPage(pageIndex + 1);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      let matchIdx = 0;

      for (const rawItem of content.items) {
        if (!('str' in rawItem) || !rawItem.str) continue;
        const text = rawItem.str;
        const hay = caseSensitive ? text : text.toLowerCase();
        let searchFrom = 0;

        while (searchFrom < hay.length) {
          const foundAt = hay.indexOf(needle, searchFrom);
          if (foundAt === -1) break;

          // Estimate horizontal slice within this text run
          const tx = rawItem.transform[4];
          const ty = rawItem.transform[5];
          const itemH = Math.max(Math.abs(rawItem.height || Math.abs(rawItem.transform[3]) || 12), 8);
          const itemW = Math.max(rawItem.width || itemH * text.length * 0.5, 4);
          const ratioStart = text.length > 0 ? foundAt / text.length : 0;
          const ratioLen = text.length > 0 ? trimmed.length / text.length : 1;

          const pdfX = tx + itemW * ratioStart;
          const pdfW = Math.max(itemW * ratioLen, 6);
          const normX = Math.max(0, Math.min(1, pdfX / viewport.width));
          const normW = Math.max(0.01, Math.min(1 - normX, pdfW / viewport.width));
          const normY = Math.max(0, Math.min(1, 1 - (ty + itemH) / viewport.height));
          const normH = Math.max(0.012, Math.min(1 - normY, (itemH * 1.25) / viewport.height));

          hits.push({
            id: `hit-${pageIndex}-${matchIdx++}`,
            pageIndex,
            snippet: text.trim().slice(0, 80),
            rect: {
              x: Number(normX.toFixed(4)),
              y: Number(normY.toFixed(4)),
              width: Number(normW.toFixed(4)),
              height: Number(normH.toFixed(4)),
            },
          });

          searchFrom = foundAt + Math.max(1, needle.length);
        }
      }
    }
  } finally {
    await doc.destroy();
  }

  return hits;
}

export function normalizeDragRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  containerW: number,
  containerH: number,
): PdfRect | null {
  if (containerW <= 0 || containerH <= 0) return null;
  const x1 = Math.max(0, Math.min(containerW, startX));
  const y1 = Math.max(0, Math.min(containerH, startY));
  const x2 = Math.max(0, Math.min(containerW, endX));
  const y2 = Math.max(0, Math.min(containerH, endY));
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);
  if (w < 6 || h < 6) return null;
  return {
    x: Number((Math.min(x1, x2) / containerW).toFixed(4)),
    y: Number((Math.min(y1, y2) / containerH).toFixed(4)),
    width: Number((w / containerW).toFixed(4)),
    height: Number((h / containerH).toFixed(4)),
  };
}

export interface PixelDiffResult {
  diffPixels: number;
  totalPixels: number;
  diffPercent: number;
  heatmapData: Uint8ClampedArray;
}

/**
 * Computes a pixel-level alpha heatmap buffer comparing two equal-sized RGBA ImageData arrays.
 * Changed pixels are highlighted in crimson-red alpha overlay.
 */
export function computePixelDiffHeatmap(
  leftData: Uint8ClampedArray,
  rightData: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 24,
): PixelDiffResult {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  let diffPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    const dr = Math.abs((leftData[off] ?? 255) - (rightData[off] ?? 255));
    const dg = Math.abs((leftData[off + 1] ?? 255) - (rightData[off + 1] ?? 255));
    const db = Math.abs((leftData[off + 2] ?? 255) - (rightData[off + 2] ?? 255));
    const delta = dr + dg + db;

    if (delta > threshold) {
      diffPixels++;
      out[off] = 220;
      out[off + 1] = 38;
      out[off + 2] = 38;
      out[off + 3] = Math.min(200, Math.max(70, Math.round(delta * 0.6)));
    } else {
      out[off + 3] = 0;
    }
  }

  const diffPercent =
    totalPixels > 0 ? Number(((diffPixels / totalPixels) * 100).toFixed(2)) : 0;

  return { diffPixels, totalPixels, diffPercent, heatmapData: out };
}

export interface LineDiffEntry {
  kind: 'unchanged' | 'added' | 'removed';
  text: string;
}

/**
 * Produces a structured line diff between two page text blocks.
 */
export function computeStructuredLineDiff(leftText: string, rightText: string): LineDiffEntry[] {
  const leftLines = leftText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rightLines = rightText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rightSet = new Set(rightLines);
  const leftSet = new Set(leftLines);
  const entries: LineDiffEntry[] = [];

  for (const line of leftLines) {
    if (rightSet.has(line)) {
      entries.push({ kind: 'unchanged', text: line });
    } else {
      entries.push({ kind: 'removed', text: line });
    }
  }
  for (const line of rightLines) {
    if (!leftSet.has(line)) {
      entries.push({ kind: 'added', text: line });
    }
  }
  return entries;
}

/**
 * Formats OCR page results as plain text or Markdown.
 */
export function formatOcrOutput(
  pages: { pageIndex: number; text: string }[],
  format: 'txt' | 'md',
): string {
  if (format === 'md') {
    return pages
      .map((p) => `## Page ${p.pageIndex + 1}\n\n${p.text.trim()}`)
      .join('\n\n---\n\n');
  }
  return pages
    .map((p) => `--- Page ${p.pageIndex + 1} ---\n${p.text.trim()}`)
    .join('\n\n');
}
