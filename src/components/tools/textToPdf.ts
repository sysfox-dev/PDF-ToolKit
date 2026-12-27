import type { ImagesToPdfOptions } from '@/types/pdf';
import { imagesToPdfWithOptions } from '@/lib/tauri-bridge';
import type { ConvertibleFileKind } from './fileConvertUtils';

export type TextDocBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list_item'; bullet: string; text: string; indent: number }
  | { kind: 'quote'; text: string }
  | { kind: 'code'; lines: string[] }
  | { kind: 'table'; rows: string[][]; hasHeader: boolean }
  | { kind: 'hr' };

export interface TextToPdfOptions {
  pageSize?: 'a4' | 'letter';
  orientation?: 'portrait' | 'landscape';
  marginPt?: number;
  dpi?: number;
  title?: string;
}

const MAX_PAGES_GUARD = 200;
const CJK_FONT_STACK =
  '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Segoe UI", system-ui, sans-serif';
const MONO_FONT_STACK =
  '"Cascadia Mono", "Consolas", "SFMono-Regular", "Menlo", "Microsoft YaHei", monospace';

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

/** RFC-4180 compliant CSV parser handling quoted fields, escaped quotes, and embedded newlines. */
export function parseCsvRows(input: string): string[][] {
  const src = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  // Drop trailing blank lines
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) {
    rows.pop();
  }
  return rows;
}

export function parsePlainTextBlocks(input: string): TextDocBlock[] {
  const normalized = input.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) {
    return [{ kind: 'paragraph', text: '' }];
  }
  const lines = normalized.split('\n');
  return [{ kind: 'code', lines: lines.map((line) => line.replace(/\t/g, '    ')) }];
}

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => stripInlineMarkdown(cell.trim()));
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed) && trimmed.includes('-');
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '[$1]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

export function parseMarkdownBlocks(input: string): TextDocBlock[] {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const blocks: TextDocBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const fence = trimmed.slice(0, 3);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i].replace(/\t/g, '    '));
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', lines: codeLines.length ? codeLines : [''] });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3 | 4,
        text: stripInlineMarkdown(headingMatch[2].trim()),
      });
      i++;
      continue;
    }

    // Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1])
    ) {
      const header = splitMarkdownTableRow(raw);
      const rows: string[][] = [header];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitMarkdownTableRow(lines[i]));
        i++;
      }
      blocks.push({ kind: 'table', rows, hasHeader: true });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(stripInlineMarkdown(lines[i].trim().replace(/^>\s?/, '')));
        i++;
      }
      blocks.push({ kind: 'quote', text: quoteLines.join(' ') });
      continue;
    }

    // Bullet / ordered list item
    const bulletMatch = /^(\s*)([-*+])\s+(.*)$/.exec(raw);
    const orderedMatch = /^(\s*)(\d+[.)])\s+(.*)$/.exec(raw);
    if (bulletMatch) {
      blocks.push({
        kind: 'list_item',
        bullet: '•',
        text: stripInlineMarkdown(bulletMatch[3].trim()),
        indent: Math.min(3, Math.floor(bulletMatch[1].length / 2)),
      });
      i++;
      continue;
    }
    if (orderedMatch) {
      blocks.push({
        kind: 'list_item',
        bullet: orderedMatch[2],
        text: stripInlineMarkdown(orderedMatch[3].trim()),
        indent: Math.min(3, Math.floor(orderedMatch[1].length / 2)),
      });
      i++;
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith('#') ||
        curTrim.startsWith('```') ||
        curTrim.startsWith('~~~') ||
        curTrim.startsWith('>') ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^\s*([-*+]|\d+[.)])\s+/.test(cur) ||
        (curTrim.includes('|') &&
          i + 1 < lines.length &&
          isMarkdownTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(stripInlineMarkdown(curTrim));
      i++;
    }
    blocks.push({ kind: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks.length > 0 ? blocks : [{ kind: 'paragraph', text: '' }];
}

const SKIPPED_HTML_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'HEAD',
  'META',
  'LINK',
  'TITLE',
]);

/** Safely extracts structured blocks from HTML via DOMParser without executing scripts or fetching resources. */
export function parseHtmlBlocks(html: string): TextDocBlock[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks: TextDocBlock[] = [];

  const collectText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    if (SKIPPED_HTML_TAGS.has(el.tagName)) return '';
    if (el.tagName === 'BR') return '\n';
    let out = '';
    for (const child of Array.from(el.childNodes)) {
      out += collectText(child);
    }
    return out;
  };

  const walk = (node: Node, listIndent = 0) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (txt) blocks.push({ kind: 'paragraph', text: txt });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.tagName;
    if (SKIPPED_HTML_TAGS.has(tag)) return;

    if (tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4') {
      const text = collectText(el).replace(/\s+/g, ' ').trim();
      if (text) {
        blocks.push({
          kind: 'heading',
          level: Number(tag[1]) as 1 | 2 | 3 | 4,
          text,
        });
      }
      return;
    }
    if (tag === 'HR') {
      blocks.push({ kind: 'hr' });
      return;
    }
    if (tag === 'PRE') {
      const text = collectText(el).replace(/\r\n?/g, '\n');
      blocks.push({ kind: 'code', lines: text.split('\n') });
      return;
    }
    if (tag === 'BLOCKQUOTE') {
      const text = collectText(el).replace(/\s+/g, ' ').trim();
      if (text) blocks.push({ kind: 'quote', text });
      return;
    }
    if (tag === 'TABLE') {
      const rows: string[][] = [];
      let hasHeader = false;
      const trs = Array.from(el.querySelectorAll('tr'));
      trs.forEach((tr, rowIdx) => {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        if (cells.length === 0) return;
        if (rowIdx === 0 && cells.some((c) => c.tagName === 'TH')) {
          hasHeader = true;
        }
        rows.push(cells.map((c) => collectText(c).replace(/\s+/g, ' ').trim()));
      });
      if (rows.length > 0) {
        blocks.push({ kind: 'table', rows, hasHeader });
      }
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      let itemIndex = 1;
      for (const child of Array.from(el.children)) {
        if (child.tagName === 'LI') {
          const textParts: string[] = [];
          const nestedLists: Element[] = [];
          for (const liChild of Array.from(child.childNodes)) {
            if (
              liChild.nodeType === Node.ELEMENT_NODE &&
              ((liChild as Element).tagName === 'UL' || (liChild as Element).tagName === 'OL')
            ) {
              nestedLists.push(liChild as Element);
            } else {
              textParts.push(collectText(liChild));
            }
          }
          const txt = textParts.join('').replace(/\s+/g, ' ').trim();
          if (txt) {
            blocks.push({
              kind: 'list_item',
              bullet: tag === 'OL' ? `${itemIndex}.` : '•',
              text: txt,
              indent: Math.min(3, listIndent),
            });
            itemIndex++;
          }
          for (const nested of nestedLists) {
            walk(nested, listIndent + 1);
          }
        }
      }
      return;
    }
    if (tag === 'P') {
      const text = collectText(el).replace(/[ \t]+/g, ' ').trim();
      if (text) blocks.push({ kind: 'paragraph', text });
      return;
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child, listIndent);
    }
  };

  if (doc.body) {
    walk(doc.body, 0);
  }
  return blocks.length > 0 ? blocks : [{ kind: 'paragraph', text: '' }];
}

export function parseDocumentToBlocks(
  kind: ConvertibleFileKind,
  rawText: string,
): TextDocBlock[] {
  if (kind === 'markdown') return parseMarkdownBlocks(rawText);
  if (kind === 'html') return parseHtmlBlocks(rawText);
  if (kind === 'csv') {
    const rows = parseCsvRows(rawText);
    return rows.length > 0
      ? [{ kind: 'table', rows, hasHeader: true }]
      : [{ kind: 'paragraph', text: '' }];
  }
  return parsePlainTextBlocks(rawText);
}

function wrapTextToLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  if (!text) return [''];
  const paragraphs = text.split('\n');
  const out: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      out.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const candidate = current + ch;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        // Prefer breaking at a nearby space for Latin words
        const lastSpace = current.lastIndexOf(' ');
        if (lastSpace > current.length * 0.45 && ch !== ' ') {
          out.push(current.slice(0, lastSpace));
          current = current.slice(lastSpace + 1) + ch;
        } else {
          out.push(current);
          current = ch === ' ' ? '' : ch;
        }
      } else {
        current = candidate;
      }
    }
    out.push(current);
  }
  return out;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png', 1),
  );
  if (!blob) throw new Error('Failed to render document page to PNG.');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Renders structured blocks (from TXT / Markdown / HTML / CSV) into paginated PNG pages
 * and combines them into a PDF via `imagesToPdfWithOptions`. Works offline without Office.
 */
export async function renderBlocksToPdf(
  blocks: TextDocBlock[],
  options: TextToPdfOptions = {},
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const pageSize = options.pageSize ?? 'a4';
  const orientation = options.orientation ?? 'portrait';
  const marginPt = Math.max(20, options.marginPt ?? 42);
  const dpi = options.dpi ?? 144;
  const scale = dpi / 72;

  const baseW = pageSize === 'letter' ? 612 : 595.28;
  const baseH = pageSize === 'letter' ? 792 : 841.89;
  const pageWpt = orientation === 'landscape' ? baseH : baseW;
  const pageHpt = orientation === 'landscape' ? baseW : baseH;

  const canvasW = Math.round(pageWpt * scale);
  const canvasH = Math.round(pageHpt * scale);
  const padX = marginPt * scale;
  const padY = marginPt * scale;
  const contentW = Math.max(100, canvasW - padX * 2);
  const bottomLimit = canvasH - padY - 16 * scale;

  const canvases: HTMLCanvasElement[] = [];
  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D;
  let cursorY = padY;

  const startNewPage = () => {
    if (canvases.length >= MAX_PAGES_GUARD) {
      throw new Error(`Document exceeds maximum offline render limit of ${MAX_PAGES_GUARD} pages.`);
    }
    canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context unavailable.');
    ctx = context;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.textBaseline = 'top';
    canvases.push(canvas);
    cursorY = padY;
  };

  startNewPage();

  const ensureSpace = (needed: number) => {
    if (cursorY > padY && cursorY + needed > bottomLimit) {
      startNewPage();
    }
  };

  for (const block of blocks) {
    if (block.kind === 'hr') {
      ensureSpace(16 * scale);
      cursorY += 6 * scale;
      ctx!.strokeStyle = '#cbd5e1';
      ctx!.lineWidth = Math.max(1, 0.8 * scale);
      ctx!.beginPath();
      ctx!.moveTo(padX, cursorY);
      ctx!.lineTo(padX + contentW, cursorY);
      ctx!.stroke();
      cursorY += 10 * scale;
      continue;
    }

    if (block.kind === 'heading') {
      const sizes = { 1: 18, 2: 14.5, 3: 12.5, 4: 11 };
      const pt = sizes[block.level];
      const lineH = pt * 1.45 * scale;
      ctx!.font = `700 ${pt * scale}px ${CJK_FONT_STACK}`;
      const lines = wrapTextToLines(ctx!, block.text, contentW);
      ensureSpace(lineH * Math.min(lines.length, 2) + 8 * scale);
      if (cursorY > padY) cursorY += (block.level === 1 ? 10 : 7) * scale;
      ctx!.fillStyle = '#0f172a';
      for (const line of lines) {
        ensureSpace(lineH);
        ctx!.fillText(line, padX, cursorY);
        cursorY += lineH;
      }
      if (block.level <= 2) {
        ctx!.strokeStyle = '#e2e8f0';
        ctx!.lineWidth = Math.max(1, 0.75 * scale);
        ctx!.beginPath();
        ctx!.moveTo(padX, cursorY + 2 * scale);
        ctx!.lineTo(padX + contentW, cursorY + 2 * scale);
        ctx!.stroke();
        cursorY += 6 * scale;
      }
      cursorY += 5 * scale;
      continue;
    }

    if (block.kind === 'paragraph') {
      const pt = 10.2;
      const lineH = pt * 1.55 * scale;
      ctx!.font = `400 ${pt * scale}px ${CJK_FONT_STACK}`;
      ctx!.fillStyle = '#1e293b';
      const lines = wrapTextToLines(ctx!, block.text, contentW);
      for (const line of lines) {
        ensureSpace(lineH);
        ctx!.fillText(line, padX, cursorY);
        cursorY += lineH;
      }
      cursorY += 6 * scale;
      continue;
    }

    if (block.kind === 'quote') {
      const pt = 9.8;
      const lineH = pt * 1.55 * scale;
      const indent = 12 * scale;
      ctx!.font = `400 ${pt * scale}px ${CJK_FONT_STACK}`;
      const lines = wrapTextToLines(ctx!, block.text, contentW - indent - 6 * scale);
      const barTopPadding = 2 * scale;
      for (const line of lines) {
        ensureSpace(lineH);
        ctx!.fillStyle = '#cbd5e1';
        ctx!.fillRect(padX, cursorY - barTopPadding, 3 * scale, lineH + barTopPadding);
        ctx!.fillStyle = '#475569';
        ctx!.fillText(line, padX + indent, cursorY);
        cursorY += lineH;
      }
      cursorY += 7 * scale;
      continue;
    }

    if (block.kind === 'list_item') {
      const pt = 10;
      const lineH = pt * 1.52 * scale;
      const baseIndent = (block.indent * 14 + 4) * scale;
      const textIndent = baseIndent + 14 * scale;
      ctx!.font = `400 ${pt * scale}px ${CJK_FONT_STACK}`;
      ctx!.fillStyle = '#1e293b';
      const lines = wrapTextToLines(ctx!, block.text, contentW - textIndent);
      ensureSpace(lineH);
      ctx!.fillText(block.bullet, padX + baseIndent, cursorY);
      for (const line of lines) {
        ensureSpace(lineH);
        ctx!.fillText(line, padX + textIndent, cursorY);
        cursorY += lineH;
      }
      cursorY += 3 * scale;
      continue;
    }

    if (block.kind === 'code') {
      const pt = 8.8;
      const lineH = pt * 1.48 * scale;
      const boxPad = 7 * scale;
      ctx!.font = `400 ${pt * scale}px ${MONO_FONT_STACK}`;
      const wrapped: string[] = [];
      for (const rawLine of block.lines) {
        wrapped.push(...wrapTextToLines(ctx!, rawLine, contentW - boxPad * 2));
      }
      for (const line of wrapped) {
        ensureSpace(lineH + 2 * scale);
        ctx!.fillStyle = '#f8fafc';
        ctx!.fillRect(padX, cursorY - 1 * scale, contentW, lineH + 2 * scale);
        ctx!.fillStyle = '#0f172a';
        ctx!.fillText(line, padX + boxPad, cursorY);
        cursorY += lineH;
      }
      cursorY += 8 * scale;
      continue;
    }

    if (block.kind === 'table') {
      const colCount = Math.max(1, ...block.rows.map((r) => r.length));
      const colW = contentW / colCount;
      const pt = Math.max(7.2, Math.min(9.5, colCount > 8 ? 7.4 : colCount > 5 ? 8.3 : 9.2));
      const cellPadX = 4.5 * scale;
      const cellPadY = 4 * scale;
      const lineH = pt * 1.38 * scale;

      for (let rIdx = 0; rIdx < block.rows.length; rIdx++) {
        const row = block.rows[rIdx];
        const isHeader = block.hasHeader && rIdx === 0;
        ctx!.font = `${isHeader ? 600 : 400} ${pt * scale}px ${CJK_FONT_STACK}`;

        const wrappedCells: string[][] = [];
        let maxLines = 1;
        for (let c = 0; c < colCount; c++) {
          const val = row[c] ?? '';
          const lines = wrapTextToLines(ctx!, val, Math.max(18, colW - cellPadX * 2));
          wrappedCells.push(lines);
          if (lines.length > maxLines) maxLines = lines.length;
        }
        const rowH = maxLines * lineH + cellPadY * 2;
        ensureSpace(rowH);

        if (isHeader) {
          ctx!.fillStyle = '#f1f5f9';
          ctx!.fillRect(padX, cursorY, contentW, rowH);
        } else if (rIdx % 2 === 0) {
          ctx!.fillStyle = '#fafbfc';
          ctx!.fillRect(padX, cursorY, contentW, rowH);
        }

        ctx!.strokeStyle = '#cbd5e1';
        ctx!.lineWidth = Math.max(0.75, 0.55 * scale);
        ctx!.strokeRect(padX, cursorY, contentW, rowH);

        for (let c = 0; c < colCount; c++) {
          const x = padX + c * colW;
          if (c > 0) {
            ctx!.beginPath();
            ctx!.moveTo(x, cursorY);
            ctx!.lineTo(x, cursorY + rowH);
            ctx!.stroke();
          }
          ctx!.fillStyle = isHeader ? '#0f172a' : '#334155';
          const lines = wrappedCells[c];
          for (let li = 0; li < lines.length; li++) {
            ctx!.fillText(lines[li], x + cellPadX, cursorY + cellPadY + li * lineH);
          }
        }
        cursorY += rowH;
      }
      cursorY += 8 * scale;
    }
  }

  // Footer page numbers
  const totalPages = canvases.length;
  for (let p = 0; p < totalPages; p++) {
    const fCtx = canvases[p].getContext('2d');
    if (!fCtx) continue;
    fCtx.font = `400 ${8.5 * scale}px ${CJK_FONT_STACK}`;
    fCtx.fillStyle = '#64748b';
    fCtx.textBaseline = 'bottom';
    const label = `${p + 1} / ${totalPages}`;
    const labelW = fCtx.measureText(label).width;
    fCtx.fillText(label, canvasW - padX - labelW, canvasH - padY * 0.45);
    if (options.title) {
      fCtx.fillText(options.title.slice(0, 60), padX, canvasH - padY * 0.45);
    }
  }

  const pagePngs: Uint8Array[] = [];
  for (const pageCanvas of canvases) {
    pagePngs.push(await canvasToPngBytes(pageCanvas));
  }

  const pdfOpts: ImagesToPdfOptions = {
    pageSize,
    orientation,
    margin: 0,
  };
  const pdfBytes = await imagesToPdfWithOptions(
    pagePngs.map((bytes) => ({ bytes, mimeType: 'image/png' })),
    pdfOpts,
  );
  return { bytes: pdfBytes, pageCount: totalPages };
}

export async function convertTextBytesToPdf(
  bytes: Uint8Array,
  kind: ConvertibleFileKind,
  fileName: string,
  options: TextToPdfOptions = {},
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const raw = decodeTextBytes(bytes);
  const blocks = parseDocumentToBlocks(kind, raw);
  return renderBlocksToPdf(blocks, {
    ...options,
    title: options.title ?? fileName,
  });
}
