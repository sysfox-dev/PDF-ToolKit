export type ConvertibleFileKind =
  | 'image'
  | 'word'
  | 'excel'
  | 'ppt'
  | 'csv'
  | 'text'
  | 'markdown'
  | 'html';

export const IMAGE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'gif',
  'tif',
  'tiff',
  'ico',
  'svg',
] as const;

export const WORD_EXTENSIONS = ['docx', 'doc', 'rtf', 'odt'] as const;
export const EXCEL_EXTENSIONS = ['xlsx', 'xls', 'xlsm', 'ods'] as const;
export const PPT_EXTENSIONS = ['pptx', 'ppt', 'ppsx', 'odp'] as const;
export const CSV_EXTENSIONS = ['csv'] as const;
export const TEXT_EXTENSIONS = ['txt', 'log'] as const;
export const MARKDOWN_EXTENSIONS = ['md', 'markdown'] as const;
export const HTML_EXTENSIONS = ['html', 'htm'] as const;

export const ALL_CONVERTIBLE_EXTENSIONS = [
  ...WORD_EXTENSIONS,
  ...EXCEL_EXTENSIONS,
  ...PPT_EXTENSIONS,
  ...CSV_EXTENSIONS,
  ...IMAGE_EXTENSIONS,
  ...TEXT_EXTENSIONS,
  ...MARKDOWN_EXTENSIONS,
  ...HTML_EXTENSIONS,
] as const;

export const OFFICE_DIALOG_EXTENSIONS = [
  ...WORD_EXTENSIONS,
  ...EXCEL_EXTENSIONS,
  ...PPT_EXTENSIONS,
  ...CSV_EXTENSIONS,
] as const;

export const IMAGE_ACCEPT_ATTR =
  '.png,.jpg,.jpeg,.webp,.bmp,.gif,.tif,.tiff,.ico,.svg,image/*';

export const CONVERTIBLE_ACCEPT_ATTR = ALL_CONVERTIBLE_EXTENSIONS.map((e) => `.${e}`).join(',');

export const OFFICE_ACCEPT_ATTR = OFFICE_DIALOG_EXTENSIONS.map((e) => `.${e}`).join(',');

/** Rust `image` crate natively decodes these formats without browser canvas conversion. */
export const RUST_NATIVE_IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'gif',
  'tif',
  'tiff',
  'ico',
]);

export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function stripFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function isPdfFileName(name: string): boolean {
  return getFileExtension(name) === 'pdf';
}

export function classifyConvertibleFile(name: string): ConvertibleFileKind | null {
  const ext = getFileExtension(name);
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return 'image';
  if ((WORD_EXTENSIONS as readonly string[]).includes(ext)) return 'word';
  if ((EXCEL_EXTENSIONS as readonly string[]).includes(ext)) return 'excel';
  if ((PPT_EXTENSIONS as readonly string[]).includes(ext)) return 'ppt';
  if ((CSV_EXTENSIONS as readonly string[]).includes(ext)) return 'csv';
  if ((TEXT_EXTENSIONS as readonly string[]).includes(ext)) return 'text';
  if ((MARKDOWN_EXTENSIONS as readonly string[]).includes(ext)) return 'markdown';
  if ((HTML_EXTENSIONS as readonly string[]).includes(ext)) return 'html';
  return null;
}

export function isOfficeConvertibleKind(kind: ConvertibleFileKind): kind is 'word' | 'excel' | 'ppt' | 'csv' {
  return kind === 'word' || kind === 'excel' || kind === 'ppt' || kind === 'csv';
}

export function isRustNativeImage(name: string): boolean {
  return RUST_NATIVE_IMAGE_EXTENSIONS.has(getFileExtension(name));
}

export function guessImageMimeType(name: string, fallback = 'image/png'): string {
  const ext = getFileExtension(name);
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'bmp':
      return 'image/bmp';
    case 'gif':
      return 'image/gif';
    case 'tif':
    case 'tiff':
      return 'image/tiff';
    case 'ico':
      return 'image/x-icon';
    case 'svg':
      return 'image/svg+xml';
    default:
      return fallback;
  }
}

export function kindBadgeLabel(kind: ConvertibleFileKind, zh: boolean): string {
  switch (kind) {
    case 'word':
      return 'Word';
    case 'excel':
      return 'Excel';
    case 'ppt':
      return 'PPT';
    case 'csv':
      return 'CSV';
    case 'image':
      return zh ? '图片' : 'Image';
    case 'text':
      return zh ? '文本' : 'TXT';
    case 'markdown':
      return 'MD';
    case 'html':
      return 'HTML';
  }
}

export function kindBadgeColor(kind: ConvertibleFileKind): string {
  switch (kind) {
    case 'word':
      return '#1d4ed8';
    case 'excel':
      return '#15803d';
    case 'ppt':
      return '#c2410c';
    case 'csv':
      return '#0f766e';
    case 'image':
      return '#4f46e5';
    case 'text':
      return '#475569';
    case 'markdown':
      return '#7c3aed';
    case 'html':
      return '#db2777';
  }
}

export function partitionDroppedFiles(files: File[]): {
  pdfs: File[];
  convertibles: Array<{ file: File; kind: ConvertibleFileKind }>;
  unsupported: File[];
} {
  const pdfs: File[] = [];
  const convertibles: Array<{ file: File; kind: ConvertibleFileKind }> = [];
  const unsupported: File[] = [];

  for (const file of files) {
    if (file.type === 'application/pdf' || isPdfFileName(file.name)) {
      pdfs.push(file);
      continue;
    }
    const kind = classifyConvertibleFile(file.name);
    if (kind) {
      convertibles.push({ file, kind });
      continue;
    }
    if (file.type.startsWith('image/')) {
      convertibles.push({ file, kind: 'image' });
      continue;
    }
    unsupported.push(file);
  }
  return { pdfs, convertibles, unsupported };
}

export interface PendingConvertFile {
  name: string;
  filePath: string | null;
  bytes: Uint8Array;
  mimeType: string;
  kind: ConvertibleFileKind;
}
