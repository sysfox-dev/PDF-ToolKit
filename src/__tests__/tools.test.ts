import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createElement } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  formatBatesNumber,
  normalizeDragRect,
  parsePageRange,
  resolveHeaderFooterPreview,
  resolveHeaderFooterTokens,
} from '@/components/tools/toolsUtils';
import {
  CompressModal,
  ConvertExportModal,
  HeaderFooterModal,
  MetadataModal,
  RedactionModal,
  RedactionOverlay,
  SecurityModal,
  WatermarkModal,
} from '@/components/tools';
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

  it('renders ConvertExportModal with all 4 tabs', () => {
    render(createElement(ConvertExportModal, { open: true }));
    expect(screen.getByText('Convert & Export Hub')).toBeTruthy();
    expect(screen.getByText('Export Images')).toBeTruthy();

    fireEvent.click(screen.getByText('Images → PDF'));
    expect(screen.getByText('Add Images')).toBeTruthy();

    fireEvent.click(screen.getByText('Text / MD'));
    expect(screen.getByText('Extract')).toBeTruthy();

    fireEvent.click(screen.getByText('Print'));
    expect(screen.getByText('Print Document')).toBeTruthy();
  });
});
