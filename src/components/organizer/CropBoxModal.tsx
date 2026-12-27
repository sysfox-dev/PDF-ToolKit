import { useEffect, useMemo, useRef, useState } from 'react';
import type { RenderTask } from 'pdfjs-dist';
import { Crop, X } from 'lucide-react';
import { loadPdfDocument } from '@/lib/pdfjs';
import { cropPages } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { CropBox } from '@/types/pdf';
import {
  clampCropBox,
  computeCropPreset,
  getScopePageIndices,
  loadPdfGeometries,
  mmToPt,
  ptToMm,
  type CropPresetId,
  type CropScope,
} from './organizeUtils';

export interface CropBoxModalProps {
  open?: boolean;
  onClose?: () => void;
}

type DragHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export function CropBoxModal({ open = true, onClose }: CropBoxModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const currentPage = useAppStore((s) => s.currentPage);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [previewPage, setPreviewPage] = useState(currentPage);
  const [unit, setUnit] = useState<'pt' | 'mm'>('pt');
  const [crop, setCrop] = useState<CropBox>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [scope, setScope] = useState<CropScope>('current');
  const [customRange, setCustomRange] = useState('');
  const [applying, setApplying] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 320, height: 452 });
  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropBox;
  } | null>(null);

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

  const pageGeo = useMemo(() => {
    if (!activeTab) return { width: 595.28, height: 841.89 };
    const idx = Math.max(0, Math.min(activeTab.pageCount - 1, previewPage - 1));
    return activeTab.geometries[idx] ?? { width: 595.28, height: 841.89 };
  }, [activeTab, previewPage]);

  // Render preview page on canvas
  useEffect(() => {
    if (!open || !activeTab) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    let loadingTask: ReturnType<typeof loadPdfDocument> | null = null;

    const render = async () => {
      try {
        loadingTask = loadPdfDocument(activeTab.bytes);
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        const pageNum = Math.max(1, Math.min(doc.numPages, previewPage));
        const page = await doc.getPage(pageNum);
        const base = page.getViewport({ scale: 1 });
        const maxW = 360;
        const maxH = 440;
        const fitScale = Math.min(maxW / base.width, maxH / base.height);
        const cssW = Math.round(base.width * fitScale);
        const cssH = Math.round(base.height * fitScale);
        setStageSize({ width: cssW, height: cssH });

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: fitScale * dpr });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        task = page.render({ canvasContext: ctx, viewport });
        await task.promise;
        void doc.destroy();
      } catch {
        // Ignore in headless test environment
      }
    };

    void render();
    return () => {
      cancelled = true;
      if (task) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    };
  }, [open, activeTab?.id, activeTab?.revision, previewPage]);

  // Pointer drag handlers for interactive crop handles
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const scaleX = pageGeo.width / Math.max(1, stageSize.width);
      const scaleY = pageGeo.height / Math.max(1, stageSize.height);
      const dxPt = (e.clientX - drag.startX) * scaleX;
      const dyPt = (e.clientY - drag.startY) * scaleY;
      const s = drag.startCrop;
      let next: CropBox = { ...s };

      if (drag.handle === 'move') {
        const cropW = pageGeo.width - s.left - s.right;
        const cropH = pageGeo.height - s.top - s.bottom;
        const left = Math.max(0, Math.min(pageGeo.width - cropW, s.left + dxPt));
        const top = Math.max(0, Math.min(pageGeo.height - cropH, s.top + dyPt));
        next = {
          left,
          right: pageGeo.width - cropW - left,
          top,
          bottom: pageGeo.height - cropH - top,
        };
      } else {
        if (drag.handle.includes('w')) next.left = s.left + dxPt;
        if (drag.handle.includes('e')) next.right = s.right - dxPt;
        if (drag.handle.includes('n')) next.top = s.top + dyPt;
        if (drag.handle.includes('s')) next.bottom = s.bottom - dyPt;
      }
      setCrop(clampCropBox(next, pageGeo.width, pageGeo.height));
    };

    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [pageGeo.width, pageGeo.height, stageSize.width, stageSize.height]);

  if (!open || !activeTab) return null;

  const targetIndices = getScopePageIndices(scope, previewPage, activeTab.pageCount, customRange);

  const displayValue = (pt: number) => (unit === 'pt' ? pt : ptToMm(pt));
  const updateSide = (side: keyof CropBox, raw: string) => {
    const num = Number.parseFloat(raw);
    const valPt = Number.isFinite(num) ? (unit === 'pt' ? num : mmToPt(num)) : 0;
    setCrop((prev) => clampCropBox({ ...prev, [side]: valPt }, pageGeo.width, pageGeo.height));
  };

  const applyPreset = (preset: CropPresetId) => {
    setCrop(computeCropPreset(preset, pageGeo.width, pageGeo.height));
  };

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
    };
  };

  const handleApply = async () => {
    if (targetIndices.length === 0) {
      pushToast('warning', zh ? '没有匹配的页面' : 'No matching pages to crop.');
      return;
    }
    setApplying(true);
    try {
      const nextBytes = await cropPages(activeTab.bytes, targetIndices, crop);
      const geometries = await loadPdfGeometries(nextBytes);
      updateTabBytes(activeTab.id, nextBytes, {
        pageCount: geometries.length,
        geometries,
        dirty: true,
      });
      pushToast(
        'success',
        zh
          ? `已裁剪 ${targetIndices.length} 个页面`
          : `Cropped ${targetIndices.length} page${targetIndices.length > 1 ? 's' : ''}`,
      );
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Crop failed');
    } finally {
      setApplying(false);
    }
  };

  const leftPct = (crop.left / pageGeo.width) * 100;
  const rightPct = (crop.right / pageGeo.width) * 100;
  const topPct = (crop.top / pageGeo.height) * 100;
  const bottomPct = (crop.bottom / pageGeo.height) * 100;
  const resultW = Math.max(0, pageGeo.width - crop.left - crop.right);
  const resultH = Math.max(0, pageGeo.height - crop.top - crop.bottom);

  const handles: { id: DragHandle; style: React.CSSProperties; cursor: string }[] = [
    { id: 'nw', style: { top: -5, left: -5 }, cursor: 'nwse-resize' },
    { id: 'n', style: { top: -5, left: '50%', transform: 'translateX(-50%)' }, cursor: 'ns-resize' },
    { id: 'ne', style: { top: -5, right: -5 }, cursor: 'nesw-resize' },
    { id: 'e', style: { top: '50%', right: -5, transform: 'translateY(-50%)' }, cursor: 'ew-resize' },
    { id: 'se', style: { bottom: -5, right: -5 }, cursor: 'nwse-resize' },
    { id: 's', style: { bottom: -5, left: '50%', transform: 'translateX(-50%)' }, cursor: 'ns-resize' },
    { id: 'sw', style: { bottom: -5, left: -5 }, cursor: 'nesw-resize' },
    { id: 'w', style: { top: '50%', left: -5, transform: 'translateY(-50%)' }, cursor: 'ew-resize' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '裁剪页面' : 'Crop Pages'}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Crop size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '裁剪页面框' : 'Crop Page Box'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '拖拽控制柄或输入边距精确设置裁剪区域' : 'Drag handles or enter exact margins'}
              </p>
            </div>
          </div>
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

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto md:grid-cols-[1fr_300px]">
          {/* Interactive Preview Canvas */}
          <div
            className="flex flex-col items-center justify-center gap-3 p-6"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            <div
              className="relative select-none"
              style={{
                width: `${stageSize.width}px`,
                height: `${stageSize.height}px`,
                backgroundColor: '#ffffff',
                boxShadow: 'var(--shadow-page)',
              }}
            >
              <canvas ref={canvasRef} className="block h-full w-full" />

              {/* Dimmed exterior mask */}
              <div
                className="pointer-events-none absolute inset-x-0 top-0"
                style={{ height: `${topPct}%`, backgroundColor: 'rgba(15, 23, 42, 0.42)' }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0"
                style={{ height: `${bottomPct}%`, backgroundColor: 'rgba(15, 23, 42, 0.42)' }}
              />
              <div
                className="pointer-events-none absolute left-0"
                style={{
                  top: `${topPct}%`,
                  bottom: `${bottomPct}%`,
                  width: `${leftPct}%`,
                  backgroundColor: 'rgba(15, 23, 42, 0.42)',
                }}
              />
              <div
                className="pointer-events-none absolute right-0"
                style={{
                  top: `${topPct}%`,
                  bottom: `${bottomPct}%`,
                  width: `${rightPct}%`,
                  backgroundColor: 'rgba(15, 23, 42, 0.42)',
                }}
              />

              {/* Active Crop Rectangle */}
              <div
                onPointerDown={(e) => startDrag('move', e)}
                className="absolute cursor-move border-2 border-dashed"
                style={{
                  top: `${topPct}%`,
                  bottom: `${bottomPct}%`,
                  left: `${leftPct}%`,
                  right: `${rightPct}%`,
                  borderColor: 'var(--accent)',
                }}
              >
                {handles.map((h) => (
                  <div
                    key={h.id}
                    onPointerDown={(e) => startDrag(h.id, e)}
                    className="absolute h-2.5 w-2.5 rounded-xs border border-white"
                    style={{
                      ...h.style,
                      cursor: h.cursor,
                      backgroundColor: 'var(--accent)',
                    }}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              <label className="flex items-center gap-1.5">
                <span>{zh ? '预览页' : 'Preview Page'}</span>
                <input
                  type="number"
                  min={1}
                  max={activeTab.pageCount}
                  value={previewPage}
                  onChange={(e) =>
                    setPreviewPage(Math.max(1, Math.min(activeTab.pageCount, Number(e.target.value) || 1)))
                  }
                  className="w-14 rounded-md border px-1.5 py-0.5 text-center outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-default)',
                  }}
                />
                <span style={{ color: 'var(--text-muted)' }}>/ {activeTab.pageCount}</span>
              </label>
              <span>·</span>
              <span>
                {displayValue(resultW).toFixed(1)} × {displayValue(resultH).toFixed(1)} {unit}
              </span>
            </div>
          </div>

          {/* Controls Panel */}
          <div
            className="flex flex-col gap-5 border-t p-5 md:border-t-0 md:border-l"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {/* Presets */}
            <div>
              <div className="mb-2 text-xs font-semibold">{zh ? '快速预设' : 'Presets'}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  ['none', zh ? '无裁剪' : 'None'],
                  ['tight', zh ? '紧凑边距' : 'Tight'],
                  ['a4', 'A4'],
                  ['letter', 'Letter'],
                ] as [CropPresetId, string][]).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => applyPreset(id)}
                    className="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Numeric Margins */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold">{zh ? '裁剪边距' : 'Margins'}</span>
                <div
                  className="flex rounded-md border p-0.5 text-[11px]"
                  style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
                >
                  {(['pt', 'mm'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setUnit(u)}
                      className="rounded px-2 py-0.5 font-medium"
                      style={{
                        backgroundColor: unit === u ? 'var(--bg-surface)' : 'transparent',
                        color: unit === u ? 'var(--text-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {([
                  ['top', zh ? '上' : 'Top'],
                  ['bottom', zh ? '下' : 'Bottom'],
                  ['left', zh ? '左' : 'Left'],
                  ['right', zh ? '右' : 'Right'],
                ] as [keyof CropBox, string][]).map(([side, label]) => (
                  <label key={side} className="flex flex-col gap-1 text-xs">
                    <span style={{ color: 'var(--text-muted)' }}>{label} ({unit})</span>
                    <input
                      type="number"
                      min={0}
                      step={unit === 'pt' ? 1 : 0.5}
                      value={displayValue(crop[side])}
                      onChange={(e) => updateSide(side, e.target.value)}
                      className="rounded-lg border px-2.5 py-1.5 tabular-nums outline-none"
                      style={{
                        backgroundColor: 'var(--bg-input)',
                        borderColor: 'var(--border-default)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Scope */}
            <div>
              <div className="mb-2 text-xs font-semibold">{zh ? '应用范围' : 'Apply To'}</div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['current', zh ? '当前页' : 'Current'],
                  ['all', zh ? '全部' : 'All'],
                  ['odd', zh ? '奇数页' : 'Odd'],
                  ['even', zh ? '偶数页' : 'Even'],
                  ['range', zh ? '指定范围' : 'Range'],
                ] as [CropScope, string][]).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setScope(id)}
                    className="rounded-md border px-2.5 py-1 text-xs font-medium"
                    style={{
                      backgroundColor: scope === id ? 'var(--accent-soft)' : 'var(--bg-input)',
                      borderColor: scope === id ? 'var(--accent)' : 'var(--border-subtle)',
                      color: scope === id ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {scope === 'range' && (
                <input
                  type="text"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder="1-3, 5, 8-10"
                  className="mt-2 w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                />
              )}
              <p className="mt-1.5 text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {zh ? `将应用于 ${targetIndices.length} 个页面` : `Will apply to ${targetIndices.length} page(s)`}
              </p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border px-4 py-1.5 text-xs font-medium"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
          >
            {zh ? '取消' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={applying || targetIndices.length === 0}
            onClick={() => void handleApply()}
            className="rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {applying ? (zh ? '应用中…' : 'Applying…') : zh ? '应用裁剪' : 'Apply Crop'}
          </button>
        </div>
      </div>
    </div>
  );
}
