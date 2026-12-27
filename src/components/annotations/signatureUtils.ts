export const SIGNATURE_LIBRARY_STORAGE_KEY = 'pdf-toolkit.signature-library.v1';

export interface SavedSignatureItem {
  id: string;
  dataUrl: string;
  kind: 'draw' | 'type' | 'image';
  label?: string;
  createdAt: number;
}

export interface SignatureFontStyle {
  id: string;
  labelZh: string;
  labelEn: string;
  fontFamily: string;
  fontStyle: string;
  fontWeight: number;
}

export const SIGNATURE_FONT_STYLES: SignatureFontStyle[] = [
  {
    id: 'cursive-classic',
    labelZh: '手写连笔',
    labelEn: 'Classic Script',
    fontFamily: '"Brush Script MT", "Segoe Script", "Apple Chancery", cursive',
    fontStyle: 'italic',
    fontWeight: 400,
  },
  {
    id: 'serif-formal',
    labelZh: '典雅衬线',
    labelEn: 'Formal Serif',
    fontFamily: '"Palatino Linotype", "Book Antiqua", Georgia, serif',
    fontStyle: 'italic',
    fontWeight: 600,
  },
  {
    id: 'calligraphy',
    labelZh: '钢笔行书',
    labelEn: 'Calligraphy',
    fontFamily: '"Lucida Handwriting", "Kaiti SC", "STKaiti", cursive',
    fontStyle: 'normal',
    fontWeight: 500,
  },
  {
    id: 'minimal-signed',
    labelZh: '现代简签',
    labelEn: 'Modern Minimal',
    fontFamily: '"Georgia", "Times New Roman", serif',
    fontStyle: 'normal',
    fontWeight: 700,
  },
];

export const SIGNATURE_COLOR_PRESETS = ['#111827', '#1E3A8A', '#0F766E', '#991B1B'];

export interface PixelBufferLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface ProcessSignatureResult {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  cropBox: { x: number; y: number; width: number; height: number } | null;
}

/**
 * Pure pixel processor for uploaded signature images:
 * - Optionally removes near-white / bright background pixels (alpha -> 0)
 * - Optionally detects tight non-transparent bounding box for auto-crop
 */
export function processSignatureImageData(
  source: PixelBufferLike,
  options: { removeWhiteBg?: boolean; whiteThreshold?: number; autoCrop?: boolean } = {},
): ProcessSignatureResult {
  const { removeWhiteBg = true, whiteThreshold = 230, autoCrop = true } = options;
  const { width, height } = source;
  const pixels = new Uint8ClampedArray(source.data);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const a = pixels[idx + 3];

      if (removeWhiteBg && a > 0) {
        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luminance >= whiteThreshold && Math.abs(r - g) < 28 && Math.abs(g - b) < 28) {
          pixels[idx + 3] = 0;
        } else if (luminance >= whiteThreshold - 28 && Math.abs(r - g) < 24 && Math.abs(g - b) < 24) {
          // Soft anti-aliased edge feathering
          const factor = (whiteThreshold - luminance) / 28;
          pixels[idx + 3] = Math.round(a * Math.max(0, Math.min(1, factor)));
        }
      }

      if (pixels[idx + 3] > 10) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const cropBox =
    autoCrop && maxX >= minX && maxY >= minY
      ? {
          x: minX,
          y: minY,
          width: maxX - minX + 1,
          height: maxY - minY + 1,
        }
      : null;

  return { pixels, width, height, cropBox };
}

/**
 * Loads saved signatures from localStorage safely.
 */
export function loadSignatureLibrary(storage?: Storage): SavedSignatureItem[] {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!target) return [];
    const raw = target.getItem(SIGNATURE_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedSignatureItem =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.dataUrl === 'string' &&
        item.dataUrl.startsWith('data:image/'),
    );
  } catch {
    return [];
  }
}

/**
 * Persists saved signatures to localStorage safely.
 */
export function saveSignatureLibrary(items: SavedSignatureItem[], storage?: Storage): void {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!target) return;
    target.setItem(SIGNATURE_LIBRARY_STORAGE_KEY, JSON.stringify(items.slice(0, 20)));
  } catch {
    // Ignore storage quota errors in constrained environments
  }
}

/**
 * Renders a typed signature string into a transparent PNG data URL using an HTML canvas.
 */
export function renderTypedSignatureToDataUrl(
  text: string,
  style: SignatureFontStyle,
  color: string,
): string | null {
  if (typeof document === 'undefined' || !text.trim()) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 520;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let fontSize = 64;
  do {
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
    fontSize -= 2;
  } while (fontSize > 22 && ctx.measureText(text).width > canvas.width - 40);

  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  return canvas.toDataURL('image/png');
}

/**
 * Processes an uploaded image File/data URL into a transparent auto-cropped PNG data URL.
 */
export async function processUploadedSignatureDataUrl(
  dataUrl: string,
  options: { removeWhiteBg?: boolean; whiteThreshold?: number; autoCrop?: boolean; rotationDeg?: number },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = w;
      srcCanvas.height = h;
      const sctx = srcCanvas.getContext('2d');
      if (!sctx) return reject(new Error('Canvas 2D unavailable'));
      sctx.drawImage(img, 0, 0, w, h);

      const imageData = sctx.getImageData(0, 0, w, h);
      const processed = processSignatureImageData(imageData, options);
      const outData = sctx.createImageData(w, h);
      outData.data.set(processed.pixels);
      sctx.putImageData(outData, 0, 0);

      const box = processed.cropBox ?? { x: 0, y: 0, width: w, height: h };
      const pad = 8;
      const outW = box.width + pad * 2;
      const outH = box.height + pad * 2;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const octx = outCanvas.getContext('2d');
      if (!octx) return reject(new Error('Canvas 2D unavailable'));

      if (options.rotationDeg) {
        octx.translate(outW / 2, outH / 2);
        octx.rotate((options.rotationDeg * Math.PI) / 180);
        octx.drawImage(srcCanvas, box.x, box.y, box.width, box.height, -box.width / 2, -box.height / 2, box.width, box.height);
      } else {
        octx.drawImage(srcCanvas, box.x, box.y, box.width, box.height, pad, pad, box.width, box.height);
      }
      resolve(outCanvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Failed to load signature image'));
    img.src = dataUrl;
  });
}

/**
 * Rotates a signature PNG data URL by delta degrees (e.g. 90 or -90) and returns the new PNG data URL.
 */
export async function rotateSignatureDataUrl(dataUrl: string, degrees: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const rad = (degrees * Math.PI) / 180;
      const sin = Math.abs(Math.sin(rad));
      const cos = Math.abs(Math.cos(rad));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * cos + img.height * sin));
      canvas.height = Math.max(1, Math.round(img.width * sin + img.height * cos));
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas 2D unavailable'));
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Failed to rotate signature image'));
    img.src = dataUrl;
  });
}
