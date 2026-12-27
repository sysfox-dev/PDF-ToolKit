export { AnnotationLayer } from './AnnotationLayer';
export type { AnnotationLayerProps } from './AnnotationLayer';

export { AnnotationToolbar } from './AnnotationToolbar';
export type { AnnotationToolbarProps } from './AnnotationToolbar';

export { AnnotationsSidebar } from './AnnotationsSidebar';
export type { AnnotationsSidebarProps } from './AnnotationsSidebar';

export { SignatureModal } from './SignatureModal';
export type { SignatureModalProps } from './SignatureModal';

export { MeasurementOverlay } from './MeasurementOverlay';
export type { MeasurementOverlayProps } from './MeasurementOverlay';

export { MeasurementPanel } from './MeasurementPanel';
export type { MeasurementPanelProps } from './MeasurementPanel';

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

export {
  SIGNATURE_COLOR_PRESETS,
  SIGNATURE_FONT_STYLES,
  SIGNATURE_LIBRARY_STORAGE_KEY,
  loadSignatureLibrary,
  processSignatureImageData,
  saveSignatureLibrary,
} from './signatureUtils';
export type { SavedSignatureItem, SignatureFontStyle } from './signatureUtils';

export {
  PT_PER_CM,
  PT_PER_INCH,
  PT_PER_MM,
  SCALE_RATIO_PRESETS,
  computeCalibratedArea,
  computeCalibratedDistance,
  computeCalibratedPerimeter,
  computeDistancePt,
  computePerimeterPt,
  computePolygonAreaPt2,
  formatMeasurement,
  normalizeMeasurementForStorage,
  pointsToUnit,
  snapMeasurementPoint,
  sqPointsToUnit,
} from './measurementUtils';
export type { DisplayMeasurementUnit, MeasurementUnit, SnapResult } from './measurementUtils';
