import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Combine,
  Download,
  FileImage,
  FileOutput,
  FilePlus2,
  FileType2,
  FolderOpen,
  Gauge,
  GitCompareArrows,
  Hexagon,
  Loader2,
  Minimize2,
  Moon,
  RotateCw,
  Ruler,
  Save,
  ScanText,
  Scissors,
  Search,
  Shield,
  Sparkles,
  Stamp,
  Sun,
  Waypoints,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { AppMode } from '@/types/pdf';
import { TopHeader } from './TopHeader';
import { LeftSidebar } from './LeftSidebar';
import { RightInspector } from './RightInspector';
import { StatusBar } from './StatusBar';
import { HomeView } from './HomeView';
import { CommandPalette } from './CommandPalette';
import {
  clearRecentFiles as clearStoredRecent,
  loadRecentFiles,
  removeRecentFile as removeStoredRecent,
} from './recentFiles';
import type { AppShellProps, CommandAction, RecentFileEntry } from './types';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function AppShell({
  engineLabel,
  appVersion,
  updateAvailable,
  onOpenUpdateModal,
  onOpenFile,
  onDropFiles,
  onNewBlankPdf,
  onOpenDemoPdf,
  onOpenStressTestPdf,
  onSave,
  onExport,
  onOpenRecentFile,
  onOpenToolModal,
  onTogglePresentation,
  recentFiles: controlledRecentFiles,
  onClearRecentFiles,
  onRemoveRecentFile,
  extraCommands,
  subToolbarContent,
  children,
  organizerView,
  toolsView,
  floatingOverlayContent,
  thumbnailsContent,
  outlineContent,
  annotationsContent,
  bookmarksContent,
  attachmentsContent,
  rightInspectorTitle,
  rightInspectorContent,
  homeView,
  onTabChange,
  onBeforeCloseTab,
}: AppShellProps) {
  const locale = useAppStore((s) => s.locale);
  const readingTheme = useAppStore((s) => s.readingTheme);
  const setReadingTheme = useAppStore((s) => s.setReadingTheme);
  const appMode = useAppStore((s) => s.appMode);
  const setAppMode = useAppStore((s) => s.setAppMode);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const annotationsByDoc = useAppStore((s) => s.annotationsByDoc);
  const bookmarksByDoc = useAppStore((s) => s.bookmarksByDoc);
  const zoom = useAppStore((s) => s.zoom);
  const setZoom = useAppStore((s) => s.setZoom);
  const setZoomPreset = useAppStore((s) => s.setZoomPreset);
  const rotateView = useAppStore((s) => s.rotateView);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const searchOpen = useAppStore((s) => s.searchOpen);
  const setSearchOpen = useAppStore((s) => s.setSearchOpen);
  const commandPaletteOpen = useAppStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const perfHudVisible = useAppStore((s) => s.perfHudVisible);
  const setPerfHudVisible = useAppStore((s) => s.setPerfHudVisible);
  const openModal = useAppStore((s) => s.openModal);
  const busyMessage = useAppStore((s) => s.busyMessage);
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  const t = useT(locale);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  const [internalRecent, setInternalRecent] = useState<RecentFileEntry[]>(() =>
    loadRecentFiles(),
  );
  const recentFiles = controlledRecentFiles ?? internalRecent;

  // Auto-dismiss toasts (4s for info/success/warning, 7s for error) with proper cleanup
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = toastTimersRef.current;
    const activeIds = new Set(toasts.map((toast) => toast.id));

    for (const [id, timer] of timers.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(timer);
        timers.delete(id);
      }
    }

    for (const toast of toasts) {
      if (!timers.has(toast.id)) {
        const delay = toast.kind === 'error' ? 7000 : 4000;
        const timer = setTimeout(() => {
          timers.delete(toast.id);
          dismissToast(toast.id);
        }, delay);
        timers.set(toast.id, timer);
      }
    }
  }, [toasts, dismissToast]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Apply reading theme attribute to root document
  useEffect(() => {
    document.documentElement.setAttribute(
      'data-theme',
      readingTheme === 'light' ? '' : readingTheme,
    );
  }, [readingTheme]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
        return;
      }

      if (mod && key === 'o' && onOpenFile) {
        e.preventDefault();
        onOpenFile();
        return;
      }

      if (mod && key === 's' && activeTab && onSave) {
        e.preventDefault();
        onSave();
        return;
      }

      if (mod && key === 'f' && activeTab) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      if (mod && key === 'b' && activeTab) {
        e.preventDefault();
        setSidebarOpen(!sidebarOpen);
        return;
      }

      if (!isEditableTarget(e.target) && activeTab && mod) {
        if (key === '=' || key === '+') {
          e.preventDefault();
          setZoom(zoom + 0.15);
        } else if (key === '-') {
          e.preventDefault();
          setZoom(zoom - 0.15);
        } else if (key === '0') {
          e.preventDefault();
          setZoomPreset('fit-width');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTab,
    commandPaletteOpen,
    onOpenFile,
    onSave,
    setCommandPaletteOpen,
    setSearchOpen,
    setSidebarOpen,
    setZoom,
    setZoomPreset,
    sidebarOpen,
    zoom,
  ]);

  const handleRemoveRecent = (id: string) => {
    if (onRemoveRecentFile) {
      onRemoveRecentFile(id);
    } else {
      setInternalRecent((prev) => removeStoredRecent(prev, id));
    }
  };

  const handleClearRecent = () => {
    if (onClearRecentFiles) {
      onClearRecentFiles();
    } else {
      setInternalRecent(clearStoredRecent());
    }
  };

  const triggerTool = (id: Parameters<typeof openModal>[0]) => {
    if (onOpenToolModal) onOpenToolModal(id);
    else openModal(id);
  };

  const commands = useMemo<CommandAction[]>(() => {
    const modeIds: AppMode[] = ['view', 'annotate', 'edit', 'forms', 'organize', 'tools'];
    const base: CommandAction[] = [
      {
        id: 'doc.open',
        title: t.actions.open,
        group: 'document',
        shortcut: 'Ctrl+O',
        keywords: ['open', 'file', 'import'],
        icon: <FolderOpen size={13} />,
        disabled: !onOpenFile,
        onExecute: () => onOpenFile?.(),
      },
      {
        id: 'doc.new-blank',
        title: t.actions.newBlank,
        group: 'document',
        keywords: ['new', 'blank', 'create'],
        icon: <FilePlus2 size={13} />,
        disabled: !onNewBlankPdf,
        onExecute: () => onNewBlankPdf?.(),
      },
      {
        id: 'doc.demo',
        title: t.actions.generateSample,
        group: 'document',
        keywords: ['sample', 'demo', 'example'],
        icon: <Sparkles size={13} />,
        disabled: !onOpenDemoPdf,
        onExecute: () => onOpenDemoPdf?.(),
      },
      {
        id: 'doc.stress',
        title: t.actions.generateStress,
        group: 'document',
        keywords: ['stress', 'benchmark', '100', 'pages'],
        icon: <Gauge size={13} />,
        disabled: !onOpenStressTestPdf,
        onExecute: () => onOpenStressTestPdf?.(),
      },
      {
        id: 'doc.save',
        title: t.actions.save,
        group: 'document',
        shortcut: 'Ctrl+S',
        keywords: ['save', 'write'],
        icon: <Save size={13} />,
        disabled: !activeTab || !onSave,
        onExecute: () => onSave?.(),
      },
      {
        id: 'doc.export',
        title: t.actions.export,
        group: 'document',
        keywords: ['export', 'download', 'save as'],
        icon: <Download size={13} />,
        disabled: !activeTab || !onExport,
        onExecute: () => onExport?.(),
      },
      {
        id: 'view.search',
        title: t.actions.search,
        group: 'view',
        shortcut: 'Ctrl+F',
        keywords: ['find', 'search', 'text'],
        icon: <Search size={13} />,
        disabled: !activeTab,
        onExecute: () => setSearchOpen(!searchOpen),
      },
      {
        id: 'view.rotate-cw',
        title: t.actions.rotateRight,
        group: 'view',
        keywords: ['rotate', '90'],
        icon: <RotateCw size={13} />,
        disabled: !activeTab,
        onExecute: () => rotateView(90),
      },
      {
        id: 'view.perf',
        title: t.actions.togglePerfHud,
        group: 'view',
        keywords: ['perf', 'fps', 'memory', 'hud', 'monitor'],
        icon: <Activity size={13} />,
        onExecute: () => setPerfHudVisible(!perfHudVisible),
      },
      {
        id: 'view.fit-width',
        title: t.view.fitWidth,
        group: 'view',
        shortcut: 'Ctrl+0',
        keywords: ['zoom', 'fit', 'width'],
        disabled: !activeTab,
        onExecute: () => setZoomPreset('fit-width'),
      },
      {
        id: 'view.fit-page',
        title: t.view.fitPage,
        group: 'view',
        keywords: ['zoom', 'fit', 'page'],
        disabled: !activeTab,
        onExecute: () => setZoomPreset('fit-page'),
      },
      {
        id: 'theme.light',
        title: `${t.actions.toggleTheme}: ${t.view.themeLight}`,
        group: 'theme',
        keywords: ['theme', 'light', 'bright'],
        icon: <Sun size={13} />,
        onExecute: () => setReadingTheme('light'),
      },
      {
        id: 'theme.dark',
        title: `${t.actions.toggleTheme}: ${t.view.themeDark}`,
        group: 'theme',
        keywords: ['theme', 'dark', 'night'],
        icon: <Moon size={13} />,
        onExecute: () => setReadingTheme('dark'),
      },
      {
        id: 'theme.sepia',
        title: `${t.actions.toggleTheme}: ${t.view.themeSepia}`,
        group: 'theme',
        keywords: ['theme', 'sepia', 'warm', 'reading'],
        icon: <BookOpen size={13} />,
        onExecute: () => setReadingTheme('sepia'),
      },
      ...modeIds.map((mode) => ({
        id: `mode.${mode}`,
        title: t.modes[mode],
        subtitle: t.palette.groupMode,
        group: 'mode' as const,
        keywords: ['mode', mode],
        onExecute: () => setAppMode(mode),
      })),
      {
        id: 'tool.merge',
        title: t.quickTools.merge,
        subtitle: t.quickTools.mergeDesc,
        group: 'tools',
        keywords: ['merge', 'combine', 'stitch', 'interleave', 'nup', '合并', '拼接', '拼版'],
        icon: <Combine size={13} />,
        onExecute: () => triggerTool('merge'),
      },
      {
        id: 'tool.export_images',
        title: t.quickTools.pdfToImages,
        subtitle: t.quickTools.pdfToImagesDesc,
        group: 'tools',
        keywords: ['image', 'png', 'jpg', 'webp', 'long', 'export', 'pdf转图片', '长图'],
        icon: <FileOutput size={13} />,
        onExecute: () => triggerTool('export_images'),
      },
      {
        id: 'tool.images_to_pdf',
        title: t.quickTools.imagesToPdf,
        subtitle: t.quickTools.imagesToPdfDesc,
        group: 'tools',
        keywords: ['image', 'png', 'jpg', 'webp', 'pdf', '图片转pdf'],
        icon: <FileImage size={13} />,
        onExecute: () => triggerTool('images_to_pdf'),
      },
      {
        id: 'tool.files_to_pdf',
        title: t.quickTools.filesToPdf,
        subtitle: t.quickTools.filesToPdfDesc,
        group: 'tools',
        keywords: ['convert', 'word', 'excel', 'ppt', 'powerpoint', 'csv', 'txt', 'md', 'markdown', 'html', 'image', 'bmp', 'gif', 'tiff', 'svg', '文件转pdf', '转换'],
        icon: <FilePlus2 size={13} />,
        onExecute: () => triggerTool('files_to_pdf'),
      },
      {
        id: 'tool.word_to_pdf',
        title: t.quickTools.wordToPdf,
        subtitle: t.quickTools.wordToPdfDesc,
        group: 'tools',
        keywords: ['word', 'docx', 'doc', 'rtf', 'odt', 'wps', 'libreoffice', 'word转pdf'],
        icon: <FileType2 size={13} />,
        onExecute: () => triggerTool('word_to_pdf'),
      },
      {
        id: 'tool.split',
        title: t.quickTools.split,
        subtitle: t.quickTools.splitDesc,
        group: 'tools',
        keywords: ['split', 'extract'],
        icon: <Scissors size={13} />,
        onExecute: () => triggerTool('split'),
      },
      {
        id: 'tool.compress',
        title: t.quickTools.compress,
        subtitle: t.quickTools.compressDesc,
        group: 'tools',
        keywords: ['compress', 'optimize', 'shrink'],
        icon: <Minimize2 size={13} />,
        onExecute: () => triggerTool('compress'),
      },
      {
        id: 'tool.encrypt',
        title: t.quickTools.encrypt,
        subtitle: t.quickTools.encryptDesc,
        group: 'tools',
        keywords: ['encrypt', 'password', 'security'],
        icon: <Shield size={13} />,
        onExecute: () => triggerTool('encrypt'),
      },
      {
        id: 'tool.watermark',
        title: t.quickTools.watermark,
        subtitle: t.quickTools.watermarkDesc,
        group: 'tools',
        keywords: ['watermark', 'stamp'],
        icon: <Stamp size={13} />,
        onExecute: () => triggerTool('watermark'),
      },
      {
        id: 'tool.ocr',
        title: t.quickTools.ocr,
        subtitle: t.quickTools.ocrDesc,
        group: 'tools',
        keywords: ['ocr', 'scan', 'recognize'],
        icon: <ScanText size={13} />,
        onExecute: () => triggerTool('ocr'),
      },
      {
        id: 'tool.diff',
        title: t.quickTools.diff,
        subtitle: t.quickTools.diffDesc,
        group: 'tools',
        keywords: ['diff', 'compare'],
        icon: <GitCompareArrows size={13} />,
        onExecute: () => triggerTool('diff'),
      },
      {
        id: 'tool.measure_distance',
        title: locale === 'zh-CN' ? '测量距离' : 'Measure Distance',
        subtitle:
          locale === 'zh-CN' ? '测量两点间的长度与比例尺距离' : 'Measure length between two points',
        group: 'tools',
        keywords: ['measure', 'distance', 'ruler', 'length', '测量', '距离', '尺'],
        icon: <Ruler size={13} />,
        disabled: !activeTab,
        onExecute: () => {
          setAppMode('annotate');
          setActiveTool('measure_distance');
          setInspectorOpen(true);
        },
      },
      {
        id: 'tool.measure_perimeter',
        title: locale === 'zh-CN' ? '测量周长' : 'Measure Perimeter',
        subtitle:
          locale === 'zh-CN' ? '沿多段折线测量总周长' : 'Measure total perimeter along a polyline',
        group: 'tools',
        keywords: ['measure', 'perimeter', 'polyline', 'length', '测量', '周长'],
        icon: <Waypoints size={13} />,
        disabled: !activeTab,
        onExecute: () => {
          setAppMode('annotate');
          setActiveTool('measure_perimeter');
          setInspectorOpen(true);
        },
      },
      {
        id: 'tool.measure_area',
        title: locale === 'zh-CN' ? '测量面积' : 'Measure Area',
        subtitle:
          locale === 'zh-CN' ? '测量闭合多边形区域的面积' : 'Measure enclosed polygon area',
        group: 'tools',
        keywords: ['measure', 'area', 'polygon', '测量', '面积'],
        icon: <Hexagon size={13} />,
        disabled: !activeTab,
        onExecute: () => {
          setAppMode('annotate');
          setActiveTool('measure_area');
          setInspectorOpen(true);
        },
      },
      {
        id: 'app.updates',
        title: t.updater.commandCheck,
        subtitle: t.updater.commandCheckDesc,
        group: 'tools',
        keywords: ['update', 'upgrade', 'version', 'patch', 'mirror', '更新', '升级', '版本', '设置', '镜像'],
        icon: <Download size={13} />,
        onExecute: () => {
          if (onOpenUpdateModal) onOpenUpdateModal();
          else triggerTool('settings');
        },
      },
    ];
    return extraCommands ? [...base, ...extraCommands] : base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeTab,
    extraCommands,
    locale,
    onExport,
    onNewBlankPdf,
    onOpenDemoPdf,
    onOpenFile,
    onOpenStressTestPdf,
    onOpenUpdateModal,
    onSave,
    perfHudVisible,
    searchOpen,
    t,
  ]);

  const annotationCount = activeTab ? (annotationsByDoc[activeTab.id]?.length ?? 0) : 0;
  const bookmarkCount = activeTab ? (bookmarksByDoc[activeTab.id]?.length ?? 0) : 0;

  const renderMainContent = () => {
    if (!activeTab) {
      if (appMode === 'tools' && toolsView) {
        return toolsView;
      }
      return (
        homeView ?? (
          <HomeView
            onOpenFile={onOpenFile}
            onDropFiles={onDropFiles}
            onNewBlankPdf={onNewBlankPdf}
            onOpenDemoPdf={onOpenDemoPdf}
            onOpenStressTestPdf={onOpenStressTestPdf}
            onOpenToolModal={onOpenToolModal}
            recentFiles={recentFiles}
            onOpenRecentFile={onOpenRecentFile}
            onRemoveRecentFile={handleRemoveRecent}
            onClearRecentFiles={handleClearRecent}
          />
        )
      );
    }

    if (appMode === 'organize' && organizerView) {
      return organizerView;
    }
    if (appMode === 'tools' && toolsView) {
      return toolsView;
    }
    return children;
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
      data-testid="app-shell"
    >
      <TopHeader
        onOpenFile={onOpenFile}
        onSave={onSave}
        onExport={onExport}
        onTabChange={onTabChange}
        onBeforeCloseTab={onBeforeCloseTab}
      />

      {subToolbarContent && activeTab && (
        <div
          className="shrink-0 border-b"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {subToolbarContent}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {activeTab && appMode !== 'organize' && (
          <LeftSidebar
            thumbnailsContent={thumbnailsContent}
            outlineContent={outlineContent}
            annotationsContent={annotationsContent}
            bookmarksContent={bookmarksContent}
            attachmentsContent={attachmentsContent}
            annotationCount={annotationCount}
            bookmarkCount={bookmarkCount}
          />
        )}

        <main
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
          style={{ backgroundColor: 'var(--bg-canvas)' }}
        >
          {renderMainContent()}
          {floatingOverlayContent}
        </main>

        {activeTab && (
          <RightInspector
            title={rightInspectorTitle}
            content={rightInspectorContent}
            activeTab={activeTab}
          />
        )}
      </div>

      <StatusBar
        activeTab={activeTab}
        engineLabel={engineLabel}
        appVersion={appVersion}
        updateAvailable={updateAvailable}
        onOpenUpdateModal={onOpenUpdateModal}
        onTogglePresentation={onTogglePresentation}
      />

      <CommandPalette actions={commands} />

      {/* Busy Banner */}
      {busyMessage && (
        <div
          className="fixed bottom-10 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-medium"
          style={{
            backgroundColor: 'var(--bg-surface-elevated)',
            borderColor: 'var(--border-default)',
            boxShadow: 'var(--shadow-popover)',
          }}
          role="status"
        >
          <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />
          <span>{busyMessage}</span>
        </div>
      )}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed right-4 bottom-10 z-40 flex flex-col gap-2">
          {toasts.map((toast) => {
            const accentColor =
              toast.kind === 'error'
                ? 'var(--danger)'
                : toast.kind === 'warning'
                  ? 'var(--warning)'
                  : toast.kind === 'success'
                    ? 'var(--success)'
                    : 'var(--accent)';
            return (
              <div
                key={toast.id}
                className="flex min-w-[220px] max-w-[340px] items-center gap-2 rounded-lg border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderColor: 'var(--border-default)',
                  boxShadow: 'var(--shadow-popover)',
                }}
                role="alert"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: accentColor }}
                />
                <span className="flex-1">{toast.message}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="shell-icon-btn h-5 w-5 shrink-0"
                  aria-label={t.actions.close}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
