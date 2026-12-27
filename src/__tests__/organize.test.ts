import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createElement } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  buildBlankPageBytes,
  clampCropBox,
  computeCropPreset,
  computeSelectionAfterClick,
  computeSplitChunks,
  getScopePageIndices,
  loadPdfGeometries,
  mmToPt,
  parsePageRangeString,
  ptToMm,
  reorderItems,
  validatePageRangeString,
} from '@/components/organizer/organizeUtils';
import {
  CropBoxModal,
  MergeStudioModal,
  PageOrganizerView,
  SplitStudioModal,
} from '@/components/organizer';
import { useAppStore } from '@/store/useAppStore';

describe('organizeUtils', () => {
  it('parses page range strings accurately with clamping and deduping', () => {
    expect(parsePageRangeString('', 5)).toEqual([0, 1, 2, 3, 4]);
    expect(parsePageRangeString('1-3, 5', 6)).toEqual([0, 1, 2, 4]);
    expect(parsePageRangeString('3-1, 2, 99', 4)).toEqual([0, 1, 2]);
    expect(parsePageRangeString('2，4；5', 5)).toEqual([1, 3, 4]);
    expect(parsePageRangeString('1-3', 0)).toEqual([]);
  });

  it('validates page range strings cleanly', () => {
    expect(validatePageRangeString('', 4)).toEqual({ valid: true, indices: [0, 1, 2, 3] });
    expect(validatePageRangeString('1-2, 4', 4)).toEqual({ valid: true, indices: [0, 1, 3] });
    expect(validatePageRangeString('abc', 4).valid).toBe(false);
    expect(validatePageRangeString('10-12', 4).valid).toBe(false);
  });

  it('computes split chunks for all 4 modes', () => {
    const custom = computeSplitChunks('custom', 6, { custom: '1-2, 3-5, 6' });
    expect(custom.map((c) => c.indices)).toEqual([[0, 1], [2, 3, 4], [5]]);

    const everyN = computeSplitChunks('everyN', 5, { everyN: 2 });
    expect(everyN.map((c) => c.indices)).toEqual([[0, 1], [2, 3], [4]]);

    const oddEven = computeSplitChunks('oddEven', 5);
    expect(oddEven.map((c) => c.indices)).toEqual([[0, 2, 4], [1, 3]]);

    const single = computeSplitChunks('single', 3);
    expect(single).toHaveLength(3);
    expect(single[1].range).toEqual({ start: 1, end: 1 });
  });

  it('converts between pt and mm and computes crop presets/clamping', () => {
    expect(ptToMm(72)).toBeCloseTo(25.4, 1);
    expect(mmToPt(25.4)).toBeCloseTo(72, 1);

    expect(computeCropPreset('none', 600, 800)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    const tight = computeCropPreset('tight', 500, 800);
    expect(tight.left).toBe(30);
    expect(tight.top).toBe(48);

    const a4 = computeCropPreset('a4', 700, 900);
    expect(a4.left).toBeGreaterThan(0);
    expect(a4.top).toBeGreaterThan(0);

    const clamped = clampCropBox({ top: 450, right: 300, bottom: 450, left: 300 }, 500, 800);
    expect(clamped.left + clamped.right).toBeLessThanOrEqual(480);
    expect(clamped.top + clamped.bottom).toBeLessThanOrEqual(780);
  });

  it('resolves scope indices accurately', () => {
    expect(getScopePageIndices('current', 2, 5)).toEqual([1]);
    expect(getScopePageIndices('all', 2, 4)).toEqual([0, 1, 2, 3]);
    expect(getScopePageIndices('odd', 1, 5)).toEqual([0, 2, 4]);
    expect(getScopePageIndices('even', 1, 5)).toEqual([1, 3]);
    expect(getScopePageIndices('range', 1, 6, '2-4, 6')).toEqual([1, 2, 3, 5]);
  });

  it('reorders single and multi-selected items accurately', () => {
    expect(reorderItems(['a', 'b', 'c', 'd'], [0], 3)).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderItems(['a', 'b', 'c', 'd'], [2], 0)).toEqual(['c', 'a', 'b', 'd']);
    expect(reorderItems(['a', 'b', 'c', 'd', 'e'], [1, 3], 5)).toEqual(['a', 'c', 'e', 'b', 'd']);
  });

  it('handles single, Shift range, and Ctrl toggle selection', () => {
    const s1 = computeSelectionAfterClick([], 1, 6, false, false, null);
    expect(s1).toEqual({ selected: [1], anchor: 1 });

    const s2 = computeSelectionAfterClick(s1.selected, 4, 6, true, false, s1.anchor);
    expect(s2).toEqual({ selected: [1, 2, 3, 4], anchor: 1 });

    const s3 = computeSelectionAfterClick(s2.selected, 2, 6, false, true, s2.anchor);
    expect(s3).toEqual({ selected: [1, 3, 4], anchor: 2 });
  });

  it('creates blank PDF page and reads back exact geometries', async () => {
    const bytes = await buildBlankPageBytes(400, 600);
    const geos = await loadPdfGeometries(bytes);
    expect(geos).toHaveLength(1);
    expect(geos[0].width).toBeCloseTo(400, 1);
    expect(geos[0].height).toBeCloseTo(600, 1);
    expect(geos[0].rotation).toBe(0);
  });
});

describe('Organizer UI Components', () => {
  beforeEach(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    doc.addPage([595.28, 841.89]);
    doc.addPage([595.28, 841.89]);
    const bytes = await doc.save();

    useAppStore.setState({
      locale: 'en-US',
      tabs: [
        {
          id: 'tab-org-1',
          name: 'sample-3p.pdf',
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: 3,
          geometries: [
            { pageIndex: 0, width: 595.28, height: 841.89, rotation: 0 },
            { pageIndex: 1, width: 595.28, height: 841.89, rotation: 0 },
            { pageIndex: 2, width: 595.28, height: 841.89, rotation: 0 },
          ],
          outlines: [],
          metadata: { title: 'Sample' },
          encrypted: false,
          dirty: false,
          lastModified: Date.now(),
          revision: 1,
        },
      ],
      activeTabId: 'tab-org-1',
      currentPage: 1,
    });
  });

  it('renders PageOrganizerView with 3 pages and supports select all & reverse', () => {
    render(createElement(PageOrganizerView));
    expect(screen.getByText('3 pages')).toBeTruthy();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);

    fireEvent.click(screen.getByText('Select All'));
    expect(screen.getByText('3 / 3 selected')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Reverse page order'));
    expect(screen.getByText('Apply Changes').hasAttribute('disabled')).toBe(false);
  });

  it('renders CropBoxModal with presets and scope count', () => {
    render(createElement(CropBoxModal, { open: true }));
    expect(screen.getByText('Crop Page Box')).toBeTruthy();
    fireEvent.click(screen.getByText('All'));
    expect(screen.getByText('Will apply to 3 page(s)')).toBeTruthy();
    fireEvent.click(screen.getByText('Tight'));
  });

  it('renders MergeStudioModal pre-populated with active doc', () => {
    render(createElement(MergeStudioModal, { open: true }));
    expect(screen.getByText('Merge Studio')).toBeTruthy();
    expect(screen.getByText('sample-3p.pdf')).toBeTruthy();
  });

  it('renders SplitStudioModal with live chunk preview', () => {
    render(createElement(SplitStudioModal, { open: true }));
    expect(screen.getByText('Split Studio')).toBeTruthy();
    fireEvent.click(screen.getByText('Single'));
    expect(screen.getByText('Output Preview (3 files)')).toBeTruthy();
  });
});
