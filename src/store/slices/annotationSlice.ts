import type { Annotation } from '@/types/pdf';
import type { StoreSlice } from './types';

export interface ToolStyleDefaults {
  color: string;
  fillColor: string;
  opacity: number;
  strokeWidth: number;
  fontSize: number;
  fontFamily: string;
  borderStyle: 'solid' | 'dashed';
}

export interface AnnotationHistoryState {
  past: Annotation[][];
  future: Annotation[][];
}

export interface AnnotationSlice {
  annotationsByDoc: Record<string, Annotation[]>;
  selectedAnnotationId: string | null;
  toolStyle: ToolStyleDefaults;
  annotationHistoryByDoc: Record<string, AnnotationHistoryState>;
  savedSignatures: string[];

  addAnnotation: (docId: string, annotation: Annotation) => void;
  updateAnnotation: (docId: string, annotationId: string, patch: Partial<Annotation>) => void;
  deleteAnnotation: (docId: string, annotationId: string) => void;
  clearAnnotationsForDoc: (docId: string) => void;
  setAnnotationsForDoc: (docId: string, annotations: Annotation[]) => void;
  selectAnnotation: (annotationId: string | null) => void;
  setToolStyle: (patch: Partial<ToolStyleDefaults>) => void;
  undoAnnotation: (docId: string) => void;
  redoAnnotation: (docId: string) => void;
  addSavedSignature: (dataUrl: string) => void;
  removeSavedSignature: (index: number) => void;
}

const MAX_HISTORY = 50;

function pushHistory(
  map: Record<string, AnnotationHistoryState>,
  docId: string,
  snapshot: Annotation[],
): Record<string, AnnotationHistoryState> {
  const prev = map[docId] ?? { past: [], future: [] };
  const nextPast = [...prev.past.slice(-(MAX_HISTORY - 1)), snapshot];
  return {
    ...map,
    [docId]: { past: nextPast, future: [] },
  };
}

export const createAnnotationSlice: StoreSlice<AnnotationSlice> = (set) => ({
  annotationsByDoc: {},
  selectedAnnotationId: null,
  toolStyle: {
    color: '#FACC15',
    fillColor: 'transparent',
    opacity: 0.45,
    strokeWidth: 2,
    fontSize: 14,
    fontFamily: 'Helvetica',
    borderStyle: 'solid',
  },
  annotationHistoryByDoc: {},
  savedSignatures: [],

  addAnnotation: (docId, annotation) =>
    set((state) => {
      const current = state.annotationsByDoc[docId] ?? [];
      return {
        annotationsByDoc: {
          ...state.annotationsByDoc,
          [docId]: [...current, annotation],
        },
        annotationHistoryByDoc: pushHistory(state.annotationHistoryByDoc, docId, current),
        selectedAnnotationId: annotation.id,
        tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
      };
    }),

  updateAnnotation: (docId, annotationId, patch) =>
    set((state) => {
      const current = state.annotationsByDoc[docId] ?? [];
      const next = current.map((item) =>
        item.id === annotationId
          ? ({ ...item, ...patch, updatedAt: Date.now() } as Annotation)
          : item,
      );
      return {
        annotationsByDoc: {
          ...state.annotationsByDoc,
          [docId]: next,
        },
        annotationHistoryByDoc: pushHistory(state.annotationHistoryByDoc, docId, current),
        tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
      };
    }),

  deleteAnnotation: (docId, annotationId) =>
    set((state) => {
      const current = state.annotationsByDoc[docId] ?? [];
      const next = current.filter((a) => a.id !== annotationId);
      return {
        annotationsByDoc: {
          ...state.annotationsByDoc,
          [docId]: next,
        },
        annotationHistoryByDoc: pushHistory(state.annotationHistoryByDoc, docId, current),
        selectedAnnotationId:
          state.selectedAnnotationId === annotationId ? null : state.selectedAnnotationId,
        tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
      };
    }),

  clearAnnotationsForDoc: (docId) =>
    set((state) => {
      const current = state.annotationsByDoc[docId] ?? [];
      return {
        annotationsByDoc: { ...state.annotationsByDoc, [docId]: [] },
        annotationHistoryByDoc: pushHistory(state.annotationHistoryByDoc, docId, current),
        selectedAnnotationId: null,
      };
    }),

  setAnnotationsForDoc: (docId, annotations) =>
    set((state) => ({
      annotationsByDoc: { ...state.annotationsByDoc, [docId]: annotations },
    })),

  selectAnnotation: (selectedAnnotationId) => set({ selectedAnnotationId }),

  setToolStyle: (patch) =>
    set((state) => ({ toolStyle: { ...state.toolStyle, ...patch } })),

  undoAnnotation: (docId) =>
    set((state) => {
      const history = state.annotationHistoryByDoc[docId];
      if (!history || history.past.length === 0) return state;
      const current = state.annotationsByDoc[docId] ?? [];
      const previous = history.past[history.past.length - 1];
      return {
        annotationsByDoc: { ...state.annotationsByDoc, [docId]: previous },
        annotationHistoryByDoc: {
          ...state.annotationHistoryByDoc,
          [docId]: {
            past: history.past.slice(0, -1),
            future: [current, ...history.future.slice(0, MAX_HISTORY - 1)],
          },
        },
        selectedAnnotationId: null,
      };
    }),

  redoAnnotation: (docId) =>
    set((state) => {
      const history = state.annotationHistoryByDoc[docId];
      if (!history || history.future.length === 0) return state;
      const current = state.annotationsByDoc[docId] ?? [];
      const next = history.future[0];
      return {
        annotationsByDoc: { ...state.annotationsByDoc, [docId]: next },
        annotationHistoryByDoc: {
          ...state.annotationHistoryByDoc,
          [docId]: {
            past: [...history.past, current],
            future: history.future.slice(1),
          },
        },
        selectedAnnotationId: null,
      };
    }),

  addSavedSignature: (dataUrl) =>
    set((state) => ({ savedSignatures: [...state.savedSignatures, dataUrl] })),

  removeSavedSignature: (index) =>
    set((state) => ({
      savedSignatures: state.savedSignatures.filter((_, i) => i !== index),
    })),
});
