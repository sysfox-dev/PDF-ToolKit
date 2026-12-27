import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type {
  BatesConfig,
  CompressOptions,
  CropBox,
  DiffResult,
  HeaderFooterConfig,
  ImagesToPdfOptions,
  InspectResult,
  OfficeConverterInfo,
  OfficeConvertResult,
  OfficeDocKind,
  OptimizeResult,
  OutlineItem,
  PageRange,
  PdfMetadata,
  RedactionMark,
  SecurityOptions,
  StitchImagesOptions,
  WatermarkConfig,
  WordConverterInfo,
  WordConvertResult,
} from '@/types/pdf';

export interface OpenedFilePayload {
  name: string;
  filePath: string | null;
  bytes: Uint8Array;
}

export interface PingResponse {
  status: string;
  engine: string;
  version: string;
}

export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__ !== 'undefined';
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full || '000000', 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function parsePageIndices(rangeStr: string | undefined, pageCount: number): number[] {
  if (!rangeStr || !rangeStr.trim()) {
    return Array.from({ length: pageCount }, (_, i) => i);
  }
  const set = new Set<number>();
  for (const part of rangeStr.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-')) {
      const [a, b] = trimmed.split('-').map((n) => Number.parseInt(n.trim(), 10));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(pageCount, Math.max(a, b));
        for (let i = start; i <= end; i++) set.add(i - 1);
      }
    } else {
      const n = Number.parseInt(trimmed, 10);
      if (Number.isFinite(n) && n >= 1 && n <= pageCount) set.add(n - 1);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/* Health Check                                                       */
/* ------------------------------------------------------------------ */

export async function pingEngine(): Promise<PingResponse> {
  if (isTauriEnvironment()) {
    return invokeTauri<PingResponse>('ping');
  }
  return { status: 'ok', engine: 'browser-fallback', version: '1.0.0' };
}

/* ------------------------------------------------------------------ */
/* File Dialogs & I/O                                                 */
/* ------------------------------------------------------------------ */

export async function openPdfDialog(multiple = false): Promise<OpenedFilePayload[]> {
  if (isTauriEnvironment()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const selected = await open({
      multiple,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    const results: OpenedFilePayload[] = [];
    for (const filePath of paths) {
      const raw = await readFile(filePath);
      const name = filePath.split(/[\\/]/).pop() ?? 'document.pdf';
      results.push({ name, filePath, bytes: new Uint8Array(raw) });
    }
    return results;
  }

  return new Promise<OpenedFilePayload[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.multiple = multiple;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const results = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          filePath: null,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      resolve(results);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function savePdfDialog(
  bytes: Uint8Array,
  suggestedName = 'document.pdf',
  existingPath?: string | null,
): Promise<string | null> {
  if (isTauriEnvironment()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const targetPath =
      existingPath ??
      (await save({
        defaultPath: suggestedName,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      }));
    if (!targetPath) return null;
    await writeFile(targetPath, bytes);
    return targetPath;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return suggestedName;
}

export async function saveTextFileDialog(
  content: string,
  suggestedName: string,
  extension: 'txt' | 'md' | 'json' = 'txt',
): Promise<string | null> {
  if (isTauriEnvironment()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const targetPath = await save({
      defaultPath: suggestedName,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (!targetPath) return null;
    await writeTextFile(targetPath, content);
    return targetPath;
  }

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return suggestedName;
}

/* ------------------------------------------------------------------ */
/* Inspect, Metadata & Outlines                                       */
/* ------------------------------------------------------------------ */

export async function inspectPdf(bytes: Uint8Array): Promise<InspectResult> {
  if (isTauriEnvironment()) {
    try {
      return await invokeTauri<InspectResult>('inspect_pdf', { bytesBase64: bytesToBase64(bytes) });
    } catch {
      // Fall through to pdf-lib fallback while Rust stub is pending
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return {
    pageCount: doc.getPageCount(),
    pdfVersion: '1.7',
    fileSizeBytes: bytes.byteLength,
    encrypted: doc.isEncrypted,
    title: doc.getTitle() || undefined,
    author: doc.getAuthor() || undefined,
    subject: doc.getSubject() || undefined,
    keywords: doc.getKeywords() || undefined,
    creator: doc.getCreator() || undefined,
    producer: doc.getProducer() || undefined,
  };
}

export async function updatePdfMetadata(
  bytes: Uint8Array,
  metadata: PdfMetadata,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('write_metadata', {
        bytesBase64: bytesToBase64(bytes),
        metadata,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (metadata.title !== undefined) doc.setTitle(metadata.title);
  if (metadata.author !== undefined) doc.setAuthor(metadata.author);
  if (metadata.subject !== undefined) doc.setSubject(metadata.subject);
  if (metadata.keywords !== undefined) {
    doc.setKeywords(
      metadata.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    );
  }
  if (metadata.creator !== undefined) doc.setCreator(metadata.creator);
  if (metadata.producer !== undefined) doc.setProducer(metadata.producer);
  doc.setModificationDate(new Date());
  return doc.save();
}

interface RustOutlineNode {
  title: string;
  pageIndex: number;
  destY?: number;
  bold?: boolean;
  italic?: boolean;
  children: RustOutlineNode[];
}

function fromRustOutlines(nodes: RustOutlineNode[], prefix = 'outline'): OutlineItem[] {
  return nodes.map((n, idx) => {
    const id = `${prefix}-${idx}`;
    return {
      id,
      title: n.title,
      pageIndex: n.pageIndex,
      destY: n.destY,
      bold: n.bold,
      italic: n.italic,
      children: fromRustOutlines(n.children ?? [], id),
    };
  });
}

function toRustOutlines(items: OutlineItem[]): RustOutlineNode[] {
  return items.map((item) => ({
    title: item.title,
    pageIndex: item.pageIndex,
    destY: item.destY,
    bold: item.bold,
    italic: item.italic,
    children: toRustOutlines(item.children ?? []),
  }));
}

export async function getPdfOutlines(bytes: Uint8Array): Promise<OutlineItem[]> {
  if (isTauriEnvironment()) {
    try {
      const nodes = await invokeTauri<RustOutlineNode[]>('read_outlines', {
        bytesBase64: bytesToBase64(bytes),
      });
      return fromRustOutlines(nodes);
    } catch {
      // Fallback handled by PDF.js document proxy
    }
  }
  return [];
}

export async function writePdfOutlines(
  bytes: Uint8Array,
  outlines: OutlineItem[],
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    const b64 = await invokeTauri<string>('write_outlines', {
      bytesBase64: bytesToBase64(bytes),
      outlines: toRustOutlines(outlines),
    });
    return base64ToBytes(b64);
  }
  return bytes;
}

/* ------------------------------------------------------------------ */
/* Page Operations: Merge, Split, Reorder, Rotate, Crop               */
/* ------------------------------------------------------------------ */

export async function mergePdfs(inputs: Uint8Array[]): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('merge_pdfs', {
        inputsBase64: inputs.map(bytesToBase64),
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const merged = await PDFDocument.create();
  for (const data of inputs) {
    const src = await PDFDocument.load(data, { ignoreEncryption: true });
    const copied = await merged.copyPages(src, src.getPageIndices());
    copied.forEach((p) => merged.addPage(p));
  }
  return merged.save();
}

export async function splitPdf(bytes: Uint8Array, ranges: PageRange[]): Promise<Uint8Array[]> {
  if (isTauriEnvironment()) {
    try {
      const parts = await invokeTauri<string[]>('split_pdf', {
        bytesBase64: bytesToBase64(bytes),
        ranges,
      });
      return parts.map(base64ToBytes);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const outputs: Uint8Array[] = [];
  for (const range of ranges) {
    const out = await PDFDocument.create();
    const indices: number[] = [];
    for (let i = range.start; i <= range.end; i++) {
      if (i >= 0 && i < src.getPageCount()) indices.push(i);
    }
    if (indices.length === 0) continue;
    const copied = await out.copyPages(src, indices);
    copied.forEach((p) => out.addPage(p));
    outputs.push(await out.save());
  }
  return outputs;
}

export async function reorderPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('reorder_pages', {
        bytesBase64: bytesToBase64(bytes),
        order,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const validOrder = order.filter((idx) => idx >= 0 && idx < src.getPageCount());
  const copied = await out.copyPages(src, validOrder);
  copied.forEach((p) => out.addPage(p));
  return out.save();
}

export async function rotatePages(
  bytes: Uint8Array,
  pageIndices: number[],
  deltaDegrees: number,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('rotate_pages', {
        bytesBase64: bytesToBase64(bytes),
        pages: pageIndices,
        degrees: deltaDegrees,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  for (const idx of pageIndices) {
    const page = pages[idx];
    if (!page) continue;
    const current = page.getRotation().angle;
    const next = ((current + deltaDegrees) % 360 + 360) % 360;
    page.setRotation(degrees(next));
  }
  return doc.save();
}

export async function cropPages(
  bytes: Uint8Array,
  pageIndices: number[],
  crop: CropBox,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('crop_pages', {
        bytesBase64: bytesToBase64(bytes),
        pages: pageIndices,
        boxRect: [crop.left, crop.bottom, crop.right, crop.top],
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  for (const idx of pageIndices) {
    const page = pages[idx];
    if (!page) continue;
    const { x, y, width, height } = page.getMediaBox();
    const newW = Math.max(10, width - crop.left - crop.right);
    const newH = Math.max(10, height - crop.top - crop.bottom);
    page.setCropBox(x + crop.left, y + crop.bottom, newW, newH);
  }
  return doc.save();
}

/* ------------------------------------------------------------------ */
/* Compress / Optimize                                                */
/* ------------------------------------------------------------------ */

export async function compressPdf(
  bytes: Uint8Array,
  options: CompressOptions,
): Promise<{ bytes: Uint8Array; result: OptimizeResult }> {
  if (isTauriEnvironment()) {
    try {
      const resp = await invokeTauri<{ bytesBase64: string; result: OptimizeResult }>(
        'optimize_pdf',
        { bytesBase64: bytesToBase64(bytes), options },
      );
      return { bytes: base64ToBytes(resp.bytesBase64), result: resp.result };
    } catch {
      // Fallback to pdf-lib object stream re-save
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (options.stripMetadata) {
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setCreator('');
    doc.setProducer('');
  }
  const out = await doc.save({ useObjectStreams: options.compressStreams });
  const originalSize = bytes.byteLength;
  const optimizedSize = out.byteLength;
  const savingsPercent =
    originalSize > 0 ? Number((((originalSize - optimizedSize) / originalSize) * 100).toFixed(2)) : 0;
  return {
    bytes: out,
    result: {
      originalSize,
      optimizedSize,
      savingsPercent,
      objectsRemoved: 0,
      streamsCompressed: options.compressStreams ? doc.getPageCount() : 0,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Security: Encrypt, Decrypt, Sanitize                               */
/* ------------------------------------------------------------------ */

export async function encryptPdf(
  bytes: Uint8Array,
  options: SecurityOptions,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    const b64 = await invokeTauri<string>('encrypt_pdf', {
      bytesBase64: bytesToBase64(bytes),
      options,
    });
    return base64ToBytes(b64);
  }
  throw new Error('PDF encryption requires the desktop Rust backend.');
}

export async function decryptPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    const b64 = await invokeTauri<string>('decrypt_pdf', {
      bytesBase64: bytesToBase64(bytes),
      password,
    });
    return base64ToBytes(b64);
  }
  throw new Error('PDF decryption requires the desktop Rust backend.');
}

export async function sanitizePdf(bytes: Uint8Array): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('sanitize_pdf', {
        bytesBase64: bytesToBase64(bytes),
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback strips basic document metadata
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('');
  doc.setProducer('');
  return doc.save({ useObjectStreams: true });
}

/* ------------------------------------------------------------------ */
/* Watermark, Header/Footer, Bates                                    */
/* ------------------------------------------------------------------ */

export async function applyWatermark(
  bytes: Uint8Array,
  config: WatermarkConfig,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('apply_watermark', {
        bytesBase64: bytesToBase64(bytes),
        config,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const targetIndices = parsePageIndices(config.pageRange, pages.length);
  const c = hexToRgb(config.color);
  const color = rgb(c.r, c.g, c.b);

  for (const idx of targetIndices) {
    const page = pages[idx];
    const { width, height } = page.getSize();
    const textWidth = font.widthOfTextAtSize(config.text, config.fontSize);
    page.drawText(config.text, {
      x: (width - textWidth) / 2,
      y: height / 2 - config.fontSize / 2,
      size: config.fontSize,
      font,
      color,
      opacity: config.opacity,
      rotate: degrees(config.rotation),
    });
  }
  return doc.save();
}

export async function applyHeaderFooter(
  bytes: Uint8Array,
  config: HeaderFooterConfig,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('apply_header_footer', {
        bytesBase64: bytesToBase64(bytes),
        config,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const targetIndices = parsePageIndices(config.pageRange, pages.length);
  const c = hexToRgb(config.color);
  const color = rgb(c.r, c.g, c.b);
  const total = pages.length;
  const startNo = config.startNumber ?? 1;

  const resolveTokens = (template: string, pageNum: number): string =>
    template
      .replaceAll('{page}', String(pageNum))
      .replaceAll('{total}', String(total))
      .replaceAll('{date}', new Date().toISOString().slice(0, 10));

  for (const idx of targetIndices) {
    const page = pages[idx];
    const { width, height } = page.getSize();
    const pageNum = idx + startNo;
    const draw = (tpl: string, xMode: 'left' | 'center' | 'right', y: number) => {
      const text = resolveTokens(tpl, pageNum);
      if (!text) return;
      const tw = font.widthOfTextAtSize(text, config.fontSize);
      const x =
        xMode === 'left'
          ? config.margin
          : xMode === 'center'
            ? (width - tw) / 2
            : width - config.margin - tw;
      page.drawText(text, { x, y, size: config.fontSize, font, color });
    };
    const topY = height - config.margin;
    const botY = config.margin;
    draw(config.headerLeft, 'left', topY);
    draw(config.headerCenter, 'center', topY);
    draw(config.headerRight, 'right', topY);
    draw(config.footerLeft, 'left', botY);
    draw(config.footerCenter, 'center', botY);
    draw(config.footerRight, 'right', botY);
  }
  return doc.save();
}

export async function applyBates(bytes: Uint8Array, config: BatesConfig): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('apply_bates', {
        bytesBase64: bytesToBase64(bytes),
        config,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.CourierBold);
  const pages = doc.getPages();
  const targetIndices = parsePageIndices(config.pageRange, pages.length);
  const c = hexToRgb(config.color);
  const color = rgb(c.r, c.g, c.b);

  targetIndices.forEach((idx, i) => {
    const page = pages[idx];
    const { width, height } = page.getSize();
    const numStr = String(config.startNumber + i).padStart(config.digits, '0');
    const text = `${config.prefix}${numStr}${config.suffix}`;
    const tw = font.widthOfTextAtSize(text, config.fontSize);
    const isTop = config.position.startsWith('top');
    const y = isTop ? height - config.margin : config.margin;
    const x = config.position.endsWith('left')
      ? config.margin
      : config.position.endsWith('center')
        ? (width - tw) / 2
        : width - config.margin - tw;
    page.drawText(text, { x, y, size: config.fontSize, font, color });
  });
  return doc.save();
}

/* ------------------------------------------------------------------ */
/* Redaction                                                          */
/* ------------------------------------------------------------------ */

export async function applyRedactions(
  bytes: Uint8Array,
  marks: RedactionMark[],
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('apply_redactions', {
        bytesBase64: bytesToBase64(bytes),
        regions: marks.map((m) => ({
          pageIndex: m.pageIndex,
          x: m.rect.x,
          y: m.rect.y,
          width: m.rect.width,
          height: m.rect.height,
          fillColor: m.fillColor,
          overlayText: m.overlayText,
        })),
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback overlays redaction rectangles (visual only in browser mode)
    }
  }
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  for (const mark of marks) {
    const page = pages[mark.pageIndex];
    if (!page) continue;
    const { width, height } = page.getSize();
    const c = hexToRgb(mark.fillColor || '#000000');
    page.drawRectangle({
      x: mark.rect.x * width,
      y: height - (mark.rect.y + mark.rect.height) * height,
      width: mark.rect.width * width,
      height: mark.rect.height * height,
      color: rgb(c.r, c.g, c.b),
    });
  }
  return doc.save();
}

/* ------------------------------------------------------------------ */
/* Conversion & Comparison                                            */
/* ------------------------------------------------------------------ */

export async function imagesToPdf(imageBytesList: { bytes: Uint8Array; mimeType: string }[]): Promise<Uint8Array> {
  return imagesToPdfWithOptions(imageBytesList, {
    pageSize: 'fit',
    margin: 0,
    orientation: 'auto',
  });
}

export async function imagesToPdfWithOptions(
  imageBytesList: { bytes: Uint8Array; mimeType: string }[],
  options: ImagesToPdfOptions,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('images_to_pdf_with_options', {
        imagesBase64: imageBytesList.map((i) => bytesToBase64(i.bytes)),
        options,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  const doc = await PDFDocument.create();
  for (const imgItem of imageBytesList) {
    const embedded =
      imgItem.mimeType === 'image/png'
        ? await doc.embedPng(imgItem.bytes)
        : imgItem.mimeType === 'image/jpeg'
          ? await doc.embedJpg(imgItem.bytes)
          : await doc.embedPng(imgItem.bytes);
    const imgW = embedded.width;
    const imgH = embedded.height;
    const margin = options.pageSize === 'fit' ? 0 : Math.max(0, options.margin);
    let pageW = imgW + margin * 2;
    let pageH = imgH + margin * 2;
    if (options.pageSize !== 'fit') {
      const baseW = options.pageSize === 'a4' ? 595.28 : 612;
      const baseH = options.pageSize === 'a4' ? 841.89 : 792;
      const landscape =
        options.orientation === 'landscape' ||
        (options.orientation === 'auto' && imgW > imgH);
      pageW = landscape ? baseH : baseW;
      pageH = landscape ? baseW : baseH;
    }
    const page = doc.addPage([pageW, pageH]);
    const availW = Math.max(10, pageW - margin * 2);
    const availH = Math.max(10, pageH - margin * 2);
    const scale = Math.min(availW / imgW, availH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    page.drawImage(embedded, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }
  return doc.save();
}

export async function extractText(bytes: Uint8Array, pages?: number[]): Promise<string> {
  if (isTauriEnvironment()) {
    try {
      return await invokeTauri<string>('extract_text', {
        bytesBase64: bytesToBase64(bytes),
        pages,
      });
    } catch {
      // Fallback via PDF.js
    }
  }
  const { loadPdfDocument } = await import('./pdfjs');
  const doc = await loadPdfDocument(bytes).promise;
  const targets = pages ?? Array.from({ length: doc.numPages }, (_, i) => i);
  const chunks: string[] = [];
  for (const idx of targets) {
    if (idx < 0 || idx >= doc.numPages) continue;
    const page = await doc.getPage(idx + 1);
    const content = await page.getTextContent();
    const lines = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .trim();
    chunks.push(`--- Page ${idx + 1} ---\n${lines}`);
  }
  await doc.destroy();
  return chunks.join('\n\n');
}

export async function extractMarkdown(bytes: Uint8Array, pages?: number[]): Promise<string> {
  if (isTauriEnvironment()) {
    try {
      return await invokeTauri<string>('extract_markdown', {
        bytesBase64: bytesToBase64(bytes),
        pages,
      });
    } catch {
      // Fallback reuses extractText
    }
  }
  const text = await extractText(bytes, pages);
  return text.replace(/^--- Page (\d+) ---$/gm, '## Page $1');
}

export async function diffPdfs(left: Uint8Array, right: Uint8Array): Promise<DiffResult> {
  if (isTauriEnvironment()) {
    try {
      return await invokeTauri<DiffResult>('diff_pdfs', {
        leftBase64: bytesToBase64(left),
        rightBase64: bytesToBase64(right),
      });
    } catch {
      // Fallback line-based comparison via extractText
    }
  }
  const [leftText, rightText] = await Promise.all([extractText(left), extractText(right)]);
  const splitPages = (s: string) => s.split(/^--- Page \d+ ---$/gm).slice(1);
  const lPages = splitPages(leftText);
  const rPages = splitPages(rightText);
  const maxLen = Math.max(lPages.length, rPages.length);
  const pages: DiffResult['pages'] = [];
  let changedPages = 0;

  for (let i = 0; i < maxLen; i++) {
    const l = (lPages[i] ?? '').trim();
    const r = (rPages[i] ?? '').trim();
    if (l === r) {
      pages.push({ pageIndex: i, status: 'identical', addedLines: [], removedLines: [] });
    } else if (i >= lPages.length) {
      changedPages++;
      pages.push({ pageIndex: i, status: 'added', addedLines: r ? [r] : [], removedLines: [] });
    } else if (i >= rPages.length) {
      changedPages++;
      pages.push({ pageIndex: i, status: 'removed', addedLines: [], removedLines: l ? [l] : [] });
    } else {
      changedPages++;
      pages.push({
        pageIndex: i,
        status: 'modified',
        addedLines: r ? [r] : [],
        removedLines: l ? [l] : [],
      });
    }
  }
  return {
    leftPageCount: lPages.length,
    rightPageCount: rPages.length,
    changedPages,
    pages,
  };
}

/* ------------------------------------------------------------------ */
/* Word Conversion, Directory Export, Image Stitch & PDF Interleave   */
/* ------------------------------------------------------------------ */

export async function openConvertibleFilesDialog(
  multiple = true,
  filterExtensions?: string[],
  filterName = 'Supported Files',
): Promise<OpenedFilePayload[]> {
  const extensions = filterExtensions ?? [
    'docx', 'doc', 'rtf', 'odt',
    'xlsx', 'xls', 'xlsm', 'ods', 'csv',
    'pptx', 'ppt', 'ppsx', 'odp',
    'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'ico', 'svg',
    'txt', 'log', 'md', 'markdown', 'html', 'htm',
  ];
  if (isTauriEnvironment()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const selected = await open({
      multiple,
      filters: [{ name: filterName, extensions }],
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    const results: OpenedFilePayload[] = [];
    for (const filePath of paths) {
      let bytes: Uint8Array = new Uint8Array(0);
      try {
        bytes = new Uint8Array(await readFile(filePath));
      } catch {
        // Keep empty bytes; Rust reads filePath directly if accessible
      }
      const name = filePath.split(/[\\/]/).pop() ?? 'document';
      results.push({ name, filePath, bytes });
    }
    return results;
  }

  return new Promise<OpenedFilePayload[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = extensions.map((e) => `.${e}`).join(',');
    input.multiple = multiple;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const results = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          filePath: null,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      resolve(results);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function detectOfficeConverters(): Promise<OfficeConverterInfo> {
  if (isTauriEnvironment()) {
    return invokeTauri<OfficeConverterInfo>('detect_office_converters');
  }
  return {
    word: {
      availableEngines: [],
      defaultEngine: null,
      details: [
        { id: 'word', name: 'Microsoft Word', available: false, detail: '仅桌面版可用' },
        { id: 'wps', name: 'WPS 文字', available: false, detail: '仅桌面版可用' },
        { id: 'libreoffice', name: 'LibreOffice', available: false, detail: '仅桌面版可用' },
      ],
    },
    excel: {
      availableEngines: [],
      defaultEngine: null,
      details: [
        { id: 'excel', name: 'Microsoft Excel', available: false, detail: '仅桌面版可用' },
        { id: 'wps', name: 'WPS 表格', available: false, detail: '仅桌面版可用' },
        { id: 'libreoffice', name: 'LibreOffice', available: false, detail: '仅桌面版可用' },
      ],
    },
    ppt: {
      availableEngines: [],
      defaultEngine: null,
      details: [
        { id: 'powerpoint', name: 'Microsoft PowerPoint', available: false, detail: '仅桌面版可用' },
        { id: 'wps', name: 'WPS 演示', available: false, detail: '仅桌面版可用' },
        { id: 'libreoffice', name: 'LibreOffice', available: false, detail: '仅桌面版可用' },
      ],
    },
    libreofficeAvailable: false,
    libreofficePath: null,
  };
}

export async function convertOfficeToPdf(
  input: { filePath?: string | null; bytes?: Uint8Array; fileName: string },
  engine?: string,
): Promise<OfficeConvertResult> {
  if (!isTauriEnvironment()) {
    throw new Error('Office 文档转 PDF 需要桌面原生环境（Microsoft Office / WPS / LibreOffice）。');
  }
  const preferred = engine && engine !== 'auto' ? engine : null;
  const resp = input.filePath
    ? await invokeTauri<{
        bytesBase64: string;
        engineUsed: string;
        docKind: OfficeDocKind;
        pageCount: number;
        fileSizeBytes: number;
      }>('office_file_to_pdf', { inputPath: input.filePath, engine: preferred })
    : await invokeTauri<{
        bytesBase64: string;
        engineUsed: string;
        docKind: OfficeDocKind;
        pageCount: number;
        fileSizeBytes: number;
      }>('office_bytes_to_pdf', {
        bytesBase64: bytesToBase64(input.bytes ?? new Uint8Array(0)),
        fileName: input.fileName,
        engine: preferred,
      });

  return {
    bytes: base64ToBytes(resp.bytesBase64),
    engineUsed: resp.engineUsed,
    docKind: resp.docKind,
    pageCount: resp.pageCount,
    fileSizeBytes: resp.fileSizeBytes,
  };
}

export async function openWordDialog(multiple = true): Promise<OpenedFilePayload[]> {
  if (isTauriEnvironment()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readFile } = await import('@tauri-apps/plugin-fs');
    const selected = await open({
      multiple,
      filters: [{ name: 'Word Documents', extensions: ['docx', 'doc', 'rtf', 'odt'] }],
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    const results: OpenedFilePayload[] = [];
    for (const filePath of paths) {
      let bytes: Uint8Array = new Uint8Array(0);
      try {
        bytes = new Uint8Array(await readFile(filePath));
      } catch {
        // Keep empty bytes; Rust reads filePath directly if accessible
      }
      const name = filePath.split(/[\\/]/).pop() ?? 'document.docx';
      results.push({ name, filePath, bytes });
    }
    return results;
  }

  return new Promise<OpenedFilePayload[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.docx,.doc,.rtf,.odt';
    input.multiple = multiple;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const results = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          filePath: null,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      resolve(results);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function pickDirectoryDialog(title?: string): Promise<string | null> {
  if (isTauriEnvironment()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({ directory: true, multiple: false, title });
    return typeof selected === 'string' ? selected : null;
  }
  return null;
}

export async function saveImageFileDialog(
  bytes: Uint8Array,
  suggestedName: string,
  ext: 'png' | 'jpg' | 'webp',
): Promise<string | null> {
  if (isTauriEnvironment()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const targetPath = await save({
      defaultPath: suggestedName,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!targetPath) return null;
    await writeFile(targetPath, bytes);
    return targetPath;
  }

  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return suggestedName;
}

export async function saveFilesToDirectory(
  dirPath: string,
  files: Array<{ fileName: string; bytes: Uint8Array }>,
): Promise<string[]> {
  if (isTauriEnvironment()) {
    return invokeTauri<string[]>('save_files_to_dir', {
      dirPath,
      files: files.map((f) => ({
        fileName: f.fileName,
        bytesBase64: bytesToBase64(f.bytes),
      })),
    });
  }
  throw new Error('Directory batch save requires the desktop native environment.');
}

export async function stitchImagesVertical(
  pagePngBytes: Uint8Array[],
  options: StitchImagesOptions,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    const b64 = await invokeTauri<string>('stitch_images_vertical', {
      imagesBase64: pagePngBytes.map(bytesToBase64),
      options,
    });
    return base64ToBytes(b64);
  }

  if (pagePngBytes.length === 0) {
    throw new Error('No images to stitch.');
  }

  const loaded: HTMLImageElement[] = [];
  const urls: string[] = [];
  try {
    for (const raw of pagePngBytes) {
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      const url = URL.createObjectURL(new Blob([copy], { type: 'image/png' }));
      urls.push(url);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode page image for stitching.'));
        el.src = url;
      });
      loaded.push(img);
    }

    const gap = Math.max(0, Math.round(options.gap));
    const maxW = Math.max(...loaded.map((i) => i.naturalWidth));
    const totalH =
      loaded.reduce((acc, i) => acc + i.naturalHeight, 0) + gap * Math.max(0, loaded.length - 1);

    if (totalH > 16384 || maxW > 16384) {
      throw new Error('长图尺寸超过浏览器画布上限 (16384px)，请降低 DPI、减少页码或使用桌面版。');
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, maxW);
    canvas.height = Math.max(1, totalH);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    ctx.fillStyle = options.backgroundHex || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let y = 0;
    for (const img of loaded) {
      const x = Math.floor((maxW - img.naturalWidth) / 2);
      ctx.drawImage(img, x, y);
      y += img.naturalHeight + gap;
    }

    const mime = `image/${options.format}` as const;
    const blob = await new Promise<Blob | null>((res) =>
      canvas.toBlob(res, mime, Math.min(1, Math.max(0.1, options.quality / 100))),
    );
    if (!blob) throw new Error('Failed to encode stitched image.');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
  }
}

export async function detectWordConverters(): Promise<WordConverterInfo> {
  if (isTauriEnvironment()) {
    return invokeTauri<WordConverterInfo>('detect_word_converters');
  }
  return {
    availableEngines: [],
    defaultEngine: null,
    details: [
      { id: 'word', name: 'Microsoft Word', available: false, detail: '仅桌面版可用' },
      { id: 'wps', name: 'WPS Office', available: false, detail: '仅桌面版可用' },
      { id: 'libreoffice', name: 'LibreOffice', available: false, detail: '仅桌面版可用' },
    ],
  };
}

export async function convertWordToPdf(
  input: { filePath?: string | null; bytes?: Uint8Array; fileName: string },
  engine?: string,
): Promise<WordConvertResult> {
  if (!isTauriEnvironment()) {
    throw new Error('Word 转 PDF 需要桌面原生环境（Microsoft Word / WPS / LibreOffice）。');
  }
  const preferred = engine && engine !== 'auto' ? engine : null;
  const resp = input.filePath
    ? await invokeTauri<{
        bytesBase64: string;
        engineUsed: string;
        pageCount: number;
        fileSizeBytes: number;
      }>('word_file_to_pdf', { inputPath: input.filePath, engine: preferred })
    : await invokeTauri<{
        bytesBase64: string;
        engineUsed: string;
        pageCount: number;
        fileSizeBytes: number;
      }>('word_bytes_to_pdf', {
        bytesBase64: bytesToBase64(input.bytes ?? new Uint8Array(0)),
        fileName: input.fileName,
        engine: preferred,
      });

  return {
    bytes: base64ToBytes(resp.bytesBase64),
    engineUsed: resp.engineUsed,
    pageCount: resp.pageCount,
    fileSizeBytes: resp.fileSizeBytes,
  };
}

export async function interleavePdfs(
  inputs: Uint8Array[],
  reverseEvenInputs = false,
): Promise<Uint8Array> {
  if (isTauriEnvironment()) {
    try {
      const b64 = await invokeTauri<string>('interleave_pdfs', {
        inputsBase64: inputs.map(bytesToBase64),
        reverseEvenInputs,
      });
      return base64ToBytes(b64);
    } catch {
      // Fallback to pdf-lib
    }
  }
  if (inputs.length === 0) {
    throw new Error('interleavePdfs requires at least one PDF');
  }
  const docs = await Promise.all(inputs.map((b) => PDFDocument.load(b, { ignoreEncryption: true })));
  const orders = docs.map((doc, idx) => {
    const indices = doc.getPageIndices();
    return reverseEvenInputs && idx % 2 === 1 ? [...indices].reverse() : indices;
  });
  const maxPages = Math.max(0, ...orders.map((o) => o.length));
  const out = await PDFDocument.create();
  for (let round = 0; round < maxPages; round++) {
    for (let i = 0; i < docs.length; i++) {
      const pageIdx = orders[i][round];
      if (pageIdx !== undefined) {
        const [copied] = await out.copyPages(docs[i], [pageIdx]);
        out.addPage(copied);
      }
    }
  }
  return out.save();
}
