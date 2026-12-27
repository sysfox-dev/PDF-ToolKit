import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { PDFDocument, PDFName } from 'pdf-lib';
import { useAppStore } from '@/store/useAppStore';
import {
  DEFAULT_HIGHLIGHT_OPACITY,
  DEFAULT_SOLID_OPACITY,
} from '@/store/slices/annotationSlice';
import { generateSamplePdf } from '@/lib/samplePdf';
import { serializePdfDocument } from '@/engine/pdfSerializer';
import type { FormFieldItem } from '@/types/pdf';
import { AnnotationLayer, AnnotationToolbar } from '@/components/annotations';
import {
  FormDesignerPanel,
  FormOverlay,
  applyImportedFormData,
  exportFormDataToJson,
  parseAcroFormFields,
  parseFormDataJson,
} from '@/components/editor';

describe('formUtils parsing & JSON import/export', () => {
  it('detects existing AcroForm fields from samplePdf accurately', async () => {
    const sampleBytes = await generateSamplePdf();
    const fields = await parseAcroFormFields(sampleBytes);
    expect(fields.length).toBeGreaterThanOrEqual(4);

    const byName = new Map(fields.map((f) => [f.name, f]));
    expect(byName.get('applicant.name')?.type).toBe('text');
    expect(byName.get('applicant.name')?.value).toBe('Jane Doe');
    expect(byName.get('applicant.name')?.pageIndex).toBe(2);

    expect(byName.get('applicant.department')?.type).toBe('dropdown');
    expect(byName.get('applicant.department')?.value).toBe('Engineering');
    expect(byName.get('applicant.department')?.options).toContain('Legal');

    expect(byName.get('review.notes')?.multiline).toBe(true);
    expect(byName.get('review.approved')?.type).toBe('checkbox');
    expect(byName.get('review.approved')?.value).toBe(true);
  });

  it('sets explicit font sizes and generates checked appearance stream on sample PDF P3', async () => {
    const sampleBytes = await generateSamplePdf();
    const doc = await PDFDocument.load(sampleBytes);
    const form = doc.getForm();

    const nameField = form.getTextField('applicant.name');
    const deptField = form.getDropdown('applicant.department');
    const notesField = form.getTextField('review.notes');
    const approveCheck = form.getCheckBox('review.approved');

    expect(nameField.acroField.getDefaultAppearance()).toContain('12 Tf');
    expect(deptField.acroField.getDefaultAppearance()).toContain('12 Tf');
    expect(notesField.acroField.getDefaultAppearance()).toContain('11 Tf');
    expect(approveCheck.isChecked()).toBe(true);

    const checkWidget = approveCheck.acroField.getWidgets()[0];
    const apDict = checkWidget.dict.lookup(PDFName.of('AP'));
    const asName = checkWidget.dict.get(PDFName.of('AS'));
    expect(apDict).toBeTruthy();
    expect(asName?.toString()).toBe('/Yes');
  });

  it('round-trips form data via JSON export & import', async () => {
    const sampleBytes = await generateSamplePdf();
    const fields = await parseAcroFormFields(sampleBytes);
    const json = exportFormDataToJson(fields, 'sample.pdf');
    const parsed = parseFormDataJson(json);
    expect(parsed['applicant.name']).toBe('Jane Doe');
    expect(parsed['review.approved']).toBe(true);

    const imported = applyImportedFormData(fields, {
      'applicant.name': 'Ada Lovelace',
      'applicant.department': 'Product',
      'review.approved': false,
    });
    const nameField = imported.find((f) => f.name === 'applicant.name');
    const deptField = imported.find((f) => f.name === 'applicant.department');
    const checkField = imported.find((f) => f.name === 'review.approved');
    expect(nameField?.value).toBe('Ada Lovelace');
    expect(deptField?.value).toBe('Product');
    expect(checkField?.value).toBe(false);
  });
});

describe('pdfSerializer AcroForm round-trip (editable + flattened)', () => {
  const customFields: FormFieldItem[] = [
    {
      id: 'f-name',
      name: 'applicant.name',
      type: 'text',
      pageIndex: 2,
      rect: { x: 0.1, y: 0.2, width: 0.4, height: 0.03 },
      value: 'Grace Hopper',
      fontSize: 12,
    },
    {
      id: 'f-check',
      name: 'review.approved',
      type: 'checkbox',
      pageIndex: 2,
      rect: { x: 0.1, y: 0.35, width: 0.03, height: 0.025 },
      value: false,
    },
    {
      id: 'f-drop',
      name: 'applicant.department',
      type: 'dropdown',
      pageIndex: 2,
      rect: { x: 0.5, y: 0.2, width: 0.35, height: 0.03 },
      value: 'Design',
      options: ['Engineering', 'Design', 'Product'],
    },
    {
      id: 'f-radio-1',
      name: 'priority#1',
      groupName: 'ticket.priority',
      type: 'radio',
      pageIndex: 2,
      rect: { x: 0.1, y: 0.5, width: 0.03, height: 0.022 },
      value: false,
      options: ['Low'],
    },
    {
      id: 'f-radio-2',
      name: 'priority#2',
      groupName: 'ticket.priority',
      type: 'radio',
      pageIndex: 2,
      rect: { x: 0.2, y: 0.5, width: 0.03, height: 0.022 },
      value: true,
      options: ['High'],
    },
    {
      id: 'f-new-text',
      name: 'custom.notes',
      type: 'text',
      pageIndex: 0,
      rect: { x: 0.1, y: 0.8, width: 0.4, height: 0.06 },
      value: 'Added via visual designer',
      multiline: true,
      required: true,
    },
  ];

  it('writes real editable AcroForm fields & values when flatten=false', async () => {
    const basePdf = await generateSamplePdf();
    const out = await serializePdfDocument(basePdf, { formFields: customFields }, { flatten: false });

    const reloaded = await PDFDocument.load(out);
    const form = reloaded.getForm();
    expect(form.getTextField('applicant.name').getText()).toBe('Grace Hopper');
    expect(form.getCheckBox('review.approved').isChecked()).toBe(false);
    expect(form.getDropdown('applicant.department').getSelected()).toEqual(['Design']);
    expect(form.getRadioGroup('ticket.priority').getSelected()).toBe('High');
    expect(form.getTextField('custom.notes').getText()).toBe('Added via visual designer');
    expect(form.getTextField('custom.notes').isRequired()).toBe(true);
  });

  it('flattens all form fields when flatten=true', async () => {
    const basePdf = await generateSamplePdf();
    const out = await serializePdfDocument(basePdf, { formFields: customFields }, { flatten: true });
    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getForm().getFields()).toHaveLength(0);
    expect(reloaded.getPageCount()).toBe(3);
  });
});

describe('FormOverlay & FormDesignerPanel UI', () => {
  beforeEach(() => {
    useAppStore.setState({
      formFieldsByDoc: {
        'doc-f': [
          {
            id: 'ui-text',
            name: 'Full Name',
            type: 'text',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.1, width: 0.4, height: 0.04 },
            value: 'Initial',
          },
          {
            id: 'ui-check',
            name: 'Agreed',
            type: 'checkbox',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.2, width: 0.03, height: 0.03 },
            value: false,
          },
        ],
      },
      selectedEditorItemId: 'ui-text',
      appMode: 'forms',
      activeTool: 'select',
      locale: 'en-US',
    });
  });

  it('fills form fields interactively and toggles designer/flatten controls', () => {
    const onDesignerToggle = vi.fn();
    const onSave = vi.fn();

    const { getByLabelText, getByText, getByTestId } = render(
      React.createElement(
        'div',
        null,
        React.createElement(FormOverlay, {
          docId: 'doc-f',
          pageIndex: 0,
          width: 600,
          height: 800,
          designerMode: false,
        }),
        React.createElement(FormDesignerPanel, {
          docId: 'doc-f',
          documentName: 'form.pdf',
          designerMode: false,
          onDesignerModeChange: onDesignerToggle,
          onSaveForm: onSave,
        }),
      ),
    );

    expect(getByTestId('form-overlay-page-0')).toBeTruthy();
    expect(getByTestId('form-designer-panel')).toBeTruthy();

    fireEvent.change(getByLabelText('Full Name'), { target: { value: 'Updated User' } });
    expect(useAppStore.getState().formFieldsByDoc['doc-f'][0].value).toBe('Updated User');

    fireEvent.click(getByLabelText('Agreed'));
    expect(useAppStore.getState().formFieldsByDoc['doc-f'][1].value).toBe(true);

    fireEvent.click(getByText('Design Mode'));
    expect(onDesignerToggle).toHaveBeenCalledWith(true);

    fireEvent.click(getByText('Flatten form on export (non-editable)'));
    fireEvent.click(getByText('Save Flattened PDF'));
    expect(onSave).toHaveBeenCalledWith(true);
  });

  it('renders opaque backgrounds on form controls (normal & read-only) and shows export JSON toast', () => {
    useAppStore.setState({
      toasts: [],
      formFieldsByDoc: {
        'doc-opaque': [
          {
            id: 'f-text',
            name: 'Name',
            type: 'text',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.04 },
            value: 'Alice',
          },
          {
            id: 'f-ro',
            name: 'Locked',
            type: 'text',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.04 },
            value: 'ReadOnly',
            readOnly: true,
          },
          {
            id: 'f-drop',
            name: 'Dept',
            type: 'dropdown',
            pageIndex: 0,
            rect: { x: 0.5, y: 0.1, width: 0.3, height: 0.04 },
            value: 'Eng',
            options: ['Eng', 'Design'],
          },
          {
            id: 'f-chk',
            name: 'Approve',
            type: 'checkbox',
            pageIndex: 0,
            rect: { x: 0.1, y: 0.3, width: 0.03, height: 0.03 },
            value: true,
          },
        ],
      },
    });

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-form-json');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      const { getByLabelText, getByText } = render(
        React.createElement(
          'div',
          null,
          React.createElement(FormOverlay, {
            docId: 'doc-opaque',
            pageIndex: 0,
            width: 600,
            height: 800,
            designerMode: false,
          }),
          React.createElement(FormDesignerPanel, {
            docId: 'doc-opaque',
            documentName: 'review.pdf',
            designerMode: false,
            onDesignerModeChange: vi.fn(),
          }),
        ),
      );

      const textEl = getByLabelText('Name') as HTMLInputElement;
      const roEl = getByLabelText('Locked') as HTMLInputElement;
      const dropEl = getByLabelText('Dept') as HTMLSelectElement;
      const chkWrapper = getByLabelText('Approve').parentElement as HTMLDivElement;

      expect(textEl.style.background).toBe('rgb(240, 247, 255)');
      expect(roEl.style.background).toBe('rgb(243, 244, 246)');
      expect(dropEl.style.background).toBe('rgb(240, 247, 255)');
      expect(chkWrapper.style.background).toBe('rgb(255, 255, 255)');

      fireEvent.focus(textEl);
      expect(textEl.style.background).toBe('rgb(255, 255, 255)');
      fireEvent.blur(textEl);
      expect(textEl.style.background).toBe('rgb(240, 247, 255)');

      fireEvent.click(getByText('Export'));
      const toasts = useAppStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0].kind).toBe('success');
      expect(toasts[0].message).toContain('review-form-data.json');
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      clickSpy.mockRestore();
    }
  });
});

describe('AnnotationToolbar measurement tools & default opacity switching', () => {
  beforeEach(() => {
    useAppStore.setState({
      appMode: 'annotate',
      activeTool: 'select',
      locale: 'en-US',
      annotationsByDoc: {},
      annotationHistoryByDoc: {},
      selectedAnnotationId: null,
      toolStyle: {
        ...useAppStore.getState().toolStyle,
        opacity: DEFAULT_SOLID_OPACITY,
        highlighterMode: false,
        eraserMode: false,
        color: '#111827',
      },
    });
  });

  it('exposes measurement tool buttons and switches activeTool cleanly', () => {
    const { getByLabelText } = render(
      React.createElement(AnnotationToolbar, { docId: 'doc-m' }),
    );

    fireEvent.click(getByLabelText('Measure Distance'));
    expect(useAppStore.getState().activeTool).toBe('measure_distance');
    expect(useAppStore.getState().toolStyle.opacity).toBe(DEFAULT_SOLID_OPACITY);

    fireEvent.click(getByLabelText('Measure Perimeter'));
    expect(useAppStore.getState().activeTool).toBe('measure_perimeter');

    fireEvent.click(getByLabelText('Measure Area'));
    expect(useAppStore.getState().activeTool).toBe('measure_area');
  });

  it('defaults solid tools to opacity 1 and highlight/highlighterMode to 0.45 while remembering per-category tweaks', () => {
    const { getByLabelText, getByTitle } = render(
      React.createElement(AnnotationToolbar, { docId: 'doc-op' }),
    );

    // Switch to Highlight -> 0.45
    fireEvent.click(getByLabelText('Highlight'));
    expect(useAppStore.getState().toolStyle.opacity).toBeCloseTo(DEFAULT_HIGHLIGHT_OPACITY, 5);

    // Switch to Ink -> 1
    fireEvent.click(getByLabelText('Ink'));
    expect(useAppStore.getState().toolStyle.opacity).toBe(DEFAULT_SOLID_OPACITY);

    // Adjust solid opacity slider to 0.8
    const opacityInput = getByLabelText(/Opacity/i) as HTMLInputElement;
    fireEvent.change(opacityInput, { target: { value: '0.8' } });
    expect(useAppStore.getState().toolStyle.opacity).toBeCloseTo(0.8, 5);

    // Toggle highlighter pen ON -> 0.45
    fireEvent.click(getByTitle('Highlighter pen'));
    expect(useAppStore.getState().toolStyle.highlighterMode).toBe(true);
    expect(useAppStore.getState().toolStyle.opacity).toBeCloseTo(DEFAULT_HIGHLIGHT_OPACITY, 5);

    // Adjust highlight opacity to 0.3
    fireEvent.change(opacityInput, { target: { value: '0.3' } });

    // Switch to Rectangle -> restores solid 0.8
    fireEvent.click(getByLabelText('Rectangle'));
    expect(useAppStore.getState().toolStyle.opacity).toBeCloseTo(0.8, 5);

    // Switch back to Highlight -> remembers 0.3
    fireEvent.click(getByLabelText('Highlight'));
    expect(useAppStore.getState().toolStyle.opacity).toBeCloseTo(0.3, 5);
  });

  it('renders committed highlight rects visibly in AnnotationLayer', () => {
    useAppStore.setState({
      activeTool: 'highlight',
      annotationsByDoc: {
        'doc-hl': [
          {
            id: 'hl-vis',
            type: 'highlight',
            pageIndex: 0,
            author: 'QA',
            color: '#FACC15',
            opacity: DEFAULT_HIGHLIGHT_OPACITY,
            rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
    });

    const { container } = render(
      React.createElement(AnnotationLayer, {
        docId: 'doc-hl',
        pageIndex: 0,
        width: 500,
        height: 700,
      }),
    );

    const hlRect = container.querySelector('rect[data-annot-type="highlight"]');
    expect(hlRect).toBeTruthy();
    expect(hlRect?.getAttribute('fill')).toBe('#FACC15');
    expect(Number(hlRect?.getAttribute('fill-opacity'))).toBeCloseTo(DEFAULT_HIGHLIGHT_OPACITY, 5);
  });
});
