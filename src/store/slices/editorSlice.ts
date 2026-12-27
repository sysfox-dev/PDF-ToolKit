import type {
  FormFieldItem,
  ImageInsertItem,
  LinkItem,
  RedactionMark,
  TextEditItem,
} from '@/types/pdf';
import type { StoreSlice } from './types';

export interface EditorSlice {
  textEditsByDoc: Record<string, TextEditItem[]>;
  imagesByDoc: Record<string, ImageInsertItem[]>;
  linksByDoc: Record<string, LinkItem[]>;
  formFieldsByDoc: Record<string, FormFieldItem[]>;
  redactionsByDoc: Record<string, RedactionMark[]>;
  selectedEditorItemId: string | null;

  addTextEdit: (docId: string, item: TextEditItem) => void;
  updateTextEdit: (docId: string, id: string, patch: Partial<TextEditItem>) => void;
  removeTextEdit: (docId: string, id: string) => void;

  addImageInsert: (docId: string, item: ImageInsertItem) => void;
  updateImageInsert: (docId: string, id: string, patch: Partial<ImageInsertItem>) => void;
  removeImageInsert: (docId: string, id: string) => void;

  addLink: (docId: string, item: LinkItem) => void;
  updateLink: (docId: string, id: string, patch: Partial<LinkItem>) => void;
  removeLink: (docId: string, id: string) => void;

  setFormFields: (docId: string, fields: FormFieldItem[]) => void;
  addFormField: (docId: string, field: FormFieldItem) => void;
  updateFormField: (docId: string, id: string, patch: Partial<FormFieldItem>) => void;
  removeFormField: (docId: string, id: string) => void;

  addRedactionMark: (docId: string, mark: RedactionMark) => void;
  removeRedactionMark: (docId: string, id: string) => void;
  clearRedactionMarks: (docId: string) => void;

  selectEditorItem: (id: string | null) => void;
  clearAllEditsForDoc: (docId: string) => void;
}

export const createEditorSlice: StoreSlice<EditorSlice> = (set) => ({
  textEditsByDoc: {},
  imagesByDoc: {},
  linksByDoc: {},
  formFieldsByDoc: {},
  redactionsByDoc: {},
  selectedEditorItemId: null,

  addTextEdit: (docId, item) =>
    set((state) => ({
      textEditsByDoc: {
        ...state.textEditsByDoc,
        [docId]: [...(state.textEditsByDoc[docId] ?? []), item],
      },
      selectedEditorItemId: item.id,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  updateTextEdit: (docId, id, patch) =>
    set((state) => ({
      textEditsByDoc: {
        ...state.textEditsByDoc,
        [docId]: (state.textEditsByDoc[docId] ?? []).map((item) =>
          item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item,
        ),
      },
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  removeTextEdit: (docId, id) =>
    set((state) => ({
      textEditsByDoc: {
        ...state.textEditsByDoc,
        [docId]: (state.textEditsByDoc[docId] ?? []).filter((item) => item.id !== id),
      },
      selectedEditorItemId: state.selectedEditorItemId === id ? null : state.selectedEditorItemId,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  addImageInsert: (docId, item) =>
    set((state) => ({
      imagesByDoc: {
        ...state.imagesByDoc,
        [docId]: [...(state.imagesByDoc[docId] ?? []), item],
      },
      selectedEditorItemId: item.id,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  updateImageInsert: (docId, id, patch) =>
    set((state) => ({
      imagesByDoc: {
        ...state.imagesByDoc,
        [docId]: (state.imagesByDoc[docId] ?? []).map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      },
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  removeImageInsert: (docId, id) =>
    set((state) => ({
      imagesByDoc: {
        ...state.imagesByDoc,
        [docId]: (state.imagesByDoc[docId] ?? []).filter((item) => item.id !== id),
      },
      selectedEditorItemId: state.selectedEditorItemId === id ? null : state.selectedEditorItemId,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  addLink: (docId, item) =>
    set((state) => ({
      linksByDoc: {
        ...state.linksByDoc,
        [docId]: [...(state.linksByDoc[docId] ?? []), item],
      },
      selectedEditorItemId: item.id,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  updateLink: (docId, id, patch) =>
    set((state) => ({
      linksByDoc: {
        ...state.linksByDoc,
        [docId]: (state.linksByDoc[docId] ?? []).map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      },
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  removeLink: (docId, id) =>
    set((state) => ({
      linksByDoc: {
        ...state.linksByDoc,
        [docId]: (state.linksByDoc[docId] ?? []).filter((item) => item.id !== id),
      },
      selectedEditorItemId: state.selectedEditorItemId === id ? null : state.selectedEditorItemId,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  setFormFields: (docId, fields) =>
    set((state) => ({
      formFieldsByDoc: { ...state.formFieldsByDoc, [docId]: fields },
    })),

  addFormField: (docId, field) =>
    set((state) => ({
      formFieldsByDoc: {
        ...state.formFieldsByDoc,
        [docId]: [...(state.formFieldsByDoc[docId] ?? []), field],
      },
      selectedEditorItemId: field.id,
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  updateFormField: (docId, id, patch) =>
    set((state) => ({
      formFieldsByDoc: {
        ...state.formFieldsByDoc,
        [docId]: (state.formFieldsByDoc[docId] ?? []).map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      },
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  removeFormField: (docId, id) =>
    set((state) => ({
      formFieldsByDoc: {
        ...state.formFieldsByDoc,
        [docId]: (state.formFieldsByDoc[docId] ?? []).filter((item) => item.id !== id),
      },
      selectedEditorItemId: state.selectedEditorItemId === id ? null : state.selectedEditorItemId,
    })),

  addRedactionMark: (docId, mark) =>
    set((state) => ({
      redactionsByDoc: {
        ...state.redactionsByDoc,
        [docId]: [...(state.redactionsByDoc[docId] ?? []), mark],
      },
      tabs: state.tabs.map((t) => (t.id === docId ? { ...t, dirty: true } : t)),
    })),

  removeRedactionMark: (docId, id) =>
    set((state) => ({
      redactionsByDoc: {
        ...state.redactionsByDoc,
        [docId]: (state.redactionsByDoc[docId] ?? []).filter((m) => m.id !== id),
      },
    })),

  clearRedactionMarks: (docId) =>
    set((state) => ({
      redactionsByDoc: { ...state.redactionsByDoc, [docId]: [] },
    })),

  selectEditorItem: (selectedEditorItemId) => set({ selectedEditorItemId }),

  clearAllEditsForDoc: (docId) =>
    set((state) => ({
      textEditsByDoc: { ...state.textEditsByDoc, [docId]: [] },
      imagesByDoc: { ...state.imagesByDoc, [docId]: [] },
      linksByDoc: { ...state.linksByDoc, [docId]: [] },
      formFieldsByDoc: { ...state.formFieldsByDoc, [docId]: [] },
      redactionsByDoc: { ...state.redactionsByDoc, [docId]: [] },
      selectedEditorItemId: null,
    })),
});
