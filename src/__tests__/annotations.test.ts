import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { PDFArray, PDFDocument, PDFName } from 'pdf-lib';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf } from '@/lib/samplePdf';
import type { Annotation } from '@/types/pdf';
import {
  hexToRgb,
  normToPdfPoint,
  normToPdfRect,
  pdfToNormRect,
  safePdfText,
  serializePdfDocument,
} from '@/engine/pdfSerializer';
import {
  AnnotationLayer,
  AnnotationToolbar,
  AnnotationsSidebar,
  buildSmoothSvgPath,
  buildSquigglyPath,
  exportAnnotationsToJson,
  exportAnnotationsToMarkdown,
  getAnnotationBounds,
  isPointNearAnnotation,
  moveAnnotationBy,
  normalizeRect,
} from '@/components/annotations';

// 1x1 transparent PNG data URL for signature round-trip tests
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeSampleAnnotations(): Annotation[] {
  const now = Date.now();
  return [
    {
      id: 'hl-1',
      type: 'highlight',
      pageIndex: 0,
      author: 'Alice',
      color: '#FACC15',
      opacity: 0.45,
      contents: 'Key summary',
      rects: [{ x: 0.1, y: 0.15, width: 0.4, height: 0.03 }],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ul-1',
      type: 'underline',
      pageIndex: 0,
      author: 'Alice',
      color: '#2563EB',
      opacity: 0.95,
      rects: [{ x: 0.1, y: 0.22, width: 0.35, height: 0.02 }],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'so-1',
      type: 'strikeout',
      pageIndex: 0,
      author: 'Alice',
      color: '#EF4444',
      opacity: 0.95,
      rects: [{ x: 0.1, y: 0.26, width: 0.3, height: 0.02 }],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sq-1',
      type: 'squiggly',
      pageIndex: 0,
      author: 'Alice',
      color: '#16A34A',
      opacity: 0.95,
      rects: [{ x: 0.1, y: 0.3, width: 0.3, height: 0.02 }],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ink-1',
      type: 'ink',
      pageIndex: 0,
      author: 'Bob',
      color: '#111827',
      opacity: 0.9,
      strokeWidth: 2,
      paths: [
        [
          { x: 0.2, y: 0.4 },
          { x: 0.25, y: 0.43 },
          { x: 0.32, y: 0.41 },
        ],
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rect-1',
      type: 'rect',
      pageIndex: 1,
      author: 'Bob',
      color: '#EF4444',
      opacity: 0.9,
      strokeWidth: 2,
      fillColor: '#FCA5A5',
      borderStyle: 'dashed',
      rect: { x: 0.1, y: 0.1, width: 0.25, height: 0.12 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ellipse-1',
      type: 'ellipse',
      pageIndex: 1,
      author: 'Bob',
      color: '#2563EB',
      opacity: 0.9,
      strokeWidth: 2,
      rect: { x: 0.45, y: 0.1, width: 0.2, height: 0.12 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'line-1',
      type: 'line',
      pageIndex: 1,
      author: 'Bob',
      color: '#111827',
      opacity: 1,
      strokeWidth: 1.5,
      start: { x: 0.1, y: 0.3 },
      end: { x: 0.4, y: 0.35 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'arrow-1',
      type: 'arrow',
      pageIndex: 1,
      author: 'Bob',
      color: '#DC2626',
      opacity: 1,
      strokeWidth: 2,
      start: { x: 0.5, y: 0.3 },
      end: { x: 0.75, y: 0.38 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'callout-1',
      type: 'callout',
      pageIndex: 1,
      author: 'Carol',
      color: '#DC2626',
      opacity: 1,
      anchor: { x: 0.2, y: 0.5 },
      knee: { x: 0.35, y: 0.55 },
      rect: { x: 0.4, y: 0.5, width: 0.28, height: 0.1 },
      text: 'Check this target geometry',
      fontSize: 11,
      fillColor: '#FFFBEB',
      strokeWidth: 1.5,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'note-1',
      type: 'note',
      pageIndex: 1,
      author: 'Carol',
      color: '#FACC15',
      opacity: 1,
      position: { x: 0.8, y: 0.5 },
      icon: 'comment',
      contents: 'Needs final sign-off',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ft-1',
      type: 'freetext',
      pageIndex: 0,
      author: 'Alice',
      color: '#111827',
      opacity: 1,
      rect: { x: 0.1, y: 0.7, width: 0.35, height: 0.08 },
      text: 'Reviewed by QA Team',
      fontSize: 12,
      fontFamily: 'Helvetica',
      fillColor: '#F8FAFC',
      borderColor: '#CBD5E1',
      bold: true,
      textAlign: 'center',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'stamp-1',
      type: 'stamp',
      pageIndex: 0,
      author: 'Alice',
      color: '#16A34A',
      opacity: 0.9,
      preset: 'APPROVED',
      label: '已批准',
      sublabel: '2026-12-27',
      rotation: -12,
      rect: { x: 0.6, y: 0.72, width: 0.26, height: 0.09 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sig-1',
      type: 'signature',
      pageIndex: 2,
      author: 'Alice',
      color: '#111827',
      opacity: 1,
      dataUrl: TINY_PNG_DATA_URL,
      signatureKind: 'draw',
      rect: { x: 0.55, y: 0.8, width: 0.25, height: 0.08 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'md-1',
      type: 'measure_distance',
      pageIndex: 1,
      author: 'Alice',
      color: '#2563EB',
      opacity: 1,
      start: { x: 0.1, y: 0.8 },
      end: { x: 0.4, y: 0.8 },
      strokeWidth: 1.5,
      unit: 'mm',
      scaleRatio: 1,
      measuredValue: 63.0,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

describe('annotationSlice undo/redo & CRUD', () => {
  beforeEach(() => {
    useAppStore.setState({
      annotationsByDoc: {},
      annotationHistoryByDoc: {},
      selectedAnnotationId: null,
      appMode: 'annotate',
      activeTool: 'select',
      locale: 'en-US',
    });
  });

  it('supports add, update, delete, undo and redo with per-doc isolation', () => {
    const store = useAppStore.getState();
    const [a1, a2] = makeSampleAnnotations();

    store.addAnnotation('doc-1', a1);
    store.addAnnotation('doc-1', a2);
    store.addAnnotation('doc-2', { ...a1, id: 'other-doc-a1' });

    expect(useAppStore.getState().annotationsByDoc['doc-1']).toHaveLength(2);
    expect(useAppStore.getState().annotationsByDoc['doc-2']).toHaveLength(1);
    expect(useAppStore.getState().canUndoAnnotation('doc-1')).toBe(true);
    expect(useAppStore.getState().canRedoAnnotation('doc-1')).toBe(false);

    store.undoAnnotation('doc-1');
    expect(useAppStore.getState().annotationsByDoc['doc-1']).toHaveLength(1);
    expect(useAppStore.getState().annotationsByDoc['doc-2']).toHaveLength(1);
    expect(useAppStore.getState().canRedoAnnotation('doc-1')).toBe(true);

    store.redoAnnotation('doc-1');
    expect(useAppStore.getState().annotationsByDoc['doc-1']).toHaveLength(2);

    // Transient drag update + single commit snapshot
    const snapshotBeforeDrag = useAppStore.getState().annotationsByDoc['doc-1'];
    const pastLen = useAppStore.getState().annotationHistoryByDoc['doc-1'].past.length;
    store.updateAnnotation('doc-1', a1.id, { contents: 'step 1' }, { skipHistory: true });
    store.updateAnnotation('doc-1', a1.id, { contents: 'step 2' }, { skipHistory: true });
    expect(useAppStore.getState().annotationHistoryByDoc['doc-1'].past.length).toBe(pastLen);
    store.commitAnnotationSnapshot('doc-1', snapshotBeforeDrag);
    expect(useAppStore.getState().annotationHistoryByDoc['doc-1'].past.length).toBe(pastLen + 1);

    // Deleting selected annotation clears selection
    store.selectAnnotation(a2.id);
    store.deleteAnnotation('doc-1', a2.id);
    expect(useAppStore.getState().selectedAnnotationId).toBeNull();
    expect(useAppStore.getState().annotationsByDoc['doc-1']).toHaveLength(1);

    // New action clears redo stack
    store.undoAnnotation('doc-1');
    expect(useAppStore.getState().canRedoAnnotation('doc-1')).toBe(true);
    store.addAnnotation('doc-1', { ...a2, id: 'branch-a2' });
    expect(useAppStore.getState().canRedoAnnotation('doc-1')).toBe(false);
  });
});

describe('annotationUtils & coordinate conversion', () => {
  it('builds valid smooth quadratic SVG paths and squiggly waves', () => {
    const smooth = buildSmoothSvgPath(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.2, y: 0.3 },
        { x: 0.4, y: 0.2 },
      ],
      100,
      200,
    );
    expect(smooth).toContain('M 10.00 20.00');
    expect(smooth).toContain('Q ');
    expect(smooth).toContain('L 40.00 40.00');

    const squiggly = buildSquigglyPath(10, 50, 40);
    expect(squiggly.startsWith('M 10.00 50.00')).toBe(true);
    expect(squiggly).toContain('Q ');
  });

  it('normalizes rects, computes bounds, translates, and hit-tests ink', () => {
    expect(normalizeRect({ x: 0.5, y: 0.6 }, { x: 0.2, y: 0.1 })).toEqual({
      x: 0.2,
      y: 0.1,
      width: 0.3,
      height: 0.5,
    });

    const annots = makeSampleAnnotations();
    const ink = annots.find((a) => a.type === 'ink')!;
    const bounds = getAnnotationBounds(ink);
    expect(bounds.width).toBeGreaterThan(0.1);
    expect(isPointNearAnnotation({ x: 0.25, y: 0.43 }, ink, 0.02)).toBe(true);
    expect(isPointNearAnnotation({ x: 0.9, y: 0.9 }, ink, 0.02)).toBe(false);

    const rectAnnot = annots.find((a) => a.type === 'rect')!;
    const moved = moveAnnotationBy(rectAnnot, 0.05, 0.1) as { rect: { x: number; y: number } };
    expect(moved.rect.x).toBeCloseTo(0.15, 5);
    expect(moved.rect.y).toBeCloseTo(0.2, 5);
  });

  it('converts normalized top-left Y-down coords to PDF bottom-left Y-up coords accurately', () => {
    const pt = normToPdfPoint({ x: 0.25, y: 0.2 }, 600, 800);
    expect(pt).toEqual({ x: 150, y: 640 });

    const norm = { x: 0.1, y: 0.25, width: 0.5, height: 0.2 };
    const pdfRect = normToPdfRect(norm, 600, 800);
    expect(pdfRect.x).toBeCloseTo(60, 5);
    expect(pdfRect.y).toBeCloseTo(440, 5); // 800 - (0.25 + 0.2) * 800
    expect(pdfRect.width).toBeCloseTo(300, 5);
    expect(pdfRect.height).toBeCloseTo(160, 5);

    const roundTrip = pdfToNormRect(pdfRect, 600, 800);
    expect(roundTrip.x).toBeCloseTo(norm.x, 5);
    expect(roundTrip.y).toBeCloseTo(norm.y, 5);
    expect(roundTrip.width).toBeCloseTo(norm.width, 5);
    expect(roundTrip.height).toBeCloseTo(norm.height, 5);
  });

  it('maps CJK stamps to WinAnsi-safe labels and parses hex colors', () => {
    expect(safePdfText('已批准')).toBe('APPROVED');
    expect(safePdfText('机密')).toBe('CONFIDENTIAL');
    expect(safePdfText('Hello “World”')).toBe('Hello "World"');

    const c = hexToRgb('#FF0000');
    expect(c.red).toBeCloseTo(1, 5);
    expect(c.green).toBeCloseTo(0, 5);
    expect(c.blue).toBeCloseTo(0, 5);
  });

  it('exports annotations to JSON and Markdown', () => {
    const annots = makeSampleAnnotations().slice(0, 3);
    const json = JSON.parse(exportAnnotationsToJson(annots, 'spec.pdf'));
    expect(json.document).toBe('spec.pdf');
    expect(json.count).toBe(3);
    expect(json.annotations).toHaveLength(3);

    const md = exportAnnotationsToMarkdown(annots, 'spec.pdf');
    expect(md).toContain('# Annotations — spec.pdf');
    expect(md).toContain('## Page 1');
    expect(md).toContain('**Highlight**');
  });
});

describe('pdfSerializer round-trip with pdf-lib', () => {
  it('serializes all annotation types (unflattened) with /Annots dicts and extension hooks', async () => {
    const basePdf = await generateSamplePdf();
    const annotations = makeSampleAnnotations();
    const textEditHook = vi.fn();

    const outBytes = await serializePdfDocument(
      basePdf,
      {
        annotations,
        textEdits: [
          {
            id: 'te-1',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.5, width: 0.3, height: 0.05 },
            text: 'Replaced text',
            fontSize: 12,
            fontFamily: 'Helvetica',
            color: '#000000',
            backgroundColor: '#FFFFFF',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        links: [
          {
            id: 'lk-1',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.85, width: 0.25, height: 0.04 },
            targetType: 'url',
            targetValue: 'https://example.com',
            borderVisible: true,
          },
        ],
      },
      {
        flatten: false,
        hooks: { onTextEdits: textEditHook },
      },
    );

    expect(textEditHook).toHaveBeenCalledTimes(1);
    expect(outBytes.byteLength).toBeGreaterThan(basePdf.byteLength);

    const reloaded = await PDFDocument.load(outBytes);
    expect(reloaded.getPageCount()).toBe(3);

    const p0Annots = reloaded.getPage(0).node.lookup(PDFName.of('Annots'));
    expect(p0Annots).toBeInstanceOf(PDFArray);
    expect((p0Annots as PDFArray).size()).toBeGreaterThanOrEqual(5); // 4 markups + 1 link

    const p1Annots = reloaded.getPage(1).node.lookup(PDFName.of('Annots'));
    expect(p1Annots).toBeInstanceOf(PDFArray);
    expect((p1Annots as PDFArray).size()).toBeGreaterThanOrEqual(1); // sticky note
  });

  it('serializes flattened PDF without throwing on CJK stamps or signatures', async () => {
    const basePdf = await generateSamplePdf();
    const outBytes = await serializePdfDocument(
      basePdf,
      { annotations: makeSampleAnnotations() },
      { flatten: true },
    );

    const reloaded = await PDFDocument.load(outBytes);
    expect(reloaded.getPageCount()).toBe(3);
    // Page 0 and 1 have no unflattened /Annots added
    const p0Annots = reloaded.getPage(0).node.lookup(PDFName.of('Annots'));
    expect(p0Annots instanceof PDFArray ? p0Annots.size() : 0).toBe(0);
    const p1Annots = reloaded.getPage(1).node.lookup(PDFName.of('Annots'));
    expect(p1Annots instanceof PDFArray ? p1Annots.size() : 0).toBe(0);
  });
});

describe('Annotation UI components', () => {
  beforeEach(() => {
    useAppStore.setState({
      annotationsByDoc: { 'doc-ui': makeSampleAnnotations().slice(0, 3) },
      annotationHistoryByDoc: {},
      selectedAnnotationId: null,
      appMode: 'annotate',
      activeTool: 'highlight',
      locale: 'en-US',
    });
  });

  it('renders AnnotationToolbar, AnnotationLayer, and filters in AnnotationsSidebar', () => {
    const { getByTestId, getByLabelText } = render(
      React.createElement(
        'div',
        null,
        React.createElement(AnnotationToolbar, { docId: 'doc-ui' }),
        React.createElement(AnnotationLayer, {
          docId: 'doc-ui',
          pageIndex: 0,
          width: 600,
          height: 800,
        }),
        React.createElement(AnnotationsSidebar, { docId: 'doc-ui', documentName: 'sample.pdf' }),
      ),
    );

    expect(getByTestId('annotation-toolbar')).toBeTruthy();
    expect(getByTestId('annotation-layer-page-0')).toBeTruthy();
    const sidebar = getByTestId('annotations-sidebar');
    expect(sidebar.textContent).toContain('Key summary');

    // Filter by type
    fireEvent.change(getByLabelText('Filter by type'), { target: { value: 'underline' } });
    expect(sidebar.textContent).not.toContain('Key summary');
    expect(sidebar.textContent).toContain('Underline');
  });
});
