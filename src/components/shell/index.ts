export { AppShell } from './AppShell';
export { TopHeader } from './TopHeader';
export { LeftSidebar } from './LeftSidebar';
export { RightInspector } from './RightInspector';
export { StatusBar } from './StatusBar';
export { HomeView } from './HomeView';
export { CommandPalette, filterCommands, fuzzyScore } from './CommandPalette';
export {
  addRecentFile,
  clearRecentFiles,
  formatFileSize,
  formatRelativeTime,
  loadRecentFiles,
  removeRecentFile,
  saveRecentFiles,
} from './recentFiles';
export type {
  AppShellProps,
  CommandAction,
  RecentFileEntry,
  ShellSidebarPanel,
} from './types';
