export type Locale = 'zh-CN' | 'en-US';

export type AppMode = 'view' | 'annotate' | 'edit' | 'forms' | 'organize' | 'tools';

export type ViewMode =
  | 'continuous'
  | 'single'
  | 'two-page'
  | 'two-page-cover';

export type ReadingTheme = 'light' | 'dark' | 'sepia';

export type PageRotation = 0 | 90 | 180 | 270;

export type ZoomPreset = 'fit-width' | 'fit-page' | 'actual-size' | number;

export type ToolId =
  | 'select'
  | 'hand'
  | 'text_select'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'squiggly'
  | 'ink'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'callout'
  | 'note'
  | 'freetext'
  | 'stamp'
  | 'signature'
  | 'measure_distance'
  | 'measure_perimeter'
  | 'measure_area'
  | 'edit_text'
  | 'insert_image'
  | 'insert_link'
  | 'form_text'
  | 'form_checkbox'
  | 'form_radio'
  | 'form_dropdown'
  | 'form_signature'
  | 'redact';

export type ToolModalId =
  | 'merge'
  | 'split'
  | 'compress'
  | 'encrypt'
  | 'decrypt'
  | 'sanitize'
  | 'watermark'
  | 'header_footer'
  | 'bates'
  | 'metadata'
  | 'images_to_pdf'
  | 'word_to_pdf'
  | 'files_to_pdf'
  | 'export_text'
  | 'export_markdown'
  | 'export_images'
  | 'ocr'
  | 'diff'
  | 'redact_apply'
  | 'crop'
  | 'perf_benchmark'
  | 'settings'
  | 'shortcuts';

export interface PdfPoint {
  /** Normalized 0..1 relative to unrotated page width, or PDF user-space pt depending on context */
  x: number;
  y: number;
}

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PageGeometry {
  pageIndex: number;
  /** Unrotated MediaBox width in PDF points (72 pt = 1 in) */
  width: number;
  /** Unrotated MediaBox height in PDF points */
  height: number;
  rotation: PageRotation;
  cropBox?: CropBox;
  label?: string;
}

export interface OutlineItem {
  id: string;
  title: string;
  pageIndex: number;
  destY?: number;
  bold?: boolean;
  italic?: boolean;
  children: OutlineItem[];
}

export interface BookmarkItem {
  id: string;
  docId: string;
  pageIndex: number;
  title: string;
  note?: string;
  createdAt: number;
}

export interface PdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: string;
  modificationDate?: string;
  pdfVersion?: string;
}

export interface PdfDocumentTab {
  id: string;
  name: string;
  filePath: string | null;
  bytes: Uint8Array;
  fileSizeBytes: number;
  pageCount: number;
  geometries: PageGeometry[];
  outlines: OutlineItem[];
  metadata: PdfMetadata;
  encrypted: boolean;
  dirty: boolean;
  lastModified: number;
  revision: number;
}

/* ------------------------------------------------------------------ */
/* Annotations (Discriminated Union)                                  */
/* ------------------------------------------------------------------ */

export interface AnnotationBase {
  id: string;
  pageIndex: number;
  author: string;
  color: string;
  opacity: number;
  contents?: string;
  createdAt: number;
  updatedAt: number;
  locked?: boolean;
}

export interface TextMarkupAnnotation extends AnnotationBase {
  type: 'highlight' | 'underline' | 'strikeout' | 'squiggly';
  rects: PdfRect[];
}

export interface InkAnnotation extends AnnotationBase {
  type: 'ink';
  paths: PdfPoint[][];
  strokeWidth: number;
}

export interface ShapeAnnotation extends AnnotationBase {
  type: 'rect' | 'ellipse';
  rect: PdfRect;
  strokeWidth: number;
  fillColor?: string;
  borderStyle?: 'solid' | 'dashed';
}

export interface LineAnnotation extends AnnotationBase {
  type: 'line' | 'arrow';
  start: PdfPoint;
  end: PdfPoint;
  strokeWidth: number;
  borderStyle?: 'solid' | 'dashed';
}

export interface CalloutAnnotation extends AnnotationBase {
  type: 'callout';
  anchor: PdfPoint;
  knee: PdfPoint;
  rect: PdfRect;
  text: string;
  fontSize: number;
  fillColor?: string;
  strokeWidth: number;
}

export interface StickyNoteAnnotation extends AnnotationBase {
  type: 'note';
  position: PdfPoint;
  icon?: 'comment' | 'key' | 'note' | 'help' | 'newParagraph' | 'insert';
  isOpen?: boolean;
}

export interface FreeTextAnnotation extends AnnotationBase {
  type: 'freetext';
  rect: PdfRect;
  text: string;
  fontSize: number;
  fontFamily: string;
  textAlign?: 'left' | 'center' | 'right';
  fillColor?: string;
  borderColor?: string;
  bold?: boolean;
  italic?: boolean;
}

export type StampPreset =
  | 'APPROVED'
  | 'REJECTED'
  | 'DRAFT'
  | 'CONFIDENTIAL'
  | 'FINAL'
  | 'REVIEWED'
  | 'VOID'
  | 'CUSTOM';

export interface StampAnnotation extends AnnotationBase {
  type: 'stamp';
  rect: PdfRect;
  preset: StampPreset;
  label: string;
  sublabel?: string;
  rotation?: number;
}

export interface SignatureAnnotation extends AnnotationBase {
  type: 'signature';
  rect: PdfRect;
  /** Data URL (PNG) or SVG path payload */
  dataUrl: string;
  signatureKind: 'draw' | 'type' | 'image';
}

export interface MeasureDistanceAnnotation extends AnnotationBase {
  type: 'measure_distance';
  start: PdfPoint;
  end: PdfPoint;
  strokeWidth: number;
  unit: 'pt' | 'mm' | 'cm' | 'in';
  scaleRatio: number;
  measuredValue: number;
}

export interface MeasurePerimeterAnnotation extends AnnotationBase {
  type: 'measure_perimeter';
  points: PdfPoint[];
  strokeWidth: number;
  unit: 'pt' | 'mm' | 'cm' | 'in';
  scaleRatio: number;
  measuredValue: number;
}

export interface MeasureAreaAnnotation extends AnnotationBase {
  type: 'measure_area';
  points: PdfPoint[];
  strokeWidth: number;
  fillColor?: string;
  unit: 'pt' | 'mm' | 'cm' | 'in';
  scaleRatio: number;
  measuredValue: number;
}

export type Annotation =
  | TextMarkupAnnotation
  | InkAnnotation
  | ShapeAnnotation
  | LineAnnotation
  | CalloutAnnotation
  | StickyNoteAnnotation
  | FreeTextAnnotation
  | StampAnnotation
  | SignatureAnnotation
  | MeasureDistanceAnnotation
  | MeasurePerimeterAnnotation
  | MeasureAreaAnnotation;

export type AnnotationType = Annotation['type'];

/* ------------------------------------------------------------------ */
/* Content Editing, Links, Forms, Redactions                          */
/* ------------------------------------------------------------------ */

export interface TextEditItem {
  id: string;
  pageIndex: number;
  rect: PdfRect;
  originalText?: string;
  text: string;
  fontSize: number;
  fontFamily: string;
  color: string;
  backgroundColor?: string;
  bold?: boolean;
  italic?: boolean;
  textAlign?: 'left' | 'center' | 'right';
  createdAt: number;
  updatedAt: number;
}

export interface ImageInsertItem {
  id: string;
  pageIndex: number;
  rect: PdfRect;
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  opacity: number;
  rotation: number;
  aspectRatioLocked: boolean;
  createdAt: number;
}

export interface LinkItem {
  id: string;
  pageIndex: number;
  rect: PdfRect;
  targetType: 'url' | 'page' | 'email';
  targetValue: string;
  label?: string;
  borderVisible?: boolean;
}

export type FormFieldType = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'signature' | 'button';

export interface FormFieldItem {
  id: string;
  name: string;
  type: FormFieldType;
  pageIndex: number;
  rect: PdfRect;
  value: string | boolean;
  options?: string[];
  required?: boolean;
  readOnly?: boolean;
  multiline?: boolean;
  placeholder?: string;
  fontSize?: number;
  groupName?: string;
}

export interface RedactionMark {
  id: string;
  pageIndex: number;
  rect: PdfRect;
  fillColor: string;
  overlayText?: string;
  reason?: string;
  applied: boolean;
  createdAt: number;
}

/* ------------------------------------------------------------------ */
/* Document Tools & Processing Configs                                */
/* ------------------------------------------------------------------ */

export type WatermarkPosition =
  | 'center'
  | 'tile'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export interface WatermarkConfig {
  mode: 'text' | 'image';
  text: string;
  imageDataUrl?: string;
  opacity: number;
  fontSize: number;
  rotation: number;
  color: string;
  position: WatermarkPosition;
  pageRange?: string;
  layer?: 'over' | 'under';
}

export interface HeaderFooterConfig {
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerCenter: string;
  footerRight: string;
  fontSize: number;
  color: string;
  margin: number;
  pageRange?: string;
  startNumber?: number;
}

export interface BatesConfig {
  prefix: string;
  suffix: string;
  startNumber: number;
  digits: number;
  position: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
  fontSize: number;
  color: string;
  margin: number;
  pageRange?: string;
}

export interface CompressOptions {
  quality: 'low' | 'medium' | 'high' | 'custom';
  removeUnusedObjects: boolean;
  compressStreams: boolean;
  downsampleDpi?: number;
  jpegQuality?: number;
  stripMetadata?: boolean;
}

export interface SecurityOptions {
  userPassword?: string;
  ownerPassword?: string;
  allowPrint: boolean;
  allowCopy: boolean;
  allowModify: boolean;
  allowAnnotate: boolean;
}

export interface PageRange {
  start: number;
  end: number;
}

/* ------------------------------------------------------------------ */
/* Backend / Engine Results                                           */
/* ------------------------------------------------------------------ */

export interface InspectResult {
  pageCount: number;
  pdfVersion: string;
  fileSizeBytes: number;
  encrypted: boolean;
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
}

export interface OptimizeResult {
  originalSize: number;
  optimizedSize: number;
  savingsPercent: number;
  objectsRemoved: number;
  streamsCompressed: number;
}

export interface PageDiffSummary {
  pageIndex: number;
  status: 'identical' | 'modified' | 'added' | 'removed';
  addedLines: string[];
  removedLines: string[];
}

export interface DiffResult {
  leftPageCount: number;
  rightPageCount: number;
  changedPages: number;
  pages: PageDiffSummary[];
}

/* ------------------------------------------------------------------ */
/* Performance Telemetry                                              */
/* ------------------------------------------------------------------ */

export interface PerfMetrics {
  lastOpenMs: number;
  lastRenderMs: number;
  avgRenderMs: number;
  renderedPagesCount: number;
  cachedPagesCount: number;
  memoryEstimateMb: number;
  fps: number;
  activeWorkers: number;
  sampleHistory: number[];
}

/* ------------------------------------------------------------------ */
/* Search                                                             */
/* ------------------------------------------------------------------ */

export interface SearchMatch {
  id: string;
  pageIndex: number;
  matchIndex: number;
  snippet: string;
  rects?: PdfRect[];
}

/* ------------------------------------------------------------------ */
/* Word Conversion, Long-Image Stitch & PDF Page Stitch               */
/* ------------------------------------------------------------------ */

export interface WordEngineStatus {
  id: string;
  name: string;
  available: boolean;
  detail?: string;
}

export interface WordConverterInfo {
  availableEngines: string[];
  defaultEngine: string | null;
  details: WordEngineStatus[];
}

export interface WordConvertResult {
  bytes: Uint8Array;
  engineUsed: string;
  pageCount: number;
  fileSizeBytes: number;
}

export type OfficeDocKind = 'word' | 'excel' | 'ppt';

export interface OfficeCategoryInfo {
  availableEngines: string[];
  defaultEngine: string | null;
  details: WordEngineStatus[];
}

export interface OfficeConverterInfo {
  word: OfficeCategoryInfo;
  excel: OfficeCategoryInfo;
  ppt: OfficeCategoryInfo;
  libreofficeAvailable: boolean;
  libreofficePath?: string | null;
}

export interface OfficeConvertResult {
  bytes: Uint8Array;
  engineUsed: string;
  docKind: OfficeDocKind;
  pageCount: number;
  fileSizeBytes: number;
}

export interface ImagesToPdfOptions {
  pageSize: 'fit' | 'a4' | 'letter';
  margin: number;
  orientation: 'auto' | 'portrait' | 'landscape';
  jpegQuality?: number;
}

export interface StitchImagesOptions {
  format: 'png' | 'jpeg' | 'webp';
  quality: number;
  gap: number;
  backgroundHex: string;
}

export type PdfStitchLayout = 'vertical' | 'horizontal' | 'nup';

export interface PdfStitchOptions {
  layout: PdfStitchLayout;
  gapPt?: number;
  marginPt?: number;
  normalizeSize?: boolean;
  nupPreset?: 2 | 4 | 6 | 9;
  pageSize?: 'a4' | 'letter' | 'a3';
  orientation?: 'auto' | 'portrait' | 'landscape';
  drawBorder?: boolean;
}
