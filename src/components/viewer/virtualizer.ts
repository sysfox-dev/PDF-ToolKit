import type { PageGeometry, PageRotation, ViewMode } from '@/types/pdf';
import { getEffectiveRotation } from '@/engine/pdfRenderer';

export interface VirtualPageSlot {
  pageIndex: number; // 0-based
  pageNumber: number; // 1-based
  width: number;
  height: number;
  rotation: PageRotation;
}

export interface VirtualRowLayout {
  rowIndex: number;
  y: number;
  height: number;
  width: number;
  pages: VirtualPageSlot[];
}

export interface VirtualLayoutResult {
  rows: VirtualRowLayout[];
  totalHeight: number;
  maxRowWidth: number;
  /** Maps 0-based pageIndex -> rowIndex */
  pageToRow: number[];
}

export interface VisibleRange {
  startRow: number;
  endRow: number; // inclusive
  pageIndices: number[];
}

export const DEFAULT_PAGE_GAP = 16;
export const DEFAULT_SPREAD_GAP = 14;
export const DEFAULT_PADDING_Y = 24;

/**
 * Builds cumulative row layout geometry for continuous, single, two-page,
 * and two-page-cover view modes. Runs in O(N) time with zero DOM queries.
 */
export function buildVirtualLayout(params: {
  geometries: PageGeometry[];
  scale: number;
  viewMode: ViewMode;
  viewRotation: PageRotation;
  currentPage?: number; // 1-based, used for single mode
  pageGap?: number;
  spreadGap?: number;
  paddingY?: number;
}): VirtualLayoutResult {
  const {
    geometries,
    scale,
    viewMode,
    viewRotation,
    currentPage = 1,
    pageGap = DEFAULT_PAGE_GAP,
    spreadGap = DEFAULT_SPREAD_GAP,
    paddingY = DEFAULT_PADDING_Y,
  } = params;

  const pageCount = geometries.length;
  if (pageCount === 0) {
    return { rows: [], totalHeight: 0, maxRowWidth: 0, pageToRow: [] };
  }

  const slots: VirtualPageSlot[] = geometries.map((geo, idx) => {
    const rotation = getEffectiveRotation(geo.rotation, viewRotation);
    const swap = rotation === 90 || rotation === 270;
    const rawW = swap ? geo.height : geo.width;
    const rawH = swap ? geo.width : geo.height;
    return {
      pageIndex: idx,
      pageNumber: idx + 1,
      width: Math.max(1, Math.round(rawW * scale)),
      height: Math.max(1, Math.round(rawH * scale)),
      rotation,
    };
  });

  const rows: VirtualRowLayout[] = [];
  const pageToRow = new Array<number>(pageCount).fill(0);

  const pushRow = (pages: VirtualPageSlot[], y: number) => {
    const rowIndex = rows.length;
    const height = pages.reduce((max, p) => Math.max(max, p.height), 0);
    const width =
      pages.reduce((sum, p) => sum + p.width, 0) + Math.max(0, pages.length - 1) * spreadGap;
    for (const p of pages) {
      pageToRow[p.pageIndex] = rowIndex;
    }
    rows.push({ rowIndex, y, height, width, pages });
    return y + height + pageGap;
  };

  let cursorY = paddingY;
  if (viewMode === 'single') {
    const clampedIdx = Math.max(0, Math.min(pageCount - 1, currentPage - 1));
    cursorY = pushRow([slots[clampedIdx]], cursorY);
  } else if (viewMode === 'continuous') {
    for (let i = 0; i < pageCount; i++) {
      cursorY = pushRow([slots[i]], cursorY);
    }
  } else if (viewMode === 'two-page') {
    for (let i = 0; i < pageCount; i += 2) {
      const pair = i + 1 < pageCount ? [slots[i], slots[i + 1]] : [slots[i]];
      cursorY = pushRow(pair, cursorY);
    }
  } else {
    // two-page-cover: page 1 solo, then (2,3), (4,5), ...
    cursorY = pushRow([slots[0]], cursorY);
    for (let i = 1; i < pageCount; i += 2) {
      const pair = i + 1 < pageCount ? [slots[i], slots[i + 1]] : [slots[i]];
      cursorY = pushRow(pair, cursorY);
    }
  }

  const totalHeight = Math.max(0, cursorY - pageGap + paddingY);
  const maxRowWidth = rows.reduce((max, r) => Math.max(max, r.width), 0);

  return { rows, totalHeight, maxRowWidth, pageToRow };
}

/**
 * Finds visible row range + overscan buffer via O(log N) binary search.
 * Keeps mounted DOM page count bounded even for 500–1000+ page documents.
 */
export function findVisibleRowRange(
  rows: VirtualRowLayout[],
  scrollTop: number,
  viewportHeight: number,
  overscanRows = 2,
): VisibleRange {
  const n = rows.length;
  if (n === 0) {
    return { startRow: 0, endRow: -1, pageIndices: [] };
  }

  const viewTop = Math.max(0, scrollTop);
  const viewBottom = viewTop + Math.max(1, viewportHeight);

  // Binary search for first row whose bottom >= viewTop
  let lo = 0;
  let hi = n - 1;
  let firstVisible = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const row = rows[mid];
    if (row.y + row.height >= viewTop) {
      firstVisible = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  // Advance until row.y > viewBottom
  let lastVisible = firstVisible;
  while (lastVisible + 1 < n && rows[lastVisible + 1].y <= viewBottom) {
    lastVisible++;
  }

  const startRow = Math.max(0, firstVisible - overscanRows);
  const endRow = Math.min(n - 1, lastVisible + overscanRows);

  const pageIndices: number[] = [];
  for (let r = startRow; r <= endRow; r++) {
    for (const p of rows[r].pages) {
      pageIndices.push(p.pageIndex);
    }
  }

  return { startRow, endRow, pageIndices };
}

/**
 * Computes the most prominent (center-most) visible 1-based page number.
 */
export function findCenterPage(
  rows: VirtualRowLayout[],
  scrollTop: number,
  viewportHeight: number,
): number {
  if (rows.length === 0) return 1;
  const centerY = scrollTop + viewportHeight * 0.4;

  let lo = 0;
  let hi = rows.length - 1;
  let best = rows[0];
  let bestDist = Number.POSITIVE_INFINITY;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const row = rows[mid];
    const rowCenter = row.y + row.height / 2;
    const dist = Math.abs(rowCenter - centerY);
    if (dist < bestDist) {
      bestDist = dist;
      best = row;
    }
    if (rowCenter < centerY) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best.pages[0]?.pageNumber ?? 1;
}

/**
 * Computes zoom scale for fit-width or fit-page presets.
 */
export function computeFitScale(params: {
  geometry: PageGeometry;
  containerWidth: number;
  containerHeight: number;
  mode: 'fit-width' | 'fit-page';
  viewMode: ViewMode;
  viewRotation: PageRotation;
  paddingX?: number;
  paddingY?: number;
}): number {
  const {
    geometry,
    containerWidth,
    containerHeight,
    mode,
    viewMode,
    viewRotation,
    paddingX = 48,
    paddingY = 48,
  } = params;

  const rotation = getEffectiveRotation(geometry.rotation, viewRotation);
  const swap = rotation === 90 || rotation === 270;
  const pageW = swap ? geometry.height : geometry.width;
  const pageH = swap ? geometry.width : geometry.height;

  const isSpread = viewMode === 'two-page' || viewMode === 'two-page-cover';
  const targetWidth = isSpread ? pageW * 2 + DEFAULT_SPREAD_GAP : pageW;

  const availW = Math.max(120, containerWidth - paddingX);
  const availH = Math.max(120, containerHeight - paddingY);

  const widthScale = availW / Math.max(1, targetWidth);
  const heightScale = availH / Math.max(1, pageH);

  const raw = mode === 'fit-width' ? widthScale : Math.min(widthScale, heightScale);
  return Math.max(0.25, Math.min(4, Number(raw.toFixed(3))));
}
