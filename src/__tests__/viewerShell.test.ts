import { createElement } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useAppStore } from '@/store/useAppStore';
import { zhCN } from '@/i18n/zh-CN';
import { enUS } from '@/i18n/en-US';
import {
  AppShell,
  CommandPalette,
  filterCommands,
  fuzzyScore,
  addRecentFile,
  removeRecentFile,
  clearRecentFiles,
  formatFileSize,
  type CommandAction,
} from '@/components/shell';
import type { PdfDocumentTab } from '@/types/pdf';

function makeTab(overrides: Partial<PdfDocumentTab> = {}): PdfDocumentTab {
  return {
    id: 'tab-1',
    name: 'Quarterly-Report.pdf',
    filePath: '/docs/Quarterly-Report.pdf',
    bytes: new Uint8Array([37, 80, 68, 70]),
    fileSizeBytes: 24576,
    pageCount: 12,
    geometries: Array.from({ length: 12 }, (_, i) => ({
      pageIndex: i,
      width: 595,
      height: 842,
      rotation: 0,
    })),
    outlines: [],
    metadata: { title: 'Q4 Report', author: 'Finance Team', pdfVersion: '1.7' },
    encrypted: false,
    dirty: false,
    lastModified: Date.now(),
    revision: 1,
    ...overrides,
  };
}

describe('i18n parity', () => {
  it('en-US has identical section and key structure to zh-CN', () => {
    const zhSections = Object.keys(zhCN).sort();
    const enSections = Object.keys(enUS).sort();
    expect(enSections).toEqual(zhSections);

    for (const section of zhSections) {
      const zhKeys = Object.keys(zhCN[section as keyof typeof zhCN]).sort();
      const enKeys = Object.keys(enUS[section as keyof typeof enUS]).sort();
      expect(enKeys).toEqual(zhKeys);
    }
  });
});

describe('fuzzy command matching', () => {
  const sampleActions: CommandAction[] = [
    { id: 'merge', title: 'Merge PDF', group: 'tools', keywords: ['combine'], onExecute: vi.fn() },
    { id: 'theme-dark', title: 'Dark Theme', group: 'theme', keywords: ['night'], onExecute: vi.fn() },
    { id: 'disabled', title: 'Save Disabled', group: 'document', disabled: true, onExecute: vi.fn() },
  ];

  it('scores prefix higher than subsequence and excludes disabled actions', () => {
    expect(fuzzyScore('merge', 'Merge PDF')).toBeGreaterThan(fuzzyScore('mpdf', 'Merge PDF'));
    expect(fuzzyScore('xyz', 'Merge PDF')).toBe(0);

    const results = filterCommands(sampleActions, 'combine');
    expect(results.map((r) => r.id)).toEqual(['merge']);

    const all = filterCommands(sampleActions, '');
    expect(all.map((r) => r.id)).toEqual(['merge', 'theme-dark']);
  });
});

describe('recentFiles helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('dedupes by filePath, caps at 10, removes, and clears cleanly', () => {
    let list = addRecentFile([], {
      id: 'a',
      name: 'a.pdf',
      filePath: '/a.pdf',
      fileSizeBytes: 1024,
      pageCount: 2,
    });
    expect(list).toHaveLength(1);

    list = addRecentFile(list, {
      id: 'a-dup',
      name: 'a.pdf',
      filePath: '/a.pdf',
      fileSizeBytes: 2048,
      pageCount: 3,
    });
    expect(list).toHaveLength(1);
    expect(list[0].pageCount).toBe(3);

    for (let i = 0; i < 12; i++) {
      list = addRecentFile(list, {
        id: `doc-${i}`,
        name: `doc-${i}.pdf`,
        filePath: `/doc-${i}.pdf`,
        fileSizeBytes: 512,
        pageCount: 1,
      });
    }
    expect(list).toHaveLength(10);

    list = removeRecentFile(list, 'doc-11');
    expect(list).toHaveLength(9);

    list = clearRecentFiles();
    expect(list).toHaveLength(0);
  });

  it('formats file sizes clearly', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });
});

describe('AppShell', () => {
  beforeEach(() => {
    useAppStore.setState({
      tabs: [],
      activeTabId: null,
      locale: 'zh-CN',
      readingTheme: 'light',
      appMode: 'view',
      sidebarOpen: true,
      sidebarTab: 'thumbnails',
      inspectorOpen: false,
      commandPaletteOpen: false,
      perfHudVisible: false,
      currentPage: 1,
      zoom: 1,
      zoomPreset: 'fit-width',
      searchOpen: false,
      toasts: [],
      busyMessage: null,
    });
  });

  it('renders HomeView with actions and quick tool cards when no document is open', () => {
    const onOpenFile = vi.fn();
    const onOpenDemoPdf = vi.fn();
    const onOpenStressTestPdf = vi.fn();
    const onOpenToolModal = vi.fn();

    render(
      createElement(AppShell, {
        onOpenFile,
        onOpenDemoPdf,
        onOpenStressTestPdf,
        onOpenToolModal,
      }),
    );

    expect(screen.getByTestId('home-view')).toBeTruthy();
    fireEvent.click(screen.getByTestId('home-open-btn'));
    fireEvent.click(screen.getByTestId('home-demo-btn'));
    fireEvent.click(screen.getByTestId('home-stress-btn'));
    fireEvent.click(screen.getByTestId('quick-tool-merge'));

    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenDemoPdf).toHaveBeenCalledTimes(1);
    expect(onOpenStressTestPdf).toHaveBeenCalledTimes(1);
    expect(onOpenToolModal).toHaveBeenCalledWith('merge');
  });

  it('renders document tabs with unsaved dot, sidebar panels, inspector slot, and status bar jump', () => {
    const tab = makeTab({ dirty: true });
    useAppStore.setState({ tabs: [tab], activeTabId: tab.id, inspectorOpen: true });

    render(
      createElement(
        AppShell,
        {
          thumbnailsContent: createElement('div', { 'data-testid': 'slot-thumbs' }, 'Thumbnails'),
          rightInspectorContent: createElement('div', { 'data-testid': 'slot-inspector' }, 'Inspector'),
        },
        createElement('div', { 'data-testid': 'slot-viewport' }, 'Viewport'),
      ),
    );

    expect(screen.getByTestId('doc-tab-tab-1')).toBeTruthy();
    expect(screen.getByTestId('doc-tab-dirty-tab-1')).toBeTruthy();
    expect(screen.getByTestId('slot-thumbs')).toBeTruthy();
    expect(screen.getByTestId('slot-inspector')).toBeTruthy();
    expect(screen.getByTestId('slot-viewport')).toBeTruthy();

    // Jump to page 7 in status bar
    const pageInput = screen.getByTestId('status-page-input') as HTMLInputElement;
    fireEvent.change(pageInput, { target: { value: '7' } });
    fireEvent.keyDown(pageInput, { key: 'Enter' });
    expect(useAppStore.getState().currentPage).toBe(7);

    // Toggle sidebar collapse by clicking active tab icon
    fireEvent.click(screen.getByTestId('sidebar-tab-thumbnails'));
    expect(useAppStore.getState().sidebarOpen).toBe(false);
  });

  it('cycles theme and switches locale cleanly', () => {
    render(createElement(AppShell));

    fireEvent.click(screen.getByTestId('theme-toggle-btn'));
    expect(useAppStore.getState().readingTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    fireEvent.click(screen.getByTestId('theme-toggle-btn'));
    expect(useAppStore.getState().readingTheme).toBe('sepia');

    fireEvent.click(screen.getByTestId('locale-toggle-btn'));
    expect(useAppStore.getState().locale).toBe('en-US');
    expect(screen.getByTestId('mode-btn-view').textContent).toBe('View');
  });

  it('executes and closes CommandPalette via keyboard', () => {
    const run = vi.fn();
    useAppStore.setState({ commandPaletteOpen: true });

    render(
      createElement(CommandPalette, {
        actions: [
          { id: 'test-cmd', title: 'Run Benchmark', group: 'tools', onExecute: run },
        ],
      }),
    );

    const input = screen.getByTestId('command-palette-input');
    fireEvent.change(input, { target: { value: 'bench' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(run).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().commandPaletteOpen).toBe(false);
  });
});
