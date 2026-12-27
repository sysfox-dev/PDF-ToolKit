import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf } from '@/lib/samplePdf';
import { serializePdfDocument } from '@/engine/pdfSerializer';
import {
  MeasurementOverlay,
  MeasurementPanel,
  SignatureModal,
  computeCalibratedArea,
  computeCalibratedDistance,
  computeCalibratedPerimeter,
  computeDistancePt,
  computePerimeterPt,
  computePolygonAreaPt2,
  formatMeasurement,
  loadSignatureLibrary,
  normalizeMeasurementForStorage,
  processSignatureImageData,
  saveSignatureLibrary,
  snapMeasurementPoint,
  SIGNATURE_LIBRARY_STORAGE_KEY,
} from '@/components/annotations';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('signatureUtils', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists and loads signature library safely from localStorage', () => {
    expect(loadSignatureLibrary()).toEqual([]);
    saveSignatureLibrary([
      { id: 's1', dataUrl: TINY_PNG, kind: 'draw', createdAt: 123 },
      { id: 's2', dataUrl: TINY_PNG, kind: 'type', createdAt: 456 },
    ]);
    const loaded = loadSignatureLibrary();
    expect(loaded).toHaveLength(2);
    expect(loaded[0].id).toBe('s1');

    // Handles corrupt JSON gracefully
    window.localStorage.setItem(SIGNATURE_LIBRARY_STORAGE_KEY, '{bad json');
    expect(loadSignatureLibrary()).toEqual([]);
  });

  it('removes white background pixels and computes tight auto-crop box', () => {
    // 4x4 RGBA image: white background except dark pixels at (1,1) and (2,2)
    const width = 4;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      data[i * 4] = 255;
      data[i * 4 + 1] = 255;
      data[i * 4 + 2] = 255;
      data[i * 4 + 3] = 255;
    }
    const setInk = (x: number, y: number) => {
      const idx = (y * width + x) * 4;
      data[idx] = 20;
      data[idx + 1] = 25;
      data[idx + 2] = 35;
      data[idx + 3] = 255;
    };
    setInk(1, 1);
    setInk(2, 2);

    const result = processSignatureImageData({ width, height, data }, { removeWhiteBg: true, autoCrop: true });
    // Corner (0,0) white pixel should be transparent
    expect(result.pixels[3]).toBe(0);
    // Ink pixel (1,1) stays opaque
    expect(result.pixels[(1 * width + 1) * 4 + 3]).toBe(255);
    // Auto-crop box tightly covers (1,1)..(2,2)
    expect(result.cropBox).toEqual({ x: 1, y: 1, width: 2, height: 2 });
  });
});

describe('measurementUtils calibrated geometry', () => {
  it('computes distance, perimeter, and polygon shoelace area accurately', () => {
    const pageW = 600;
    const pageH = 800;

    // 3-4-5 right triangle scaled by 20: dx=60pt, dy=80pt -> dist=100pt
    const distPt = computeDistancePt({ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }, pageW, pageH);
    expect(distPt).toBeCloseTo(100, 5);

    // Rectangle 100 x 50 pt -> perimeter 300 pt, area 5000 pt^2
    const rectPts = [
      { x: 0, y: 0 },
      { x: 100 / pageW, y: 0 },
      { x: 100 / pageW, y: 50 / pageH },
      { x: 0, y: 50 / pageH },
    ];
    expect(computePerimeterPt(rectPts, pageW, pageH, true)).toBeCloseTo(300, 4);
    expect(computePolygonAreaPt2(rectPts, pageW, pageH)).toBeCloseTo(5000, 4);

    // 72 pt = 1 inch = 25.4 mm = 2.54 cm
    const inch = computeCalibratedDistance({ x: 0, y: 0 }, { x: 72 / pageW, y: 0 }, pageW, pageH, 'in', 1);
    expect(inch).toBeCloseTo(1, 5);
    const mmScaled = computeCalibratedDistance({ x: 0, y: 0 }, { x: 72 / pageW, y: 0 }, pageW, pageH, 'mm', 100);
    expect(mmScaled).toBeCloseTo(2540, 2);

    // Calibrated area for 72x72 pt = 1 in^2 -> at 1:10 scale = 100 in^2
    const sqPts = [
      { x: 0, y: 0 },
      { x: 72 / pageW, y: 0 },
      { x: 72 / pageW, y: 72 / pageH },
      { x: 0, y: 72 / pageH },
    ];
    expect(computeCalibratedArea(sqPts, pageW, pageH, 'in', 10)).toBeCloseTo(100, 3);
    expect(computeCalibratedPerimeter(sqPts, pageW, pageH, 'cm', 1, true)).toBeCloseTo(2.54 * 4, 2);

    // Meter storage normalization
    const storedDist = normalizeMeasurementForStorage(1.5, 'm', false);
    expect(storedDist).toEqual({ unit: 'cm', value: 150 });
    const storedArea = normalizeMeasurementForStorage(2, 'm', true);
    expect(storedArea).toEqual({ unit: 'cm', value: 20000 });
    expect(formatMeasurement(12.345, 'mm', false)).toBe('12.35 mm');
    expect(formatMeasurement(4.5, 'cm', true)).toBe('4.50 cm²');
  });

  it('snaps to existing vertices and orthogonal horizontal/vertical axes', () => {
    const vSnap = snapMeasurementPoint({ x: 0.205, y: 0.304 }, [{ x: 0.2, y: 0.3 }], null, {
      enabled: true,
      threshold: 0.02,
    });
    expect(vSnap.snappedTo).toBe('vertex');
    expect(vSnap.point).toEqual({ x: 0.2, y: 0.3 });

    const hSnap = snapMeasurementPoint({ x: 0.5, y: 0.305 }, [], { x: 0.2, y: 0.3 }, {
      enabled: true,
      threshold: 0.02,
    });
    expect(hSnap.snappedTo).toBe('horizontal');
    expect(hSnap.point.y).toBe(0.3);

    const ortho = snapMeasurementPoint({ x: 0.25, y: 0.7 }, [], { x: 0.2, y: 0.3 }, {
      forceOrtho: true,
    });
    expect(ortho.snappedTo).toBe('vertical');
    expect(ortho.point.x).toBe(0.2);
  });
});

describe('SignatureModal & Measurement UI + pdf-lib round-trip', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAppStore.setState({
      annotationsByDoc: {},
      appMode: 'annotate',
      activeTool: 'measure_distance',
      locale: 'en-US',
    });
  });

  it('switches SignatureModal tabs and places saved library signature', () => {
    saveSignatureLibrary([{ id: 'saved-1', dataUrl: TINY_PNG, kind: 'draw', createdAt: 1 }]);
    const onPlace = vi.fn();
    const onClose = vi.fn();

    const { getByTestId, getByText, getByAltText } = render(
      React.createElement(SignatureModal, {
        open: true,
        onClose,
        docId: 'doc-a2',
        onPlaceSignature: onPlace,
      }),
    );

    expect(getByTestId('signature-modal')).toBeTruthy();
    fireEvent.click(getByText('Type'));
    expect(getByText('Classic Script')).toBeTruthy();
    fireEvent.click(getByText('Upload'));
    expect(getByText(/Remove white background/)).toBeTruthy();

    // Clicking saved signature triggers placement callback
    fireEvent.click(getByAltText('Saved signature'));
    expect(onPlace).toHaveBeenCalledWith(TINY_PNG, 'draw');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders MeasurementOverlay and MeasurementPanel and updates scale/unit', () => {
    const onScale = vi.fn();
    const onUnit = vi.fn();
    const onSnap = vi.fn();

    const { getByTestId, getByLabelText } = render(
      React.createElement(
        'div',
        null,
        React.createElement(MeasurementOverlay, {
          docId: 'doc-a2',
          pageIndex: 0,
          width: 600,
          height: 800,
          scaleRatio: 1,
          unit: 'mm',
          snapEnabled: true,
        }),
        React.createElement(MeasurementPanel, {
          docId: 'doc-a2',
          scaleRatio: 1,
          unit: 'mm',
          snapEnabled: true,
          onScaleRatioChange: onScale,
          onUnitChange: onUnit,
          onSnapChange: onSnap,
        }),
      ),
    );

    expect(getByTestId('measurement-overlay-page-0')).toBeTruthy();
    expect(getByTestId('measurement-panel')).toBeTruthy();

    fireEvent.change(getByLabelText('Scale ratio'), { target: { value: '100' } });
    expect(onScale).toHaveBeenCalledWith(100);
    fireEvent.change(getByLabelText('Unit'), { target: { value: 'cm' } });
    expect(onUnit).toHaveBeenCalledWith('cm');
  });

  it('serializes distance, perimeter, area measurements and signature via pdf-lib', async () => {
    const basePdf = await generateSamplePdf();
    const now = Date.now();
    const out = await serializePdfDocument(basePdf, {
      annotations: [
        {
          id: 'sig-a2',
          type: 'signature',
          pageIndex: 2,
          author: 'QA',
          color: '#111827',
          opacity: 1,
          dataUrl: TINY_PNG,
          signatureKind: 'draw',
          rect: { x: 0.5, y: 0.7, width: 0.25, height: 0.08 },
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'dist-a2',
          type: 'measure_distance',
          pageIndex: 1,
          author: 'QA',
          color: '#2563EB',
          opacity: 1,
          start: { x: 0.1, y: 0.2 },
          end: { x: 0.4, y: 0.2 },
          strokeWidth: 1.5,
          unit: 'mm',
          scaleRatio: 1,
          measuredValue: 63,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'peri-a2',
          type: 'measure_perimeter',
          pageIndex: 1,
          author: 'QA',
          color: '#0D9488',
          opacity: 1,
          points: [
            { x: 0.1, y: 0.4 },
            { x: 0.3, y: 0.4 },
            { x: 0.3, y: 0.6 },
          ],
          strokeWidth: 1.5,
          unit: 'cm',
          scaleRatio: 1,
          measuredValue: 10.12,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'area-a2',
          type: 'measure_area',
          pageIndex: 1,
          author: 'QA',
          color: '#7C3AED',
          fillColor: '#7C3AED',
          opacity: 1,
          points: [
            { x: 0.5, y: 0.4 },
            { x: 0.8, y: 0.4 },
            { x: 0.8, y: 0.6 },
            { x: 0.5, y: 0.6 },
          ],
          strokeWidth: 1.5,
          unit: 'cm',
          scaleRatio: 1,
          measuredValue: 37.24,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });

    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(3);
    expect(out.byteLength).toBeGreaterThan(basePdf.byteLength);
  });
});
