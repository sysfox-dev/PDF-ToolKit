import { useEffect, useState } from 'react';
import { FileText, FolderOpen, Layers, Sparkles, ShieldCheck, Moon, Sun, BookOpen } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import { generateSamplePdf } from '@/lib/samplePdf';
import { inspectPdf, isTauriEnvironment, openPdfDialog, pingEngine } from '@/lib/tauri-bridge';
import {
  CropBoxModal,
  MergeStudioModal,
  PageOrganizerView,
  SplitStudioModal,
} from '@/components/organizer';
import type { AppMode, ReadingTheme } from '@/types/pdf';

const MODES: AppMode[] = ['view', 'annotate', 'edit', 'forms', 'organize', 'tools'];

export function App() {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const appMode = useAppStore((s) => s.appMode);
  const setAppMode = useAppStore((s) => s.setAppMode);
  const readingTheme = useAppStore((s) => s.readingTheme);
  const setReadingTheme = useAppStore((s) => s.setReadingTheme);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const activeModal = useAppStore((s) => s.activeModal);
  const openModal = useAppStore((s) => s.openModal);
  const closeModal = useAppStore((s) => s.closeModal);
  const recordOpenTime = useAppStore((s) => s.recordOpenTime);
  const perf = useAppStore((s) => s.perf);

  const t = useT(locale);
  const [engineLabel, setEngineLabel] = useState<string>(
    isTauriEnvironment() ? t.app.tauriNative : t.app.browserFallback,
  );

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', readingTheme === 'light' ? '' : readingTheme);
  }, [readingTheme]);

  useEffect(() => {
    void pingEngine().then((res) => {
      setEngineLabel(`${res.engine} v${res.version}`);
    });
  }, []);

  const handleLoadSample = async () => {
    const start = performance.now();
    const bytes = await generateSamplePdf();
    const info = await inspectPdf(bytes);
    recordOpenTime(performance.now() - start);
    openTab({
      id: `sample-${Date.now()}`,
      name: 'PDF-Toolkit-Sample.pdf',
      filePath: null,
      bytes,
      fileSizeBytes: bytes.byteLength,
      pageCount: info.pageCount,
      geometries: Array.from({ length: info.pageCount }, (_, i) => ({
        pageIndex: i,
        width: 595.28,
        height: 841.89,
        rotation: 0,
      })),
      outlines: [],
      metadata: {
        title: info.title,
        author: info.author,
        subject: info.subject,
        keywords: info.keywords,
        creator: info.creator,
        producer: info.producer,
        pdfVersion: info.pdfVersion,
      },
      encrypted: info.encrypted,
      dirty: false,
      lastModified: Date.now(),
      revision: 1,
    });
  };

  const handleOpenFile = async () => {
    const files = await openPdfDialog(false);
    const file = files[0];
    if (!file) return;
    const start = performance.now();
    const info = await inspectPdf(file.bytes);
    recordOpenTime(performance.now() - start);
    openTab({
      id: `doc-${Date.now()}`,
      name: file.name,
      filePath: file.filePath,
      bytes: file.bytes,
      fileSizeBytes: file.bytes.byteLength,
      pageCount: info.pageCount,
      geometries: Array.from({ length: info.pageCount }, (_, i) => ({
        pageIndex: i,
        width: 595.28,
        height: 841.89,
        rotation: 0,
      })),
      outlines: [],
      metadata: {
        title: info.title,
        author: info.author,
        subject: info.subject,
        keywords: info.keywords,
        creator: info.creator,
        producer: info.producer,
        pdfVersion: info.pdfVersion,
      },
      encrypted: info.encrypted,
      dirty: false,
      lastModified: Date.now(),
      revision: 1,
    });
  };

  const cycleTheme = () => {
    const order: ReadingTheme[] = ['light', 'dark', 'sepia'];
    const next = order[(order.indexOf(readingTheme) + 1) % order.length];
    setReadingTheme(next);
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* Top Toolbar */}
      <header
        className="flex shrink-0 items-center justify-between border-b px-3"
        style={{
          height: 'var(--toolbar-height)',
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-7 w-7 items-center justify-center rounded-lg text-white"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <FileText size={16} />
          </div>
          <span className="text-sm font-semibold tracking-tight">{t.app.name}</span>
        </div>

        <nav className="flex items-center gap-1 rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
          {MODES.map((mode) => {
            const active = appMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setAppMode(mode)}
                className="rounded-md px-3 py-1 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {t.modes[mode]}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={cycleTheme}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:opacity-80"
            style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}
            title={readingTheme}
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
            onClick={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}
            className="rounded-md px-2 py-1 text-xs font-medium"
            style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}
          >
            {locale === 'zh-CN' ? 'EN' : '中文'}
          </button>
        </div>
      </header>

      {/* Tab Bar */}
      {tabs.length > 0 && (
        <div
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2"
          style={{
            height: 'var(--tabbar-height)',
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className="flex max-w-[220px] cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1 text-xs"
                style={{
                  backgroundColor: isActive ? 'var(--bg-surface)' : 'transparent',
                  borderColor: isActive ? 'var(--border-default)' : 'transparent',
                  color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                <FileText size={12} className="shrink-0" />
                <span className="truncate font-medium">{tab.name}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="ml-1 opacity-60 hover:opacity-100"
                  aria-label={t.actions.close}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Main Viewport Area */}
      <main
        className="flex min-h-0 flex-1 flex-col items-center justify-center p-8"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        {!activeTab ? (
          <div
            className="flex w-full max-w-lg flex-col items-center rounded-2xl border p-8 text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              boxShadow: 'var(--shadow-page)',
            }}
          >
            <div
              className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Layers size={24} />
            </div>
            <h1 className="mb-2 text-lg font-semibold tracking-tight">{t.empty.title}</h1>
            <p className="mb-6 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {t.empty.subtitle}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleOpenFile}
                className="flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <FolderOpen size={14} />
                {t.actions.open}
              </button>
              <button
                type="button"
                onClick={handleLoadSample}
                className="flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <Sparkles size={14} />
                {t.actions.generateSample}
              </button>
            </div>
          </div>
        ) : appMode === 'organize' ? (
          <div className="h-full w-full min-h-0 flex-1 overflow-hidden">
            <PageOrganizerView
              onOpenCrop={() => openModal('crop')}
              onOpenMerge={() => openModal('merge')}
              onOpenSplit={() => openModal('split')}
            />
          </div>
        ) : (
          <div
            className="flex w-full max-w-xl flex-col gap-3 rounded-xl border p-6"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              boxShadow: 'var(--shadow-page)',
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{activeTab.name}</h2>
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
              >
                {activeTab.pageCount} pages
              </span>
            </div>
            <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {(activeTab.fileSizeBytes / 1024).toFixed(1)} KB · PDF {activeTab.metadata.pdfVersion ?? '1.7'} ·
              {' '}Opened in {perf.lastOpenMs} ms
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                <div style={{ color: 'var(--text-muted)' }}>Title</div>
                <div className="font-medium">{activeTab.metadata.title ?? '—'}</div>
              </div>
              <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                <div style={{ color: 'var(--text-muted)' }}>Author</div>
                <div className="font-medium">{activeTab.metadata.author ?? '—'}</div>
              </div>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Scaffold ready — Wave 2 modules will mount the virtualized PDF.js viewer, annotation layer, and tools here.
            </p>
          </div>
        )}
      </main>

      {/* Status Bar */}
      <footer
        className="flex shrink-0 items-center justify-between border-t px-3 text-[11px] tabular-nums"
        style={{
          height: 'var(--statusbar-height)',
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-muted)',
        }}
      >
        <div className="flex items-center gap-2">
          <ShieldCheck size={12} style={{ color: 'var(--success)' }} />
          <span>{engineLabel}</span>
        </div>
        <div>
          {activeTab
            ? `${t.status.page} 1 / ${activeTab.pageCount} · ${(activeTab.fileSizeBytes / 1024).toFixed(1)} KB`
            : t.status.noDocument}
        </div>
      </footer>

      {activeModal === 'crop' && <CropBoxModal open onClose={closeModal} />}
      {activeModal === 'merge' && <MergeStudioModal open onClose={closeModal} />}
      {activeModal === 'split' && <SplitStudioModal open onClose={closeModal} />}
    </div>
  );
}

export default App;
