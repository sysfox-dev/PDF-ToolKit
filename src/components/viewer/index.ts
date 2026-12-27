export { PdfViewport } from './PdfViewport';
export type { PdfViewportProps } from './PdfViewport';
export { PerfHud } from './PerfHud';
export type { PerfHudProps } from './PerfHud';
export { SearchBar, SearchHighlightOverlay } from './SearchBar';
export type { SearchBarProps, SearchHighlightOverlayProps } from './SearchBar';
export { TextLayer, normalizeClientRects } from './TextLayer';
export type { TextLayerProps, TextLayerSpan, TextSelectionPayload } from './TextLayer';
export { ThumbnailSidebar, getVisibleThumbnailRange } from './ThumbnailSidebar';
export type { ThumbnailSidebarProps } from './ThumbnailSidebar';
export { OutlinePanel, resolvePdfjsOutline } from './OutlinePanel';
export type { OutlinePanelProps } from './OutlinePanel';
export { BookmarkPanel } from './BookmarkPanel';
export type { BookmarkPanelProps } from './BookmarkPanel';
export {
  DEFAULT_PAGE_GAP,
  DEFAULT_PADDING_Y,
  DEFAULT_SPREAD_GAP,
  buildVirtualLayout,
  computeFitScale,
  findCenterPage,
  findVisibleRowRange,
} from './virtualizer';
export type {
  VirtualLayoutResult,
  VirtualPageSlot,
  VirtualRowLayout,
  VisibleRange,
} from './virtualizer';
