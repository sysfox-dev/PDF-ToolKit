import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileDiff,
  FolderOpen,
  GitCompare,
  Layers,
  X,
} from 'lucide-react';
import { loadPdfDocument } from '@/lib/pdfjs';
import { diffPdfs, openPdfDialog } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { DiffResult, PageDiffSummary } from '@/types/pdf';
import { computePixelDiffHeatmap, type LineDiffEntry } from './toolsUtils';

/**
 * Maps a `PageDiffSummary` returned by `diff_pdfs` directly to display entries
 * without re-diffing, preserving the exact removed (−) and added (+) signs.
 */
export function buildCompareLineEntries(
  page: Pick<PageDiffSummary, 'removedLines' | 'addedLines'>,
): LineDiffEntry[] {
  const entries: LineDiffEntry[] = [];
  for (const text of page.removedLines) {
    if (text.trim().length > 0) entries.push({ kind: 'removed', text });
  }
  for (const text of page.addedLines) {
    if (text.trim().length > 0) entries.push({ kind: 'added', text });
  }
  return entries;
}

export interface CompareViewProps {
  open?: boolean;
  onClose?: () => void;
}

interface RightDocState {
  name: string;
  bytes: Uint8Array;
  pageCount: number;
}

export function CompareView({ open = true, onClose }: CompareViewProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const leftTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );
  const otherTabs = useMemo(
    () => tabs.filter((tab) => tab.id !== activeTabId),
    [tabs, activeTabId],
  );

  const [rightDoc, setRightDoc] = useState<RightDocState | null>(null);
  const [swapped, setSwapped] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showTextDiff, setShowTextDiff] = useState(true);
  const [diffResult, setDiffResult] = useState<DiffResult | null>(null);
  const [pixelDiffPct, setPixelDiffPct] = useState<number | null>(null);
  const [diffing, setDiffing] = useState(false);

  const baselineDoc = useMemo<RightDocState | null>(() => {
    if (!leftTab) return null;
    if (swapped && rightDoc) return rightDoc;
    return { name: leftTab.name, bytes: leftTab.bytes, pageCount: leftTab.pageCount };
  }, [leftTab, rightDoc, swapped]);

  const comparedDoc = useMemo<RightDocState | null>(() => {
    if (!rightDoc) return null;
    if (swapped && leftTab) {
      return { name: leftTab.name, bytes: leftTab.bytes, pageCount: leftTab.pageCount };
    }
    return rightDoc;
  }, [leftTab, rightDoc, swapped]);

  const leftProxyRef = useRef<PDFDocumentProxy | null>(null);
  const rightProxyRef = useRef<PDFDocumentProxy | null>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const rightScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef(false);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Clean up proxies before re-loading when baseline/compared documents change
  useEffect(() => {
    return () => {
      void leftProxyRef.current?.destroy();
      leftProxyRef.current = null;
    };
  }, [baselineDoc?.bytes]);

  useEffect(() => {
    return () => {
      void rightProxyRef.current?.destroy();
      rightProxyRef.current = null;
    };
  }, [comparedDoc?.bytes]);

  // Run structural text diff whenever baseline or compared document changes
  useEffect(() => {
    if (!open || !baselineDoc || !comparedDoc) {
      setDiffResult(null);
      return;
    }
    let cancelled = false;
    setDiffing(true);
    void diffPdfs(baselineDoc.bytes, comparedDoc.bytes)
      .then((res) => {
        if (!cancelled) setDiffResult(res);
      })
      .catch(() => {
        // Ignore in headless test environment
      })
      .finally(() => {
        if (!cancelled) setDiffing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, baselineDoc?.bytes, comparedDoc?.bytes]);

  // Render side-by-side pages & compute pixel-diff heatmap
  useEffect(() => {
    if (!open || !baselineDoc || !comparedDoc) {
      setPixelDiffPct(null);
      return;
    }
    let cancelled = false;
    let taskL: RenderTask | null = null;
    let taskR: RenderTask | null = null;

    const renderBoth = async () => {
      try {
        if (!leftProxyRef.current) {
          leftProxyRef.current = await loadPdfDocument(baselineDoc.bytes).promise;
        }
        if (!rightProxyRef.current) {
          rightProxyRef.current = await loadPdfDocument(comparedDoc.bytes).promise;
        }
        if (cancelled) return;

        const lDoc = leftProxyRef.current;
        const rDoc = rightProxyRef.current;
        const scale = 1.25;

        const renderToCanvas = async (
          doc: PDFDocumentProxy,
          canvas: HTMLCanvasElement | null,
          isLeft: boolean,
        ) => {
          if (!canvas) return null;
          if (pageNumber < 1 || pageNumber > doc.numPages) {
            canvas.width = 480;
            canvas.height = 640;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#f8fafc';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            return null;
          }
          const page = await doc.getPage(pageNumber);
          const vp = page.getViewport({ scale });
          canvas.width = Math.max(1, Math.floor(vp.width));
          canvas.height = Math.max(1, Math.floor(vp.height));
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return null;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const task = page.render({ canvasContext: ctx, viewport: vp });
          if (isLeft) taskL = task;
          else taskR = task;
          await task.promise;
          return { width: canvas.width, height: canvas.height, ctx };
        };

        const [lInfo, rInfo] = await Promise.all([
          renderToCanvas(lDoc, leftCanvasRef.current, true),
          renderToCanvas(rDoc, rightCanvasRef.current, false),
        ]);
        if (cancelled || !lInfo || !rInfo) return;

        const w = Math.min(lInfo.width, rInfo.width);
        const h = Math.min(lInfo.height, rInfo.height);
        const lPixels = lInfo.ctx.getImageData(0, 0, w, h).data;
        const rPixels = rInfo.ctx.getImageData(0, 0, w, h).data;
        const diff = computePixelDiffHeatmap(lPixels, rPixels, w, h);
        setPixelDiffPct(diff.diffPercent);

        const hCanvas = heatmapCanvasRef.current;
        if (hCanvas) {
          hCanvas.width = w;
          hCanvas.height = h;
          const hCtx = hCanvas.getContext('2d');
          if (hCtx) {
            const imgData = new ImageData(new Uint8ClampedArray(diff.heatmapData), w, h);
            hCtx.putImageData(imgData, 0, 0);
          }
        }
      } catch {
        // Ignore in headless test environment
      }
    };

    void renderBoth();
    return () => {
      cancelled = true;
      try {
        taskL?.cancel();
      } catch {
        // ignore
      }
      try {
        taskR?.cancel();
      } catch {
        // ignore
      }
    };
  }, [open, baselineDoc?.bytes, comparedDoc?.bytes, pageNumber]);

  const handleSyncScroll = (source: 'left' | 'right') => {
    if (syncingRef.current) return;
    const srcEl = source === 'left' ? leftScrollRef.current : rightScrollRef.current;
    const dstEl = source === 'left' ? rightScrollRef.current : leftScrollRef.current;
    if (!srcEl || !dstEl) return;
    syncingRef.current = true;
    dstEl.scrollTop = srcEl.scrollTop;
    dstEl.scrollLeft = srcEl.scrollLeft;
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  };

  const handlePickSecondFile = async () => {
    const files = await openPdfDialog(false);
    const file = files[0];
    if (!file) return;
    try {
      const doc = await loadPdfDocument(file.bytes).promise;
      const count = doc.numPages;
      await doc.destroy();
      setRightDoc({ name: file.name, bytes: file.bytes, pageCount: count });
      setSwapped(false);
      setPageNumber(1);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to load PDF');
    }
  };

  if (!open || !leftTab || !baselineDoc) return null;

  const maxPages = Math.max(baselineDoc.pageCount, comparedDoc?.pageCount ?? baselineDoc.pageCount);
  const currentDiffPage = diffResult?.pages.find((p) => p.pageIndex === pageNumber - 1);
  const changedPages = diffResult?.pages.filter((p) => p.status !== 'identical') ?? [];

  const lineEntries = currentDiffPage ? buildCompareLineEntries(currentDiffPage) : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', backdropFilter: 'blur(3px)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? 'PDF 对比视图' : 'Compare PDFs'}
        className="flex h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Top Toolbar */}
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <GitCompare size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? 'PDF 智能对比' : 'Compare PDFs'}</h2>
              <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {zh ? '基准' : 'Baseline'}: {baselineDoc.name} ({baselineDoc.pageCount}p) →{' '}
                {zh ? '对比' : 'Compared'}:{' '}
                {comparedDoc ? `${comparedDoc.name} (${comparedDoc.pageCount}p)` : '—'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Page Jump Controls */}
            {rightDoc && (
              <div
                className="flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-xs tabular-nums"
                style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-default)' }}
              >
                <button
                  type="button"
                  disabled={pageNumber <= 1}
                  onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                  className="p-0.5 disabled:opacity-30"
                  aria-label="Previous page"
                >
                  <ChevronLeft size={14} />
                </button>
                <input
                  type="number"
                  min={1}
                  max={maxPages}
                  value={pageNumber}
                  onChange={(e) =>
                    setPageNumber(Math.max(1, Math.min(maxPages, Number(e.target.value) || 1)))
                  }
                  className="w-10 bg-transparent text-center outline-none"
                />
                <span style={{ color: 'var(--text-muted)' }}>/ {maxPages}</span>
                <button
                  type="button"
                  disabled={pageNumber >= maxPages}
                  onClick={() => setPageNumber((p) => Math.min(maxPages, p + 1))}
                  className="p-0.5 disabled:opacity-30"
                  aria-label="Next page"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowHeatmap((v) => !v)}
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: showHeatmap ? 'var(--danger-soft)' : 'var(--bg-input)',
                borderColor: showHeatmap ? 'var(--danger)' : 'var(--border-default)',
                color: showHeatmap ? 'var(--danger)' : 'var(--text-secondary)',
              }}
            >
              <Layers size={13} />
              {zh ? '像素热力图' : 'Pixel Diff'}
              {pixelDiffPct !== null && (
                <span className="tabular-nums">({pixelDiffPct}%)</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowTextDiff((v) => !v)}
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: showTextDiff ? 'var(--accent-soft)' : 'var(--bg-input)',
                borderColor: showTextDiff ? 'var(--accent)' : 'var(--border-default)',
                color: showTextDiff ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              <FileDiff size={13} />
              {zh ? '文本差异' : 'Text Diff'}
            </button>

            {rightDoc && (
              <button
                type="button"
                onClick={() => setSwapped((v) => !v)}
                className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-secondary)',
                }}
                title={zh ? '交换基准文档与对比文档' : 'Swap Baseline and Compared PDFs'}
                data-testid="compare-swap-btn"
              >
                <ArrowLeftRight size={13} />
                {zh ? '交换左右' : 'Swap'}
              </button>
            )}

            <button
              type="button"
              onClick={() => void handlePickSecondFile()}
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            >
              <FolderOpen size={13} />
              {rightDoc ? (zh ? '更换对比文档' : 'Change File') : zh ? '选择对比文档' : 'Select PDF'}
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:opacity-75"
              style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        {rightDoc && (
          <div
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 text-[11px]"
            style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-3 tabular-nums">
              <span>
                {diffing
                  ? zh
                    ? '正在比对文本…'
                    : 'Analyzing text differences…'
                  : diffResult
                    ? zh
                      ? `共发现 ${diffResult.changedPages} 页存在差异`
                      : `${diffResult.changedPages} changed page(s) detected`
                    : '—'}
              </span>
              {changedPages.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {changedPages.slice(0, 12).map((p) => (
                    <button
                      key={p.pageIndex}
                      type="button"
                      onClick={() => setPageNumber(p.pageIndex + 1)}
                      className="rounded px-1.5 py-0.5 font-medium tabular-nums"
                      style={{
                        backgroundColor:
                          p.pageIndex === pageNumber - 1 ? 'var(--danger)' : 'var(--danger-soft)',
                        color: p.pageIndex === pageNumber - 1 ? '#ffffff' : 'var(--danger)',
                      }}
                    >
                      P{p.pageIndex + 1}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Eye size={12} />
              {zh ? '左右窗口同步滚动' : 'Synchronized scrolling enabled'}
            </span>
          </div>
        )}

        {/* Main Body */}
        {!rightDoc ? (
          <div
            className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            <div
              className="flex h-12 w-12 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <GitCompare size={24} />
            </div>
            <div className="max-w-md">
              <h3 className="text-sm font-semibold">{zh ? '选择第二个 PDF 进行对比' : 'Pick a Second PDF to Compare'}</h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                {zh
                  ? '支持同步滚动、像素差异热力图叠加与结构化文本增删高亮。'
                  : 'Compare visually with synchronized scrolling, pixel-diff heatmap overlay, and structured text diffs.'}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void handlePickSecondFile()}
                className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <FolderOpen size={14} />
                {zh ? '打开本地 PDF' : 'Open Second PDF'}
              </button>
              {otherTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setRightDoc({ name: t.name, bytes: t.bytes, pageCount: t.pageCount });
                    setSwapped(false);
                  }}
                  className="rounded-lg border px-3 py-2 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-default)',
                  }}
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className={`grid min-h-0 flex-1 ${showTextDiff ? 'grid-cols-1 lg:grid-cols-[1fr_1fr_320px]' : 'grid-cols-1 md:grid-cols-2'}`}>
            {/* Left PDF */}
            <div
              ref={leftScrollRef}
              onScroll={() => handleSyncScroll('left')}
              className="flex flex-col items-center overflow-auto border-r p-4"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="mb-2 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                {zh ? '基准文档（原始 / −）：' : 'Baseline (Original / −): '}
                {baselineDoc.name}
              </div>
              <canvas
                ref={leftCanvasRef}
                className="max-w-full rounded-sm bg-white"
                style={{ boxShadow: 'var(--shadow-page)' }}
              />
            </div>

            {/* Right PDF + Heatmap Overlay */}
            <div
              ref={rightScrollRef}
              onScroll={() => handleSyncScroll('right')}
              className="flex flex-col items-center overflow-auto border-r p-4"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="mb-2 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                {zh ? '对比文档（新版本 / +）：' : 'Compared (New / +): '}
                {comparedDoc?.name}
              </div>
              <div className="relative inline-block max-w-full">
                <canvas
                  ref={rightCanvasRef}
                  className="block max-w-full rounded-sm bg-white"
                  style={{ boxShadow: 'var(--shadow-page)' }}
                />
                <canvas
                  ref={heatmapCanvasRef}
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  style={{ display: showHeatmap ? 'block' : 'none' }}
                />
              </div>
            </div>

            {/* Structured Text Diff Panel */}
            {showTextDiff && (
              <div
                className="flex min-h-0 flex-col border-t lg:border-t-0"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div
                  className="flex items-center justify-between border-b px-3 py-2 text-xs font-semibold"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span>{zh ? `第 ${pageNumber} 页文本差异` : `Page ${pageNumber} Text Diff`}</span>
                  {currentDiffPage && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] uppercase"
                      style={{
                        backgroundColor:
                          currentDiffPage.status === 'identical'
                            ? 'var(--success-soft)'
                            : 'var(--warning-soft)',
                        color:
                          currentDiffPage.status === 'identical'
                            ? 'var(--success)'
                            : 'var(--warning)',
                      }}
                    >
                      {currentDiffPage.status}
                    </span>
                  )}
                </div>
                <div
                  className="flex items-center gap-3 border-b px-3 py-1.5 text-[10px]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                >
                  <span style={{ color: 'var(--danger)' }}>
                    − {zh ? '基准独有（已移除）' : 'Removed from baseline'}
                  </span>
                  <span style={{ color: 'var(--success)' }}>
                    + {zh ? '对比新增' : 'Added in compared'}
                  </span>
                </div>
                <div className="flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed">
                  {!currentDiffPage || currentDiffPage.status === 'identical' ? (
                    <div className="p-3 text-center font-sans text-xs" style={{ color: 'var(--text-muted)' }}>
                      {zh ? '本页文本完全一致' : 'No text differences on this page.'}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {lineEntries.map((entry, idx) => (
                        <div
                          key={idx}
                          data-diff-kind={entry.kind}
                          className="rounded px-2 py-1 break-words"
                          style={{
                            backgroundColor:
                              entry.kind === 'added'
                                ? 'var(--success-soft)'
                                : entry.kind === 'removed'
                                  ? 'var(--danger-soft)'
                                  : 'transparent',
                            color:
                              entry.kind === 'added'
                                ? 'var(--success)'
                                : entry.kind === 'removed'
                                  ? 'var(--danger)'
                                  : 'var(--text-secondary)',
                          }}
                        >
                          <span className="mr-1.5 select-none font-bold">
                            {entry.kind === 'added' ? '+' : entry.kind === 'removed' ? '−' : ' '}
                          </span>
                          {entry.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
