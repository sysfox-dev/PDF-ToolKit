import {
  Activity,
  BookOpen,
  Command,
  Download,
  FileText,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  Save,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { AppMode, PdfDocumentTab, ReadingTheme } from '@/types/pdf';

const MODES: AppMode[] = ['view', 'annotate', 'edit', 'forms', 'organize', 'tools'];

export interface TopHeaderProps {
  onOpenFile?: () => void;
  onSave?: () => void;
  onExport?: () => void;
  onTabChange?: (tab: PdfDocumentTab | null) => void;
  onBeforeCloseTab?: (tab: PdfDocumentTab) => boolean;
}

export function TopHeader({
  onOpenFile,
  onSave,
  onExport,
  onTabChange,
  onBeforeCloseTab,
}: TopHeaderProps) {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const appMode = useAppStore((s) => s.appMode);
  const setAppMode = useAppStore((s) => s.setAppMode);
  const readingTheme = useAppStore((s) => s.readingTheme);
  const setReadingTheme = useAppStore((s) => s.setReadingTheme);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const searchOpen = useAppStore((s) => s.searchOpen);
  const setSearchOpen = useAppStore((s) => s.setSearchOpen);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const perfHudVisible = useAppStore((s) => s.perfHudVisible);
  const setPerfHudVisible = useAppStore((s) => s.setPerfHudVisible);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);

  const t = useT(locale);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  const cycleTheme = () => {
    const order: ReadingTheme[] = ['light', 'dark', 'sepia'];
    const next = order[(order.indexOf(readingTheme) + 1) % order.length];
    setReadingTheme(next);
  };

  const handleSelectTab = (tab: PdfDocumentTab) => {
    setActiveTab(tab.id);
    onTabChange?.(tab);
  };

  const handleCloseTab = (tab: PdfDocumentTab) => {
    if (onBeforeCloseTab && !onBeforeCloseTab(tab)) return;
    const idx = tabs.findIndex((item) => item.id === tab.id);
    closeTab(tab.id);
    if (tab.id === activeTabId) {
      const remaining = tabs.filter((item) => item.id !== tab.id);
      const fallback = remaining[Math.min(idx, remaining.length - 1)] ?? null;
      onTabChange?.(fallback);
    }
  };

  const themeLabel =
    readingTheme === 'dark'
      ? t.view.themeDark
      : readingTheme === 'sepia'
        ? t.view.themeSepia
        : t.view.themeLight;

  return (
    <header
      className="flex shrink-0 items-center gap-2 border-b px-2.5"
      style={{
        height: 'var(--header-height)',
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
      data-testid="top-header"
    >
      {/* Left: Sidebar toggle + Brand */}
      <div className="flex shrink-0 items-center gap-1.5">
        {activeTab && (
          <button
            type="button"
            className="shell-icon-btn h-7 w-7"
            data-active={sidebarOpen}
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title={`${t.actions.toggleSidebar} (Ctrl+B)`}
            aria-label={t.actions.toggleSidebar}
          >
            <PanelLeft size={15} />
          </button>
        )}
        <div className="flex items-center gap-2 pr-1">
          <div
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <FileText size={13} strokeWidth={2.2} />
          </div>
          <span className="hidden text-[13px] font-semibold tracking-tight lg:inline">
            {t.app.name}
          </span>
        </div>
      </div>

      {/* Document Tab Strip + Pinned Open Button */}
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <div
          className="shell-scroll-hidden flex min-w-0 items-center gap-1 overflow-x-auto px-1"
          role="tablist"
          aria-label="Open documents"
        >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              onClick={() => handleSelectTab(tab)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleSelectTab(tab);
                }
              }}
              className="group flex h-7 max-w-[190px] min-w-[92px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs transition-colors"
              style={{
                backgroundColor: isActive ? 'var(--bg-app)' : 'transparent',
                borderColor: isActive ? 'var(--border-default)' : 'transparent',
                color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                boxShadow: isActive ? 'var(--shadow-xs)' : 'none',
              }}
              title={tab.filePath ?? tab.name}
              data-testid={`doc-tab-${tab.id}`}
            >
              {tab.dirty ? (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: 'var(--warning)' }}
                  title={t.status.unsavedTooltip}
                  aria-label={t.tabs.unsaved}
                  data-testid={`doc-tab-dirty-${tab.id}`}
                />
              ) : (
                <FileText size={12} className="shrink-0 opacity-70" />
              )}
              <span className="truncate font-medium">{tab.name}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCloseTab(tab);
                }}
                className="ml-auto flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
                style={{ color: 'var(--text-secondary)' }}
                aria-label={`${t.tabs.closeTab}: ${tab.name}`}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        </div>
        {onOpenFile && (
          <button
            type="button"
            onClick={onOpenFile}
            className="shell-icon-btn h-6 w-6 shrink-0"
            title={`${t.tabs.newTab} (Ctrl+O)`}
            aria-label={t.tabs.newTab}
            data-testid="new-tab-btn"
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      {/* Segmented Mode Switcher */}
      <nav
        className="flex shrink-0 items-center gap-0.5 rounded-lg border p-0.5"
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-subtle)',
        }}
        aria-label="Workspace mode"
      >
        {MODES.map((mode) => {
          const active = appMode === mode;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => setAppMode(mode)}
              className="rounded-[5px] px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap transition-all"
              style={{
                backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                boxShadow: active ? 'var(--shadow-xs)' : 'none',
              }}
              aria-pressed={active}
              data-testid={`mode-btn-${mode}`}
            >
              {t.modes[mode]}
            </button>
          );
        })}
      </nav>

      {/* Right Quick Actions */}
      <div className="flex shrink-0 items-center gap-0.5 pl-1">
        <button
          type="button"
          className="shell-icon-btn h-7 w-7"
          data-active={searchOpen}
          disabled={!activeTab}
          onClick={() => setSearchOpen(!searchOpen)}
          title={`${t.actions.search} (Ctrl+F)`}
          aria-label={t.actions.search}
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          className="shell-icon-btn h-7 w-7"
          disabled={!activeTab || !onSave}
          onClick={onSave}
          title={`${t.actions.save} (Ctrl+S)`}
          aria-label={t.actions.save}
        >
          <Save size={14} />
        </button>
        <button
          type="button"
          className="shell-icon-btn h-7 w-7"
          disabled={!activeTab || !onExport}
          onClick={onExport}
          title={t.actions.export}
          aria-label={t.actions.export}
        >
          <Download size={14} />
        </button>

        <span
          className="mx-1 h-4 w-px shrink-0"
          style={{ backgroundColor: 'var(--border-subtle)' }}
        />

        <button
          type="button"
          className="shell-icon-btn h-7 w-7"
          onClick={cycleTheme}
          title={`${t.actions.toggleTheme}: ${themeLabel}`}
          aria-label={t.actions.toggleTheme}
          data-testid="theme-toggle-btn"
        >
          {readingTheme === 'dark' ? (
            <Moon size={14} />
          ) : readingTheme === 'sepia' ? (
            <BookOpen size={14} />
          ) : (
            <Sun size={14} />
          )}
        </button>

        <button
          type="button"
          className="shell-icon-btn h-7 px-1.5 text-[11px] font-medium"
          onClick={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}
          title={t.actions.toggleLanguage}
          aria-label={t.actions.toggleLanguage}
          data-testid="locale-toggle-btn"
        >
          {locale === 'zh-CN' ? 'EN' : '中文'}
        </button>

        <button
          type="button"
          className="shell-icon-btn h-7 w-7"
          data-active={perfHudVisible}
          onClick={() => setPerfHudVisible(!perfHudVisible)}
          title={t.actions.togglePerfHud}
          aria-label={t.actions.togglePerfHud}
          data-testid="perf-toggle-btn"
        >
          <Activity size={14} />
        </button>

        <button
          type="button"
          className="shell-icon-btn h-7 gap-1 px-1.5 text-[11px]"
          onClick={() => setCommandPaletteOpen(true)}
          title={`${t.actions.commandPalette} (Ctrl+K)`}
          aria-label={t.actions.commandPalette}
          data-testid="palette-trigger-btn"
        >
          <Command size={13} />
          <span className="kbd-chip hidden xl:inline-flex">⌘K</span>
        </button>

        {activeTab && (
          <button
            type="button"
            className="shell-icon-btn h-7 w-7"
            data-active={inspectorOpen}
            onClick={() => setInspectorOpen(!inspectorOpen)}
            title={t.actions.toggleInspector}
            aria-label={t.actions.toggleInspector}
          >
            <PanelRight size={15} />
          </button>
        )}
      </div>
    </header>
  );
}
