import type {
  BookmarkItem,
  OutlineItem,
  PageGeometry,
  PdfDocumentTab,
  PdfMetadata,
} from '@/types/pdf';
import type { StoreSlice } from './types';

export interface DocumentSlice {
  tabs: PdfDocumentTab[];
  activeTabId: string | null;
  bookmarksByDoc: Record<string, BookmarkItem[]>;

  openTab: (tab: PdfDocumentTab) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  updateTabBytes: (
    tabId: string,
    bytes: Uint8Array,
    options?: {
      pageCount?: number;
      geometries?: PageGeometry[];
      outlines?: OutlineItem[];
      metadata?: PdfMetadata;
      encrypted?: boolean;
      dirty?: boolean;
      filePath?: string | null;
      name?: string;
    },
  ) => void;
  markTabDirty: (tabId: string, dirty: boolean) => void;
  setTabMetadata: (tabId: string, metadata: PdfMetadata) => void;
  setTabOutlines: (tabId: string, outlines: OutlineItem[]) => void;
  setTabGeometries: (tabId: string, geometries: PageGeometry[]) => void;
  addBookmark: (bookmark: BookmarkItem) => void;
  removeBookmark: (docId: string, bookmarkId: string) => void;
}

export const createDocumentSlice: StoreSlice<DocumentSlice> = (set) => ({
  tabs: [],
  activeTabId: null,
  bookmarksByDoc: {},

  openTab: (tab) =>
    set((state) => {
      const existing = state.tabs.find((t) => t.id === tab.id);
      if (existing) {
        return { activeTabId: existing.id, scrollTargetPage: null };
      }
      return {
        tabs: [...state.tabs, tab],
        activeTabId: tab.id,
        currentPage: 1,
        scrollTargetPage: null,
      };
    }),

  closeTab: (tabId) =>
    set((state) => {
      const idx = state.tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return state;
      const nextTabs = state.tabs.filter((t) => t.id !== tabId);
      let nextActive = state.activeTabId;
      if (state.activeTabId === tabId) {
        const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)];
        nextActive = fallback ? fallback.id : null;
      }
      return {
        tabs: nextTabs,
        activeTabId: nextActive,
        currentPage: 1,
        scrollTargetPage: null,
      };
    }),

  setActiveTab: (tabId) =>
    set((state) => {
      if (state.activeTabId === tabId) return state;
      return state.tabs.some((t) => t.id === tabId)
        ? { activeTabId: tabId, currentPage: 1, scrollTargetPage: null }
        : state;
    }),

  updateTabBytes: (tabId, bytes, options) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return {
          ...tab,
          bytes,
          fileSizeBytes: bytes.byteLength,
          pageCount: options?.pageCount ?? tab.pageCount,
          geometries: options?.geometries ?? tab.geometries,
          outlines: options?.outlines ?? tab.outlines,
          metadata: options?.metadata ?? tab.metadata,
          encrypted: options?.encrypted !== undefined ? options.encrypted : tab.encrypted,
          dirty: options?.dirty ?? true,
          filePath: options?.filePath !== undefined ? options.filePath : tab.filePath,
          name: options?.name ?? tab.name,
          lastModified: Date.now(),
          revision: tab.revision + 1,
        };
      }),
    })),

  markTabDirty: (tabId, dirty) =>
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, dirty } : t)),
    })),

  setTabMetadata: (tabId, metadata) =>
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId ? { ...t, metadata: { ...t.metadata, ...metadata }, dirty: true } : t,
      ),
    })),

  setTabOutlines: (tabId, outlines) =>
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, outlines } : t)),
    })),

  setTabGeometries: (tabId, geometries) =>
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId ? { ...t, geometries, pageCount: geometries.length } : t,
      ),
    })),

  addBookmark: (bookmark) =>
    set((state) => {
      const current = state.bookmarksByDoc[bookmark.docId] ?? [];
      return {
        bookmarksByDoc: {
          ...state.bookmarksByDoc,
          [bookmark.docId]: [...current, bookmark],
        },
      };
    }),

  removeBookmark: (docId, bookmarkId) =>
    set((state) => ({
      bookmarksByDoc: {
        ...state.bookmarksByDoc,
        [docId]: (state.bookmarksByDoc[docId] ?? []).filter((b) => b.id !== bookmarkId),
      },
    })),
});
