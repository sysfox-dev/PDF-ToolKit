import { create } from 'zustand';
import { createDocumentSlice } from './slices/documentSlice';
import { createViewportSlice } from './slices/viewportSlice';
import { createAnnotationSlice } from './slices/annotationSlice';
import { createEditorSlice } from './slices/editorSlice';
import { createUiSlice } from './slices/uiSlice';
import { createPerfSlice } from './slices/perfSlice';
import type { AppStore } from './slices/types';

export type { AppStore };

export const useAppStore = create<AppStore>()((...args) => ({
  ...createDocumentSlice(...args),
  ...createViewportSlice(...args),
  ...createAnnotationSlice(...args),
  ...createEditorSlice(...args),
  ...createUiSlice(...args),
  ...createPerfSlice(...args),
}));
