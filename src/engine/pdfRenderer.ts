import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { loadPdfDocument } from '@/lib/pdfjs';
import type { PageGeometry, PageRotation } from '@/types/pdf';
import { LruBitmapCache, type LruCacheStats, releaseSurface } from './lruCache';

export const RENDER_PRIORITY = {
  VISIBLE: 100,
  ADJACENT: 50,
  PREFETCH: 25,
  THUMBNAIL: 10,
} as const;

export type RenderKind = 'page' | 'thumbnail';

export interface RenderRequest {
  key: string;
  doc: PDFDocumentProxy;
  pageNumber: number; // 1-based
  scale: number;
  rotation: PageRotation;
  dpr?: number;
  priority?: number;
  kind?: RenderKind;
}

export interface RenderedPageResult {
  key: string;
  surface: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  renderMs: number;
  fromCache: boolean;
}

interface QueuedTask {
  request: Required<Pick<RenderRequest, 'key' | 'doc' | 'pageNumber' | 'scale' | 'rotation' | 'dpr' | 'priority' | 'kind'>>;
  resolve: (result: RenderedPageResult) => void;
  reject: (reason?: unknown) => void;
  cancelled: boolean;
}

export class RenderCancelledError extends Error {
  constructor(key: string) {
    super(`Render cancelled for ${key}`);
    this.name = 'RenderCancelledError';
  }
}

export function buildRenderCacheKey(params: {
  docId: string;
  revision: number;
  pageNumber: number;
  scale: number;
  rotation: PageRotation;
  dpr: number;
  kind?: RenderKind;
}): string {
  const kind = params.kind ?? 'page';
  const roundedScale = Math.round(params.scale * 100) / 100;
  const roundedDpr = Math.round(params.dpr * 100) / 100;
  return `${params.docId}:r${params.revision}:${kind}:p${params.pageNumber}:s${roundedScale}:rot${params.rotation}:d${roundedDpr}`;
}

export function clampDevicePixelRatio(rawDpr?: number): number {
  const fallback = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const value = rawDpr ?? fallback;
  return Math.max(1, Math.min(2.5, value));
}

export function getEffectiveRotation(pageRotation: number, viewRotation: PageRotation): PageRotation {
  return ((((pageRotation + viewRotation) % 360) + 360) % 360) as PageRotation;
}

export function getPageDisplayDimensions(
  geometry: PageGeometry,
  scale: number,
  viewRotation: PageRotation = 0,
): { width: number; height: number; rotation: PageRotation } {
  const rotation = getEffectiveRotation(geometry.rotation, viewRotation);
  const swap = rotation === 90 || rotation === 270;
  const baseW = swap ? geometry.height : geometry.width;
  const baseH = swap ? geometry.width : geometry.height;
  return {
    width: Math.max(1, Math.round(baseW * scale)),
    height: Math.max(1, Math.round(baseH * scale)),
    rotation,
  };
}

/**
 * Safely opens a PDF.js document proxy from raw bytes without detaching the caller buffer.
 */
export async function openPdfjsProxy(
  bytes: Uint8Array,
  password?: string,
): Promise<PDFDocumentProxy> {
  const task = loadPdfDocument(bytes, password);
  return task.promise;
}

/**
 * Prioritized PDF.js render queue backed by a bounded LRU cache.
 * Supports cancelling stale RenderTasks on rapid scroll/zoom.
 */
export class PdfRenderEngine {
  readonly cache: LruBitmapCache<HTMLCanvasElement>;
  private readonly maxConcurrent: number;
  private readonly queue: QueuedTask[] = [];
  private readonly activeTasks = new Map<string, { task: RenderTask; cancelFlag: () => void }>();
  private runningCount = 0;

  constructor(options?: {
    maxBytes?: number;
    maxEntries?: number;
    maxConcurrent?: number;
  }) {
    this.cache = new LruBitmapCache<HTMLCanvasElement>({
      maxBytes: options?.maxBytes ?? 140 * 1024 * 1024,
      maxEntries: options?.maxEntries ?? 48,
    });
    this.maxConcurrent = options?.maxConcurrent ?? 2;
  }

  getCached(key: string): HTMLCanvasElement | undefined {
    return this.cache.get(key);
  }

  getCacheStats(): LruCacheStats {
    return this.cache.getStats();
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  getActiveCount(): number {
    return this.activeTasks.size;
  }

  invalidateDoc(docId: string): void {
    const prefix = `${docId}:`;
    this.cancelByPrefix(prefix);
    this.cache.deleteByPrefix(prefix);
  }

  cancel(key: string): void {
    // Cancel pending queued job
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].request.key === key) {
        const [removed] = this.queue.splice(i, 1);
        removed.cancelled = true;
        removed.reject(new RenderCancelledError(key));
      }
    }
    // Cancel in-flight PDF.js RenderTask
    const active = this.activeTasks.get(key);
    if (active) {
      active.cancelFlag();
      try {
        active.task.cancel();
      } catch {
        // Ignore already finished task
      }
    }
  }

  cancelByPrefix(prefix: string): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].request.key.startsWith(prefix)) {
        const [removed] = this.queue.splice(i, 1);
        removed.cancelled = true;
        removed.reject(new RenderCancelledError(removed.request.key));
      }
    }
    for (const [key, active] of this.activeTasks.entries()) {
      if (key.startsWith(prefix)) {
        active.cancelFlag();
        try {
          active.task.cancel();
        } catch {
          // Ignore
        }
      }
    }
  }

  cancelAll(): void {
    while (this.queue.length > 0) {
      const item = this.queue.pop()!;
      item.cancelled = true;
      item.reject(new RenderCancelledError(item.request.key));
    }
    for (const active of this.activeTasks.values()) {
      active.cancelFlag();
      try {
        active.task.cancel();
      } catch {
        // Ignore
      }
    }
  }

  dispose(): void {
    this.cancelAll();
    this.cache.clear();
  }

  enqueue(req: RenderRequest): Promise<RenderedPageResult> {
    const dpr = clampDevicePixelRatio(req.dpr);
    const kind = req.kind ?? 'page';
    const priority = req.priority ?? (kind === 'thumbnail' ? RENDER_PRIORITY.THUMBNAIL : RENDER_PRIORITY.VISIBLE);

    // Fast path: cache hit
    const cached = this.cache.get(req.key);
    if (cached) {
      return Promise.resolve({
        key: req.key,
        surface: cached,
        cssWidth: Math.max(1, Math.round(cached.width / dpr)),
        cssHeight: Math.max(1, Math.round(cached.height / dpr)),
        renderMs: 0,
        fromCache: true,
      });
    }

    // Boost priority if already queued
    const existing = this.queue.find((item) => item.request.key === req.key && !item.cancelled);
    if (existing) {
      if (priority > existing.request.priority) {
        existing.request.priority = priority;
        this.sortQueue();
      }
      return new Promise<RenderedPageResult>((resolve, reject) => {
        const origResolve = existing.resolve;
        const origReject = existing.reject;
        existing.resolve = (res) => {
          origResolve(res);
          resolve(res);
        };
        existing.reject = (err) => {
          origReject(err);
          reject(err);
        };
      });
    }

    return new Promise<RenderedPageResult>((resolve, reject) => {
      const queued: QueuedTask = {
        request: {
          key: req.key,
          doc: req.doc,
          pageNumber: req.pageNumber,
          scale: req.scale,
          rotation: req.rotation,
          dpr,
          priority,
          kind,
        },
        resolve,
        reject,
        cancelled: false,
      };
      this.queue.push(queued);
      this.sortQueue();
      this.pump();
    });
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => b.request.priority - a.request.priority);
  }

  private pump(): void {
    while (this.runningCount < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (next.cancelled) continue;
      this.runningCount++;
      void this.executeTask(next).finally(() => {
        this.runningCount--;
        this.pump();
      });
    }
  }

  private async executeTask(item: QueuedTask): Promise<void> {
    const { key, doc, pageNumber, scale, rotation, dpr } = item.request;
    if (item.cancelled) {
      item.reject(new RenderCancelledError(key));
      return;
    }

    const start = performance.now();
    let page: PDFPageProxy | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let wasCancelled = false;

    try {
      page = await doc.getPage(pageNumber);
      if (item.cancelled) {
        item.reject(new RenderCancelledError(key));
        return;
      }

      const cssViewport = page.getViewport({ scale, rotation });
      const pixelViewport = page.getViewport({ scale: scale * dpr, rotation });

      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(pixelViewport.width));
      canvas.height = Math.max(1, Math.floor(pixelViewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        throw new Error('Could not acquire 2D canvas context');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = page.render({
        canvasContext: ctx,
        viewport: pixelViewport,
      });

      this.activeTasks.set(key, {
        task: renderTask,
        cancelFlag: () => {
          wasCancelled = true;
          item.cancelled = true;
        },
      });

      await renderTask.promise;

      if (wasCancelled || item.cancelled) {
        releaseSurface(canvas);
        item.reject(new RenderCancelledError(key));
        return;
      }

      this.cache.set(key, canvas);
      const renderMs = Number((performance.now() - start).toFixed(1));
      item.resolve({
        key,
        surface: canvas,
        cssWidth: Math.max(1, Math.round(cssViewport.width)),
        cssHeight: Math.max(1, Math.round(cssViewport.height)),
        renderMs,
        fromCache: false,
      });
    } catch (err) {
      if (canvas) releaseSurface(canvas);
      const errName = (err as { name?: string })?.name;
      if (wasCancelled || item.cancelled || errName === 'RenderingCancelledException') {
        item.reject(new RenderCancelledError(key));
      } else {
        item.reject(err);
      }
    } finally {
      this.activeTasks.delete(key);
    }
  }
}

export const sharedPdfRenderEngine = new PdfRenderEngine();
