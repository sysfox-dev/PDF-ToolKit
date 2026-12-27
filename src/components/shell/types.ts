import type { ReactNode } from 'react';
import type { SidebarTab } from '@/store/slices/uiSlice';
import type { PdfDocumentTab, ToolModalId } from '@/types/pdf';

export type ShellSidebarPanel = SidebarTab | 'attachments';

export interface RecentFileEntry {
  id: string;
  name: string;
  filePath: string | null;
  fileSizeBytes: number;
  pageCount: number;
  lastOpenedAt: number;
}

export interface CommandAction {
  id: string;
  title: string;
  subtitle?: string;
  group: 'document' | 'view' | 'mode' | 'theme' | 'tools';
  shortcut?: string;
  keywords?: string[];
  icon?: ReactNode;
  disabled?: boolean;
  onExecute: () => void;
}

export interface AppShellProps {
  /** Primary engine label shown in status bar (e.g. "Tauri v2" / "browser-fallback") */
  engineLabel?: string;
  /** Current app version displayed in status bar (e.g. "0.1.0") */
  appVersion?: string;
  /** Highlight update indicator badge when a newer version is available */
  updateAvailable?: boolean;
  /** Open the update/settings modal */
  onOpenUpdateModal?: () => void;
  /** File / document actions wired by App.tsx */
  onOpenFile?: () => void;
  onDropFiles?: (files: File[]) => void;
  onNewBlankPdf?: () => void;
  onOpenDemoPdf?: () => void;
  onOpenStressTestPdf?: () => void;
  onSave?: () => void;
  onExport?: () => void;
  onOpenRecentFile?: (entry: RecentFileEntry) => void;
  onOpenToolModal?: (modal: ToolModalId) => void;
  onTogglePresentation?: () => void;

  /** Recent files list (falls back to internal localStorage helper if omitted) */
  recentFiles?: RecentFileEntry[];
  onClearRecentFiles?: () => void;
  onRemoveRecentFile?: (id: string) => void;

  /** Extra command palette actions contributed by other modules */
  extraCommands?: CommandAction[];

  /** Optional contextual toolbar rendered right beneath the 44px top header */
  subToolbarContent?: ReactNode;

  /** Optional main viewport content when a document is active */
  children?: ReactNode;

  /** Optional organize-mode full canvas replacement */
  organizerView?: ReactNode;

  /** Optional tools-mode full canvas replacement (if omitted, shows Quick Tools view) */
  toolsView?: ReactNode;

  /** Optional floating overlays over the main viewport (e.g. SearchBar, PerfHud) */
  floatingOverlayContent?: ReactNode;

  /** Sidebar panel slots */
  thumbnailsContent?: ReactNode;
  outlineContent?: ReactNode;
  annotationsContent?: ReactNode;
  bookmarksContent?: ReactNode;
  attachmentsContent?: ReactNode;

  /** Right inspector slot */
  rightInspectorTitle?: string;
  rightInspectorContent?: ReactNode;

  /** Optional override for home view */
  homeView?: ReactNode;

  /** Optional callback when user switches active tab or closes one */
  onTabChange?: (tab: PdfDocumentTab | null) => void;
  onBeforeCloseTab?: (tab: PdfDocumentTab) => boolean;
}
