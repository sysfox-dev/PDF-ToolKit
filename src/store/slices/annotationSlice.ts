import type { Annotation, StampPreset } from '@/types/pdf';
import type { StoreSlice } from './types';

export interface ToolStyleDefaults {
  color: string;
  fillColor: string;
  opacity: number;
  strokeWidth: number;
  fontSize: number;
  fontFamily: string;
  borderStyle: 'solid' | 'dashed';
  stampPreset: StampPreset;
  customStampLabel: string;
  customStampSublabel: string;
  highlighterMode: boolean;
  eraserMode: boolean;
}

export interface AnnotationHistoryState {
  past: Annotation[][];
  future: Annotation[][];
}

export interface UpdateAnnotationOptions {
  /** Skip pushing a history snapshot (e.g., during pointer drag/resize). */
  skipHistory?: boolean;
}

export interface AnnotationSlice {
  annotationsByDoc: Record<string, Annotation[]>;
  selectedAnnotationId: string | null;
  toolStyle: ToolStyleDefaults;
  annotationHistoryByDoc: Record<string, AnnotationHistoryState>;
  savedSignatures: string[];

  addAnnotation: (docId: string, annotation: Annotation) => void;
  updateAnnotation: (
    docId: string,
    annotationId: string,
    patch: Partial<Annotation>,
    options?: UpdateAnnotationOptions,
  ) => void;
  commitAnnotationSnapshot: (docId: string, snapshot: Annotation[]) => void;
  deleteAnnotation: (docId: string, annotationId: string) => void;
  clearAnnotationsForDoc: (docId: string) => void;
  setAnnotationsForDoc: (docId: string, annotations: Annotation[]) => void;
  selectAnnotation: (annotationId: string | null) => void;
  setToolStyle: (patch: Partial<ToolStyleDefaults>) => void;
  undoAnnotation: (docId: string) => void;
  redoAnnotation: (docId: string) => void;
  canUndoAnnotation: (docId: string) => boolean;
  canRedoAnnotation: (docId: string) => boolean;
  addSavedSignature: (dataUrl: string) => void;
  removeSavedSignature: (index: number) => void;
}

const MAX_HISTORY = 50;

export const DEFAULT_SOLID_OPACITY = 1;
export const DEFAULT_HIGHLIGHT_OPACITY = 0.45;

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

export const createAnnotationSlice: StoreSlice<AnnotationSlice> = (set, get) => ({
  annotationsByDoc: {},
  selectedAnnotationId: null,
  toolStyle: {
    color: '#FACC15',
    fillColor: 'transparent',
    opacity: DEFAULT_SOLID_OPACITY,
    strokeWidth: 2,
    fontSize: 14,
    fontFamily: 'Helvetica',
    borderStyle: 'solid',
    stampPreset: 'APPROVED',
    customStampLabel: '自定义印章',
    customStampSublabel: '',
    highlighterMode: false,
    eraserMode: false,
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

  updateAnnotation: (docId, annotationId, patch, options) =>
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
        annotationHistoryByDoc: options?.skipHistory
          ? state.annotationHistoryByDoc
          : pushHistory(state.annotationHistoryByDoc, docId, current),
        tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
      };
    }),

  commitAnnotationSnapshot: (docId, snapshot) =>
    set((state) => ({
      annotationHistoryByDoc: pushHistory(state.annotationHistoryByDoc, docId, snapshot),
    })),

  deleteAnnotation: (docId, annotationId) =>
    set((state) => {
      const current = state.annotationsByDoc[docId] ?? [];
      const next = current.filter((a) => a.id !== annotationId);
      if (next.length === current.length) return state;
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
      if (current.length === 0) return state;
      return {
        annotationsByDoc: { ...state.annotationsByDoc, [docId]: [] },
        annotationHistoryByDoc: pushHistory(state.annotationHistoryByDoc, docId, current),
        selectedAnnotationId: null,
        tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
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

  canUndoAnnotation: (docId) => (get().annotationHistoryByDoc[docId]?.past.length ?? 0) > 0,

  canRedoAnnotation: (docId) => (get().annotationHistoryByDoc[docId]?.future.length ?? 0) > 0,

  addSavedSignature: (dataUrl) =>
    set((state) => ({ savedSignatures: [...state.savedSignatures, dataUrl] })),

  removeSavedSignature: (index) =>
    set((state) => ({
      savedSignatures: state.savedSignatures.filter((_, i) => i !== index),
    })),
});
