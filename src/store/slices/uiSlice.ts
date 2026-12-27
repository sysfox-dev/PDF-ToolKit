import type { AppMode, Locale, ToolId, ToolModalId } from '@/types/pdf';
import type { StoreSlice } from './types';

export type SidebarTab = 'thumbnails' | 'outline' | 'bookmarks' | 'annotations';

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export interface UiSlice {
  locale: Locale;
  appMode: AppMode;
  activeTool: ToolId;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  inspectorOpen: boolean;
  activeModal: ToolModalId | null;
  commandPaletteOpen: boolean;
  busyMessage: string | null;
  toasts: ToastMessage[];

  setLocale: (locale: Locale) => void;
  setAppMode: (mode: AppMode) => void;
  setActiveTool: (tool: ToolId) => void;
  setSidebarOpen: (open: boolean) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setInspectorOpen: (open: boolean) => void;
  openModal: (modal: ToolModalId) => void;
  closeModal: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setBusyMessage: (message: string | null) => void;
  pushToast: (kind: ToastMessage['kind'], message: string) => void;
  dismissToast: (id: string) => void;
}

let toastSeq = 1;

export const createUiSlice: StoreSlice<UiSlice> = (set) => ({
  locale: 'zh-CN',
  appMode: 'view',
  activeTool: 'select',
  sidebarOpen: true,
  sidebarTab: 'thumbnails',
  inspectorOpen: false,
  activeModal: null,
  commandPaletteOpen: false,
  busyMessage: null,
  toasts: [],

  setLocale: (locale) => set({ locale }),
  setAppMode: (appMode) => set({ appMode }),
  setActiveTool: (activeTool) => set({ activeTool }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setSidebarTab: (sidebarTab) => set({ sidebarTab, sidebarOpen: true }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  openModal: (activeModal) => set({ activeModal }),
  closeModal: () => set({ activeModal: null }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setBusyMessage: (busyMessage) => set({ busyMessage }),
  pushToast: (kind, message) =>
    set((state) => {
      const id = `toast-${toastSeq++}`;
      return { toasts: [...state.toasts.slice(-4), { id, kind, message }] };
    }),
  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
});
