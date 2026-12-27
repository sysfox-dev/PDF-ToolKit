import {
  PDFArray,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFNumber,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFTextField,
} from 'pdf-lib';
import type { FormFieldItem, FormFieldType } from '@/types/pdf';
import { pdfToNormRect } from '@/engine/pdfSerializer';

function readRectFromWidget(widgetDict: PDFDict): { x: number; y: number; width: number; height: number } | null {
  const rectObj = widgetDict.lookup(PDFName.of('Rect'));
  if (!(rectObj instanceof PDFArray) || rectObj.size() < 4) return null;
  const nums = [0, 1, 2, 3].map((i) => {
    const item = rectObj.lookup(i);
    return item instanceof PDFNumber ? item.asNumber() : 0;
  });
  const x1 = Math.min(nums[0], nums[2]);
  const y1 = Math.min(nums[1], nums[3]);
  const x2 = Math.max(nums[0], nums[2]);
  const y2 = Math.max(nums[1], nums[3]);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function resolvePageIndexForWidget(
  doc: PDFDocument,
  widgetDict: PDFDict,
  widgetRef?: PDFRef,
): number {
  const pages = doc.getPages();
  const pageRef = widgetDict.get(PDFName.of('P'));
  if (pageRef instanceof PDFRef) {
    const idx = pages.findIndex((p) => p.ref.toString() === pageRef.toString());
    if (idx >= 0) return idx;
  }
  if (widgetRef) {
    const targetTag = widgetRef.toString();
    for (let i = 0; i < pages.length; i++) {
      const annots = pages[i].node.lookup(PDFName.of('Annots'));
      if (annots instanceof PDFArray) {
        for (let j = 0; j < annots.size(); j++) {
          const entry = annots.get(j);
          if (entry instanceof PDFRef && entry.toString() === targetTag) {
            return i;
          }
        }
      }
    }
  }
  return 0;
}

/**
 * Detects and parses existing interactive AcroForm fields from PDF bytes via pdf-lib.
 */
export async function parseAcroFormFields(pdfBytes: Uint8Array): Promise<FormFieldItem[]> {
  if (pdfBytes.byteLength === 0) return [];
  const doc = await PDFDocument.load(pdfBytes.slice(), { ignoreEncryption: true });
  const pages = doc.getPages();
  if (pages.length === 0) return [];

  let fields;
  try {
    fields = doc.getForm().getFields();
  } catch {
    return [];
  }

  const parsed: FormFieldItem[] = [];

  for (const field of fields) {
    const name = field.getName();
    const widgets = field.acroField.getWidgets();
    if (widgets.length === 0) continue;

    let type: FormFieldType = 'text';
    let value: string | boolean = '';
    let options: string[] | undefined;
    let multiline = false;
    let readOnly = false;
    let required = false;

    try {
      readOnly = field.isReadOnly();
      required = field.isRequired();
    } catch {
      // ignore unsupported flag reads
    }

    if (field instanceof PDFTextField) {
      type = 'text';
      value = field.getText() ?? '';
      try {
        multiline = field.isMultiline();
      } catch {
        multiline = false;
      }
    } else if (field instanceof PDFCheckBox) {
      type = 'checkbox';
      try {
        value = field.isChecked();
      } catch {
        value = false;
      }
    } else if (field instanceof PDFRadioGroup) {
      type = 'radio';
      options = field.getOptions();
      value = field.getSelected() ?? '';
    } else if (field instanceof PDFDropdown) {
      type = 'dropdown';
      options = field.getOptions();
      const sel = field.getSelected();
      value = sel.length > 0 ? sel[0] : '';
    } else if (field instanceof PDFSignature) {
      type = 'signature';
      value = '';
    } else if (field instanceof PDFButton) {
      type = 'button';
      value = '';
    } else {
      continue;
    }

    if (type === 'radio') {
      widgets.forEach((widget, wIdx) => {
        const wDict = widget.dict;
        const wRef = wDict instanceof PDFDict ? undefined : undefined;
        const rectPt = readRectFromWidget(wDict);
        if (!rectPt) return;
        const pageIndex = resolvePageIndexForWidget(doc, wDict, wRef);
        const { width, height } = pages[pageIndex].getSize();
        const optionLabel = options?.[wIdx] ?? `Option ${wIdx + 1}`;
        parsed.push({
          id: `form-${name}-${wIdx}`,
          name: `${name}#${wIdx + 1}`,
          groupName: name,
          type: 'radio',
          pageIndex,
          rect: pdfToNormRect(rectPt, width, height),
          value: value === optionLabel,
          options: [optionLabel],
          readOnly,
          required,
        });
      });
    } else {
      const widget = widgets[0];
      const rectPt = readRectFromWidget(widget.dict);
      if (!rectPt) continue;
      const pageIndex = resolvePageIndexForWidget(doc, widget.dict);
      const { width, height } = pages[pageIndex].getSize();
      parsed.push({
        id: `form-${name}`,
        name,
        type,
        pageIndex,
        rect: pdfToNormRect(rectPt, width, height),
        value,
        options,
        multiline,
        readOnly,
        required,
        fontSize: 12,
      });
    }
  }

  return parsed;
}

/**
 * Exports form field names and values as a structured JSON string.
 */
export function exportFormDataToJson(
  fields: FormFieldItem[],
  documentName = 'document.pdf',
): string {
  const data: Record<string, string | boolean> = {};
  for (const field of fields) {
    if (field.type === 'radio' && field.groupName) {
      if (field.value === true && field.options?.[0]) {
        data[field.groupName] = field.options[0];
      } else if (!(field.groupName in data)) {
        data[field.groupName] = '';
      }
    } else {
      data[field.name] = field.value;
    }
  }
  return JSON.stringify(
    {
      document: documentName,
      exportedAt: new Date().toISOString(),
      fields: data,
    },
    null,
    2,
  );
}

/**
 * Parses imported form JSON (accepts either `{ fields: { ... } }` envelope or flat key/value object).
 */
export function parseFormDataJson(rawJson: string): Record<string, string | boolean> {
  const parsed = JSON.parse(rawJson);
  const source =
    parsed && typeof parsed === 'object' && parsed.fields && typeof parsed.fields === 'object'
      ? parsed.fields
      : parsed;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Invalid form JSON format');
  }
  const result: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(source)) {
    if (typeof v === 'boolean' || typeof v === 'string') {
      result[k] = v;
    } else if (typeof v === 'number') {
      result[k] = String(v);
    }
  }
  return result;
}

/**
 * Applies imported key/value form data onto existing form field definitions.
 */
export function applyImportedFormData(
  fields: FormFieldItem[],
  data: Record<string, string | boolean>,
): FormFieldItem[] {
  return fields.map((field) => {
    if (field.type === 'radio' && field.groupName && field.groupName in data) {
      const target = String(data[field.groupName]);
      return { ...field, value: field.options?.[0] === target };
    }
    if (field.name in data) {
      const incoming = data[field.name];
      if (field.type === 'checkbox') {
        return { ...field, value: incoming === true || incoming === 'true' };
      }
      return { ...field, value: String(incoming) };
    }
    return field;
  });
}

export function sanitizeFieldName(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9._-]/g, '_') || 'field';
}
