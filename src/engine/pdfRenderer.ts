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

interface Subscriber {
  resolve: (result: RenderedPageResult) => void;
  reject: (reason?: unknown) => void;
}

interface QueuedTask {
  request: Required<Pick<RenderRequest, 'key' | 'doc' | 'pageNumber' | 'scale' | 'rotation' | 'dpr' | 'priority' | 'kind'>>;
  subscribers: Subscriber[];
  cancelled: boolean;
  settled: boolean;
}

interface InFlightEntry {
  id: number;
  task: QueuedTask;
  renderTask: RenderTask | null;
  cancel: () => void;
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
  private readonly inFlight = new Map<number, InFlightEntry>();
  private readonly destroyedDocs = new WeakSet<PDFDocumentProxy>();
  private nextTaskId = 1;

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
    return this.inFlight.size;
  }

  invalidateDoc(docId: string): void {
    const prefix = `${docId}:`;
    this.cancelByPrefix(prefix);
    this.cache.deleteByPrefix(prefix);
  }

  cancel(key: string): void {
    // Cancel pending queued job(s)
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].request.key === key) {
        const [removed] = this.queue.splice(i, 1);
        removed.cancelled = true;
        this.rejectTask(removed, new RenderCancelledError(key));
      }
    }
    // Cancel in-flight task(s) (covers both awaiting getPage() and active renderTask)
    for (const entry of Array.from(this.inFlight.values())) {
      if (entry.task.request.key === key) {
        entry.cancel();
      }
    }
  }

  cancelByPrefix(prefix: string): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].request.key.startsWith(prefix)) {
        const [removed] = this.queue.splice(i, 1);
        removed.cancelled = true;
        this.rejectTask(removed, new RenderCancelledError(removed.request.key));
      }
    }
    for (const entry of Array.from(this.inFlight.values())) {
      if (entry.task.request.key.startsWith(prefix)) {
        entry.cancel();
      }
    }
  }

  /**
   * Cancels all queued and in-flight renders referencing a PDFDocumentProxy
   * (typically right before calling `doc.destroy()` on tab/mode switch) and
   * marks the proxy destroyed so late enqueues never leak slots or stall.
   */
  cancelForDocument(doc: PDFDocumentProxy): void {
    this.destroyedDocs.add(doc);
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].request.doc === doc) {
        const [removed] = this.queue.splice(i, 1);
        removed.cancelled = true;
        this.rejectTask(removed, new RenderCancelledError(removed.request.key));
      }
    }
    for (const entry of Array.from(this.inFlight.values())) {
      if (entry.task.request.doc === doc) {
        entry.cancel();
      }
    }
  }

  cancelAll(): void {
    while (this.queue.length > 0) {
      const item = this.queue.pop()!;
      item.cancelled = true;
      this.rejectTask(item, new RenderCancelledError(item.request.key));
    }
    for (const entry of Array.from(this.inFlight.values())) {
      entry.cancel();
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

    // Fast path: cache hit (safe even if doc proxy was already destroyed)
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

    if (this.destroyedDocs.has(req.doc)) {
      return Promise.reject(new RenderCancelledError(req.key));
    }

    // Coalesce with an uncancelled queued task for the same key & proxy
    const existingQueued = this.queue.find(
      (item) =>
        item.request.key === req.key &&
        item.request.doc === req.doc &&
        !item.cancelled &&
        !item.settled,
    );
    if (existingQueued) {
      if (priority > existingQueued.request.priority) {
        existingQueued.request.priority = priority;
        this.sortQueue();
      }
      return new Promise<RenderedPageResult>((resolve, reject) => {
        existingQueued.subscribers.push({ resolve, reject });
      });
    }

    // Coalesce with an uncancelled in-flight task for the same key & proxy
    for (const entry of this.inFlight.values()) {
      const task = entry.task;
      if (
        task.request.key === req.key &&
        task.request.doc === req.doc &&
        !task.cancelled &&
        !task.settled
      ) {
        return new Promise<RenderedPageResult>((resolve, reject) => {
          task.subscribers.push({ resolve, reject });
        });
      }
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
        subscribers: [{ resolve, reject }],
        cancelled: false,
        settled: false,
      };
      this.queue.push(queued);
      this.sortQueue();
      this.pump();
    });
  }

  private resolveTask(task: QueuedTask, result: RenderedPageResult): void {
    if (task.settled) return;
    task.settled = true;
    const subs = task.subscribers.splice(0);
    for (const sub of subs) {
      sub.resolve(result);
    }
  }

  private rejectTask(task: QueuedTask, err: unknown): void {
    if (task.settled) return;
    task.settled = true;
    const subs = task.subscribers.splice(0);
    for (const sub of subs) {
      sub.reject(err);
    }
  }

  private raceWithCancel<T>(promise: Promise<T>, cancelPromise: Promise<never>): Promise<T> {
    // Prevent unhandled rejections if a destroyed proxy rejects after cancellation won the race
    promise.catch(() => {});
    return Promise.race([promise, cancelPromise]);
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => b.request.priority - a.request.priority);
  }

  private pump(): void {
    while (this.inFlight.size < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (next.cancelled || next.settled) continue;
      if (this.destroyedDocs.has(next.request.doc)) {
        next.cancelled = true;
        this.rejectTask(next, new RenderCancelledError(next.request.key));
        continue;
      }

      const id = this.nextTaskId++;
      let triggerCancel!: () => void;
      const cancelPromise = new Promise<never>((_, reject) => {
        triggerCancel = () => reject(new RenderCancelledError(next.request.key));
      });
      // Prevent unhandled rejection when task finishes before cancel fires
      cancelPromise.catch(() => {});

      const entry: InFlightEntry = {
        id,
        task: next,
        renderTask: null,
        cancel: () => {
          if (next.cancelled || next.settled) return;
          next.cancelled = true;
          try {
            entry.renderTask?.cancel();
          } catch {
            // Ignore already finished / destroyed task
          }
          triggerCancel();
        },
      };

      this.inFlight.set(id, entry);
      void this.executeTask(entry, cancelPromise);
    }
  }

  private async executeTask(entry: InFlightEntry, cancelPromise: Promise<never>): Promise<void> {
    const item = entry.task;
    const { key, doc, pageNumber, scale, rotation, dpr } = item.request;
    const start = performance.now();
    let canvas: HTMLCanvasElement | null = null;

    try {
      if (item.cancelled || this.destroyedDocs.has(doc)) {
        throw new RenderCancelledError(key);
      }

      const page: PDFPageProxy = await this.raceWithCancel(
        Promise.resolve(doc.getPage(pageNumber)),
        cancelPromise,
      );
      if (item.cancelled || this.destroyedDocs.has(doc)) {
        throw new RenderCancelledError(key);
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
      entry.renderTask = renderTask;

      if (item.cancelled || this.destroyedDocs.has(doc)) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore
        }
        throw new RenderCancelledError(key);
      }

      await this.raceWithCancel(Promise.resolve(renderTask.promise), cancelPromise);

      if (item.cancelled || this.destroyedDocs.has(doc)) {
        throw new RenderCancelledError(key);
      }

      this.cache.set(key, canvas);
      const cachedCanvas = canvas;
      canvas = null; // Ownership transferred to cache
      const renderMs = Number((performance.now() - start).toFixed(1));
      this.resolveTask(item, {
        key,
        surface: cachedCanvas,
        cssWidth: Math.max(1, Math.round(cssViewport.width)),
        cssHeight: Math.max(1, Math.round(cssViewport.height)),
        renderMs,
        fromCache: false,
      });
    } catch (err) {
      if (canvas) {
        releaseSurface(canvas);
        canvas = null;
      }
      const errName = (err as { name?: string })?.name;
      if (
        item.cancelled ||
        this.destroyedDocs.has(doc) ||
        err instanceof RenderCancelledError ||
        errName === 'RenderingCancelledException'
      ) {
        this.rejectTask(item, new RenderCancelledError(key));
      } else {
        this.rejectTask(item, err);
      }
    } finally {
      entry.renderTask = null;
      this.inFlight.delete(entry.id);
      this.pump();
    }
  }
}

export const sharedPdfRenderEngine = new PdfRenderEngine();
