import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import { useAppStore } from '@/store/useAppStore';
import { generateSamplePdf } from '@/lib/samplePdf';
import { serializePdfDocument } from '@/engine/pdfSerializer';
import type { FormFieldItem } from '@/types/pdf';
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
});
