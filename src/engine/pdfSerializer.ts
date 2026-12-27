import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type {
  Annotation,
  FormFieldItem,
  ImageInsertItem,
  LinkItem,
  PdfPoint,
  PdfRect,
  RedactionMark,
  TextEditItem,
} from '@/types/pdf';

export interface SerializeDocumentPayload {
  annotations?: Annotation[];
  textEdits?: TextEditItem[];
  images?: ImageInsertItem[];
  links?: LinkItem[];
  formFields?: FormFieldItem[];
  redactions?: RedactionMark[];
}

export interface SerializePdfOptions {
  /** When true, burn visual appearances directly and omit interactive annotation dictionaries / flatten forms. */
  flatten?: boolean;
  /** Optional custom TTF/OTF font bytes for embedding Unicode/CJK glyphs via fontkit if available. */
  fontBytes?: Uint8Array;
  /** Optional callback to override drawing for specific extension items. */
  hooks?: {
    onTextEdits?: (doc: PDFDocument, items: TextEditItem[], font: PDFFont) => Promise<void> | void;
    onImages?: (doc: PDFDocument, items: ImageInsertItem[]) => Promise<void> | void;
    onLinks?: (doc: PDFDocument, items: LinkItem[]) => Promise<void> | void;
    onFormFields?: (doc: PDFDocument, items: FormFieldItem[], flatten: boolean) => Promise<void> | void;
  };
}

export interface PdfPointPt {
  x: number;
  y: number;
}

export interface PdfRectPt {
  x: number;
  y: number;
  width: number;
  height: number;
}

const STAMP_FALLBACK_LABELS: Record<string, string> = {
  已批准: 'APPROVED',
  已驳回: 'REJECTED',
  草稿: 'DRAFT',
  机密: 'CONFIDENTIAL',
  终稿: 'FINAL',
  已审阅: 'REVIEWED',
  作废: 'VOID',
  自定义: 'CUSTOM',
  自定义印章: 'CUSTOM',
};

/**
 * Converts a CSS hex color (#RGB, #RRGGBB, or rgba/transparent) into pdf-lib RGB.
 */
export function hexToRgb(color: string | undefined, fallback: RGB = rgb(0.15, 0.39, 0.92)): RGB {
  if (!color || color === 'transparent' || color === 'none') return fallback;
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16) / 255;
      const g = parseInt(hex[1] + hex[1], 16) / 255;
      const b = parseInt(hex[2] + hex[2], 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return rgb(r, g, b);
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16) / 255;
      const g = parseInt(hex.slice(2, 4), 16) / 255;
      const b = parseInt(hex.slice(4, 6), 16) / 255;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return rgb(r, g, b);
    }
  }
  const rgbMatch = trimmed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgbMatch) {
    return rgb(
      Math.min(255, Number(rgbMatch[1])) / 255,
      Math.min(255, Number(rgbMatch[2])) / 255,
      Math.min(255, Number(rgbMatch[3])) / 255,
    );
  }
  return fallback;
}

/**
 * Converts a normalized screen point (top-left origin, Y-down, 0..1)
 * to PDF user-space coordinates (bottom-left origin, Y-up, points).
 */
export function normToPdfPoint(point: PdfPoint, pageWidth: number, pageHeight: number): PdfPointPt {
  return {
    x: point.x * pageWidth,
    y: (1 - point.y) * pageHeight,
  };
}

/**
 * Converts a normalized screen rect (top-left origin, Y-down, 0..1)
 * to PDF user-space rectangle (bottom-left origin, Y-up, points).
 */
export function normToPdfRect(rect: PdfRect, pageWidth: number, pageHeight: number): PdfRectPt {
  const width = rect.width * pageWidth;
  const height = rect.height * pageHeight;
  const x = rect.x * pageWidth;
  const y = pageHeight - (rect.y + rect.height) * pageHeight;
  return { x, y, width, height };
}

/**
 * Converts a PDF user-space rect (bottom-left origin, Y-up, points)
 * to normalized screen coordinates (top-left origin, Y-down, 0..1).
 */
export function pdfToNormRect(rect: PdfRectPt, pageWidth: number, pageHeight: number): PdfRect {
  return {
    x: pageWidth > 0 ? rect.x / pageWidth : 0,
    y: pageHeight > 0 ? (pageHeight - rect.y - rect.height) / pageHeight : 0,
    width: pageWidth > 0 ? rect.width / pageWidth : 0,
    height: pageHeight > 0 ? rect.height / pageHeight : 0,
  };
}

/**
 * Converts arbitrary text into WinAnsi-safe text for pdf-lib StandardFonts so serialization
 * never throws on CJK / emoji characters when no custom Unicode font is embedded.
 */
export function safePdfText(input: string): string {
  const mapped = STAMP_FALLBACK_LABELS[input.trim()];
  if (mapped) return mapped;
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
    .trim();
}

function decodeDataUrl(dataUrl: string): { mimeType: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mimeType, bytes };
}

async function embedDataUrlImage(doc: PDFDocument, dataUrl: string): Promise<PDFImage | null> {
  const decoded = decodeDataUrl(dataUrl);
  if (!decoded) return null;
  try {
    if (decoded.mimeType.includes('png')) {
      return await doc.embedPng(decoded.bytes);
    }
    if (decoded.mimeType.includes('jpeg') || decoded.mimeType.includes('jpg')) {
      return await doc.embedJpg(decoded.bytes);
    }
  } catch {
    return null;
  }
  return null;
}

function appendPdfAnnotationDict(
  doc: PDFDocument,
  page: PDFPage,
  dict: Record<string, unknown>,
): void {
  const annotObj = doc.context.obj(dict as Parameters<typeof doc.context.obj>[0]);
  const annotRef = doc.context.register(annotObj);
  const existing = page.node.lookup(PDFName.of('Annots'));
  if (existing instanceof PDFArray) {
    existing.push(annotRef);
  } else {
    page.node.set(PDFName.of('Annots'), doc.context.obj([annotRef]));
  }
}

function clampOpacity(val: number | undefined, fallback = 1): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0.02, Math.min(1, val));
}

function drawArrowHead(
  page: PDFPage,
  start: PdfPointPt,
  end: PdfPointPt,
  size: number,
  color: RGB,
  thickness: number,
  opacity: number,
): void {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const spread = Math.PI / 6;
  const p1 = {
    x: end.x - size * Math.cos(angle - spread),
    y: end.y - size * Math.sin(angle - spread),
  };
  const p2 = {
    x: end.x - size * Math.cos(angle + spread),
    y: end.y - size * Math.sin(angle + spread),
  };
  page.drawLine({ start: end, end: p1, thickness, color, opacity });
  page.drawLine({ start: end, end: p2, thickness, color, opacity });
}

function drawSquigglyLine(
  page: PDFPage,
  x: number,
  y: number,
  width: number,
  color: RGB,
  opacity: number,
  thickness = 1.2,
): void {
  const step = 4;
  const amp = 1.6;
  let cx = x;
  let up = true;
  while (cx < x + width) {
    const nx = Math.min(cx + step, x + width);
    page.drawLine({
      start: { x: cx, y: up ? y - amp : y + amp },
      end: { x: nx, y: up ? y + amp : y - amp },
      thickness,
      color,
      opacity,
    });
    cx = nx;
    up = !up;
  }
}

function wrapTextLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const rawLines = text.split(/\r?\n/);
  const result: string[] = [];
  for (const raw of rawLines) {
    if (!raw) {
      result.push('');
      continue;
    }
    const words = raw.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(candidate, fontSize);
      } catch {
        width = candidate.length * fontSize * 0.55;
      }
      if (width > maxWidth && current) {
        result.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

async function serializeAnnotationOnPage(
  doc: PDFDocument,
  page: PDFPage,
  annot: Annotation,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  flatten: boolean,
): Promise<void> {
  const { width: pageWidth, height: pageHeight } = page.getSize();
  const color = hexToRgb(annot.color);
  const opacity = clampOpacity(annot.opacity, 1);

  switch (annot.type) {
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'squiggly': {
      for (const r of annot.rects) {
        const pr = normToPdfRect(r, pageWidth, pageHeight);
        if (annot.type === 'highlight') {
          page.drawRectangle({
            x: pr.x,
            y: pr.y,
            width: pr.width,
            height: pr.height,
            color,
            opacity: Math.min(opacity, 0.5),
          });
        } else if (annot.type === 'underline') {
          page.drawLine({
            start: { x: pr.x, y: pr.y + 1 },
            end: { x: pr.x + pr.width, y: pr.y + 1 },
            thickness: 1.5,
            color,
            opacity,
          });
        } else if (annot.type === 'strikeout') {
          page.drawLine({
            start: { x: pr.x, y: pr.y + pr.height * 0.5 },
            end: { x: pr.x + pr.width, y: pr.y + pr.height * 0.5 },
            thickness: 1.5,
            color,
            opacity,
          });
        } else {
          drawSquigglyLine(page, pr.x, pr.y + 1.5, pr.width, color, opacity);
        }
      }
      if (!flatten && annot.rects.length > 0) {
        const first = normToPdfRect(annot.rects[0], pageWidth, pageHeight);
        const subtypeMap = {
          highlight: 'Highlight',
          underline: 'Underline',
          strikeout: 'StrikeOut',
          squiggly: 'Squiggly',
        } as const;
        appendPdfAnnotationDict(doc, page, {
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of(subtypeMap[annot.type]),
          Rect: [
            PDFNumber.of(first.x),
            PDFNumber.of(first.y),
            PDFNumber.of(first.x + first.width),
            PDFNumber.of(first.y + first.height),
          ],
          Contents: PDFString.of(safePdfText(annot.contents ?? '')),
          T: PDFString.of(safePdfText(annot.author || 'PDF-Toolkit')),
          F: PDFNumber.of(4),
          C: [PDFNumber.of(color.red), PDFNumber.of(color.green), PDFNumber.of(color.blue)],
        });
      }
      break;
    }

    case 'ink': {
      const thickness = Math.max(0.5, annot.strokeWidth);
      for (const path of annot.paths) {
        if (path.length === 1) {
          const p = normToPdfPoint(path[0], pageWidth, pageHeight);
          page.drawCircle({ x: p.x, y: p.y, size: thickness / 2, color, opacity });
          continue;
        }
        for (let i = 1; i < path.length; i++) {
          const a = normToPdfPoint(path[i - 1], pageWidth, pageHeight);
          const b = normToPdfPoint(path[i], pageWidth, pageHeight);
          page.drawLine({ start: a, end: b, thickness, color, opacity });
        }
      }
      if (!flatten && annot.contents) {
        const p0 = annot.paths[0]?.[0] ?? { x: 0.1, y: 0.1 };
        const pt = normToPdfPoint(p0, pageWidth, pageHeight);
        appendPdfAnnotationDict(doc, page, {
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of('Ink'),
          Rect: [
            PDFNumber.of(pt.x),
            PDFNumber.of(pt.y),
            PDFNumber.of(pt.x + 20),
            PDFNumber.of(pt.y + 20),
          ],
          Contents: PDFString.of(safePdfText(annot.contents)),
          F: PDFNumber.of(4),
        });
      }
      break;
    }

    case 'rect': {
      const pr = normToPdfRect(annot.rect, pageWidth, pageHeight);
      const hasFill = annot.fillColor && annot.fillColor !== 'transparent';
      page.drawRectangle({
        x: pr.x,
        y: pr.y,
        width: pr.width,
        height: pr.height,
        borderColor: color,
        borderWidth: Math.max(0.5, annot.strokeWidth),
        borderDashArray: annot.borderStyle === 'dashed' ? [6, 4] : undefined,
        borderOpacity: opacity,
        color: hasFill ? hexToRgb(annot.fillColor) : undefined,
        opacity: hasFill ? Math.min(opacity, 0.5) : undefined,
      });
      break;
    }

    case 'ellipse': {
      const pr = normToPdfRect(annot.rect, pageWidth, pageHeight);
      const hasFill = annot.fillColor && annot.fillColor !== 'transparent';
      page.drawEllipse({
        x: pr.x + pr.width / 2,
        y: pr.y + pr.height / 2,
        xScale: Math.max(0.5, pr.width / 2),
        yScale: Math.max(0.5, pr.height / 2),
        borderColor: color,
        borderWidth: Math.max(0.5, annot.strokeWidth),
        borderDashArray: annot.borderStyle === 'dashed' ? [6, 4] : undefined,
        borderOpacity: opacity,
        color: hasFill ? hexToRgb(annot.fillColor) : undefined,
        opacity: hasFill ? Math.min(opacity, 0.5) : undefined,
      });
      break;
    }

    case 'line':
    case 'arrow': {
      const start = normToPdfPoint(annot.start, pageWidth, pageHeight);
      const end = normToPdfPoint(annot.end, pageWidth, pageHeight);
      const thickness = Math.max(0.5, annot.strokeWidth);
      page.drawLine({
        start,
        end,
        thickness,
        color,
        opacity,
        dashArray: annot.borderStyle === 'dashed' ? [6, 4] : undefined,
      });
      if (annot.type === 'arrow') {
        drawArrowHead(page, start, end, Math.max(8, thickness * 4), color, thickness, opacity);
      }
      break;
    }

    case 'callout': {
      const anchor = normToPdfPoint(annot.anchor, pageWidth, pageHeight);
      const knee = normToPdfPoint(annot.knee, pageWidth, pageHeight);
      const pr = normToPdfRect(annot.rect, pageWidth, pageHeight);
      const thickness = Math.max(0.8, annot.strokeWidth);
      const boxEdge = {
        x: knee.x < pr.x + pr.width / 2 ? pr.x : pr.x + pr.width,
        y: pr.y + pr.height / 2,
      };
      page.drawLine({ start: anchor, end: knee, thickness, color, opacity });
      page.drawLine({ start: knee, end: boxEdge, thickness, color, opacity });
      drawArrowHead(page, knee, anchor, Math.max(7, thickness * 3.5), color, thickness, opacity);
      page.drawRectangle({
        x: pr.x,
        y: pr.y,
        width: pr.width,
        height: pr.height,
        color: hexToRgb(annot.fillColor, rgb(1, 0.99, 0.9)),
        borderColor: color,
        borderWidth: thickness,
        opacity: 0.95,
      });
      const text = safePdfText(annot.text);
      if (text) {
        const size = Math.max(6, annot.fontSize || 11);
        const lines = wrapTextLines(text, fontRegular, size, Math.max(12, pr.width - 10));
        lines.forEach((line, idx) => {
          const ly = pr.y + pr.height - 6 - (idx + 1) * (size * 1.25);
          if (ly >= pr.y + 2) {
            page.drawText(line, { x: pr.x + 5, y: ly, size, font: fontRegular, color: rgb(0.1, 0.12, 0.18) });
          }
        });
      }
      break;
    }

    case 'note': {
      const pt = normToPdfPoint(annot.position, pageWidth, pageHeight);
      const size = 18;
      page.drawRectangle({
        x: pt.x - size / 2,
        y: pt.y - size / 2,
        width: size,
        height: size,
        color,
        borderColor: rgb(0.2, 0.2, 0.2),
        borderWidth: 0.8,
        opacity: 0.95,
      });
      page.drawLine({
        start: { x: pt.x - 5, y: pt.y + 2 },
        end: { x: pt.x + 5, y: pt.y + 2 },
        thickness: 1,
        color: rgb(0.2, 0.2, 0.2),
      });
      page.drawLine({
        start: { x: pt.x - 5, y: pt.y - 2 },
        end: { x: pt.x + 3, y: pt.y - 2 },
        thickness: 1,
        color: rgb(0.2, 0.2, 0.2),
      });
      if (!flatten) {
        appendPdfAnnotationDict(doc, page, {
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of('Text'),
          Rect: [
            PDFNumber.of(pt.x - size / 2),
            PDFNumber.of(pt.y - size / 2),
            PDFNumber.of(pt.x + size / 2),
            PDFNumber.of(pt.y + size / 2),
          ],
          Contents: PDFString.of(safePdfText(annot.contents ?? '')),
          T: PDFString.of(safePdfText(annot.author || 'PDF-Toolkit')),
          Name: PDFName.of('Comment'),
          Open: false,
          C: [PDFNumber.of(color.red), PDFNumber.of(color.green), PDFNumber.of(color.blue)],
        });
      }
      break;
    }

    case 'freetext': {
      const pr = normToPdfRect(annot.rect, pageWidth, pageHeight);
      if (annot.fillColor && annot.fillColor !== 'transparent') {
        page.drawRectangle({
          x: pr.x,
          y: pr.y,
          width: pr.width,
          height: pr.height,
          color: hexToRgb(annot.fillColor),
          borderColor: annot.borderColor ? hexToRgb(annot.borderColor) : undefined,
          borderWidth: annot.borderColor ? 1 : 0,
          opacity,
        });
      } else if (annot.borderColor && annot.borderColor !== 'transparent') {
        page.drawRectangle({
          x: pr.x,
          y: pr.y,
          width: pr.width,
          height: pr.height,
          borderColor: hexToRgb(annot.borderColor),
          borderWidth: 1,
          borderOpacity: opacity,
        });
      }
      const font = annot.bold ? fontBold : fontRegular;
      const size = Math.max(6, annot.fontSize || 14);
      const safe = safePdfText(annot.text);
      if (safe) {
        const lines = wrapTextLines(safe, font, size, Math.max(12, pr.width - 8));
        lines.forEach((line, idx) => {
          const ly = pr.y + pr.height - 4 - (idx + 1) * (size * 1.2);
          if (ly >= pr.y - size) {
            let lx = pr.x + 4;
            if (annot.textAlign === 'center') {
              lx = pr.x + Math.max(2, (pr.width - font.widthOfTextAtSize(line, size)) / 2);
            } else if (annot.textAlign === 'right') {
              lx = pr.x + Math.max(2, pr.width - font.widthOfTextAtSize(line, size) - 4);
            }
            page.drawText(line, { x: lx, y: ly, size, font, color, opacity });
          }
        });
      }
      break;
    }

    case 'stamp': {
      const pr = normToPdfRect(annot.rect, pageWidth, pageHeight);
      const angle = annot.rotation ? degrees(-annot.rotation) : undefined;
      page.drawRectangle({
        x: pr.x,
        y: pr.y,
        width: pr.width,
        height: pr.height,
        borderColor: color,
        borderWidth: 2.2,
        borderOpacity: opacity,
        color,
        opacity: Math.min(0.12, opacity * 0.25),
        rotate: angle,
      });
      const label = safePdfText(annot.label) || annot.preset;
      const fontSize = Math.max(9, Math.min(pr.height * 0.44, (pr.width / Math.max(4, label.length)) * 1.45));
      const textWidth = fontBold.widthOfTextAtSize(label, fontSize);
      const tx = pr.x + Math.max(4, (pr.width - textWidth) / 2);
      const ty = pr.y + pr.height / 2 - fontSize * 0.35 + (annot.sublabel ? fontSize * 0.25 : 0);
      page.drawText(label, { x: tx, y: ty, size: fontSize, font: fontBold, color, opacity });
      if (annot.sublabel) {
        const sub = safePdfText(annot.sublabel);
        if (sub) {
          const subSize = Math.max(6, fontSize * 0.48);
          const subWidth = fontRegular.widthOfTextAtSize(sub, subSize);
          page.drawText(sub, {
            x: pr.x + Math.max(4, (pr.width - subWidth) / 2),
            y: pr.y + Math.max(3, pr.height * 0.16),
            size: subSize,
            font: fontRegular,
            color,
            opacity,
          });
        }
      }
      break;
    }

    case 'signature': {
      const pr = normToPdfRect(annot.rect, pageWidth, pageHeight);
      const img = await embedDataUrlImage(doc, annot.dataUrl);
      if (img) {
        page.drawImage(img, {
          x: pr.x,
          y: pr.y,
          width: pr.width,
          height: pr.height,
          opacity,
        });
      } else {
        page.drawRectangle({
          x: pr.x,
          y: pr.y,
          width: pr.width,
          height: pr.height,
          borderColor: color,
          borderWidth: 1,
          borderDashArray: [4, 2],
        });
      }
      break;
    }

    case 'measure_distance': {
      const start = normToPdfPoint(annot.start, pageWidth, pageHeight);
      const end = normToPdfPoint(annot.end, pageWidth, pageHeight);
      const thickness = Math.max(0.8, annot.strokeWidth);
      page.drawLine({ start, end, thickness, color, opacity });
      const label = `${annot.measuredValue.toFixed(2)} ${annot.unit}`;
      page.drawText(label, {
        x: (start.x + end.x) / 2 + 4,
        y: (start.y + end.y) / 2 + 4,
        size: 9,
        font: fontBold,
        color,
        opacity,
      });
      break;
    }

    case 'measure_perimeter': {
      const thickness = Math.max(0.8, annot.strokeWidth);
      for (let i = 1; i < annot.points.length; i++) {
        const a = normToPdfPoint(annot.points[i - 1], pageWidth, pageHeight);
        const b = normToPdfPoint(annot.points[i], pageWidth, pageHeight);
        page.drawLine({ start: a, end: b, thickness, color, opacity });
      }
      if (annot.points.length > 0) {
        const last = normToPdfPoint(annot.points[annot.points.length - 1], pageWidth, pageHeight);
        page.drawText(`${annot.measuredValue.toFixed(2)} ${annot.unit}`, {
          x: last.x + 5,
          y: last.y + 5,
          size: 9,
          font: fontBold,
          color,
          opacity,
        });
      }
      break;
    }

    case 'measure_area': {
      const thickness = Math.max(0.8, annot.strokeWidth);
      const pts = annot.points.map((p) => normToPdfPoint(p, pageWidth, pageHeight));
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (pts.length >= 2) {
          page.drawLine({ start: a, end: b, thickness, color, opacity });
        }
      }
      if (pts.length >= 3) {
        const cx = pts.reduce((acc, p) => acc + p.x, 0) / pts.length;
        const cy = pts.reduce((acc, p) => acc + p.y, 0) / pts.length;
        page.drawText(`${annot.measuredValue.toFixed(2)} ${annot.unit}^2`, {
          x: cx - 18,
          y: cy,
          size: 9,
          font: fontBold,
          color,
          opacity,
        });
      }
      break;
    }
  }
}

async function resolveTextEditFont(
  doc: PDFDocument,
  family: string,
  bold?: boolean,
  italic?: boolean,
  cache?: Map<string, PDFFont>,
): Promise<PDFFont> {
  const lower = (family || 'helvetica').toLowerCase();
  let enumName: StandardFonts;
  if (lower.includes('times') || lower.includes('serif')) {
    enumName =
      bold && italic
        ? StandardFonts.TimesRomanBoldItalic
        : bold
          ? StandardFonts.TimesRomanBold
          : italic
            ? StandardFonts.TimesRomanItalic
            : StandardFonts.TimesRoman;
  } else if (lower.includes('courier') || lower.includes('mono')) {
    enumName =
      bold && italic
        ? StandardFonts.CourierBoldOblique
        : bold
          ? StandardFonts.CourierBold
          : italic
            ? StandardFonts.CourierOblique
            : StandardFonts.Courier;
  } else {
    enumName =
      bold && italic
        ? StandardFonts.HelveticaBoldOblique
        : bold
          ? StandardFonts.HelveticaBold
          : italic
            ? StandardFonts.HelveticaOblique
            : StandardFonts.Helvetica;
  }
  const existing = cache?.get(enumName);
  if (existing) return existing;
  const embedded = await doc.embedFont(enumName);
  cache?.set(enumName, embedded);
  return embedded;
}

async function defaultSerializeTextEdits(
  doc: PDFDocument,
  items: TextEditItem[],
  fontRegular: PDFFont,
  fontBold: PDFFont,
): Promise<void> {
  const pages = doc.getPages();
  const fontCache = new Map<string, PDFFont>([
    [StandardFonts.Helvetica, fontRegular],
    [StandardFonts.HelveticaBold, fontBold],
  ]);

  for (const item of items) {
    const page = pages[item.pageIndex];
    if (!page) continue;
    const { width, height } = page.getSize();
    const pr = normToPdfRect(item.rect, width, height);
    if (item.backgroundColor && item.backgroundColor !== 'transparent') {
      page.drawRectangle({
        x: pr.x,
        y: pr.y,
        width: pr.width,
        height: pr.height,
        color: hexToRgb(item.backgroundColor, rgb(1, 1, 1)),
      });
    }
    const font = await resolveTextEditFont(doc, item.fontFamily, item.bold, item.italic, fontCache);
    const size = Math.max(6, item.fontSize || 12);
    const text = safePdfText(item.text);
    if (!text) continue;
    const lines = wrapTextLines(text, font, size, Math.max(12, pr.width - 4));
    const textColor = hexToRgb(item.color, rgb(0, 0, 0));
    lines.forEach((line, idx) => {
      const ly = pr.y + pr.height - 2 - (idx + 1) * (size * 1.2);
      let lx = pr.x + 2;
      if (item.textAlign === 'center') {
        lx = pr.x + Math.max(0, (pr.width - font.widthOfTextAtSize(line, size)) / 2);
      } else if (item.textAlign === 'right') {
        lx = pr.x + Math.max(0, pr.width - font.widthOfTextAtSize(line, size) - 2);
      }
      page.drawText(line, { x: lx, y: ly, size, font, color: textColor });
    });
  }
}

async function defaultSerializeImages(doc: PDFDocument, items: ImageInsertItem[]): Promise<void> {
  const pages = doc.getPages();
  for (const item of items) {
    const page = pages[item.pageIndex];
    if (!page) continue;
    const img = await embedDataUrlImage(doc, item.dataUrl);
    if (!img) continue;
    const { width, height } = page.getSize();
    const pr = normToPdfRect(item.rect, width, height);
    const rotDeg = item.rotation ?? 0;
    if (rotDeg === 0) {
      page.drawImage(img, {
        x: pr.x,
        y: pr.y,
        width: pr.width,
        height: pr.height,
        opacity: clampOpacity(item.opacity, 1),
      });
    } else {
      const rad = (-rotDeg * Math.PI) / 180;
      const cx = pr.x + pr.width / 2;
      const cy = pr.y + pr.height / 2;
      const dx = -pr.width / 2;
      const dy = -pr.height / 2;
      const rx = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      const ry = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
      page.drawImage(img, {
        x: rx,
        y: ry,
        width: pr.width,
        height: pr.height,
        opacity: clampOpacity(item.opacity, 1),
        rotate: degrees(-rotDeg),
      });
    }
  }
}

function defaultSerializeLinks(doc: PDFDocument, items: LinkItem[]): void {
  const pages = doc.getPages();
  for (const item of items) {
    const page = pages[item.pageIndex];
    if (!page) continue;
    const { width, height } = page.getSize();
    const pr = normToPdfRect(item.rect, width, height);
    let action: Record<string, unknown> | null = null;
    if (item.targetType === 'url' || item.targetType === 'email') {
      const uri =
        item.targetType === 'email' && !item.targetValue.startsWith('mailto:')
          ? `mailto:${item.targetValue}`
          : item.targetValue;
      action = {
        Type: PDFName.of('Action'),
        S: PDFName.of('URI'),
        URI: PDFString.of(uri),
      };
    } else if (item.targetType === 'page') {
      const targetIdx = Math.max(0, Math.min(pages.length - 1, (Number(item.targetValue) || 1) - 1));
      const targetPage = pages[targetIdx];
      appendPdfAnnotationDict(doc, page, {
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [
          PDFNumber.of(pr.x),
          PDFNumber.of(pr.y),
          PDFNumber.of(pr.x + pr.width),
          PDFNumber.of(pr.y + pr.height),
        ],
        Border: item.borderVisible
          ? [PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(1)]
          : [PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(0)],
        Dest: [targetPage.ref, PDFName.of('Fit')],
      });
      continue;
    }

    if (action) {
      appendPdfAnnotationDict(doc, page, {
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [
          PDFNumber.of(pr.x),
          PDFNumber.of(pr.y),
          PDFNumber.of(pr.x + pr.width),
          PDFNumber.of(pr.y + pr.height),
        ],
        Border: item.borderVisible
          ? [PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(1)]
          : [PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(0)],
        A: action,
      });
    }
  }
}

function defaultSerializeFormFields(
  doc: PDFDocument,
  items: FormFieldItem[],
  flatten: boolean,
): void {
  if (items.length === 0) return;
  const form = doc.getForm();
  const pages = doc.getPages();
  for (const field of items) {
    const page = pages[field.pageIndex];
    if (!page) continue;
    const { width, height } = page.getSize();
    const pr = normToPdfRect(field.rect, width, height);
    const safeName = safePdfText(field.name) || `field_${field.id}`;

    try {
      if (field.type === 'text') {
        let tf;
        try {
          tf = form.getTextField(safeName);
        } catch {
          tf = form.createTextField(safeName);
          if (field.multiline) tf.enableMultiline();
          tf.addToPage(page, { x: pr.x, y: pr.y, width: pr.width, height: pr.height });
        }
        if (field.fontSize) tf.setFontSize(field.fontSize);
        if (field.required) tf.enableRequired();
        if (field.readOnly) tf.enableReadOnly();
        tf.setText(safePdfText(String(field.value ?? '')));
      } else if (field.type === 'checkbox') {
        let cb;
        try {
          cb = form.getCheckBox(safeName);
        } catch {
          cb = form.createCheckBox(safeName);
          cb.addToPage(page, { x: pr.x, y: pr.y, width: pr.width, height: pr.height });
        }
        if (field.required) cb.enableRequired();
        if (field.readOnly) cb.enableReadOnly();
        if (field.value === true || field.value === 'true') cb.check();
        else cb.uncheck();
      } else if (field.type === 'radio') {
        const groupName = safePdfText(field.groupName || field.name) || `radio_${field.id}`;
        const optLabel = safePdfText(field.options?.[0] || field.name) || 'option';
        let rg;
        try {
          rg = form.getRadioGroup(groupName);
        } catch {
          rg = form.createRadioGroup(groupName);
        }
        if (!rg.getOptions().includes(optLabel)) {
          rg.addOptionToPage(optLabel, page, { x: pr.x, y: pr.y, width: pr.width, height: pr.height });
        }
        if (field.value === true || field.value === optLabel) {
          rg.select(optLabel);
        }
      } else if (field.type === 'dropdown') {
        let dd;
        try {
          dd = form.getDropdown(safeName);
        } catch {
          dd = form.createDropdown(safeName);
          if (field.options?.length) dd.setOptions(field.options.map(safePdfText).filter(Boolean));
          dd.addToPage(page, { x: pr.x, y: pr.y, width: pr.width, height: pr.height });
        }
        if (field.required) dd.enableRequired();
        if (field.readOnly) dd.enableReadOnly();
        const selected = safePdfText(String(field.value ?? ''));
        if (selected) dd.select(selected);
      } else if (field.type === 'signature') {
        page.drawRectangle({
          x: pr.x,
          y: pr.y,
          width: pr.width,
          height: pr.height,
          borderColor: rgb(0.15, 0.39, 0.92),
          borderWidth: 1,
          borderDashArray: [4, 2],
        });
      }
    } catch {
      // Skip conflicting field registrations rather than failing the whole export.
    }
  }
  if (flatten) {
    try {
      form.flatten();
    } catch {
      // Ignore if form has unsupported widgets.
    }
  }
}

/**
 * Serializes annotations, text edits, inserted images, links, and form fields
 * onto a copy of `sourceBytes` and returns valid standard PDF bytes.
 */
export async function serializePdfDocument(
  sourceBytes: Uint8Array,
  payload: SerializeDocumentPayload,
  options: SerializePdfOptions = {},
): Promise<Uint8Array> {
  const flatten = Boolean(options.flatten);
  const doc = await PDFDocument.load(sourceBytes.slice(), { ignoreEncryption: true });
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();

  // 1. Annotations (markups, ink, shapes, callouts, notes, freetext, stamps, signatures, measurements)
  if (payload.annotations?.length) {
    for (const annot of payload.annotations) {
      const page = pages[annot.pageIndex];
      if (!page) continue;
      await serializeAnnotationOnPage(doc, page, annot, fontRegular, fontBold, flatten);
    }
  }

  // 2. Direct text edits (extension hook for A3)
  if (payload.textEdits?.length) {
    if (options.hooks?.onTextEdits) {
      await options.hooks.onTextEdits(doc, payload.textEdits, fontRegular);
    } else {
      await defaultSerializeTextEdits(doc, payload.textEdits, fontRegular, fontBold);
    }
  }

  // 3. Inserted images (extension hook for A3)
  if (payload.images?.length) {
    if (options.hooks?.onImages) {
      await options.hooks.onImages(doc, payload.images);
    } else {
      await defaultSerializeImages(doc, payload.images);
    }
  }

  // 4. Hyperlinks (extension hook for A3)
  if (payload.links?.length) {
    if (options.hooks?.onLinks) {
      await options.hooks.onLinks(doc, payload.links);
    } else {
      defaultSerializeLinks(doc, payload.links);
    }
  }

  // 5. AcroForm fields (extension hook for A4)
  if (payload.formFields?.length) {
    if (options.hooks?.onFormFields) {
      await options.hooks.onFormFields(doc, payload.formFields, flatten);
    } else {
      defaultSerializeFormFields(doc, payload.formFields, flatten);
    }
  }

  // 6. Redactions overlay preview (permanent removal is done by Rust engine)
  if (payload.redactions?.length) {
    for (const mark of payload.redactions) {
      const page = pages[mark.pageIndex];
      if (!page) continue;
      const { width, height } = page.getSize();
      const pr = normToPdfRect(mark.rect, width, height);
      page.drawRectangle({
        x: pr.x,
        y: pr.y,
        width: pr.width,
        height: pr.height,
        color: hexToRgb(mark.fillColor, rgb(0, 0, 0)),
      });
      if (mark.overlayText) {
        const text = safePdfText(mark.overlayText);
        if (text) {
          page.drawText(text, {
            x: pr.x + 4,
            y: pr.y + pr.height / 2 - 4,
            size: 8,
            font: fontBold,
            color: rgb(1, 1, 1),
          });
        }
      }
    }
  }

  doc.setModificationDate(new Date());
  return doc.save();
}
