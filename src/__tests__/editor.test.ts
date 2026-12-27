import React from 'react';
import { describe, expect, it, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf } from '@/lib/samplePdf';
import { serializePdfDocument } from '@/engine/pdfSerializer';
import {
  EditOverlay,
  EditToolbar,
  normalizeLinkTarget,
  resizeEditorRect,
  validateLinkTarget,
} from '@/components/editor';

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('editorUtils', () => {
  it('resizes rectangles with optional aspect ratio lock', () => {
    const base = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
    const free = resizeEditorRect(base, 'se', 0.1, 0.05, { lockAspect: false });
    expect(free.width).toBeCloseTo(0.3, 4);
    expect(free.height).toBeCloseTo(0.25, 4);

    const locked = resizeEditorRect(base, 'se', 0.1, 0.02, { lockAspect: true, pageAspect: 1 });
    expect(locked.width).toBeCloseTo(0.3, 4);
    expect(locked.height).toBeCloseTo(0.3, 4);
  });

  it('normalizes and validates URL, email, and page link targets', () => {
    expect(normalizeLinkTarget('url', 'example.com')).toBe('https://example.com');
    expect(normalizeLinkTarget('email', 'mailto:hi@example.com')).toBe('hi@example.com');
    expect(normalizeLinkTarget('page', '3')).toBe('3');

    expect(validateLinkTarget('url', 'example.com').valid).toBe(true);
    expect(validateLinkTarget('email', 'user@domain.com').valid).toBe(true);
    expect(validateLinkTarget('email', 'not-an-email').valid).toBe(false);
    expect(validateLinkTarget('page', '2', 3).valid).toBe(true);
    expect(validateLinkTarget('page', '5', 3).valid).toBe(false);
  });
});

describe('editorSlice & pdfSerializer A3 round-trip', () => {
  beforeEach(() => {
    useAppStore.setState({
      textEditsByDoc: {},
      imagesByDoc: {},
      linksByDoc: {},
      selectedEditorItemId: null,
      appMode: 'edit',
      activeTool: 'select',
      locale: 'en-US',
    });
  });

  it('manages text edits, images, and links CRUD in store', () => {
    const store = useAppStore.getState();
    const now = Date.now();
    store.addTextEdit('d1', {
      id: 't1',
      pageIndex: 0,
      rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.06 },
      text: 'Hello',
      fontSize: 12,
      fontFamily: 'Helvetica',
      color: '#111827',
      backgroundColor: '#FFFFFF',
      createdAt: now,
      updatedAt: now,
    });
    store.addImageInsert('d1', {
      id: 'img1',
      pageIndex: 0,
      rect: { x: 0.2, y: 0.3, width: 0.25, height: 0.15 },
      dataUrl: TINY_PNG,
      mimeType: 'image/png',
      opacity: 0.85,
      rotation: 0,
      aspectRatioLocked: true,
      createdAt: now,
    });
    store.addLink('d1', {
      id: 'lk1',
      pageIndex: 0,
      rect: { x: 0.1, y: 0.6, width: 0.3, height: 0.05 },
      targetType: 'url',
      targetValue: 'https://example.com',
      borderVisible: true,
    });

    expect(useAppStore.getState().textEditsByDoc.d1).toHaveLength(1);
    expect(useAppStore.getState().imagesByDoc.d1).toHaveLength(1);
    expect(useAppStore.getState().linksByDoc.d1).toHaveLength(1);

    store.updateTextEdit('d1', 't1', { bold: true, italic: true });
    expect(useAppStore.getState().textEditsByDoc.d1[0].bold).toBe(true);
    store.removeLink('d1', 'lk1');
    expect(useAppStore.getState().linksByDoc.d1).toHaveLength(0);
  });

  it('serializes text edits (font variants), rotated image, and real /Link annotations', async () => {
    const basePdf = await generateSamplePdf();
    const now = Date.now();
    const out = await serializePdfDocument(basePdf, {
      textEdits: [
        {
          id: 'te-1',
          pageIndex: 0,
          rect: { x: 0.1, y: 0.2, width: 0.4, height: 0.08 },
          text: 'Updated Serif Bold Italic Heading',
          fontSize: 13,
          fontFamily: 'Times-Roman',
          color: '#111827',
          backgroundColor: '#FFFDF5',
          bold: true,
          italic: true,
          textAlign: 'center',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'te-2',
          pageIndex: 0,
          rect: { x: 0.1, y: 0.32, width: 0.35, height: 0.05 },
          text: 'Courier Mono Patch',
          fontSize: 10,
          fontFamily: 'Courier',
          color: '#2563EB',
          backgroundColor: '#FFFFFF',
          createdAt: now,
          updatedAt: now,
        },
      ],
      images: [
        {
          id: 'im-1',
          pageIndex: 0,
          rect: { x: 0.6, y: 0.2, width: 0.2, height: 0.12 },
          dataUrl: TINY_PNG,
          mimeType: 'image/png',
          opacity: 0.75,
          rotation: 15,
          aspectRatioLocked: true,
          createdAt: now,
        },
      ],
      links: [
        {
          id: 'lk-url',
          pageIndex: 0,
          rect: { x: 0.1, y: 0.8, width: 0.25, height: 0.04 },
          targetType: 'url',
          targetValue: 'https://pdf-toolkit.local',
          borderVisible: true,
        },
        {
          id: 'lk-page',
          pageIndex: 0,
          rect: { x: 0.4, y: 0.8, width: 0.2, height: 0.04 },
          targetType: 'page',
          targetValue: '3',
          borderVisible: false,
        },
        {
          id: 'lk-mail',
          pageIndex: 0,
          rect: { x: 0.65, y: 0.8, width: 0.25, height: 0.04 },
          targetType: 'email',
          targetValue: 'qa@example.com',
          borderVisible: false,
        },
      ],
    });

    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(3);

    const annots = reloaded.getPage(0).node.lookup(PDFName.of('Annots'));
    expect(annots).toBeInstanceOf(PDFArray);
    const arr = annots as PDFArray;
    expect(arr.size()).toBe(3);

    const subtypes = [];
    const uris = [];
    let hasInternalDest = false;
    for (let i = 0; i < arr.size(); i++) {
      const dict = arr.lookup(i) as PDFDict;
      subtypes.push(dict.get(PDFName.of('Subtype'))?.toString());
      const action = dict.lookup(PDFName.of('A'));
      if (action instanceof PDFDict) {
        const uri = action.get(PDFName.of('URI'));
        if (uri instanceof PDFString) uris.push(uri.decodeText());
      }
      if (dict.get(PDFName.of('Dest'))) hasInternalDest = true;
    }

    expect(subtypes).toEqual(['/Link', '/Link', '/Link']);
    expect(uris).toContain('https://pdf-toolkit.local');
    expect(uris).toContain('mailto:qa@example.com');
    expect(hasInternalDest).toBe(true);
  });
});

describe('EditToolbar & EditOverlay UI', () => {
  beforeEach(() => {
    const now = Date.now();
    useAppStore.setState({
      textEditsByDoc: {
        'doc-e': [
          {
            id: 'te-ui',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.06 },
            text: 'Editable Block',
            fontSize: 14,
            fontFamily: 'Helvetica',
            color: '#111827',
            backgroundColor: '#FFFFFF',
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
      imagesByDoc: {},
      linksByDoc: {},
      selectedEditorItemId: 'te-ui',
      appMode: 'edit',
      activeTool: 'select',
      locale: 'en-US',
    });
  });

  it('renders EditToolbar contextual text controls and EditOverlay block', () => {
    const { getByTestId, getByLabelText } = render(
      React.createElement(
        'div',
        null,
        React.createElement(EditToolbar, { docId: 'doc-e', pageCount: 3 }),
        React.createElement(EditOverlay, { docId: 'doc-e', pageIndex: 0, width: 600, height: 800, pageCount: 3 }),
      ),
    );

    expect(getByTestId('edit-toolbar')).toBeTruthy();
    expect(getByTestId('edit-overlay-page-0').textContent).toContain('Editable Block');

    fireEvent.change(getByLabelText('Font family'), { target: { value: 'Courier' } });
    expect(useAppStore.getState().textEditsByDoc['doc-e'][0].fontFamily).toBe('Courier');
  });
});
