export interface CacheableSurface {
  width: number;
  height: number;
  close?: () => void;
}

export interface LruCacheEntry<T extends CacheableSurface = CacheableSurface> {
  key: string;
  value: T;
  byteSize: number;
  lastAccess: number;
}

export interface LruCacheStats {
  size: number;
  maxEntries: number;
  memoryBytes: number;
  maxBytes: number;
  memoryMb: number;
  hits: number;
  misses: number;
  evictions: number;
  hitRate: number;
}

export interface LruBitmapCacheOptions {
  /** Maximum estimated RGBA byte budget (default 128 MB) */
  maxBytes?: number;
  /** Maximum number of cached entries (default 48) */
  maxEntries?: number;
  /** Optional custom eviction hook for telemetry/testing */
  onEvict?: (key: string, value: CacheableSurface, byteSize: number) => void;
}

/**
 * Estimates GPU/CPU RGBA bitmap memory footprint in bytes (4 bytes/pixel).
 */
export function estimateBitmapBytes(width: number, height: number): number {
  const w = Math.max(0, Math.ceil(width));
  const h = Math.max(0, Math.ceil(height));
  return w * h * 4;
}

/**
 * Explicitly releases GPU/backing-store memory for ImageBitmap or HTMLCanvasElement.
 */
export function releaseSurface(surface: CacheableSurface): void {
  if (!surface) return;
  try {
    if (typeof surface.close === 'function') {
      surface.close();
      return;
    }
    // HTMLCanvasElement backing-store release trick
    if ('width' in surface && 'height' in surface) {
      surface.width = 0;
      surface.height = 0;
    }
  } catch {
    // Surface may already be detached/closed
  }
}

/**
 * Bounded LRU cache for rendered PDF Canvas / ImageBitmap surfaces.
 * Uses ES Map insertion order for O(1) get/set/LRU eviction.
 */
export class LruBitmapCache<T extends CacheableSurface = CacheableSurface> {
  private readonly map = new Map<string, LruCacheEntry<T>>();
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  private readonly onEvict?: (key: string, value: CacheableSurface, byteSize: number) => void;

  private currentBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options: LruBitmapCacheOptions = {}) {
    this.maxBytes = options.maxBytes ?? 128 * 1024 * 1024;
    this.maxEntries = options.maxEntries ?? 48;
    this.onEvict = options.onEvict;
  }

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    // Promote to most-recently-used tail
    this.map.delete(key);
    entry.lastAccess = Date.now();
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  peek(key: string): T | undefined {
    return this.map.get(key)?.value;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  set(key: string, value: T, explicitByteSize?: number): void {
    const byteSize = explicitByteSize ?? estimateBitmapBytes(value.width, value.height);

    // Replace existing key cleanly
    if (this.map.has(key)) {
      const existing = this.map.get(key)!;
      this.map.delete(key);
      this.currentBytes -= existing.byteSize;
      if (existing.value !== value) {
        releaseSurface(existing.value);
        this.onEvict?.(key, existing.value, existing.byteSize);
      }
    }

    // Refuse to retain a single item strictly larger than the entire budget
    if (byteSize > this.maxBytes && this.maxBytes > 0) {
      releaseSurface(value);
      this.evictions++;
      this.onEvict?.(key, value, byteSize);
      return;
    }

    const entry: LruCacheEntry<T> = {
      key,
      value,
      byteSize,
      lastAccess: Date.now(),
    };

    this.map.set(key, entry);
    this.currentBytes += byteSize;
    this.evictIfNeeded();
  }

  delete(key: string): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.map.delete(key);
    this.currentBytes -= entry.byteSize;
    releaseSurface(entry.value);
    this.onEvict?.(key, entry.value, entry.byteSize);
    return true;
  }

  /**
   * Evicts all cached entries whose keys start with the given prefix
   * (useful when closing a document tab or bumping its revision).
   */
  deleteByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.map.keys())) {
      if (key.startsWith(prefix)) {
        if (this.delete(key)) removed++;
      }
    }
    return removed;
  }

  clear(): void {
    for (const [key, entry] of this.map.entries()) {
      releaseSurface(entry.value);
      this.onEvict?.(key, entry.value, entry.byteSize);
    }
    this.map.clear();
    this.currentBytes = 0;
  }

  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  getStats(): LruCacheStats {
    const total = this.hits + this.misses;
    return {
      size: this.map.size,
      maxEntries: this.maxEntries,
      memoryBytes: this.currentBytes,
      maxBytes: this.maxBytes,
      memoryMb: Number((this.currentBytes / (1024 * 1024)).toFixed(2)),
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate: total > 0 ? Number(((this.hits / total) * 100).toFixed(1)) : 0,
    };
  }

  keys(): string[] {
    return Array.from(this.map.keys());
  }

  private evictIfNeeded(): void {
    while (this.map.size > this.maxEntries || this.currentBytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const entry = this.map.get(oldestKey)!;
      this.map.delete(oldestKey);
      this.currentBytes -= entry.byteSize;
      this.evictions++;
      releaseSurface(entry.value);
      this.onEvict?.(oldestKey, entry.value, entry.byteSize);
    }
  }
}
