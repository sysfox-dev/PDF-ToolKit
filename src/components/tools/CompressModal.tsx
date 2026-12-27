import { useEffect, useMemo, useState } from 'react';
import { Download, Gauge, Save, X } from 'lucide-react';
import { compressPdf, savePdfDialog } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import type { CompressOptions, OptimizeResult } from '@/types/pdf';
import { formatBytes } from './toolsUtils';

export interface CompressModalProps {
  open?: boolean;
  onClose?: () => void;
}

const PRESET_DEFAULTS: Record<
  Exclude<CompressOptions['quality'], 'custom'>,
  { dpi: number; jpegQuality: number; removeUnused: boolean; compressStreams: boolean }
> = {
  low: { dpi: 96, jpegQuality: 55, removeUnused: true, compressStreams: true },
  medium: { dpi: 150, jpegQuality: 75, removeUnused: true, compressStreams: true },
  high: { dpi: 220, jpegQuality: 88, removeUnused: true, compressStreams: true },
};

export function CompressModal({ open = true, onClose }: CompressModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const updateTabBytes = useAppStore((s) => s.updateTabBytes);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [options, setOptions] = useState<CompressOptions>({
    quality: 'medium',
    removeUnusedObjects: true,
    compressStreams: true,
    downsampleDpi: 150,
    jpegQuality: 75,
    stripMetadata: false,
  });
  const [busy, setBusy] = useState(false);
  const [previewBytes, setPreviewBytes] = useState<Uint8Array | null>(null);
  const [result, setResult] = useState<OptimizeResult | null>(null);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    setPreviewBytes(null);
    setResult(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeTab?.id]);

  if (!open || !activeTab) return null;

  const selectPreset = (preset: CompressOptions['quality']) => {
    setResult(null);
    setPreviewBytes(null);
    if (preset === 'custom') {
      setOptions((prev) => ({ ...prev, quality: 'custom' }));
      return;
    }
    const def = PRESET_DEFAULTS[preset];
    setOptions((prev) => ({
      ...prev,
      quality: preset,
      downsampleDpi: def.dpi,
      jpegQuality: def.jpegQuality,
      removeUnusedObjects: def.removeUnused,
      compressStreams: def.compressStreams,
    }));
  };

  const runOptimize = async () => {
    setBusy(true);
    try {
      const resp = await compressPdf(activeTab.bytes, options);
      setPreviewBytes(resp.bytes);
      setResult(resp.result);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Compression failed');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    setBusy(true);
    try {
      const out = previewBytes ?? (await compressPdf(activeTab.bytes, options)).bytes;
      updateTabBytes(activeTab.id, out, { dirty: true });
      pushToast(
        'success',
        zh
          ? `压缩完成：${formatBytes(activeTab.fileSizeBytes)} → ${formatBytes(out.byteLength)}`
          : `Compressed: ${formatBytes(activeTab.fileSizeBytes)} → ${formatBytes(out.byteLength)}`,
      );
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Compression failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCopy = async () => {
    setBusy(true);
    try {
      const out = previewBytes ?? (await compressPdf(activeTab.bytes, options)).bytes;
      const base = activeTab.name.replace(/\.pdf$/i, '');
      const saved = await savePdfDialog(out, `${base}-compressed.pdf`);
      if (saved) {
        pushToast('success', zh ? '已保存压缩副本' : 'Saved compressed copy');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const originalSize = result?.originalSize ?? activeTab.fileSizeBytes;
  const optimizedSize = result?.optimizedSize ?? null;
  const ratioPct =
    optimizedSize !== null && originalSize > 0
      ? Math.max(4, Math.min(100, Math.round((optimizedSize / originalSize) * 100)))
      : 100;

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
        aria-label={zh ? '压缩优化 PDF' : 'Compress & Optimize PDF'}
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border"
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
              <Gauge size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '压缩与体积优化' : 'Compression Optimizer'}</h2>
              <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {activeTab.name} · {formatBytes(activeTab.fileSizeBytes)} · {activeTab.pageCount}{' '}
                {zh ? '页' : 'pages'}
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
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
          {/* Presets */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold">{zh ? '压缩预设' : 'Quality Preset'}</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {([
                ['low', zh ? '强力压缩' : 'Low', '96 DPI'],
                ['medium', zh ? '均衡推荐' : 'Medium', '150 DPI'],
                ['high', zh ? '高清保留' : 'High', '220 DPI'],
                ['custom', zh ? '自定义' : 'Custom', `${options.downsampleDpi ?? 150} DPI`],
              ] as [CompressOptions['quality'], string, string][]).map(([id, title, sub]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectPreset(id)}
                  className="flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: options.quality === id ? 'var(--accent-soft)' : 'var(--bg-input)',
                    borderColor: options.quality === id ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <span
                    className="text-xs font-semibold"
                    style={{ color: options.quality === id ? 'var(--accent-text)' : 'var(--text-primary)' }}
                  >
                    {title}
                  </span>
                  <span className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {sub}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Custom Sliders */}
          {options.quality === 'custom' && (
            <div
              className="grid grid-cols-1 gap-3 rounded-xl border p-3.5 sm:grid-cols-2 text-xs"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <label className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span>{zh ? '图像分辨率 (DPI)' : 'Image DPI'}</span>
                  <span className="tabular-nums font-semibold">{options.downsampleDpi ?? 150}</span>
                </div>
                <input
                  type="range"
                  min={72}
                  max={300}
                  step={12}
                  value={options.downsampleDpi ?? 150}
                  onChange={(e) => {
                    setResult(null);
                    setPreviewBytes(null);
                    setOptions((p) => ({ ...p, downsampleDpi: Number(e.target.value) }));
                  }}
                  className="accent-[var(--accent)]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span>{zh ? 'JPEG 质量' : 'JPEG Quality'}</span>
                  <span className="tabular-nums font-semibold">{options.jpegQuality ?? 75}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={95}
                  step={5}
                  value={options.jpegQuality ?? 75}
                  onChange={(e) => {
                    setResult(null);
                    setPreviewBytes(null);
                    setOptions((p) => ({ ...p, jpegQuality: Number(e.target.value) }));
                  }}
                  className="accent-[var(--accent)]"
                />
              </label>
            </div>
          )}

          {/* Options Checkboxes */}
          <div className="flex flex-col gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={options.compressStreams}
                onChange={(e) => {
                  setResult(null);
                  setPreviewBytes(null);
                  setOptions((p) => ({ ...p, compressStreams: e.target.checked }));
                }}
                className="accent-[var(--accent)]"
              />
              <span>{zh ? '压缩对象流（Flate/Object Streams）' : 'Compress PDF object streams'}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={options.removeUnusedObjects}
                onChange={(e) => {
                  setResult(null);
                  setPreviewBytes(null);
                  setOptions((p) => ({ ...p, removeUnusedObjects: e.target.checked }));
                }}
                className="accent-[var(--accent)]"
              />
              <span>{zh ? '清理未引用的冗余对象' : 'Remove unused / orphaned objects'}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(options.stripMetadata)}
                onChange={(e) => {
                  setResult(null);
                  setPreviewBytes(null);
                  setOptions((p) => ({ ...p, stripMetadata: e.target.checked }));
                }}
                className="accent-[var(--accent)]"
              />
              <span>{zh ? '移除文档元数据（标题/作者/关键词）' : 'Strip document metadata'}</span>
            </label>
          </div>

          {/* Live Before/After Comparison Bar */}
          <div
            className="flex flex-col gap-3 rounded-xl border p-4"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">{zh ? '体积对比预览' : 'Size Comparison'}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runOptimize()}
                className="font-medium hover:underline disabled:opacity-40"
                style={{ color: 'var(--accent-text)' }}
              >
                {busy ? (zh ? '分析中…' : 'Analyzing…') : zh ? '立即测算体积' : 'Calculate Estimate'}
              </button>
            </div>

            <div className="flex flex-col gap-2 text-[11px] tabular-nums">
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--text-muted)' }}>{zh ? '原始大小' : 'Original'}</span>
                <span className="font-semibold">{formatBytes(originalSize)}</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border-subtle)' }}>
                <div className="h-full w-full rounded-full" style={{ backgroundColor: 'var(--text-muted)' }} />
              </div>

              <div className="mt-1 flex items-center justify-between">
                <span style={{ color: 'var(--text-muted)' }}>{zh ? '优化后大小' : 'Optimized'}</span>
                <span
                  className="font-semibold"
                  style={{ color: result && result.savingsPercent > 0 ? 'var(--success)' : 'var(--text-primary)' }}
                >
                  {optimizedSize !== null ? formatBytes(optimizedSize) : '—'}
                  {result && (
                    <span className="ml-1.5">
                      ({result.savingsPercent > 0 ? `-${result.savingsPercent}%` : `${Math.abs(result.savingsPercent)}%`})
                    </span>
                  )}
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border-subtle)' }}>
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${optimizedSize !== null ? ratioPct : 0}%`,
                    backgroundColor:
                      result && result.savingsPercent > 0 ? 'var(--success)' : 'var(--accent)',
                  }}
                />
              </div>
            </div>

            {result && (
              <div className="flex flex-wrap gap-4 text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                <span>
                  {zh ? `移除对象：${result.objectsRemoved}` : `Objects removed: ${result.objectsRemoved}`}
                </span>
                <span>
                  {zh ? `压缩流：${result.streamsCompressed}` : `Streams compressed: ${result.streamsCompressed}`}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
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
            disabled={busy}
            onClick={() => void handleSaveCopy()}
            className="flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <Download size={13} />
            {zh ? '另存副本' : 'Save Copy'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleApply()}
            className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Save size={13} />
            {zh ? '应用到文档' : 'Apply to Document'}
          </button>
        </div>
      </div>
    </div>
  );
}
