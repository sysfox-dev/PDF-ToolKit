export { AnnotationLayer } from './AnnotationLayer';
export type { AnnotationLayerProps } from './AnnotationLayer';

export { AnnotationToolbar } from './AnnotationToolbar';
export type { AnnotationToolbarProps } from './AnnotationToolbar';

export { AnnotationsSidebar } from './AnnotationsSidebar';
export type { AnnotationsSidebarProps } from './AnnotationsSidebar';

export {
  ANNOTATION_COLOR_SWATCHES,
  ANNOTATION_TYPE_LABELS,
  STAMP_PRESETS,
  buildSmoothSvgPath,
  buildSquigglyPath,
  clamp01,
  clampPoint,
  createAnnotationId,
  exportAnnotationsToJson,
  exportAnnotationsToMarkdown,
  getAnnotationBounds,
  isPointNearAnnotation,
  moveAnnotationBy,
  normalizeRect,
} from './annotationUtils';
