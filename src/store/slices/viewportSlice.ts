import type { PageRotation, ReadingTheme, SearchMatch, ViewMode, ZoomPreset } from '@/types/pdf';
import type { StoreSlice } from './types';

export interface ViewportSlice {
  viewMode: ViewMode;
  readingTheme: ReadingTheme;
  zoom: number;
  zoomPreset: ZoomPreset;
  currentPage: number;
  viewRotation: PageRotation;
  scrollTargetPage: number | null;

  searchOpen: boolean;
  searchQuery: string;
  searchCaseSensitive: boolean;
  searchMatches: SearchMatch[];
  activeSearchIndex: number;

  setViewMode: (mode: ViewMode) => void;
  setReadingTheme: (theme: ReadingTheme) => void;
  setZoom: (zoom: number) => void;
  setZoomPreset: (preset: ZoomPreset) => void;
  setCurrentPage: (page: number) => void;
  rotateView: (delta: 90 | -90 | 180) => void;
  jumpToPage: (page: number) => void;
  clearScrollTarget: () => void;

  setSearchOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;
  setSearchCaseSensitive: (caseSensitive: boolean) => void;
  setSearchMatches: (matches: SearchMatch[]) => void;
  nextSearchMatch: () => void;
  prevSearchMatch: () => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

export const createViewportSlice: StoreSlice<ViewportSlice> = (set) => ({
  viewMode: 'continuous',
  readingTheme: 'light',
  zoom: 1,
  zoomPreset: 'fit-width',
  currentPage: 1,
  viewRotation: 0,
  scrollTargetPage: null,

  searchOpen: false,
  searchQuery: '',
  searchCaseSensitive: false,
  searchMatches: [],
  activeSearchIndex: -1,

  setViewMode: (viewMode) => set({ viewMode }),
  setReadingTheme: (readingTheme) => set({ readingTheme }),
  setZoom: (zoom) =>
    set({
      zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(zoom.toFixed(3)))),
      zoomPreset: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(zoom.toFixed(3)))),
    }),
  setZoomPreset: (zoomPreset) => {
    if (typeof zoomPreset === 'number') {
      const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomPreset));
      set({ zoom: clamped, zoomPreset: clamped });
    } else {
      set({ zoomPreset });
    }
  },
  setCurrentPage: (page) => set({ currentPage: Math.max(1, page) }),
  rotateView: (delta) =>
    set((state) => ({
      viewRotation: ((((state.viewRotation + delta) % 360) + 360) % 360) as PageRotation,
    })),
  jumpToPage: (page) => set({ currentPage: Math.max(1, page), scrollTargetPage: Math.max(1, page) }),
  clearScrollTarget: () => set({ scrollTargetPage: null }),

  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSearchCaseSensitive: (searchCaseSensitive) => set({ searchCaseSensitive }),
  setSearchMatches: (searchMatches) =>
    set({ searchMatches, activeSearchIndex: searchMatches.length > 0 ? 0 : -1 }),
  nextSearchMatch: () =>
    set((state) => {
      if (state.searchMatches.length === 0) return state;
      const next = (state.activeSearchIndex + 1) % state.searchMatches.length;
      const match = state.searchMatches[next];
      return {
        activeSearchIndex: next,
        scrollTargetPage: match.pageIndex + 1,
        currentPage: match.pageIndex + 1,
      };
    }),
  prevSearchMatch: () =>
    set((state) => {
      if (state.searchMatches.length === 0) return state;
      const prev =
        (state.activeSearchIndex - 1 + state.searchMatches.length) % state.searchMatches.length;
      const match = state.searchMatches[prev];
      return {
        activeSearchIndex: prev,
        scrollTargetPage: match.pageIndex + 1,
        currentPage: match.pageIndex + 1,
      };
    }),
});
