import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  FilePlus2,
  FileText,
  Files,
  FolderOpen,
  GripVertical,
  Trash2,
  X,
} from 'lucide-react';
import {
  inspectPdf,
  mergePdfs,
  openPdfDialog,
  reorderPages,
  savePdfDialog,
} from '@/lib/tauri-bridge';
import { useAppStore } from '@/store/useAppStore';
import {
  formatBytes,
  loadPdfGeometries,
  reorderItems,
  validatePageRangeString,
} from './organizeUtils';

export interface MergeQueueItem {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  range: string;
}

export interface MergeStudioModalProps {
  open?: boolean;
  onClose?: () => void;
}

let mergeSeq = 1;

export function MergeStudioModal({ open = true, onClose }: MergeStudioModalProps) {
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

  const [queue, setQueue] = useState<MergeQueueItem[]>([]);
  const [outputName, setOutputName] = useState('merged-document.pdf');
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const handleClose = () => {
    if (onClose) onClose();
    else closeModal();
  };

  useEffect(() => {
    if (!open) return;
    if (activeTab && queue.length === 0) {
      setQueue([
        {
          id: `m-${mergeSeq++}`,
          name: activeTab.name,
          bytes: activeTab.bytes,
          pageCount: activeTab.pageCount,
          range: '',
        },
      ]);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeTab?.id]);

  if (!open) return null;

  const handleAddFiles = async () => {
    const files = await openPdfDialog(true);
    if (files.length === 0) return;
    const added: MergeQueueItem[] = [];
    for (const file of files) {
      try {
        const info = await inspectPdf(file.bytes);
        added.push({
          id: `m-${mergeSeq++}`,
          name: file.name,
          bytes: file.bytes,
          pageCount: info.pageCount,
          range: '',
        });
      } catch {
        pushToast('error', zh ? `无法读取 ${file.name}` : `Could not read ${file.name}`);
      }
    }
    setQueue((prev) => [...prev, ...added]);
  };

  const handleFileDropOnZone = async (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
    );
    if (files.length === 0) return;
    const added: MergeQueueItem[] = [];
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const info = await inspectPdf(bytes);
        added.push({
          id: `m-${mergeSeq++}`,
          name: file.name,
          bytes,
          pageCount: info.pageCount,
          range: '',
        });
      } catch {
        pushToast('error', `Could not read ${file.name}`);
      }
    }
    setQueue((prev) => [...prev, ...added]);
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= queue.length) return;
    const targetSlot = delta === -1 ? nextIdx : nextIdx + 1;
    setQueue((prev) => reorderItems(prev, [index], targetSlot));
  };

  const removeItem = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const updateRange = (id: string, range: string) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, range } : item)));
  };

  const validations = queue.map((item) => validatePageRangeString(item.range, item.pageCount));
  const hasInvalid = validations.some((v) => !v.valid);
  const totalOutputPages = validations.reduce((acc, v) => acc + v.indices.length, 0);

  const runMerge = async (mode: 'download' | 'open') => {
    if (queue.length < 1 || hasInvalid) return;
    setBusy(true);
    try {
      const prepared: Uint8Array[] = [];
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        const v = validations[i];
        const isAll =
          !item.range.trim() ||
          (v.indices.length === item.pageCount && v.indices.every((idx, k) => idx === k));
        if (isAll) {
          prepared.push(item.bytes);
        } else {
          prepared.push(await reorderPages(item.bytes, v.indices));
        }
      }
      const mergedBytes = await mergePdfs(prepared);
      const finalName = outputName.trim().toLowerCase().endsWith('.pdf')
        ? outputName.trim()
        : `${outputName.trim() || 'merged-document'}.pdf`;

      if (mode === 'open') {
        const geometries = await loadPdfGeometries(mergedBytes);
        openTab({
          id: `merged-${Date.now()}`,
          name: finalName,
          filePath: null,
          bytes: mergedBytes,
          fileSizeBytes: mergedBytes.byteLength,
          pageCount: geometries.length,
          geometries,
          outlines: [],
          metadata: { title: finalName },
          encrypted: false,
          dirty: true,
          lastModified: Date.now(),
          revision: 1,
        });
        pushToast(
          'success',
          zh ? `已合并 ${geometries.length} 页并在新标签页打开` : `Merged ${geometries.length} pages in new tab`,
        );
        handleClose();
      } else {
        const saved = await savePdfDialog(mergedBytes, finalName);
        if (saved) {
          pushToast('success', zh ? `已保存 ${finalName}` : `Saved ${finalName}`);
          handleClose();
        }
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Merge failed');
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
        aria-label={zh ? '合并 PDF' : 'Merge PDFs'}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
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
              <Files size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{zh ? '合并工作室' : 'Merge Studio'}</h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {zh ? '拖拽排序多个 PDF，可为每个文件指定页码范围' : 'Drag to reorder PDFs with optional per-file page ranges'}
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

        {/* Queue */}
        <div
          className="flex min-h-[260px] flex-1 flex-col gap-2 overflow-auto p-5"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => void handleFileDropOnZone(e)}
        >
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              {zh
                ? `待合并队列（${queue.length} 个文件，输出 ${totalOutputPages} 页）`
                : `Queue (${queue.length} files, ${totalOutputPages} output pages)`}
            </span>
            <button
              type="button"
              onClick={() => void handleAddFiles()}
              className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              <FilePlus2 size={13} />
              {zh ? '添加 PDF' : 'Add PDFs'}
            </button>
          </div>

          {queue.length === 0 ? (
            <div
              className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center text-xs"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-muted)' }}
            >
              <Files size={24} className="opacity-50" />
              <span>{zh ? '拖放 PDF 文件到此处，或点击「添加 PDF」' : 'Drop PDF files here or click Add PDFs'}</span>
            </div>
          ) : (
            queue.map((item, idx) => {
              const validation = validations[idx];
              return (
                <div
                  key={item.id}
                  draggable
                  onDragStart={() => setDraggingIdx(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropIdx(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (draggingIdx !== null && draggingIdx !== idx) {
                      const target = draggingIdx < idx ? idx + 1 : idx;
                      setQueue((prev) => reorderItems(prev, [draggingIdx], target));
                    }
                    setDraggingIdx(null);
                    setDropIdx(null);
                  }}
                  onDragEnd={() => {
                    setDraggingIdx(null);
                    setDropIdx(null);
                  }}
                  className="flex flex-wrap items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor:
                      dropIdx === idx
                        ? 'var(--accent)'
                        : validation.valid
                          ? 'var(--border-subtle)'
                          : 'var(--danger)',
                    opacity: draggingIdx === idx ? 0.45 : 1,
                  }}
                >
                  <GripVertical size={14} className="shrink-0 cursor-grab" style={{ color: 'var(--text-muted)' }} />
                  <FileText size={16} className="shrink-0" style={{ color: 'var(--accent)' }} />
                  <div className="min-w-[140px] flex-1">
                    <div className="truncate text-xs font-medium">{item.name}</div>
                    <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {item.pageCount} {zh ? '页' : 'pages'} · {formatBytes(item.bytes.byteLength)}
                      {item.range.trim() && validation.valid && (
                        <span style={{ color: 'var(--accent-text)' }}>
                          {' '}
                          → {validation.indices.length} {zh ? '页' : 'selected'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col">
                    <input
                      type="text"
                      value={item.range}
                      onChange={(e) => updateRange(item.id, e.target.value)}
                      placeholder={zh ? `全部 (1-${item.pageCount})` : `All (1-${item.pageCount})`}
                      className="w-28 rounded-md border px-2 py-1 text-[11px] outline-none"
                      style={{
                        backgroundColor: 'var(--bg-input)',
                        borderColor: validation.valid ? 'var(--border-default)' : 'var(--danger)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    {!validation.valid && (
                      <span className="mt-0.5 text-[10px]" style={{ color: 'var(--danger)' }}>
                        {validation.error}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, -1)}
                      className="rounded p-1 hover:opacity-75 disabled:opacity-30"
                      style={{ color: 'var(--text-secondary)' }}
                      aria-label="Move up"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === queue.length - 1}
                      onClick={() => moveItem(idx, 1)}
                      className="rounded p-1 hover:opacity-75 disabled:opacity-30"
                      style={{ color: 'var(--text-secondary)' }}
                      aria-label="Move down"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="rounded p-1 hover:opacity-75"
                      style={{ color: 'var(--danger)' }}
                      aria-label="Remove"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <label className="flex items-center gap-2 text-xs">
            <span style={{ color: 'var(--text-muted)' }}>{zh ? '输出文件名' : 'Output'}</span>
            <input
              type="text"
              value={outputName}
              onChange={(e) => setOutputName(e.target.value)}
              className="w-48 rounded-lg border px-2.5 py-1 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={queue.length < 1 || hasInvalid || busy}
              onClick={() => void runMerge('open')}
              className="flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-medium disabled:opacity-40"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
            >
              <FolderOpen size={13} />
              {zh ? '合并并打开' : 'Merge & Open'}
            </button>
            <button
              type="button"
              disabled={queue.length < 1 || hasInvalid || busy}
              onClick={() => void runMerge('download')}
              className="flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Download size={13} />
              {busy ? (zh ? '合并中…' : 'Merging…') : zh ? '合并并下载' : 'Merge & Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
