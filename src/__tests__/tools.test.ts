import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { createElement } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  computePixelDiffHeatmap,
  computeStructuredLineDiff,
  formatBatesNumber,
  formatOcrOutput,
  normalizeDragRect,
  parsePageRange,
  resolveHeaderFooterPreview,
  resolveHeaderFooterTokens,
} from '@/components/tools/toolsUtils';
import {
  CompareView,
  CompressModal,
  ConvertExportModal,
  HeaderFooterModal,
  MetadataModal,
  OcrModal,
  RedactionModal,
  RedactionOverlay,
  SecurityModal,
  WatermarkModal,
} from '@/components/tools';
import { buildCompareLineEntries } from '@/components/tools/CompareView';
import { AppShell } from '@/components/shell/AppShell';
import * as tauriBridge from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';

describe('toolsUtils', () => {
  it('resolves header/footer tokens accurately', () => {
    expect(resolveHeaderFooterTokens('Page {page} of {total} ({date})', 2, 10, '2026-12-27')).toBe(
      'Page 2 of 10 (2026-12-27)',
    );
    const preview = resolveHeaderFooterPreview(
      {
        headerLeft: 'Report',
        headerCenter: '',
        headerRight: '{date}',
        footerLeft: '',
        footerCenter: '{page}/{total}',
        footerRight: '',
        fontSize: 10,
        color: '#000000',
        margin: 24,
        startNumber: 5,
      },
      1,
      12,
      '2026-12-27',
    );
    expect(preview.headerLeft).toBe('Report');
    expect(preview.headerRight).toBe('2026-12-27');
    expect(preview.footerCenter).toBe('6/12');
  });

  it('formats Bates numbers with zero padding, prefix, and suffix', () => {
    expect(formatBatesNumber({ prefix: 'EX-', suffix: '-A', startNumber: 42, digits: 6 }, 0)).toBe(
      'EX-000042-A',
    );
    expect(formatBatesNumber({ prefix: 'DOC', suffix: '', startNumber: 1, digits: 4 }, 9)).toBe(
      'DOC0010',
    );
  });

  it('normalizes drag rectangles and parses page ranges', () => {
    expect(parsePageRange('1-2, 4', 5)).toEqual([0, 1, 3]);
    expect(normalizeDragRect(10, 20, 110, 70, 200, 400)).toEqual({
      x: 0.05,
      y: 0.05,
      width: 0.5,
      height: 0.125,
    });
    // Tiny click should be rejected
    expect(normalizeDragRect(10, 10, 12, 12, 200, 400)).toBeNull();
  });
});

describe('T2 Tool Modals & Overlays', () => {
  beforeEach(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    doc.addPage([595.28, 841.89]);
    const bytes = await doc.save();

    useAppStore.setState({
      locale: 'en-US',
      tabs: [
        {
          id: 'tab-tools-1',
          name: 'contract.pdf',
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: 2,
          geometries: [
            { pageIndex: 0, width: 595.28, height: 841.89, rotation: 0 },
            { pageIndex: 1, width: 595.28, height: 841.89, rotation: 0 },
          ],
          outlines: [],
          metadata: { title: 'Contract' },
          encrypted: false,
          dirty: false,
          lastModified: Date.now(),
          revision: 1,
        },
      ],
      activeTabId: 'tab-tools-1',
      currentPage: 1,
      redactionsByDoc: {
        'tab-tools-1': [
          {
            id: 'r-1',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.05 },
            fillColor: '#000000',
            overlayText: 'REDACTED',
            applied: false,
            createdAt: Date.now(),
          },
        ],
      },
    });
  });

  it('renders WatermarkModal with text/image toggle, tile & layer controls', () => {
    render(createElement(WatermarkModal, { open: true }));
    expect(screen.getByText('Watermark Studio')).toBeTruthy();
    fireEvent.click(screen.getByText('Tile'));
    fireEvent.click(screen.getByText('Under'));
    expect(screen.getByText('Previewing page 1 · Layer: Under content')).toBeTruthy();
    fireEvent.click(screen.getByText('Image'));
    expect(screen.getByText('Choose watermark image')).toBeTruthy();
  });

  it('renders HeaderFooterModal with 6 slots, token insertion, and Bates tab', () => {
    render(createElement(HeaderFooterModal, { open: true }));
    expect(screen.getByText('6-Slot Header & Footer Editor')).toBeTruthy();
    fireEvent.click(screen.getByText('Bates Numbering'));
    expect(screen.getAllByText(/DOC-000001/).length).toBeGreaterThanOrEqual(2);
  });

  it('enforces irreversible confirmation gate in RedactionModal', () => {
    render(createElement(RedactionModal, { open: true }));
    expect(screen.getByText('Pending Redactions (1)')).toBeTruthy();
    const applyBtn = screen.getByText('Apply Permanent Redaction (1)') as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    const checkbox = screen.getByRole('checkbox', { name: /permanent redaction removes/i });
    fireEvent.click(checkbox);
    expect(applyBtn.disabled).toBe(false);
  });

  it('renders RedactionOverlay marks and allows removal', () => {
    render(
      createElement(RedactionOverlay, {
        docId: 'tab-tools-1',
        pageIndex: 0,
        width: 400,
        height: 600,
        active: true,
      }),
    );
    expect(screen.getByText('REDACTED')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Remove redaction mark'));
    expect(useAppStore.getState().redactionsByDoc['tab-tools-1']).toHaveLength(0);
  });
});

describe('T3 Tool Modals', () => {
  beforeEach(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    doc.addPage([595.28, 841.89]);
    const bytes = await doc.save();

    useAppStore.setState({
      locale: 'en-US',
      tabs: [
        {
          id: 'tab-t3',
          name: 'report.pdf',
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: 2,
          geometries: [
            { pageIndex: 0, width: 595.28, height: 841.89, rotation: 0 },
            { pageIndex: 1, width: 595.28, height: 841.89, rotation: 0 },
          ],
          outlines: [],
          metadata: { title: 'Annual Report', author: 'Alice', pdfVersion: '1.7' },
          encrypted: false,
          dirty: false,
          lastModified: Date.now(),
          revision: 1,
        },
      ],
      activeTabId: 'tab-t3',
      currentPage: 1,
    });
  });

  it('renders CompressModal with presets and custom sliders', () => {
    render(createElement(CompressModal, { open: true }));
    expect(screen.getByText('Compression Optimizer')).toBeTruthy();
    fireEvent.click(screen.getByText('Custom'));
    expect(screen.getByText('Image DPI')).toBeTruthy();
    expect(screen.getByText('JPEG Quality')).toBeTruthy();
  });

  it('renders SecurityModal across encrypt, unlock, and sanitize tabs', () => {
    render(createElement(SecurityModal, { open: true }));
    expect(screen.getByText('Security & Permissions')).toBeTruthy();
    expect(screen.getByText('Allow Printing')).toBeTruthy();

    fireEvent.click(screen.getByText('Unlock'));
    expect(screen.getByText('Unlock PDF')).toBeTruthy();

    fireEvent.click(screen.getByText('Sanitize'));
    expect(screen.getByText('Sanitize PDF')).toBeTruthy();
  });

  it('renders MetadataModal with technical stats and editable inputs', () => {
    render(createElement(MetadataModal, { open: true }));
    expect(screen.getByText('Document Metadata')).toBeTruthy();
    expect(screen.getByDisplayValue('Annual Report')).toBeTruthy();
    expect(screen.getByDisplayValue('Alice')).toBeTruthy();
    expect(screen.getByText('1.7')).toBeTruthy();
  });

  it('renders ConvertExportModal with all 5 tabs', () => {
    render(createElement(ConvertExportModal, { open: true }));
    expect(screen.getByText('Convert & Export Hub')).toBeTruthy();
    expect(screen.getByText('Export Images')).toBeTruthy();

    fireEvent.click(screen.getByText('Long Image'));
    expect(screen.getByText('Gap (px)')).toBeTruthy();
    expect(screen.getByText('Export Long Image')).toBeTruthy();

    fireEvent.click(screen.getByText('Images → PDF'));
    expect(screen.getByText('Add Images')).toBeTruthy();

    fireEvent.click(screen.getByText('Word → PDF'));
    expect(screen.getByText('Add Word Files')).toBeTruthy();

    fireEvent.click(screen.getByText('Text / MD'));
    expect(screen.getByText('Extract')).toBeTruthy();

    fireEvent.click(screen.getByText('Print'));
    expect(screen.getByText('Print Document')).toBeTruthy();
  });

  it('supports standalone PDF picker and Word converter status rendering', async () => {
    vi.spyOn(tauriBridge, 'detectWordConverters').mockResolvedValue({
      availableEngines: ['word', 'wps'],
      defaultEngine: 'word',
      details: [
        { id: 'word', name: 'Microsoft Word', available: true, detail: 'Word.Application COM' },
        { id: 'wps', name: 'WPS Office', available: true, detail: 'KWPS.Application COM' },
        { id: 'libreoffice', name: 'LibreOffice', available: false, detail: 'not found' },
      ],
    });

    useAppStore.setState({ tabs: [], activeTabId: null });
    const { rerender } = render(createElement(ConvertExportModal, { open: true, initialTab: 'pdf_to_images' }));
    expect(screen.getByText('Choose PDF')).toBeTruthy();

    rerender(createElement(ConvertExportModal, { open: true, initialTab: 'word_to_pdf' }));
    await waitFor(() => {
      expect(screen.getAllByText('Microsoft Word').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText('Convert & Merge')).toBeTruthy();
    vi.restoreAllMocks();
  });
});

describe('T4 Compare & OCR', () => {
  beforeEach(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    doc.addPage([595.28, 841.89]);
    const bytes = await doc.save();

    useAppStore.setState({
      locale: 'en-US',
      tabs: [
        {
          id: 'tab-t4-left',
          name: 'v1.pdf',
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: 2,
          geometries: [
            { pageIndex: 0, width: 595.28, height: 841.89, rotation: 0 },
            { pageIndex: 1, width: 595.28, height: 841.89, rotation: 0 },
          ],
          outlines: [],
          metadata: { title: 'V1' },
          encrypted: false,
          dirty: false,
          lastModified: Date.now(),
          revision: 1,
        },
        {
          id: 'tab-t4-right',
          name: 'v2.pdf',
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: 2,
          geometries: [
            { pageIndex: 0, width: 595.28, height: 841.89, rotation: 0 },
            { pageIndex: 1, width: 595.28, height: 841.89, rotation: 0 },
          ],
          outlines: [],
          metadata: { title: 'V2' },
          encrypted: false,
          dirty: false,
          lastModified: Date.now(),
          revision: 1,
        },
      ],
      activeTabId: 'tab-t4-left',
      currentPage: 1,
    });
  });

  it('computes pixel-diff heatmap accurately', () => {
    const left = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    const right = new Uint8ClampedArray([255, 255, 255, 255, 255, 0, 0, 255]);
    const res = computePixelDiffHeatmap(left, right, 2, 1, 20);
    expect(res.totalPixels).toBe(2);
    expect(res.diffPixels).toBe(1);
    expect(res.diffPercent).toBe(50);
    expect(res.heatmapData[3]).toBe(0); // identical pixel transparent
    expect(res.heatmapData[7]).toBeGreaterThan(0); // changed pixel opaque
  });

  it('computes structured line diffs and formats OCR output', () => {
    const diff = computeStructuredLineDiff('Line A\nLine B\nLine C', 'Line A\nLine C\nLine D');
    expect(diff).toEqual([
      { kind: 'unchanged', text: 'Line A' },
      { kind: 'removed', text: 'Line B' },
      { kind: 'unchanged', text: 'Line C' },
      { kind: 'added', text: 'Line D' },
    ]);

    const pages = [{ pageIndex: 0, text: 'Hello OCR' }, { pageIndex: 1, text: 'Page two' }];
    expect(formatOcrOutput(pages, 'txt')).toContain('--- Page 1 ---\nHello OCR');
    expect(formatOcrOutput(pages, 'md')).toContain('## Page 2\n\nPage two');
  });

  it('renders CompareView with other open tab picker and toggles', () => {
    render(createElement(CompareView, { open: true }));
    expect(screen.getByText('Compare PDFs')).toBeTruthy();
    expect(screen.getByText('Pick a Second PDF to Compare')).toBeTruthy();
    expect(screen.getByText('v2.pdf')).toBeTruthy();
    expect(screen.getByText('Pixel Diff')).toBeTruthy();
    expect(screen.getByText('Text Diff')).toBeTruthy();
  });

  it('renders OcrModal with language selector and lazy Run OCR trigger', () => {
    render(createElement(OcrModal, { open: true }));
    expect(screen.getByText('OCR Text Recognition')).toBeTruthy();
    expect(screen.getByText('Run OCR')).toBeTruthy();
    expect(screen.getByText('Chinese + English (chi_sim+eng)')).toBeTruthy();
    expect(screen.getByText('Append Searchable Text Layer')).toBeTruthy();
  });

  it('preserves diff_pdfs removed (−) and added (+) signs without re-diffing', () => {
    const entries = buildCompareLineEntries({
      removedLines: ['Old header', 'Moved line'],
      addedLines: ['REDACTED', 'QA-HDR 2026-12-27', 'TEST WATERMARK', '1 / 4 QA-000001', 'Moved line'],
    });
    expect(entries).toEqual([
      { kind: 'removed', text: 'Old header' },
      { kind: 'removed', text: 'Moved line' },
      { kind: 'added', text: 'REDACTED' },
      { kind: 'added', text: 'QA-HDR 2026-12-27' },
      { kind: 'added', text: 'TEST WATERMARK' },
      { kind: 'added', text: '1 / 4 QA-000001' },
      { kind: 'added', text: 'Moved line' },
    ]);
  });

  it('renders unambiguous Baseline/Compared labels and Swap button in CompareView', async () => {
    vi.spyOn(tauriBridge, 'diffPdfs').mockResolvedValue({
      leftPageCount: 2,
      rightPageCount: 2,
      changedPages: 1,
      pages: [
        {
          pageIndex: 0,
          status: 'modified',
          removedLines: ['OLD LINE'],
          addedLines: ['TEST WATERMARK'],
        },
        { pageIndex: 1, status: 'identical', removedLines: [], addedLines: [] },
      ],
    });
    render(createElement(CompareView, { open: true }));
    fireEvent.click(screen.getByText('v2.pdf'));
    await waitFor(() => {
      expect(screen.getByText(/TEST WATERMARK/)).toBeTruthy();
    });
    expect(screen.getByText(/Baseline \(Original \/ −\): v1\.pdf/)).toBeTruthy();
    expect(screen.getByText(/Compared \(New \/ \+\): v2\.pdf/)).toBeTruthy();
    expect(screen.getByText('OLD LINE').closest('[data-diff-kind]')?.getAttribute('data-diff-kind')).toBe('removed');
    expect(screen.getByText('TEST WATERMARK').closest('[data-diff-kind]')?.getAttribute('data-diff-kind')).toBe('added');
    expect(screen.getByTestId('compare-swap-btn')).toBeTruthy();

    fireEvent.click(screen.getByTestId('compare-swap-btn'));
    await waitFor(() => {
      expect(screen.getByText(/Baseline \(Original \/ −\): v2\.pdf/)).toBeTruthy();
    });
    expect(screen.getByText(/Compared \(New \/ \+\): v1\.pdf/)).toBeTruthy();
    vi.restoreAllMocks();
  });
});

describe('Batch 2 SecurityModal & Shell polish', () => {
  beforeEach(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]);
    const bytes = await doc.save();

    useAppStore.setState({
      locale: 'en-US',
      appMode: 'view',
      activeTool: 'select',
      inspectorOpen: false,
      commandPaletteOpen: false,
      toasts: [],
      tabs: [
        {
          id: 'tab-sec-sync',
          name: 'secret.pdf',
          filePath: null,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: 1,
          geometries: [{ pageIndex: 0, width: 595.28, height: 841.89, rotation: 0 }],
          outlines: [],
          metadata: { title: 'Secret' },
          encrypted: false,
          dirty: false,
          lastModified: Date.now(),
          revision: 1,
        },
      ],
      activeTabId: 'tab-sec-sync',
      currentPage: 1,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('syncs tab.encrypted to true on encrypt and false on decrypt', async () => {
    const fakeBytes = new Uint8Array([37, 80, 68, 70]);
    const encSpy = vi.spyOn(tauriBridge, 'encryptPdf').mockResolvedValueOnce(fakeBytes);
    const decSpy = vi.spyOn(tauriBridge, 'decryptPdf').mockResolvedValueOnce(fakeBytes);

    const { rerender } = render(createElement(SecurityModal, { open: true, initialTab: 'encrypt' }));
    const userInput = screen.getByPlaceholderText('Optional — required to open');
    fireEvent.change(userInput, { target: { value: 'pw123' } });
    fireEvent.change(screen.getByLabelText('Confirm Open Password'), { target: { value: 'pw123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Encrypt PDF' }));

    await waitFor(() => {
      expect(encSpy).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().tabs[0]?.encrypted).toBe(true);
    });

    rerender(createElement(SecurityModal, { open: true, initialTab: 'decrypt' }));
    fireEvent.change(screen.getByLabelText('PDF Password'), { target: { value: 'pw123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock PDF' }));

    await waitFor(() => {
      expect(decSpy).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().tabs[0]?.encrypted).toBe(false);
    });
  });

  it('caps toasts at 3 and auto-dismisses info (4s) vs error (7s)', () => {
    vi.useFakeTimers();
    const store = useAppStore.getState();
    store.pushToast('info', 'T1');
    store.pushToast('info', 'T2');
    store.pushToast('info', 'T3');
    store.pushToast('info', 'T4');
    store.pushToast('error', 'E5');

    expect(useAppStore.getState().toasts.map((t) => t.message)).toEqual(['T3', 'T4', 'E5']);

    render(createElement(AppShell, null, createElement('div', null, 'body')));

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(useAppStore.getState().toasts.map((t) => t.message)).toEqual(['E5']);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(useAppStore.getState().toasts).toEqual([]);
  });

  it('pins the + open button outside the scrollable tablist and exposes measurement commands', () => {
    render(
      createElement(
        AppShell,
        { onOpenFile: () => {} },
        createElement('div', null, 'body'),
      ),
    );
    const tablist = screen.getByRole('tablist', { name: 'Open documents' });
    const newTabBtn = screen.getByTestId('new-tab-btn');
    expect(tablist.contains(newTabBtn)).toBe(false);

    // Open CommandPalette and activate Measure Distance
    fireEvent.click(screen.getByTestId('palette-trigger-btn'));
    expect(screen.getByText('Measure Distance')).toBeTruthy();
    expect(screen.getByText('Measure Perimeter')).toBeTruthy();
    expect(screen.getByText('Measure Area')).toBeTruthy();

    fireEvent.click(screen.getByText('Measure Area'));
    expect(useAppStore.getState().appMode).toBe('annotate');
    expect(useAppStore.getState().activeTool).toBe('measure_area');
    expect(useAppStore.getState().inspectorOpen).toBe(true);
  });
});
