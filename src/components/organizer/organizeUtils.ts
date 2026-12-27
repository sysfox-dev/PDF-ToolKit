import { PDFDocument } from 'pdf-lib';
import type { CropBox, PageGeometry, PageRange, PageRotation } from '@/types/pdf';

export interface PageSizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const PAGE_SIZE_PRESETS: PageSizePreset[] = [
  { id: 'a4', label: 'A4 (210 × 297 mm)', width: 595.28, height: 841.89 },
  { id: 'letter', label: 'Letter (8.5 × 11 in)', width: 612, height: 792 },
  { id: 'legal', label: 'Legal (8.5 × 14 in)', width: 612, height: 1008 },
  { id: 'a3', label: 'A3 (297 × 420 mm)', width: 841.89, height: 1190.55 },
  { id: 'a5', label: 'A5 (148 × 210 mm)', width: 419.53, height: 595.28 },
  { id: 'square', label: 'Square (200 × 200 mm)', width: 566.93, height: 566.93 },
];

export const PT_PER_MM = 72 / 25.4;

export function ptToMm(pt: number): number {
  return Number((pt / PT_PER_MM).toFixed(2));
}

export function mmToPt(mm: number): number {
  return Number((mm * PT_PER_MM).toFixed(2));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Parses a 1-based page range string such as "1-3, 5, 8-10" into sorted,
 * unique 0-based page indices bounded by [0, pageCount - 1].
 * An empty or whitespace-only string returns all pages.
 */
export function parsePageRangeString(rangeStr: string | undefined, pageCount: number): number[] {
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
    const single = Number.parseInt(trimmed, 10);
    if (/^\d+$/.test(trimmed) && Number.isFinite(single) && single >= 1 && single <= pageCount) {
      set.add(single - 1);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Validates whether a non-empty range string yields at least one valid page index
 * and contains no invalid syntax tokens.
 */
export function validatePageRangeString(rangeStr: string, pageCount: number): {
  valid: boolean;
  indices: number[];
  error?: string;
} {
  if (!rangeStr.trim()) {
    return { valid: true, indices: Array.from({ length: pageCount }, (_, i) => i) };
  }
  const parts = rangeStr
    .split(/[,，;；]/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (!/^\d+(\s*[-–~]\s*\d+)?$/.test(part)) {
      return { valid: false, indices: [], error: `Invalid token "${part}"` };
    }
  }
  const indices = parsePageRangeString(rangeStr, pageCount);
  if (indices.length === 0) {
    return { valid: false, indices: [], error: 'No pages match this range' };
  }
  return { valid: true, indices };
}

export type SplitMode = 'custom' | 'everyN' | 'oddEven' | 'single';

export interface SplitChunkPreview {
  id: string;
  label: string;
  range: PageRange;
  /** Optional explicit 0-based indices for non-contiguous chunks (e.g. odd/even) */
  indices: number[];
}

/**
 * Computes split chunk definitions for Split Studio preview and execution.
 */
export function computeSplitChunks(
  mode: SplitMode,
  pageCount: number,
  options?: { custom?: string; everyN?: number },
): SplitChunkPreview[] {
  if (pageCount <= 0) return [];

  if (mode === 'single') {
    return Array.from({ length: pageCount }, (_, i) => ({
      id: `single-${i}`,
      label: `Page ${i + 1}`,
      range: { start: i, end: i },
      indices: [i],
    }));
  }

  if (mode === 'everyN') {
    const step = Math.max(1, Math.floor(options?.everyN ?? 1));
    const chunks: SplitChunkPreview[] = [];
    for (let start = 0; start < pageCount; start += step) {
      const end = Math.min(pageCount - 1, start + step - 1);
      const indices = Array.from({ length: end - start + 1 }, (_, k) => start + k);
      chunks.push({
        id: `every-${start}-${end}`,
        label: start === end ? `Page ${start + 1}` : `Pages ${start + 1}-${end + 1}`,
        range: { start, end },
        indices,
      });
    }
    return chunks;
  }

  if (mode === 'oddEven') {
    const oddIndices: number[] = [];
    const evenIndices: number[] = [];
    for (let i = 0; i < pageCount; i++) {
      if ((i + 1) % 2 === 1) oddIndices.push(i);
      else evenIndices.push(i);
    }
    const chunks: SplitChunkPreview[] = [];
    if (oddIndices.length > 0) {
      chunks.push({
        id: 'odd',
        label: `Odd Pages (${oddIndices.length})`,
        range: { start: oddIndices[0], end: oddIndices[oddIndices.length - 1] },
        indices: oddIndices,
      });
    }
    if (evenIndices.length > 0) {
      chunks.push({
        id: 'even',
        label: `Even Pages (${evenIndices.length})`,
        range: { start: evenIndices[0], end: evenIndices[evenIndices.length - 1] },
        indices: evenIndices,
      });
    }
    return chunks;
  }

  // Custom ranges: e.g. "1-3, 4-6, 7"
  const raw = (options?.custom ?? '').trim();
  if (!raw) return [];
  const chunks: SplitChunkPreview[] = [];
  raw.split(/[,，;；]/).forEach((segment, idx) => {
    const trimmed = segment.trim();
    if (!trimmed) return;
    const dashMatch = trimmed.match(/^(\d+)\s*[-–~]\s*(\d+)$/);
    if (dashMatch) {
      const a = Number.parseInt(dashMatch[1], 10);
      const b = Number.parseInt(dashMatch[2], 10);
      const start1 = Math.max(1, Math.min(a, b));
      const end1 = Math.min(pageCount, Math.max(a, b));
      if (start1 <= end1) {
        const start = start1 - 1;
        const end = end1 - 1;
        chunks.push({
          id: `custom-${idx}-${start}-${end}`,
          label: start === end ? `Page ${start1}` : `Pages ${start1}-${end1}`,
          range: { start, end },
          indices: Array.from({ length: end - start + 1 }, (_, k) => start + k),
        });
      }
      return;
    }
    if (/^\d+$/.test(trimmed)) {
      const pageNum = Number.parseInt(trimmed, 10);
      if (pageNum >= 1 && pageNum <= pageCount) {
        chunks.push({
          id: `custom-${idx}-${pageNum}`,
          label: `Page ${pageNum}`,
          range: { start: pageNum - 1, end: pageNum - 1 },
          indices: [pageNum - 1],
        });
      }
    }
  });
  return chunks;
}

export type CropScope = 'current' | 'all' | 'odd' | 'even' | 'range';
export type CropPresetId = 'none' | 'letter' | 'a4' | 'tight';

export function getScopePageIndices(
  scope: CropScope,
  currentPage: number,
  pageCount: number,
  customRange?: string,
): number[] {
  if (pageCount <= 0) return [];
  switch (scope) {
    case 'current': {
      const idx = Math.max(0, Math.min(pageCount - 1, currentPage - 1));
      return [idx];
    }
    case 'all':
      return Array.from({ length: pageCount }, (_, i) => i);
    case 'odd':
      return Array.from({ length: pageCount }, (_, i) => i).filter((i) => (i + 1) % 2 === 1);
    case 'even':
      return Array.from({ length: pageCount }, (_, i) => i).filter((i) => (i + 1) % 2 === 0);
    case 'range':
      return parsePageRangeString(customRange, pageCount);
  }
}

export function computeCropPreset(
  preset: CropPresetId,
  mediaWidth: number,
  mediaHeight: number,
): CropBox {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Number(v.toFixed(2))));
  const maxX = Math.max(0, (mediaWidth - 20) / 2);
  const maxY = Math.max(0, (mediaHeight - 20) / 2);

  switch (preset) {
    case 'none':
      return { top: 0, right: 0, bottom: 0, left: 0 };
    case 'tight': {
      const padX = clamp(mediaWidth * 0.06, maxX);
      const padY = clamp(mediaHeight * 0.06, maxY);
      return { top: padY, right: padX, bottom: padY, left: padX };
    }
    case 'a4': {
      const targetW = mediaWidth >= mediaHeight ? 841.89 : 595.28;
      const targetH = mediaWidth >= mediaHeight ? 595.28 : 841.89;
      const dx = clamp(Math.max(0, (mediaWidth - targetW) / 2), maxX);
      const dy = clamp(Math.max(0, (mediaHeight - targetH) / 2), maxY);
      if (dx === 0 && dy === 0) {
        return { top: 18, right: 18, bottom: 18, left: 18 };
      }
      return { top: dy, right: dx, bottom: dy, left: dx };
    }
    case 'letter': {
      const targetW = mediaWidth >= mediaHeight ? 792 : 612;
      const targetH = mediaWidth >= mediaHeight ? 612 : 792;
      const dx = clamp(Math.max(0, (mediaWidth - targetW) / 2), maxX);
      const dy = clamp(Math.max(0, (mediaHeight - targetH) / 2), maxY);
      if (dx === 0 && dy === 0) {
        return { top: 14, right: 14, bottom: 14, left: 14 };
      }
      return { top: dy, right: dx, bottom: dy, left: dx };
    }
  }
}

export function clampCropBox(crop: CropBox, mediaWidth: number, mediaHeight: number): CropBox {
  const minSize = 20;
  let left = Math.max(0, crop.left);
  let right = Math.max(0, crop.right);
  let top = Math.max(0, crop.top);
  let bottom = Math.max(0, crop.bottom);

  if (left + right > mediaWidth - minSize) {
    const excess = left + right - (mediaWidth - minSize);
    if (left >= right) left = Math.max(0, left - excess);
    else right = Math.max(0, right - excess);
  }
  if (top + bottom > mediaHeight - minSize) {
    const excess = top + bottom - (mediaHeight - minSize);
    if (top >= bottom) top = Math.max(0, top - excess);
    else bottom = Math.max(0, bottom - excess);
  }

  return {
    top: Number(top.toFixed(1)),
    right: Number(right.toFixed(1)),
    bottom: Number(bottom.toFixed(1)),
    left: Number(left.toFixed(1)),
  };
}

/**
 * Reorders one or more selected indices so they are placed at `targetIndex`.
 * `targetIndex` is the insertion slot in the original array (0..items.length).
 */
export function reorderItems<T>(
  items: T[],
  selectedIndices: number[],
  targetIndex: number,
): T[] {
  if (items.length <= 1 || selectedIndices.length === 0) return items;
  const selectedSet = new Set(selectedIndices.filter((i) => i >= 0 && i < items.length));
  if (selectedSet.size === 0) return items;

  const moving: T[] = [];
  const remaining: T[] = [];
  let insertAt = targetIndex;

  for (let i = 0; i < items.length; i++) {
    if (selectedSet.has(i)) {
      moving.push(items[i]);
      if (i < targetIndex) insertAt--;
    } else {
      remaining.push(items[i]);
    }
  }

  const clampedInsert = Math.max(0, Math.min(remaining.length, insertAt));
  return [...remaining.slice(0, clampedInsert), ...moving, ...remaining.slice(clampedInsert)];
}

/**
 * Computes multi-select result for click, Shift+click (range), and Ctrl/Cmd+click (toggle).
 */
export function computeSelectionAfterClick(
  prevSelected: number[],
  index: number,
  pageCount: number,
  shiftKey: boolean,
  ctrlOrMetaKey: boolean,
  anchor: number | null,
): { selected: number[]; anchor: number } {
  if (index < 0 || index >= pageCount) {
    return { selected: prevSelected, anchor: anchor ?? 0 };
  }
  if (shiftKey && anchor !== null && anchor >= 0 && anchor < pageCount) {
    const start = Math.min(anchor, index);
    const end = Math.max(anchor, index);
    const range = Array.from({ length: end - start + 1 }, (_, k) => start + k);
    if (ctrlOrMetaKey) {
      const merged = new Set([...prevSelected, ...range]);
      return { selected: Array.from(merged).sort((a, b) => a - b), anchor };
    }
    return { selected: range, anchor };
  }
  if (ctrlOrMetaKey) {
    const set = new Set(prevSelected);
    if (set.has(index)) set.delete(index);
    else set.add(index);
    return { selected: Array.from(set).sort((a, b) => a - b), anchor: index };
  }
  return { selected: [index], anchor: index };
}

/**
 * Reads page geometry (MediaBox size, rotation, cropBox) from raw PDF bytes via pdf-lib.
 */
export async function loadPdfGeometries(bytes: Uint8Array): Promise<PageGeometry[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return doc.getPages().map((page, idx) => {
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const rot = (((page.getRotation().angle % 360) + 360) % 360) as PageRotation;
    const hasCustomCrop =
      Math.abs(crop.x - media.x) > 0.5 ||
      Math.abs(crop.y - media.y) > 0.5 ||
      Math.abs(crop.width - media.width) > 0.5 ||
      Math.abs(crop.height - media.height) > 0.5;
    return {
      pageIndex: idx,
      width: Number(media.width.toFixed(2)),
      height: Number(media.height.toFixed(2)),
      rotation: rot,
      cropBox: hasCustomCrop
        ? {
            left: Math.max(0, Number((crop.x - media.x).toFixed(2))),
            bottom: Math.max(0, Number((crop.y - media.y).toFixed(2))),
            right: Math.max(0, Number((media.x + media.width - (crop.x + crop.width)).toFixed(2))),
            top: Math.max(0, Number((media.y + media.height - (crop.y + crop.height)).toFixed(2))),
          }
        : undefined,
    };
  });
}

/**
 * Generates a single blank PDF page of the given size in PDF points.
 */
export async function buildBlankPageBytes(widthPt: number, heightPt: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([widthPt, heightPt]);
  return doc.save();
}

export function stripPdfExtension(name: string): string {
  return name.replace(/\.pdf$/i, '') || 'document';
}
