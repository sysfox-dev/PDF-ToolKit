import { useEffect, useMemo, useRef, useState } from 'react';
import type { RenderTask } from 'pdfjs-dist';
import { Image as ImageIcon, Stamp, Type, Upload, X } from 'lucide-react';
import { loadPdfDocument } from '@/lib/pdfjs';
import { applyWatermark } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { WatermarkConfig, WatermarkPosition } from '@/types/pdf';
import { computeWatermarkPositionStyle, parsePageRange } from './toolsUtils';

export interface WatermarkModalProps {
  open?: boolean;
  onClose?: () => void;
}

const COLOR_SWATCHES = ['#64748b', '#dc2626', '#2563eb', '#16a34a', '#111827', '#d97706'];
const ANGLE_PRESETS = [-45, 0, 45, 90];

export function WatermarkModal({ open = true, onClose }: WatermarkModalProps) {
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

  const [config, setConfig] = useState<WatermarkConfig>({
    mode: 'text',
    text: zh ? '内部资料 · 机密' : 'CONFIDENTIAL',
    opacity: 0.25,
    fontSize: 48,
    rotation: -45,
    color: '#64748b',
    position: 'center',
    pageRange: '',
    layer: 'over',
  });
  const [imageName, setImageName] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 280, height: 396 });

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

  // Render preview page thumbnail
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
        const page = await doc.getPage(Math.max(1, Math.min(doc.numPages, currentPage)));
        const base = page.getViewport({ scale: 1 });
        const fitScale = Math.min(310 / base.width, 410 / base.height);
        setStageSize({ width: Math.round(base.width * fitScale), height: Math.round(base.height * fitScale) });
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
  }, [open, activeTab?.id, activeTab?.revision, currentPage]);

  if (!open || !activeTab) return null;

  const targetPages = parsePageRange(config.pageRange, activeTab.pageCount);
  const previewScale = stageSize.width / 595.28;
  const scaledFontSize = Math.max(8, config.fontSize * previewScale);

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setConfig((prev) => ({ ...prev, mode: 'image', imageDataUrl: reader.result as string }));
        setImageName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApply = async () => {
    if (config.mode === 'text' && !config.text.trim()) {
      pushToast('warning', zh ? '请输入水印文字' : 'Please enter watermark text.');
      return;
    }
    if (config.mode === 'image' && !config.imageDataUrl) {
      pushToast('warning', zh ? '请先选择水印图片' : 'Please upload a watermark image.');
      return;
    }
    if (targetPages.length === 0) {
      pushToast('warning', zh ? '没有匹配的页面' : 'No pages match the range.');
      return;
    }
    setApplying(true);
    try {
      const nextBytes = await applyWatermark(activeTab.bytes, config);
      updateTabBytes(activeTab.id, nextBytes, { dirty: true });
      pushToast(
        'success',
        zh
          ? `已为 ${targetPages.length} 个页面添加水印`
          : `Applied watermark to ${targetPages.length} page(s)`,
      );
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Watermark failed');
    } finally {
      setApplying(false);
    }
  };

  const posStyle = computeWatermarkPositionStyle(config.position);
  const renderSingleMark = (key?: number) => {
    if (config.mode === 'image' && config.imageDataUrl) {
      return (
        <img
          key={key}
          src={config.imageDataUrl}
          alt="Watermark preview"
          className="pointer-events-none select-none object-contain"
          style={{
            maxWidth: `${Math.max(36, config.fontSize * 2.2 * previewScale)}px`,
            maxHeight: `${Math.max(36, config.fontSize * 2.2 * previewScale)}px`,
            opacity: config.opacity,
            transform: `rotate(${config.rotation}deg)`,
          }}
        />
      );
    }
    return (
      <span
        key={key}
        className="pointer-events-none font-bold whitespace-nowrap select-none"
        style={{
          fontSize: `${scaledFontSize}px`,
          color: config.color,
          opacity: config.opacity,
          transform: `rotate(${config.rotation}deg)`,
          display: 'inline-block',
        }}
      >
        {config.text || 'WATERMARK'}
      </span>
    );
  };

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
        aria-label={zh ? '添加水印' : 'Watermark Studio'}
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
              <Stamp size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '水印工作室' : 'Watermark Studio'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '支持文字/图片水印、旋转角度、透明度、平铺与图层顺序' : 'Text or image watermarks with live preview, rotation, tiling & layering'}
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
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto md:grid-cols-[1fr_320px]">
          {/* Live Scaled Preview */}
          <div
            className="flex flex-col items-center justify-center gap-3 p-6"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            <div
              className="relative overflow-hidden rounded-sm border"
              style={{
                width: `${stageSize.width}px`,
                height: `${stageSize.height}px`,
                backgroundColor: '#ffffff',
                borderColor: 'var(--border-default)',
                boxShadow: 'var(--shadow-page)',
              }}
            >
              <canvas
                ref={canvasRef}
                className="relative block h-full w-full"
                style={{ zIndex: config.layer === 'under' ? 2 : 1, opacity: config.layer === 'under' ? 0.92 : 1 }}
              />
              {config.position === 'tile' ? (
                <div
                  className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 place-items-center"
                  style={{ zIndex: config.layer === 'under' ? 1 : 3 }}
                >
                  {Array.from({ length: 9 }, (_, i) => renderSingleMark(i))}
                </div>
              ) : (
                <div
                  className="pointer-events-none absolute flex items-center justify-center"
                  style={{ ...posStyle, zIndex: config.layer === 'under' ? 1 : 3 }}
                >
                  {renderSingleMark()}
                </div>
              )}
            </div>
            <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {zh
                ? `预览第 ${currentPage} 页 · 图层：${config.layer === 'under' ? '底层' : '顶层'}`
                : `Previewing page ${currentPage} · Layer: ${config.layer === 'under' ? 'Under content' : 'Over content'}`}
            </div>
          </div>

          {/* Controls */}
          <div
            className="flex flex-col gap-4 border-t p-5 md:border-t-0 md:border-l"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {/* Mode Switch */}
            <div className="grid grid-cols-2 gap-1 rounded-xl p-1" style={{ backgroundColor: 'var(--bg-input)' }}>
              {([
                ['text', zh ? '文字水印' : 'Text', Type],
                ['image', zh ? '图片水印' : 'Image', ImageIcon],
              ] as const).map(([mode, label, Icon]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, mode }))}
                  className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: config.mode === mode ? 'var(--bg-surface)' : 'transparent',
                    color: config.mode === mode ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: config.mode === mode ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  <Icon size={13} />
                  {label}
                </button>
              ))}
            </div>

            {config.mode === 'text' ? (
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-medium">{zh ? '水印文本' : 'Watermark Text'}</span>
                <input
                  type="text"
                  value={config.text}
                  onChange={(e) => setConfig((prev) => ({ ...prev, text: e.target.value }))}
                  className="rounded-lg border px-3 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            ) : (
              <div className="flex flex-col gap-1.5 text-xs">
                <span className="font-medium">{zh ? '选择图片 (PNG / JPG)' : 'Upload Image (PNG / JPG)'}</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleImagePick}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center justify-center gap-2 rounded-lg border border-dashed py-3 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Upload size={14} />
                  {imageName ?? (zh ? '点击上传水印图片' : 'Choose watermark image')}
                </button>
              </div>
            )}

            {/* Color (Text mode) */}
            {config.mode === 'text' && (
              <div className="flex flex-col gap-1.5 text-xs">
                <span className="font-medium">{zh ? '颜色' : 'Color'}</span>
                <div className="flex items-center gap-1.5">
                  {COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, color: swatch }))}
                      className="h-6 w-6 rounded-full border-2 transition-transform"
                      style={{
                        backgroundColor: swatch,
                        borderColor: config.color === swatch ? 'var(--accent)' : 'transparent',
                        transform: config.color === swatch ? 'scale(1.1)' : 'scale(1)',
                      }}
                      aria-label={swatch}
                    />
                  ))}
                  <input
                    type="color"
                    value={config.color}
                    onChange={(e) => setConfig((prev) => ({ ...prev, color: e.target.value }))}
                    className="ml-1 h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
                  />
                </div>
              </div>
            )}

            {/* Font Size / Scale */}
            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between">
                <span className="font-medium">{config.mode === 'text' ? (zh ? '字号' : 'Font Size') : zh ? '缩放比例' : 'Size'}</span>
                <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {config.fontSize} pt
                </span>
              </div>
              <input
                type="range"
                min={12}
                max={120}
                value={config.fontSize}
                onChange={(e) => setConfig((prev) => ({ ...prev, fontSize: Number(e.target.value) }))}
                className="accent-[var(--accent)]"
              />
            </label>

            {/* Opacity */}
            <label className="flex flex-col gap-1 text-xs">
              <div className="flex justify-between">
                <span className="font-medium">{zh ? '不透明度' : 'Opacity'}</span>
                <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {Math.round(config.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={config.opacity}
                onChange={(e) => setConfig((prev) => ({ ...prev, opacity: Number(e.target.value) }))}
                className="accent-[var(--accent)]"
              />
            </label>

            {/* Rotation */}
            <div className="flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between">
                <span className="font-medium">{zh ? '旋转角度' : 'Rotation'}</span>
                <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {config.rotation}°
                </span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={config.rotation}
                onChange={(e) => setConfig((prev) => ({ ...prev, rotation: Number(e.target.value) }))}
                className="accent-[var(--accent)]"
              />
              <div className="grid grid-cols-4 gap-1">
                {ANGLE_PRESETS.map((angle) => (
                  <button
                    key={angle}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, rotation: angle }))}
                    className="rounded-md border py-1 text-[11px] tabular-nums"
                    style={{
                      backgroundColor: config.rotation === angle ? 'var(--accent-soft)' : 'var(--bg-input)',
                      borderColor: config.rotation === angle ? 'var(--accent)' : 'var(--border-subtle)',
                      color: config.rotation === angle ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {angle}°
                  </button>
                ))}
              </div>
            </div>

            {/* Position */}
            <div className="flex flex-col gap-1.5 text-xs">
              <span className="font-medium">{zh ? '位置与排列' : 'Position'}</span>
              <div className="grid grid-cols-3 gap-1">
                {([
                  ['center', zh ? '居中' : 'Center'],
                  ['tile', zh ? '平铺' : 'Tile'],
                  ['top-left', zh ? '左上' : 'Top-L'],
                  ['top-right', zh ? '右上' : 'Top-R'],
                  ['bottom-left', zh ? '左下' : 'Bot-L'],
                  ['bottom-right', zh ? '右下' : 'Bot-R'],
                ] as [WatermarkPosition, string][]).map(([pos, label]) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, position: pos }))}
                    className="rounded-md border py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: config.position === pos ? 'var(--accent-soft)' : 'var(--bg-input)',
                      borderColor: config.position === pos ? 'var(--accent)' : 'var(--border-subtle)',
                      color: config.position === pos ? 'var(--accent-text)' : 'var(--text-secondary)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Layer & Page Range */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex flex-col gap-1">
                <span className="font-medium">{zh ? '图层' : 'Layer'}</span>
                <div className="grid grid-cols-2 gap-1 rounded-lg p-0.5" style={{ backgroundColor: 'var(--bg-input)' }}>
                  {([
                    ['over', zh ? '顶层' : 'Over'],
                    ['under', zh ? '底层' : 'Under'],
                  ] as const).map(([layer, label]) => (
                    <button
                      key={layer}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, layer }))}
                      className="rounded-md py-1 text-[11px] font-medium"
                      style={{
                        backgroundColor: config.layer === layer ? 'var(--bg-surface)' : 'transparent',
                        color: config.layer === layer ? 'var(--text-primary)' : 'var(--text-muted)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{zh ? '页码范围' : 'Pages'}</span>
                <input
                  type="text"
                  value={config.pageRange ?? ''}
                  onChange={(e) => setConfig((prev) => ({ ...prev, pageRange: e.target.value }))}
                  placeholder={zh ? `全部 (1-${activeTab.pageCount})` : `All (1-${activeTab.pageCount})`}
                  className="rounded-lg border px-2 py-1 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {zh ? `将应用于 ${targetPages.length} / ${activeTab.pageCount} 页` : `Applies to ${targetPages.length} / ${activeTab.pageCount} page(s)`}
          </span>
          <div className="flex items-center gap-2">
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
              disabled={applying || targetPages.length === 0}
              onClick={() => void handleApply()}
              className="rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {applying ? (zh ? '应用中…' : 'Applying…') : zh ? '应用水印' : 'Apply Watermark'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
