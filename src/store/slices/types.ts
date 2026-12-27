import type { StateCreator } from 'zustand';
import type { DocumentSlice } from './documentSlice';
import type { ViewportSlice } from './viewportSlice';
import type { AnnotationSlice } from './annotationSlice';
import type { EditorSlice } from './editorSlice';
import type { UiSlice } from './uiSlice';
import type { PerfSlice } from './perfSlice';

export type AppStore = DocumentSlice &
  ViewportSlice &
  AnnotationSlice &
  EditorSlice &
  UiSlice &
  PerfSlice;

export type StoreSlice<T> = StateCreator<AppStore, [], [], T>;
