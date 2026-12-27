import type { RecentFileEntry } from './types';

const STORAGE_KEY = 'pdf-toolkit:recent-files:v1';
const MAX_RECENT_FILES = 10;

export function loadRecentFiles(): RecentFileEntry[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentFileEntry =>
          typeof item === 'object' &&
          item !== null &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.fileSizeBytes === 'number' &&
          typeof item.pageCount === 'number' &&
          typeof item.lastOpenedAt === 'number',
      )
      .slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

export function saveRecentFiles(entries: RecentFileEntry[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_RECENT_FILES)));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function addRecentFile(
  current: RecentFileEntry[],
  entry: Omit<RecentFileEntry, 'lastOpenedAt'> & { lastOpenedAt?: number },
): RecentFileEntry[] {
  const normalized: RecentFileEntry = {
    ...entry,
    lastOpenedAt: entry.lastOpenedAt ?? Date.now(),
  };
  const deduped = current.filter((item) => {
    if (normalized.filePath && item.filePath) {
      return item.filePath !== normalized.filePath;
    }
    return item.id !== normalized.id && item.name !== normalized.name;
  });
  const next = [normalized, ...deduped].slice(0, MAX_RECENT_FILES);
  saveRecentFiles(next);
  return next;
}

export function removeRecentFile(current: RecentFileEntry[], id: string): RecentFileEntry[] {
  const next = current.filter((item) => item.id !== id);
  saveRecentFiles(next);
  return next;
}

export function clearRecentFiles(): RecentFileEntry[] {
  saveRecentFiles([]);
  return [];
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(timestamp: number, locale: 'zh-CN' | 'en-US'): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return locale === 'zh-CN' ? '刚刚' : 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return locale === 'zh-CN' ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return locale === 'zh-CN' ? `${diffHr} 小时前` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return locale === 'zh-CN' ? `${diffDay} 天前` : `${diffDay}d ago`;
  return new Date(timestamp).toLocaleDateString(locale);
}
