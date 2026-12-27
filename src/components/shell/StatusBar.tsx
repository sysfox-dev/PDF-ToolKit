import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  File,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  ScrollText,
  ShieldCheck,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { useT } from '@/i18n';
import type { PdfDocumentTab, ViewMode, ZoomPreset } from '@/types/pdf';
import { formatFileSize } from './recentFiles';

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export interface StatusBarProps {
  activeTab: PdfDocumentTab | null;
  engineLabel?: string;
  appVersion?: string;
  updateAvailable?: boolean;
  onOpenUpdateModal?: () => void;
  onTogglePresentation?: () => void;
}

export function StatusBar({
  activeTab,
  engineLabel,
  appVersion,
  updateAvailable,
  onOpenUpdateModal,
  onTogglePresentation,
}: StatusBarProps) {
  const locale = useAppStore((s) => s.locale);
  const currentPage = useAppStore((s) => s.currentPage);
  const zoom = useAppStore((s) => s.zoom);
  const zoomPreset = useAppStore((s) => s.zoomPreset);
  const viewMode = useAppStore((s) => s.viewMode);
  const perf = useAppStore((s) => s.perf);
  const perfHudVisible = useAppStore((s) => s.perfHudVisible);

  const jumpToPage = useAppStore((s) => s.jumpToPage);
  const setZoom = useAppStore((s) => s.setZoom);
  const setZoomPreset = useAppStore((s) => s.setZoomPreset);
  const setViewMode = useAppStore((s) => s.setViewMode);
  const rotateView = useAppStore((s) => s.rotateView);
  const setPerfHudVisible = useAppStore((s) => s.setPerfHudVisible);

  const t = useT(locale);
  const [pageDraft, setPageDraft] = useState(String(currentPage));
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPageDraft(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (zoomMenuRef.current && !zoomMenuRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [zoomMenuOpen]);

  const pageCount = activeTab?.pageCount ?? 0;

  const commitPageJump = () => {
    if (!activeTab) return;
    const parsed = Number.parseInt(pageDraft, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(1, Math.min(pageCount, parsed));
      jumpToPage(clamped);
      setPageDraft(String(clamped));
    } else {
      setPageDraft(String(currentPage));
    }
  };

  const viewModes: Array<{ id: ViewMode; icon: typeof ScrollText; label: string }> = [
    { id: 'continuous', icon: ScrollText, label: t.view.continuous },
    { id: 'single', icon: File, label: t.view.single },
    { id: 'two-page', icon: Columns2, label: t.view.twoPage },
    { id: 'two-page-cover', icon: BookOpen, label: t.view.twoPageCover },
  ];

  const handleSelectZoomPreset = (preset: ZoomPreset) => {
    setZoomPreset(preset);
    setZoomMenuOpen(false);
  };

  const zoomPercent = Math.round(zoom * 100);
  const presetLabel =
    zoomPreset === 'fit-width'
      ? `${zoomPercent}% · ${t.view.fitWidth}`
      : zoomPreset === 'fit-page'
        ? `${zoomPercent}% · ${t.view.fitPage}`
        : `${zoomPercent}%`;

  return (
    <footer
      className="relative flex shrink-0 items-center justify-between gap-2 border-t px-3 text-[11px] tabular-nums"
      style={{
        height: 'var(--statusbar-height)',
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-muted)',
      }}
      data-testid="status-bar"
    >
      {/* Left: Engine & Document Status */}
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <ShieldCheck size={12} style={{ color: 'var(--success)' }} />
          <span>{engineLabel ?? t.app.engineReady}</span>
        </span>
        {appVersion && onOpenUpdateModal && (
          <>
            <span className="h-3 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
            <button
              type="button"
              onClick={onOpenUpdateModal}
              className="relative flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap transition-colors hover:bg-[var(--bg-surface-hover)]"
              style={{
                color: updateAvailable ? 'var(--accent-text)' : 'var(--text-muted)',
                backgroundColor: updateAvailable ? 'var(--accent-soft)' : 'transparent',
              }}
              title={t.updater.commandCheck}
              data-testid="status-update-btn"
            >
              <span>v{appVersion}</span>
              {updateAvailable && (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
            </button>
          </>
        )}
        {activeTab && (
          <>
            <span className="h-3 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
            <span className="truncate">{formatFileSize(activeTab.fileSizeBytes)}</span>
            {activeTab.dirty && (
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                {t.status.modified}
              </span>
            )}
          </>
        )}
      </div>

      {/* Center: Page Jump Controls */}
      <div className="flex items-center gap-1">
        {activeTab ? (
          <>
            <button
              type="button"
              className="shell-icon-btn h-5 w-5"
              disabled={currentPage <= 1}
              onClick={() => jumpToPage(currentPage - 1)}
              title={t.actions.prevPage}
              aria-label={t.actions.prevPage}
            >
              <ChevronLeft size={13} />
            </button>
            <div className="flex items-center gap-1">
              <input
                type="text"
                inputMode="numeric"
                value={pageDraft}
                onChange={(e) => setPageDraft(e.target.value)}
                onBlur={commitPageJump}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitPageJump();
                    (e.target as HTMLInputElement).blur();
                  } else if (e.key === 'Escape') {
                    setPageDraft(String(currentPage));
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                className="h-[19px] w-10 rounded border px-1 text-center text-[11px] font-medium tabular-nums outline-none"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                title={t.status.jumpToPage}
                aria-label={t.status.page}
                data-testid="status-page-input"
              />
              <span>/ {pageCount}</span>
            </div>
            <button
              type="button"
              className="shell-icon-btn h-5 w-5"
              disabled={currentPage >= pageCount}
              onClick={() => jumpToPage(currentPage + 1)}
              title={t.actions.nextPage}
              aria-label={t.actions.nextPage}
            >
              <ChevronRight size={13} />
            </button>
          </>
        ) : (
          <span>{t.status.noDocument}</span>
        )}
      </div>

      {/* Right: View Mode, Rotation, Zoom & Perf */}
      <div className="flex items-center gap-1.5">
        {activeTab && (
          <>
            {/* View Mode Buttons */}
            <div className="flex items-center gap-0.5">
              {viewModes.map((vm) => {
                const Icon = vm.icon;
                const active = viewMode === vm.id;
                return (
                  <button
                    key={vm.id}
                    type="button"
                    className="shell-icon-btn h-5 w-5"
                    data-active={active}
                    onClick={() => setViewMode(vm.id)}
                    title={vm.label}
                    aria-label={vm.label}
                  >
                    <Icon size={12} />
                  </button>
                );
              })}
              {onTogglePresentation && (
                <button
                  type="button"
                  className="shell-icon-btn h-5 w-5"
                  onClick={onTogglePresentation}
                  title={t.actions.presentation}
                  aria-label={t.actions.presentation}
                >
                  <Maximize2 size={11} />
                </button>
              )}
            </div>

            <span className="h-3 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

            {/* Rotation */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className="shell-icon-btn h-5 w-5"
                onClick={() => rotateView(-90)}
                title={t.actions.rotateLeft}
                aria-label={t.actions.rotateLeft}
              >
                <RotateCcw size={11.5} />
              </button>
              <button
                type="button"
                className="shell-icon-btn h-5 w-5"
                onClick={() => rotateView(90)}
                title={t.actions.rotateRight}
                aria-label={t.actions.rotateRight}
              >
                <RotateCw size={11.5} />
              </button>
            </div>

            <span className="h-3 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />

            {/* Zoom Controls */}
            <div className="relative flex items-center gap-1" ref={zoomMenuRef}>
              <button
                type="button"
                className="shell-icon-btn h-5 w-5"
                onClick={() => setZoom(zoom - 0.15)}
                title={t.actions.zoomOut}
                aria-label={t.actions.zoomOut}
              >
                <Minus size={11} />
              </button>
              <input
                type="range"
                min={50}
                max={400}
                step={5}
                value={Math.max(50, Math.min(400, zoomPercent))}
                onChange={(e) => setZoom(Number(e.target.value) / 100)}
                className="hidden h-1 w-20 cursor-pointer accent-[#2563eb] sm:block"
                aria-label={t.status.zoom}
                data-testid="status-zoom-slider"
              />
              <button
                type="button"
                className="shell-icon-btn h-5 w-5"
                onClick={() => setZoom(zoom + 0.15)}
                title={t.actions.zoomIn}
                aria-label={t.actions.zoomIn}
              >
                <Plus size={11} />
              </button>
              <button
                type="button"
                onClick={() => setZoomMenuOpen((v) => !v)}
                className="rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors"
                style={{
                  color: 'var(--text-primary)',
                  backgroundColor: zoomMenuOpen ? 'var(--bg-surface-active)' : 'transparent',
                }}
                data-testid="status-zoom-preset-btn"
              >
                {zoomPercent}%
              </button>

              {zoomMenuOpen && (
                <div
                  className="absolute right-0 bottom-7 z-50 w-40 overflow-hidden rounded-lg border py-1"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor: 'var(--border-default)',
                    boxShadow: 'var(--shadow-popover)',
                  }}
                >
                  <div
                    className="border-b px-2.5 py-1 text-[10px] font-medium"
                    style={{
                      color: 'var(--text-muted)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {presetLabel}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectZoomPreset('fit-width')}
                    className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      color: zoomPreset === 'fit-width' ? 'var(--accent-text)' : 'var(--text-primary)',
                    }}
                  >
                    <span>{t.view.fitWidth}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectZoomPreset('fit-page')}
                    className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs hover:bg-[var(--bg-surface-hover)]"
                    style={{
                      color: zoomPreset === 'fit-page' ? 'var(--accent-text)' : 'var(--text-primary)',
                    }}
                  >
                    <span>{t.view.fitPage}</span>
                  </button>
                  <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
                  {ZOOM_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleSelectZoomPreset(preset)}
                      className="flex w-full items-center justify-between px-2.5 py-1 text-left text-xs tabular-nums hover:bg-[var(--bg-surface-hover)]"
                      style={{
                        color:
                          typeof zoomPreset === 'number' && Math.abs(zoomPreset - preset) < 0.01
                            ? 'var(--accent-text)'
                            : 'var(--text-primary)',
                      }}
                    >
                      <span>{Math.round(preset * 100)}%</span>
                      {preset === 1 && (
                        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {t.view.actualSize}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <span className="h-3 w-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
          </>
        )}

        {/* Quick Perf Readout */}
        <button
          type="button"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition-colors hover:bg-[var(--bg-surface-hover)]"
          style={{
            color: perfHudVisible ? 'var(--accent-text)' : 'var(--text-muted)',
            backgroundColor: perfHudVisible ? 'var(--accent-soft)' : 'transparent',
          }}
          onClick={() => setPerfHudVisible(!perfHudVisible)}
          title={t.actions.togglePerfHud}
        >
          <Activity size={11} />
          <span>{Math.round(perf.fps)} FPS</span>
          {perf.lastRenderMs > 0 && <span>· {perf.lastRenderMs} ms</span>}
        </button>
      </div>
    </footer>
  );
}
