import { PDFDocument, rgb } from 'pdf-lib';
import type { PdfStitchOptions } from '@/types/pdf';

export interface StitchEstimate {
  inputPages: number;
  outputPages: number;
  pageWidthPt: number;
  pageHeightPt: number;
  exceedsAcrobatLimit: boolean;
}

const SHEET_SIZES: Record<'a4' | 'letter' | 'a3', [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  a3: [841.89, 1190.55],
};

const ACROBAT_MAX_PT = 14400;

function resolveNupGrid(
  preset: 2 | 4 | 6 | 9,
  orientation: 'auto' | 'portrait' | 'landscape',
): { cols: number; rows: number; landscape: boolean } {
  const autoLandscape = preset === 2 || preset === 6;
  const landscape = orientation === 'auto' ? autoLandscape : orientation === 'landscape';

  switch (preset) {
    case 2:
      return landscape
        ? { cols: 2, rows: 1, landscape: true }
        : { cols: 1, rows: 2, landscape: false };
    case 4:
      return { cols: 2, rows: 2, landscape };
    case 6:
      return landscape
        ? { cols: 3, rows: 2, landscape: true }
        : { cols: 2, rows: 3, landscape: false };
    case 9:
      return { cols: 3, rows: 3, landscape };
  }
}

export function estimateStitchedOutput(
  pageSizes: Array<{ width: number; height: number }>,
  options: PdfStitchOptions,
): StitchEstimate {
  const inputPages = pageSizes.length;
  if (inputPages === 0) {
    return {
      inputPages: 0,
      outputPages: 0,
      pageWidthPt: 0,
      pageHeightPt: 0,
      exceedsAcrobatLimit: false,
    };
  }

  const gap = Math.max(0, options.gapPt ?? 0);
  const margin = Math.max(0, options.marginPt ?? 0);
  const normalize = options.normalizeSize ?? true;

  if (options.layout === 'vertical') {
    const targetW = normalize
      ? pageSizes[0].width
      : Math.max(...pageSizes.map((p) => p.width));
    const totalH =
      margin * 2 +
      pageSizes.reduce((acc, p) => acc + (normalize ? p.height * (targetW / Math.max(1, p.width)) : p.height), 0) +
      gap * Math.max(0, inputPages - 1);
    const totalW = targetW + margin * 2;
    return {
      inputPages,
      outputPages: 1,
      pageWidthPt: Number(totalW.toFixed(1)),
      pageHeightPt: Number(totalH.toFixed(1)),
      exceedsAcrobatLimit: totalW > ACROBAT_MAX_PT || totalH > ACROBAT_MAX_PT,
    };
  }

  if (options.layout === 'horizontal') {
    const targetH = normalize
      ? pageSizes[0].height
      : Math.max(...pageSizes.map((p) => p.height));
    const totalW =
      margin * 2 +
      pageSizes.reduce((acc, p) => acc + (normalize ? p.width * (targetH / Math.max(1, p.height)) : p.width), 0) +
      gap * Math.max(0, inputPages - 1);
    const totalH = targetH + margin * 2;
    return {
      inputPages,
      outputPages: 1,
      pageWidthPt: Number(totalW.toFixed(1)),
      pageHeightPt: Number(totalH.toFixed(1)),
      exceedsAcrobatLimit: totalW > ACROBAT_MAX_PT || totalH > ACROBAT_MAX_PT,
    };
  }

  // N-up grid
  const preset = options.nupPreset ?? 4;
  const orientation = options.orientation ?? 'auto';
  const [baseW, baseH] = SHEET_SIZES[options.pageSize ?? 'a4'];
  const { cols, rows, landscape } = resolveNupGrid(preset, orientation);
  const sheetW = landscape ? baseH : baseW;
  const sheetH = landscape ? baseW : baseH;
  const perSheet = cols * rows;
  const outputPages = Math.ceil(inputPages / perSheet);
  return {
    inputPages,
    outputPages,
    pageWidthPt: Number(sheetW.toFixed(1)),
    pageHeightPt: Number(sheetH.toFixed(1)),
    exceedsAcrobatLimit: sheetW > ACROBAT_MAX_PT || sheetH > ACROBAT_MAX_PT,
  };
}

/**
 * Stitch PDF pages together using vector Form XObjects (preserving selectable text & vector graphics).
 */
export async function stitchPdfPages(
  inputs: Uint8Array[],
  options: PdfStitchOptions,
): Promise<Uint8Array> {
  if (inputs.length === 0) {
    throw new Error('stitchPdfPages requires at least one PDF input.');
  }

  const outDoc = await PDFDocument.create();
  const embeddedPages: Array<{
    page: Awaited<ReturnType<PDFDocument['embedPage']>>;
    width: number;
    height: number;
  }> = [];

  for (const raw of inputs) {
    const srcDoc = await PDFDocument.load(raw, { ignoreEncryption: true });
    for (const srcPage of srcDoc.getPages()) {
      // pdf-lib throws if embedding a blank page with no /Contents stream
      if (!srcPage.node.Contents()) {
        srcPage.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
      }
      const { width, height } = srcPage.getSize();
      const embedded = await outDoc.embedPage(srcPage);
      embeddedPages.push({ page: embedded, width, height });
    }
  }

  if (embeddedPages.length === 0) {
    throw new Error('No pages found to stitch.');
  }

  const gap = Math.max(0, options.gapPt ?? 0);
  const margin = Math.max(0, options.marginPt ?? 0);
  const normalize = options.normalizeSize ?? true;

  if (options.layout === 'vertical') {
    const targetW = normalize
      ? embeddedPages[0].width
      : Math.max(...embeddedPages.map((p) => p.width));
    const items = embeddedPages.map((p) => {
      const scale = normalize ? targetW / Math.max(1, p.width) : 1;
      return { ...p, drawW: p.width * scale, drawH: p.height * scale };
    });
    const totalW = targetW + margin * 2;
    const totalH =
      margin * 2 +
      items.reduce((acc, it) => acc + it.drawH, 0) +
      gap * Math.max(0, items.length - 1);

    const outPage = outDoc.addPage([totalW, totalH]);
    let cursorY = totalH - margin;
    for (const it of items) {
      cursorY -= it.drawH;
      const x = (totalW - it.drawW) / 2;
      outPage.drawPage(it.page, { x, y: cursorY, width: it.drawW, height: it.drawH });
      cursorY -= gap;
    }
    return outDoc.save();
  }

  if (options.layout === 'horizontal') {
    const targetH = normalize
      ? embeddedPages[0].height
      : Math.max(...embeddedPages.map((p) => p.height));
    const items = embeddedPages.map((p) => {
      const scale = normalize ? targetH / Math.max(1, p.height) : 1;
      return { ...p, drawW: p.width * scale, drawH: p.height * scale };
    });
    const totalW =
      margin * 2 +
      items.reduce((acc, it) => acc + it.drawW, 0) +
      gap * Math.max(0, items.length - 1);
    const totalH = targetH + margin * 2;

    const outPage = outDoc.addPage([totalW, totalH]);
    let cursorX = margin;
    for (const it of items) {
      const y = (totalH - it.drawH) / 2;
      outPage.drawPage(it.page, { x: cursorX, y, width: it.drawW, height: it.drawH });
      cursorX += it.drawW + gap;
    }
    return outDoc.save();
  }

  // N-up imposition grid
  const preset = options.nupPreset ?? 4;
  const orientation = options.orientation ?? 'auto';
  const [baseW, baseH] = SHEET_SIZES[options.pageSize ?? 'a4'];
  const { cols, rows, landscape } = resolveNupGrid(preset, orientation);
  const sheetW = landscape ? baseH : baseW;
  const sheetH = landscape ? baseW : baseH;
  const perSheet = cols * rows;
  const innerW = Math.max(10, sheetW - margin * 2 - gap * Math.max(0, cols - 1));
  const innerH = Math.max(10, sheetH - margin * 2 - gap * Math.max(0, rows - 1));
  const cellW = innerW / cols;
  const cellH = innerH / rows;
  const drawBorder = options.drawBorder ?? false;
  const borderColor = rgb(203 / 255, 213 / 255, 225 / 255); // #CBD5E1

  for (let start = 0; start < embeddedPages.length; start += perSheet) {
    const chunk = embeddedPages.slice(start, start + perSheet);
    const outPage = outDoc.addPage([sheetW, sheetH]);
    chunk.forEach((it, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cellX = margin + col * (cellW + gap);
      const cellY = sheetH - margin - (row + 1) * cellH - row * gap;

      if (drawBorder) {
        outPage.drawRectangle({
          x: cellX,
          y: cellY,
          width: cellW,
          height: cellH,
          borderColor,
          borderWidth: 0.5,
        });
      }

      const scale = Math.min(cellW / Math.max(1, it.width), cellH / Math.max(1, it.height));
      const drawW = it.width * scale;
      const drawH = it.height * scale;
      const x = cellX + (cellW - drawW) / 2;
      const y = cellY + (cellH - drawH) / 2;
      outPage.drawPage(it.page, { x, y, width: drawW, height: drawH });
    });
  }

  return outDoc.save();
}
