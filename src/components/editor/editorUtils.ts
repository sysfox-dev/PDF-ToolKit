import type { LinkItem, PdfPoint, PdfRect } from '@/types/pdf';
import { clamp01 } from '@/components/annotations/annotationUtils';

export const EDITOR_FONT_FAMILIES = [
  { value: 'Helvetica', label: 'Helvetica (Sans)' },
  { value: 'Times-Roman', label: 'Times Roman (Serif)' },
  { value: 'Courier', label: 'Courier (Mono)' },
];

export type EditorResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export function createEditorId(prefix = 'edit'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Resizes a normalized rect with optional aspect-ratio locking.
 */
export function resizeEditorRect(
  rect: PdfRect,
  handle: EditorResizeHandle,
  dx: number,
  dy: number,
  options: { lockAspect?: boolean; pageAspect?: number; minSize?: number } = {},
): PdfRect {
  const { lockAspect = false, pageAspect = 595.28 / 841.89, minSize = 0.025 } = options;
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;

  if (handle.includes('w')) left = Math.min(right - minSize, clamp01(left + dx));
  if (handle.includes('e')) right = Math.max(left + minSize, clamp01(right + dx));
  if (handle.includes('n')) top = Math.min(bottom - minSize, clamp01(top + dy));
  if (handle.includes('s')) bottom = Math.max(top + minSize, clamp01(bottom + dy));

  let width = right - left;
  let height = bottom - top;

  if (lockAspect && rect.height > 0 && rect.width > 0) {
    // Visual ratio in screen space
    const visualRatio = (rect.width * pageAspect) / rect.height;
    if (handle === 'n' || handle === 's') {
      width = clamp01((height * visualRatio) / pageAspect);
    } else {
      height = clamp01((width * pageAspect) / visualRatio);
    }
    if (left + width > 1) width = 1 - left;
    if (top + height > 1) height = 1 - top;
  }

  return { x: left, y: top, width: Math.max(minSize, width), height: Math.max(minSize, height) };
}

/**
 * Samples the underlying PDF page canvas color at a normalized point so text edit masks
 * cleanly match non-white/tinted/scanned backgrounds. Falls back to '#FFFFFF'.
 */
export function sampleBackgroundColorFromCanvas(
  overlayEl: HTMLElement | null,
  point: PdfPoint,
): string {
  try {
    const parent = overlayEl?.parentElement;
    const canvas = parent?.querySelector('canvas');
    if (!canvas || canvas.width === 0 || canvas.height === 0) return '#FFFFFF';
    const ctx = canvas.getContext('2d');
    if (!ctx) return '#FFFFFF';
    const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(point.x * canvas.width)));
    const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(point.y * canvas.height)));
    const d = ctx.getImageData(px, py, 1, 1).data;
    if (d[3] < 20) return '#FFFFFF';
    const toHex = (v: number) => v.toString(16).padStart(2, '0');
    return `#${toHex(d[0])}${toHex(d[1])}${toHex(d[2])}`.toUpperCase();
  } catch {
    return '#FFFFFF';
  }
}

/**
 * Normalizes a link URL or email string for valid PDF annotation output.
 */
export function normalizeLinkTarget(targetType: LinkItem['targetType'], value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (targetType === 'url') {
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }
  if (targetType === 'email') {
    return trimmed.replace(/^mailto:/i, '');
  }
  const pageNum = parseInt(trimmed, 10);
  return Number.isFinite(pageNum) && pageNum >= 1 ? String(pageNum) : '1';
}

/**
 * Validates a link target value.
 */
export function validateLinkTarget(
  targetType: LinkItem['targetType'],
  value: string,
  pageCount = 1,
): { valid: boolean; normalized: string } {
  const normalized = normalizeLinkTarget(targetType, value);
  if (!normalized) return { valid: false, normalized: '' };
  if (targetType === 'url') {
    try {
      const u = new URL(normalized);
      return { valid: u.protocol === 'http:' || u.protocol === 'https:', normalized };
    } catch {
      return { valid: false, normalized };
    }
  }
  if (targetType === 'email') {
    return { valid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized), normalized };
  }
  const num = Number(normalized);
  return { valid: Number.isInteger(num) && num >= 1 && num <= Math.max(1, pageCount), normalized };
}

/**
 * Reads an uploaded image file as a data URL, converting WebP to PNG so pdf-lib embeds cleanly.
 */
export async function readImageFileForInsert(file: File): Promise<{
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  aspectRatio: number;
}> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Failed to read image'));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });

  const dims = await new Promise<{ width: number; height: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.width || 1, height: img.height || 1 });
    img.onerror = () => resolve({ width: 1, height: 1 });
    img.src = rawUrl;
  });

  const aspectRatio = dims.width / Math.max(1, dims.height);

  if (file.type === 'image/jpeg' || file.type === 'image/jpg') {
    return { dataUrl: rawUrl, mimeType: 'image/jpeg', aspectRatio };
  }
  if (file.type === 'image/png') {
    return { dataUrl: rawUrl, mimeType: 'image/png', aspectRatio };
  }

  // Convert WebP (or other bitmap) to PNG for universal pdf-lib embedding
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = rawUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      return { dataUrl: canvas.toDataURL('image/png'), mimeType: 'image/png', aspectRatio };
    }
  } catch {
    // Fallback to raw data URL
  }
  return { dataUrl: rawUrl, mimeType: 'image/webp', aspectRatio };
}
