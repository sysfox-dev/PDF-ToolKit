import { useEffect, useMemo, useState } from 'react';
import { Download, FolderOpen, Scissors, X } from 'lucide-react';
import { reorderPages, savePdfDialog, splitPdf } from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import {
  computeSplitChunks,
  formatBytes,
  loadPdfGeometries,
  stripPdfExtension,
  type SplitMode,
} from './organizeUtils';

export interface SplitStudioModalProps {
  open?: boolean;
  onClose?: () => void;
}

export function SplitStudioModal({ open = true, onClose }: SplitStudioModalProps) {
  const locale = useAppStore((s) => s.locale);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openTab = useAppStore((s) => s.openTab);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const zh = locale === 'zh-CN';
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const [mode, setMode] = useState<SplitMode>('custom');
  const [customInput, setCustomInput] = useState('');
  const [everyN, setEveryN] = useState(2);
  const [busy, setBusy] = useState(false);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open || !activeTab) return;
    if (!customInput && activeTab.pageCount > 1) {
      const mid = Math.ceil(activeTab.pageCount / 2);
      setCustomInput(`1-${mid}, ${mid + 1}-${activeTab.pageCount}`);
    } else if (!customInput) {
      setCustomInput('1');
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeTab?.id]);

  const chunks = useMemo(() => {
    if (!activeTab) return [];
    return computeSplitChunks(mode, activeTab.pageCount, { custom: customInput, everyN });
  }, [mode, activeTab, customInput, everyN]);

  if (!open || !activeTab) return null;

  const baseName = stripPdfExtension(activeTab.name);

  const executeSplit = async (action: 'download' | 'open') => {
    if (chunks.length === 0) return;
    setBusy(true);
    try {
      let outputs: Uint8Array[];
      if (mode === 'oddEven') {
        outputs = [];
        for (const chunk of chunks) {
          outputs.push(await reorderPages(activeTab.bytes, chunk.indices));
        }
      } else {
        outputs = await splitPdf(
          activeTab.bytes,
          chunks.map((c) => c.range),
        );
      }

      if (action === 'open') {
        const limit = Math.min(outputs.length, 10);
        for (let i = 0; i < limit; i++) {
          const outBytes = outputs[i];
          const geometries = await loadPdfGeometries(outBytes);
          const chunkName = `${baseName}-part${i + 1}.pdf`;
          openTab({
            id: `split-${Date.now()}-${i}`,
            name: chunkName,
            filePath: null,
            bytes: outBytes,
            fileSizeBytes: outBytes.byteLength,
            pageCount: geometries.length,
            geometries,
            outlines: [],
            metadata: { ...activeTab.metadata, title: chunkName },
            encrypted: false,
            dirty: true,
            lastModified: Date.now(),
            revision: 1,
          });
        }
        pushToast(
          'success',
          outputs.length > 10
            ? zh
              ? `已打开前 10 个拆分文档（共 ${outputs.length} 个）`
              : `Opened first 10 of ${outputs.length} split documents`
            : zh
              ? `已打开 ${limit} 个拆分文档`
              : `Opened ${limit} split documents`,
        );
      } else {
        for (let i = 0; i < outputs.length; i++) {
          const chunkName = `${baseName}-part${i + 1}.pdf`;
          await savePdfDialog(outputs[i], chunkName);
        }
        pushToast(
          'success',
          zh ? `已导出 ${outputs.length} 个 PDF 文件` : `Exported ${outputs.length} PDF files`,
        );
      }
      handleClose();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Split failed');
    } finally {
      setBusy(false);
    }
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
        aria-label={zh ? '拆分 PDF' : 'Split PDF'}
        className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border"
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
              <Scissors size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '拆分工作室' : 'Split Studio'}</h2>
              <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {activeTab.name} · {activeTab.pageCount} {zh ? '页' : 'pages'} ·{' '}
                {formatBytes(activeTab.fileSizeBytes)}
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
          {/* Mode Tabs */}
          <div
            className="grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4"
            style={{ backgroundColor: 'var(--bg-input)' }}
          >
            {([
              ['custom', zh ? '自定义范围' : 'Custom'],
              ['everyN', zh ? '每隔 N 页' : 'Every N'],
              ['oddEven', zh ? '奇偶拆分' : 'Odd / Even'],
              ['single', zh ? '单页拆分' : 'Single'],
            ] as [SplitMode, string][]).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className="rounded-lg px-2 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: mode === id ? 'var(--bg-surface)' : 'transparent',
                  color: mode === id ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: mode === id ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Mode Parameters */}
          {mode === 'custom' && (
            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-medium">{zh ? '页码范围（逗号分隔，每段生成一个 PDF）' : 'Page ranges (comma-separated, one PDF per segment)'}</span>
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="1-3, 4-6, 7"
                className="rounded-lg border px-3 py-2 text-xs tabular-nums outline-none"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
          )}

          {mode === 'everyN' && (
            <label className="flex items-center gap-3 text-xs">
              <span className="font-medium">{zh ? '每个输出文件包含页数' : 'Pages per chunk'}</span>
              <input
                type="number"
                min={1}
                max={Math.max(1, activeTab.pageCount)}
                value={everyN}
                onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                className="w-20 rounded-lg border px-2.5 py-1.5 text-center tabular-nums outline-none"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
          )}

          {mode === 'oddEven' && (
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {zh
                ? '将所有奇数页（1, 3, 5…）与偶数页（2, 4, 6…）分别导出为两个独立的 PDF 文件。'
                : 'Separates odd pages (1, 3, 5…) and even pages (2, 4, 6…) into two separate PDF files.'}
            </p>
          )}

          {mode === 'single' && (
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {zh
                ? `将全部 ${activeTab.pageCount} 页分别导出为单页 PDF 文件。`
                : `Exports each of the ${activeTab.pageCount} pages as an individual PDF file.`}
            </p>
          )}

          {/* Output Chunk Preview */}
          <div className="flex flex-col gap-2">
            <div className="text-xs font-semibold tabular-nums">
              {zh
                ? `输出预览（共 ${chunks.length} 个文件）`
                : `Output Preview (${chunks.length} file${chunks.length === 1 ? '' : 's'})`}
            </div>
            <div
              className="max-h-56 overflow-auto rounded-xl border p-2"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              {chunks.length === 0 ? (
                <div className="p-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  {zh ? '请输入有效的页码范围' : 'Enter valid page ranges to preview chunks.'}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {chunks.map((chunk, i) => (
                    <div
                      key={chunk.id}
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <span className="truncate font-medium">
                        {baseName}-part{i + 1}.pdf
                      </span>
                      <span className="shrink-0 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {chunk.label} · {chunk.indices.length} {zh ? '页' : 'p'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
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
            disabled={chunks.length === 0 || busy}
            onClick={() => void executeSplit('open')}
            className="flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-medium disabled:opacity-40"
            style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          >
            <FolderOpen size={13} />
            {zh ? '拆分到标签页' : 'Split to Tabs'}
          </button>
          <button
            type="button"
            disabled={chunks.length === 0 || busy}
            onClick={() => void executeSplit('download')}
            className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Download size={13} />
            {busy ? (zh ? '拆分中…' : 'Splitting…') : zh ? '拆分并下载' : 'Split & Download'}
          </button>
        </div>
      </div>
    </div>
  );
}
