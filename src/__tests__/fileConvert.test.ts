import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import {
  classifyConvertibleFile,
  guessImageMimeType,
  isRustNativeImage,
  kindBadgeLabel,
  partitionDroppedFiles,
  stripFileExtension,
} from '@/components/tools/fileConvertUtils';
import {
  decodeTextBytes,
  parseCsvRows,
  parseHtmlBlocks,
  parseMarkdownBlocks,
} from '@/components/tools/textToPdf';
import { ConvertExportModal } from '@/components/tools/ConvertExportModal';
import { HomeView } from '@/components/shell/HomeView';
import * as tauriBridge from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';

describe('fileConvertUtils', () => {
  it('classifies Office, image, and text/web extensions accurately', () => {
    expect(classifyConvertibleFile('report.DOCX')).toBe('word');
    expect(classifyConvertibleFile('notes.rtf')).toBe('word');
    expect(classifyConvertibleFile('book.odt')).toBe('word');
    expect(classifyConvertibleFile('sheet.xlsx')).toBe('excel');
    expect(classifyConvertibleFile('legacy.xls')).toBe('excel');
    expect(classifyConvertibleFile('macro.xlsm')).toBe('excel');
    expect(classifyConvertibleFile('calc.ods')).toBe('excel');
    expect(classifyConvertibleFile('deck.pptx')).toBe('ppt');
    expect(classifyConvertibleFile('slides.ppsx')).toBe('ppt');
    expect(classifyConvertibleFile('pres.odp')).toBe('ppt');
    expect(classifyConvertibleFile('data.csv')).toBe('csv');
    expect(classifyConvertibleFile('readme.md')).toBe('markdown');
    expect(classifyConvertibleFile('page.htm')).toBe('html');
    expect(classifyConvertibleFile('log.txt')).toBe('text');
    expect(classifyConvertibleFile('photo.tiff')).toBe('image');
    expect(classifyConvertibleFile('scan.bmp')).toBe('image');
    expect(classifyConvertibleFile('anim.gif')).toBe('image');
    expect(classifyConvertibleFile('icon.ico')).toBe('image');
    expect(classifyConvertibleFile('vector.svg')).toBe('image');
    expect(classifyConvertibleFile('archive.zip')).toBeNull();
    expect(classifyConvertibleFile('already.pdf')).toBeNull();
  });

  it('distinguishes rust-native image formats from SVG', () => {
    expect(isRustNativeImage('a.png')).toBe(true);
    expect(isRustNativeImage('a.bmp')).toBe(true);
    expect(isRustNativeImage('a.gif')).toBe(true);
    expect(isRustNativeImage('a.tif')).toBe(true);
    expect(isRustNativeImage('a.tiff')).toBe(true);
    expect(isRustNativeImage('a.ico')).toBe(true);
    expect(isRustNativeImage('a.svg')).toBe(false);
    expect(guessImageMimeType('pic.tiff')).toBe('image/tiff');
    expect(guessImageMimeType('logo.svg')).toBe('image/svg+xml');
    expect(stripFileExtension('my.report.xlsx')).toBe('my.report');
    expect(kindBadgeLabel('excel', true)).toBe('Excel');
    expect(kindBadgeLabel('image', false)).toBe('Image');
  });

  it('partitions dropped files into PDFs, convertibles, and unsupported', () => {
    const pdf = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' });
    const docx = new File(['doc'], 'b.docx', { type: 'application/octet-stream' });
    const md = new File(['# hi'], 'c.md', { type: 'text/markdown' });
    const bmp = new File(['bmp'], 'd.bmp', { type: 'image/bmp' });
    const zip = new File(['zip'], 'e.zip', { type: 'application/zip' });

    const res = partitionDroppedFiles([pdf, docx, md, bmp, zip]);
    expect(res.pdfs.map((f) => f.name)).toEqual(['a.pdf']);
    expect(res.convertibles.map((c) => [c.file.name, c.kind])).toEqual([
      ['b.docx', 'word'],
      ['c.md', 'markdown'],
      ['d.bmp', 'image'],
    ]);
    expect(res.unsupported.map((f) => f.name)).toEqual(['e.zip']);
  });
});

describe('textToPdf parsers', () => {
  it('decodes UTF-8 with BOM and UTF-16LE text bytes', () => {
    const bomUtf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('你好 PDF')]);
    expect(decodeTextBytes(bomUtf8)).toBe('你好 PDF');

    const utf16le = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]);
    expect(decodeTextBytes(utf16le)).toBe('AB');
  });

  it('parses RFC-4180 CSV with quotes, commas, and newlines', () => {
    const csv = '\uFEFFName,Note,Count\r\n"Alice, A.","Line 1\nLine 2",10\r\n"Bob ""B""",ok,20\r\n';
    expect(parseCsvRows(csv)).toEqual([
      ['Name', 'Note', 'Count'],
      ['Alice, A.', 'Line 1\nLine 2', '10'],
      ['Bob "B"', 'ok', '20'],
    ]);
  });

  it('parses Markdown headings, lists, quotes, code blocks, hr, and tables', () => {
    const md = [
      '# Title',
      '',
      'A **bold** paragraph.',
      '',
      '> Quoted line',
      '',
      '- Item 1',
      '2. Item 2',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '---',
    ].join('\n');
    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'list_item',
      'list_item',
      'code',
      'table',
      'hr',
    ]);
    expect(blocks[1]).toEqual({ kind: 'paragraph', text: 'A bold paragraph.' });
    expect(blocks[6]).toEqual({
      kind: 'table',
      rows: [
        ['A', 'B'],
        ['1', '2'],
      ],
      hasHeader: true,
    });
  });

  it('sanitizes HTML by stripping script, style, and iframe tags', () => {
    const html = `
      <html>
        <head><style>body { color: red; }</style><title>Hidden</title></head>
        <body>
          <script>window.__pwned = true;</script>
          <iframe src="https://example.com"></iframe>
          <h1>Report</h1>
          <p>Safe <strong>text</strong></p>
          <ul><li>One</li><li>Two</li></ul>
          <table><tr><th>K</th><th>V</th></tr><tr><td>a</td><td>b</td></tr></table>
        </body>
      </html>
    `;
    const blocks = parseHtmlBlocks(html);
    expect(blocks.some((b) => b.kind === 'heading' && b.text === 'Report')).toBe(true);
    expect(blocks.some((b) => b.kind === 'paragraph' && b.text === 'Safe text')).toBe(true);
    expect(blocks.filter((b) => b.kind === 'list_item')).toHaveLength(2);
    expect(blocks.some((b) => b.kind === 'table')).toBe(true);
    const allText = JSON.stringify(blocks);
    expect(allText).not.toContain('__pwned');
    expect(allText).not.toContain('color: red');
    expect(allText).not.toContain('example.com');
  });
});

describe('Unified Files → PDF UI & HomeView dropzone', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders unified Files → PDF tab with seeded mixed files and Office engine statuses', async () => {
    vi.spyOn(tauriBridge, 'detectOfficeConverters').mockResolvedValue({
      word: { availableEngines: ['word'], defaultEngine: 'word', details: [] },
      excel: { availableEngines: ['excel'], defaultEngine: 'excel', details: [] },
      ppt: { availableEngines: ['powerpoint'], defaultEngine: 'powerpoint', details: [] },
      libreofficeAvailable: true,
      libreofficePath: 'C:/Program Files/LibreOffice/program/soffice.exe',
    });

    useAppStore.setState({ locale: 'en-US', tabs: [], activeTabId: null });
    render(
      createElement(ConvertExportModal, {
        open: true,
        initialTab: 'files_to_pdf',
        initialFiles: [
          {
            name: 'budget.xlsx',
            filePath: null,
            bytes: new Uint8Array([1, 2, 3]),
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            kind: 'excel',
          },
          {
            name: 'notes.md',
            filePath: null,
            bytes: new TextEncoder().encode('# Notes'),
            mimeType: 'text/markdown',
            kind: 'markdown',
          },
        ],
      }),
    );

    await waitFor(() => {
      expect(screen.getByText('budget.xlsx')).toBeTruthy();
      expect(screen.getByText('notes.md')).toBeTruthy();
    });
    expect(screen.getAllByText('Excel').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('MD')).toBeTruthy();
    expect(screen.getByText('Convert & Merge')).toBeTruthy();
  });

  it('allows dropping convertible non-PDF files directly on HomeView', () => {
    useAppStore.setState({ locale: 'en-US', tabs: [], activeTabId: null });
    const onDropFiles = vi.fn();
    render(createElement(HomeView, { recentFiles: [], onDropFiles }));

    const dropzone = screen.getByTestId('home-dropzone');
    const docx = new File(['x'], 'proposal.docx', { type: 'application/octet-stream' });
    const md = new File(['# hi'], 'summary.md', { type: 'text/markdown' });

    fireEvent.drop(dropzone, { dataTransfer: { files: [docx, md] } });
    expect(onDropFiles).toHaveBeenCalledTimes(1);
    expect(onDropFiles.mock.calls[0][0].map((f: File) => f.name)).toEqual([
      'proposal.docx',
      'summary.md',
    ]);
  });
});
